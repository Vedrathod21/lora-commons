#!/usr/bin/env python3
"""
LoRA Commons — Remote GPU Worker Agent (Level 2)
Runs on a local PC, workstation, or cloud GPU (e.g., Colab) and connects
to a LoRA Commons control plane over outbound HTTPS.
"""

from __future__ import annotations

import argparse
import json
import os
import struct
import tempfile
import time
from pathlib import Path
from typing import Any, Dict

import requests


def detect_hardware() -> Dict[str, Any]:
    try:
        import torch

        if torch.cuda.is_available():
            props = torch.cuda.get_device_properties(0)
            return {
                "gpu": props.name,
                "vram_gb": round(props.total_memory / (1024**3), 1),
                "backend": "pytorch-cuda",
            }
        if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            return {"gpu": "Apple Silicon MPS", "vram_gb": None, "backend": "pytorch-mps"}
    except ImportError:
        pass
    return {"gpu": "CPU / Dry-Run", "vram_gb": None, "backend": "dry-run"}


def write_dry_run_safetensors(path: Path, config: Dict[str, Any]) -> None:
    """Create a minimal Safetensors file with one dummy tensor key for pipeline validation."""
    tensor_bytes = b"\x00" * 16  # 4 x float32 placeholder weights
    header = {
        "__metadata__": {
            "format": "pt",
            "name": config.get("name", "lora"),
            "base_model": config.get("base_model", ""),
            "worker_mode": "dry-run",
        },
        "lora_unet_down_blocks_0_attentions_0_to_q.lora_down.weight": {
            "dtype": "F32",
            "shape": [4, 1],
            "data_offsets": [0, 16],
        },
    }
    header_bytes = json.dumps(header).encode("utf-8")
    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(header_bytes)))
        f.write(header_bytes)
        f.write(tensor_bytes)


def run_diffusers_training(
    work_dir: Path,
    job: Dict[str, Any],
    report_progress,
) -> Path:
    """
    Execute real PEFT LoRA training using PyTorch + Diffusers.
    Requires `torch`, `diffusers`, `transformers`, `accelerate`, `peft`, `safetensors`, `pillow`.
    """
    import torch
    from diffusers import StableDiffusionPipeline, StableDiffusionXLPipeline
    from peft import LoraConfig, get_peft_model
    from PIL import Image
    from safetensors.torch import save_file
    from torchvision import transforms

    cfg = job["config"]
    base_model = cfg["base_model"]
    rank = int(cfg.get("rank", 16))
    alpha = int(cfg.get("alpha", rank))
    steps = int(cfg.get("steps", 100))
    lr = float(cfg.get("learning_rate", 1e-4))
    res = int(cfg.get("resolution", 512))
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32

    report_progress(0.15, f"Loading base pipeline {base_model} on {device}...")
    is_xl = "xl" in base_model.lower()
    pipe_cls = StableDiffusionXLPipeline if is_xl else StableDiffusionPipeline
    pipe = pipe_cls.from_pretrained(base_model, torch_dtype=dtype)
    pipe.to(device)

    unet = pipe.unet
    unet.requires_grad_(False)
    lora_cfg = LoraConfig(
        r=rank,
        lora_alpha=alpha,
        target_modules=["to_q", "to_k", "to_v", "to_out.0"],
        lora_dropout=0.0,
    )
    unet = get_peft_model(unet, lora_cfg)
    optimizer = torch.optim.AdamW(unet.parameters(), lr=lr)

    img_dir = work_dir / "images"
    image_paths = [p for p in img_dir.iterdir() if p.is_file() and not p.name.endswith(".txt")]
    if not image_paths:
        raise RuntimeError("Dataset contains no image files")

    tfm = transforms.Compose(
        [
            transforms.Resize((res, res)),
            transforms.ToTensor(),
            transforms.Normalize([0.5], [0.5]),
        ]
    )

    report_progress(0.25, f"Training LoRA for {steps} steps...")
    unet.train()
    for step in range(1, steps + 1):
        img_path = image_paths[(step - 1) % len(image_paths)]
        cap_path = img_path.with_suffix(".txt")
        prompt = cap_path.read_text(encoding="utf-8").strip() if cap_path.exists() else cfg.get("trigger_word", cfg["name"])

        pixel_values = tfm(Image.open(img_path).convert("RGB")).unsqueeze(0).to(device, dtype=dtype)
        with torch.no_grad():
            latents = pipe.vae.encode(pixel_values).latent_dist.sample() * pipe.vae.config.scaling_factor
            noise = torch.randn_like(latents)
            timesteps = torch.randint(0, pipe.scheduler.config.num_train_timesteps, (1,), device=device).long()
            noisy_latents = pipe.scheduler.add_noise(latents, noise, timesteps)

            if is_xl:
                prompt_embeds, _, pooled, _ = pipe.encode_prompt(prompt, device=device)
                added_cond = {"text_embeds": pooled, "time_ids": torch.zeros((1, 6), device=device, dtype=dtype)}
                pred = unet(noisy_latents, timesteps, encoder_hidden_states=prompt_embeds, added_cond_kwargs=added_cond).sample
            else:
                inputs = pipe.tokenizer(prompt, padding="max_length", max_length=pipe.tokenizer.model_max_length, truncation=True, return_tensors="pt")
                enc = pipe.text_encoder(inputs.input_ids.to(device))[0]
                pred = unet(noisy_latents, timesteps, encoder_hidden_states=enc).sample

        loss = torch.nn.functional.mse_loss(pred.float(), noise.float())
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()

        if step % max(1, steps // 10) == 0 or step == steps:
            pct = 0.25 + 0.65 * (step / steps)
            report_progress(round(pct, 3), f"Step {step}/{steps} · loss={loss.item():.4f}")

    out_path = work_dir / "adapter.safetensors"
    lora_state = {k: v.detach().cpu() for k, v in unet.state_dict().items() if "lora_" in k}
    save_file(lora_state, str(out_path), metadata={"name": cfg["name"], "base_model": base_model})
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="LoRA Commons Remote GPU Worker")
    parser.add_argument("--server", required=True, help="Control plane URL, e.g. http://localhost:3000")
    parser.add_argument("--token", default=os.environ.get("LORA_COMMONS_WORKER_TOKEN", ""), help="Worker Bearer token")
    parser.add_argument("--backend", choices=["auto", "diffusers", "dry-run"], default="auto")
    parser.add_argument("--poll-interval", type=int, default=5)
    args = parser.parse_args()

    if not args.token:
        raise SystemExit("Missing worker token (--token or LORA_COMMONS_WORKER_TOKEN)")

    server = args.server.rstrip("/")
    headers = {"Authorization": f"Bearer {args.token}"}
    hw = detect_hardware()
    print(f"[worker] Connected to {server} · Hardware: {hw}")

    while True:
        try:
            requests.post(f"{server}/workers/heartbeat", json=hw, headers=headers, timeout=15).raise_for_status()
            poll_res = requests.post(f"{server}/workers/poll", headers=headers, timeout=15)
            poll_res.raise_for_status()
            job = poll_res.json().get("job")

            if not job:
                time.sleep(args.poll_interval)
                continue

            job_id = job["job_id"]
            cfg = job["config"]
            dataset_id = cfg["dataset_id"]
            print(f"[worker] Claimed job {job_id}: {cfg['name']}")

            def report(progress: float, msg: str) -> None:
                requests.post(
                    f"{server}/workers/jobs/{job_id}/progress",
                    json={"progress": progress, "message": msg, "log": msg},
                    headers=headers,
                    timeout=15,
                )

            with tempfile.TemporaryDirectory() as tmp:
                work_dir = Path(tmp)
                img_dir = work_dir / "images"
                img_dir.mkdir(parents=True, exist_ok=True)
                captions = job.get("captions", {})

                report(0.1, f"Downloading {len(job.get('dataset_files', []))} dataset image(s)...")
                for fname in job.get("dataset_files", []):
                    r = requests.get(f"{server}/workers/datasets/{dataset_id}/files/{fname}", headers=headers, timeout=60)
                    r.raise_for_status()
                    img_path = img_dir / fname
                    img_path.write_bytes(r.content)
                    cap_text = captions.get(fname, cfg.get("trigger_word", cfg["name"]))
                    img_path.with_suffix(".txt").write_text(cap_text, encoding="utf-8")

                use_dry = args.backend == "dry-run" or (args.backend == "auto" and hw["backend"] == "dry-run")
                if use_dry:
                    for p, m in [(0.4, "Dry-run: preparing tensors..."), (0.8, "Dry-run: exporting Safetensors...")]:
                        time.sleep(1)
                        report(p, m)
                    out_file = work_dir / "adapter.safetensors"
                    write_dry_run_safetensors(out_file, cfg)
                else:
                    out_file = run_diffusers_training(work_dir, job, report)

                with open(out_file, "rb") as f:
                    up = requests.post(
                        f"{server}/workers/jobs/{job_id}/complete",
                        files={"file": ("adapter.safetensors", f, "application/octet-stream")},
                        headers=headers,
                        timeout=300,
                    )
                    up.raise_for_status()
                print(f"[worker] Job {job_id} completed and uploaded.")

        except KeyboardInterrupt:
            print("\n[worker] Stopping.")
            break
        except Exception as exc:
            print(f"[worker] Error: {exc}")
            time.sleep(args.poll_interval)


if __name__ == "__main__":
    main()
