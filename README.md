# LoRA Commons — Cloud Dynasty Edition

Open-source, federated, rights-aware Character & Style LoRA ecosystem.

Beyond Boundaries. Beyond Time.

## MVP Verified

- Dataset upload: yes
- Training config + mock worker: yes
- Safetensors export + Rights Manifest: yes
- Commons Library + download: yes
- Composer preview: yes
- Federation stub: yes
- Cloud Dynasty branding: yes
- Backend tests: 5/5 PASSED

## Quick Start Backend

```bash
pip install -r requirements.txt
export PYTHONPATH=backend
uvicorn app.main:app --app-dir backend --reload --port 8000
```

## Frontend

```bash
cd frontend && npm install && npm run dev
```

## Tests

```bash
PYTHONPATH=backend python -m pytest tests/ -v
```

See docs/ for full architecture and Cloud Dynasty brand system.
