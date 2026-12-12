"""
LoRA Commons API Tests — Cloud Dynasty Edition
Run: pytest tests/ -v
"""

import io
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Ensure backend is importable
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.main import app, DATASETS_DIR, MODELS_DIR, MANIFESTS_DIR

client = TestClient(app)


@pytest.fixture(autouse=True)
def clean_data(tmp_path, monkeypatch):
    """Isolate data dirs per test if needed; for MVP we use real dirs carefully."""
    yield


def test_root():
    r = client.get("/")
    assert r.status_code == 200
    data = r.json()
    assert data["project"] == "LoRA Commons"
    assert data["brand"] == "Cloud Dynasty"
    assert "modules" in data


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "healthy"


def test_upload_dataset_and_train_flow():
    # Create a tiny fake image
    from PIL import Image
    img = Image.new("RGB", (64, 64), color=(30, 60, 120))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    buf.seek(0)

    files = [("files", ("test_char.jpg", buf, "image/jpeg"))]
    r = client.post(
        "/datasets/upload",
        data={"name": "Test Character Dataset"},
        files=files,
    )
    assert r.status_code == 200
    body = r.json()
    assert "dataset_id" in body
    dataset_id = body["dataset_id"]
    assert body["count"] == 1

    # List datasets
    r2 = client.get("/datasets")
    assert r2.status_code == 200
    assert any(d["id"] == dataset_id for d in r2.json()["datasets"])

    # Start training (mock)
    train_payload = {
        "name": "Test Character LoRA",
        "base_model": "stabilityai/stable-diffusion-xl-base-1.0",
        "rank": 8,
        "alpha": 8,
        "learning_rate": 0.0001,
        "steps": 100,
        "batch_size": 1,
        "resolution": 512,
        "dataset_id": dataset_id,
        "type": "character",
    }
    r3 = client.post("/train", json=train_payload)
    assert r3.status_code == 200
    job = r3.json()
    assert job["status"] == "completed"
    assert job["progress"] == 1.0
    assert job["model_id"] is not None
    model_id = job["model_id"]

    # Model appears in library
    r4 = client.get("/models")
    assert r4.status_code == 200
    models = r4.json()["models"]
    assert any(m["id"] == model_id for m in models)

    # Manifest exists
    r5 = client.get(f"/models/{model_id}/manifest")
    assert r5.status_code == 200
    manifest = r5.json()
    assert manifest["name"] == "Test Character LoRA"
    assert manifest["type"] == "character"
    assert "file_hash" in manifest
    assert manifest["cloud_dynasty"]["brand"] == "Cloud Dynasty"

    # Download
    r6 = client.get(f"/models/{model_id}/download")
    assert r6.status_code == 200
    assert len(r6.content) > 0

    # Composer preview
    r7 = client.post(
        "/composer/preview",
        json={"lora_ids": [model_id], "weights": [0.85]},
    )
    assert r7.status_code == 200
    comp = r7.json()
    assert len(comp["composition"]) == 1
    assert comp["composition"][0]["weight"] == 0.85
    assert comp["cloud_dynasty"] is True


def test_federation_stub():
    r = client.get("/federation/nodes")
    assert r.status_code == 200
    data = r.json()
    assert "nodes" in data
    assert data["nodes"][0]["name"] == "Local Cloud Dynasty Node"


def test_rights_manifest_structure():
    from app.main import RightsManifest, RightsPermissions
    m = RightsManifest(
        name="Demo Style",
        type="style",
        creator="Founder",
        permissions=RightsPermissions(commercial_use=True),
    )
    d = m.model_dump()
    assert d["license"] == "CC-BY-4.0"
    assert d["cloud_dynasty"]["project"] == "LoRA Commons"
    assert "created_at" in d
