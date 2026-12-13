# 🧑‍🔬 Frequently Asked Questions (FAQ) — LoRA Commons

---

## General Questions

### What is LoRA Commons?
**LoRA Commons** (Cloud Dynasty Edition) is an open-source, federated, rights-aware ecosystem for Character, Style, and Concept LoRA adapters. It combines dataset preparation, remote GPU worker orchestration, Safetensors header inspection, Ed25519 manifest signing, multi-LoRA composition checks, and cross-node catalog federation into a unified installable web application.

### Why was this project created?
LoRA Commons was created to give AI artists, researchers, and independent communities a transparent, self-hostable alternative to centralized model hubs—ensuring every adapter ships with clear licensing metadata, cryptographic integrity verification, and enforceable consent withdrawal.

### Who can use this project?
- **Creators & Digital Artists** preparing image datasets, declaring licenses, and retaining withdrawal rights.
- **ML Engineers & Hobbyists** coordinating training jobs between mobile/web browsers and remote GPU workstations.
- **Open-Source Communities & Studios** running federated model catalogs across independent nodes.

---

## Installation Questions

### How do I install this project?
1. Clone the repository:
   ```bash
   git clone https://github.com/Vedrathod21/lora-commons.git
   cd lora-commons
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Launch the application:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` in your browser.

### What are the requirements?
- **Web Control Plane**: Node.js `22+` (required for native `node:sqlite` and TypeScript execution) and `npm`.
- **Browser / PWA**: Any modern Chromium, Firefox, or Safari browser (supports desktop and mobile home-screen installation).
- **Optional Remote GPU Worker**: Python `3.10+`, dependencies in `workers/requirements.txt`, and a CUDA-capable GPU (or `--backend dry-run` on CPU for testing).

---

## Technical Questions

### Which technologies are used?
- **Server & API**: Node.js 22, Express 5, TypeScript, built-in `node:sqlite`, Multer, Server-Sent Events (SSE), and Node `node:crypto` (Ed25519 & SHA-256).
- **Frontend & PWA**: React 19, TypeScript, Vite 8, and `vite-plugin-pwa` (Workbox offline caching).
- **Worker Client**: Python (`workers/lora_worker.py`) supporting Diffusers/PEFT and Safetensors export.

### Can I modify the source code?
Yes. The codebase is modular—split across server modules (`src/server/`), frontend UI (`frontend/src/`), remote worker script (`workers/`), and automated tests (`tests/`). You can customize UI themes, add worker training backends, or extend manifest schemas.

### Does it support APIs?
Yes. LoRA Commons exposes a full REST & SSE API (mounted at both `/` and `/api`), including:
- `GET /health` & `GET /info`
- `POST /datasets/upload`, `GET /datasets/:id/details`, `PUT /datasets/:id/captions`
- `POST /train`, `GET /jobs`, `GET /jobs/:id/events` (SSE)
- `POST /workers/register`, `/workers/poll`, `/workers/heartbeat`, `/workers/jobs/:id/complete`
- `GET /models`, `POST /models/inspect`, `POST /models/:id/sign`, `POST /models/:id/withdraw`
- `POST /composer/preview`
- `POST /api/rights/evaluate-composition`, `POST /api/rights/validate-manifest`, `POST /api/rights/create-composition-manifest`, `GET /api/rights/composition/:id`, `GET /api/rights/provenance/:id`
- `GET /federation/catalog.json`, `GET/POST /federation/nodes`, `POST /federation/models/:uid/mirror`

---

## Contribution Questions

### How can I contribute?
Fork the repository, create a feature branch, implement your changes with clean TypeScript/Python code, verify with `npm test`, `npm run lint`, and `npm run build`, and open a Pull Request. Full instructions are in [CONTRIBUTING.md](CONTRIBUTING.md).

### How can I report bugs?
Open a new issue on GitHub using [`.github/ISSUE_TEMPLATE/bug_report.md`](.github/ISSUE_TEMPLATE/bug_report.md) and include reproduction steps, expected vs. actual behavior, environment details, and any logs or screenshots.

---

## Support

If you need help or want to collaborate:
- Review the setup and architecture guide in [README.md](README.md)
- Open an issue on GitHub: https://github.com/Vedrathod21/lora-commons/issues
- Connect with the author: see [AUTHOR/ABOUT.md](AUTHOR/ABOUT.md)
