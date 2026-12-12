"""
LoRA Commons — Federated Character / Style Library
Backend API (MVP)
Cloud Dynasty Architecture Edition
"""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
DATASETS_DIR = DATA_DIR / "datasets"
MODELS_DIR = DATA_DIR / "models"
MANIFESTS_DIR = DATA_DIR / "manifests"

for d in (DATASETS_DIR, MODELS_DIR, MANIFESTS_DIR):
    d.mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------
app = FastAPI(
    title="LoRA Commons API",
    description="Open-source, federated, rights-aware LoRA training & sharing ecosystem. Powered by Cloud Dynasty.",
    version="0.1.0-mvp",
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
class RightsPermissions(BaseModel):
    personal_use: bool = True
    commercial_use: bool = False
    redistribution: bool = True
    derivatives: bool = True


class RightsManifest(BaseModel):
    name: str
    version: str = "1.0.0"
    type: str = Field(..., description="character | style | concept | other")
    base_model: str = "SDXL"
    format: str = "safetensors"
    creator: str
    license: str = "CC-BY-4.0"
    permissions: RightsPermissions = Field(default_factory=RightsPermissions)
    attribution_required: bool = True
    dataset_provenance: List[str] = Field(default_factory=list)
    parent_models: List[str] = Field(default_factory=list)
    file_hash: Optional[str] = None
    signature: Optional[str] = None
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    cloud_dynasty: Dict[str, str] = Field(
        default_factory=lambda: {
            "brand": "Cloud Dynasty",
            "project": "LoRA Commons",
            "edition": "MVP-0.1",
        }
    )


class TrainingConfig(BaseModel):
    name: str
    base_model: str = "stabilityai/stable-diffusion-xl-base-1.0"
    rank: int = 16
    alpha: int = 16
    learning_rate: float = 1e-4
    steps: int = 500
    batch_size: int = 1
    resolution: int = 1024
    dataset_id: str
    type: str = "character"


class TrainingJob(BaseModel):
    job_id: str
    status: str  # queued | running | completed | failed
    config: TrainingConfig
    progress: float = 0.0
    message: str = ""
    model_id: Optional[str] = None
    created_at: str
    updated_at: str


class ModelEntry(BaseModel):
    id: str
    name: str
    type: str
    base_model: str
    creator: str
    file_path: str
    manifest_path: str
    file_hash: str
    created_at: str
    size_bytes: int = 0


# In-memory job store (MVP; replace with Redis/SQLite later)
JOBS: Dict[str, TrainingJob] = {}
MODELS_INDEX: Dict[str, ModelEntry] = {}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(8192), b""):
            h.update(chunk)
    return f"sha256:{h.hexdigest()}"


def create_dummy_safetensors(path: Path, name: str) -> None:
    """Create a minimal valid-looking safetensors header + placeholder for MVP demo."""
    # Minimal header: empty tensors map for demo purposes
    header = {
        "__metadata__": {
            "format": "pt",
            "name": name,
            "cloud_dynasty": "LoRA Commons MVP",
        }
    }
    header_bytes = json.dumps(header).encode("utf-8")
    # Safetensors layout: 8-byte length + header + data
    import struct

    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(header_bytes)))
        f.write(header_bytes)
        # Tiny placeholder data
        f.write(b"\x00" * 64)


def write_manifest(manifest: RightsManifest, path: Path) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(manifest.model_dump(), f, indent=2, ensure_ascii=False)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.get("/")
def root():
    return {
        "project": "LoRA Commons",
        "brand": "Cloud Dynasty",
        "tagline": "Beyond Boundaries. Beyond Time.",
        "version": "0.1.0-mvp",
        "status": "operational",
        "docs": "/docs",
        "modules": [
            "LoRA Trainer (mock)",
            "Dataset Manager",
            "Model Exporter",
            "Commons Library",
            "Rights Manifest",
            "LoRA Composer (basic)",
            "Federation Engine (stub)",
        ],
    }


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "data_dirs": {
            "datasets": str(DATASETS_DIR),
            "models": str(MODELS_DIR),
            "manifests": str(MANIFESTS_DIR),
        },
    }


@app.post("/datasets/upload")
async def upload_dataset(
    name: str = Form(...),
    files: List[UploadFile] = File(...),
):
    """Upload one or more images as a dataset. Returns dataset_id."""
    dataset_id = str(uuid.uuid4())[:8]
    dest = DATASETS_DIR / dataset_id
    dest.mkdir(parents=True, exist_ok=True)

    saved = []
    for f in files:
        if not f.content_type or not f.content_type.startswith("image/"):
            continue
        safe_name = Path(f.filename or "image.jpg").name
        target = dest / safe_name
        content = await f.read()
        with open(target, "wb") as out:
            out.write(content)
        saved.append(safe_name)

    meta = {
        "id": dataset_id,
        "name": name,
        "files": saved,
        "count": len(saved),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    with open(dest / "meta.json", "w") as f:
        json.dump(meta, f, indent=2)

    return {"dataset_id": dataset_id, "name": name, "files": saved, "count": len(saved)}


@app.get("/datasets")
def list_datasets():
    items = []
    for p in DATASETS_DIR.iterdir():
        if p.is_dir() and (p / "meta.json").exists():
            with open(p / "meta.json") as f:
                items.append(json.load(f))
    return {"datasets": items}


@app.post("/train", response_model=TrainingJob)
def start_training(config: TrainingConfig):
    """
    Start a mock training job.
    Real diffusion LoRA training requires compatible GPU hardware.
    This MVP simulates the pipeline and produces a dummy .safetensors + manifest.
    """
    dataset_path = DATASETS_DIR / config.dataset_id
    if not dataset_path.exists():
        raise HTTPException(404, f"Dataset {config.dataset_id} not found")

    job_id = str(uuid.uuid4())[:8]
    now = datetime.now(timezone.utc).isoformat()
    job = TrainingJob(
        job_id=job_id,
        status="queued",
        config=config,
        progress=0.0,
        message="Job accepted. Waiting for worker...",
        created_at=now,
        updated_at=now,
    )
    JOBS[job_id] = job

    # Simulate immediate completion for MVP demo (replace with real worker later)
    _complete_mock_training(job_id)
    return JOBS[job_id]


def _complete_mock_training(job_id: str) -> None:
    job = JOBS[job_id]
    job.status = "running"
    job.progress = 0.4
    job.message = "Simulating LoRA training (mock worker)..."
    job.updated_at = datetime.now(timezone.utc).isoformat()

    model_id = str(uuid.uuid4())[:8]
    model_name = job.config.name.replace(" ", "_").lower()
    model_file = MODELS_DIR / f"{model_id}_{model_name}.safetensors"
    create_dummy_safetensors(model_file, job.config.name)

    file_hash = sha256_file(model_file)

    manifest = RightsManifest(
        name=job.config.name,
        type=job.config.type,
        base_model=job.config.base_model.split("/")[-1],
        creator="LoRA Commons User",
        file_hash=file_hash,
        dataset_provenance=[job.config.dataset_id],
    )
    manifest_path = MANIFESTS_DIR / f"{model_id}.json"
    write_manifest(manifest, manifest_path)

    entry = ModelEntry(
        id=model_id,
        name=job.config.name,
        type=job.config.type,
        base_model=job.config.base_model,
        creator="LoRA Commons User",
        file_path=str(model_file),
        manifest_path=str(manifest_path),
        file_hash=file_hash,
        created_at=datetime.now(timezone.utc).isoformat(),
        size_bytes=model_file.stat().st_size,
    )
    MODELS_INDEX[model_id] = entry

    job.status = "completed"
    job.progress = 1.0
    job.message = "Training completed (mock). Model exported."
    job.model_id = model_id
    job.updated_at = datetime.now(timezone.utc).isoformat()


@app.get("/train/{job_id}", response_model=TrainingJob)
def get_job(job_id: str):
    if job_id not in JOBS:
        raise HTTPException(404, "Job not found")
    return JOBS[job_id]


@app.get("/models")
def list_models():
    return {"models": list(MODELS_INDEX.values())}


@app.get("/models/{model_id}")
def get_model(model_id: str):
    if model_id not in MODELS_INDEX:
        raise HTTPException(404, "Model not found")
    entry = MODELS_INDEX[model_id]
    manifest = {}
    if Path(entry.manifest_path).exists():
        with open(entry.manifest_path) as f:
            manifest = json.load(f)
    return {"entry": entry, "manifest": manifest}


@app.get("/models/{model_id}/download")
def download_model(model_id: str):
    if model_id not in MODELS_INDEX:
        raise HTTPException(404, "Model not found")
    path = Path(MODELS_INDEX[model_id].file_path)
    if not path.exists():
        raise HTTPException(404, "File missing")
    return FileResponse(path, filename=path.name, media_type="application/octet-stream")


@app.get("/models/{model_id}/manifest")
def get_manifest(model_id: str):
    if model_id not in MODELS_INDEX:
        raise HTTPException(404, "Model not found")
    path = Path(MODELS_INDEX[model_id].manifest_path)
    if not path.exists():
        raise HTTPException(404, "Manifest missing")
    return FileResponse(path, media_type="application/json")


class ComposerRequest(BaseModel):
    lora_ids: List[str]
    weights: Optional[List[float]] = None


@app.post("/composer/preview")
def composer_preview(req: ComposerRequest):
    """Basic multi-LoRA composition preview (metadata only in MVP)."""
    if not req.lora_ids:
        raise HTTPException(400, "At least one LoRA id required")
    selected = []
    for i, mid in enumerate(req.lora_ids):
        if mid not in MODELS_INDEX:
            raise HTTPException(404, f"Model {mid} not found")
        w = req.weights[i] if req.weights and i < len(req.weights) else 1.0
        selected.append({"id": mid, "name": MODELS_INDEX[mid].name, "weight": w})
    return {
        "composition": selected,
        "note": "MVP returns metadata only. Full weighted merge requires Diffusers pipeline on GPU.",
        "cloud_dynasty": True,
    }


@app.get("/federation/nodes")
def federation_nodes():
    """Stub for federated node discovery."""
    return {
        "nodes": [
            {
                "id": "local",
                "name": "Local Cloud Dynasty Node",
                "url": "http://localhost:8000",
                "status": "online",
                "models": len(MODELS_INDEX),
            }
        ],
        "note": "Federation protocol is stubbed in MVP. Real P2P / IPFS discovery planned for Phase 04.",
    }


# ---------------------------------------------------------------------------
# Startup
# ---------------------------------------------------------------------------
@app.on_event("startup")
def startup():
    # Load any existing models from disk into index
    for mf in MANIFESTS_DIR.glob("*.json"):
        try:
            with open(mf) as f:
                data = json.load(f)
            model_id = mf.stem
            # Find matching safetensors
            candidates = list(MODELS_DIR.glob(f"{model_id}_*.safetensors"))
            if not candidates:
                continue
            path = candidates[0]
            entry = ModelEntry(
                id=model_id,
                name=data.get("name", model_id),
                type=data.get("type", "other"),
                base_model=data.get("base_model", "unknown"),
                creator=data.get("creator", "unknown"),
                file_path=str(path),
                manifest_path=str(mf),
                file_hash=data.get("file_hash", ""),
                created_at=data.get("created_at", ""),
                size_bytes=path.stat().st_size,
            )
            MODELS_INDEX[model_id] = entry
        except Exception:
            continue
