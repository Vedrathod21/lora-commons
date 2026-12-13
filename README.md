# 🚀 LoRA Commons · Cloud Dynasty Edition

## 📌 What is this project?

**LoRA Commons** is an open-source, federated, rights-aware Character and Style LoRA ecosystem. It helps creators, AI artists, and developers organize training datasets, run LoRA training via mock pipelines or paired remote GPU workers, verify `.safetensors` artifacts safely, declare transparent usage rights with Ed25519 signatures, and share adapters across independent federated nodes.

---

## 🎯 Problem Statement

Many users and developers face challenges such as:

- **Fragmented & opaque LoRA sharing**: Trained LoRA files are frequently redistributed without creator attribution, license terms, or provenance tracking.
- **Unsafe model downloads**: Opening untrusted `.safetensors` archives or unverified weights across nodes without SHA-256 or structural header verification introduces security and integrity risks.
- **No creator withdrawal control**: Once an adapter is shared, creators lack verifiable mechanisms to withdraw consent or halt distribution.
- **Mobile-unfriendly GPU workflows**: Training workflows typically force users onto desktop terminals instead of letting them curate datasets, captions, and jobs from any device.
- **Architecture mismatches**: Combining LoRAs across incompatible base models (such as SDXL, SD 1.5, and FLUX) often breaks inference pipelines without preflight checks.

---

## ✨ Features

- **Dataset Workbench & Intelligence**: Upload JPEG, PNG, WebP, or GIF images with magic-byte verification, inspect parsed image dimensions, detect SHA-256 duplicates, calculate a `0–100` Training Readiness Score, and edit bulk or per-image captions.
- **Pull-Based Remote GPU Worker Bridge**: Pair local PC or cloud GPU workstations via one-time hashed Bearer tokens (`workers/lora_worker.py`), lease queued jobs atomically, and stream real-time training logs and progress over Server-Sent Events (SSE).
- **Safetensors Header Inspector**: Inspect tensor counts, dtypes, metadata, and inferred architecture (`SDXL`, `SD1.5`, `FLUX`) using a bounded pure-JS parser without executing model weights.
- **Rights Manifest & Ed25519 Cryptographic Trust**: Automatically sign manifests with node Ed25519 keys, detect manifest tampering, and enforce creator consent withdrawal (`POST /models/:id/withdraw` returning `410 Gone`).
- **Cross-Node Federation & Verifiable Mirroring**: Expose a `/federation/catalog.json` feed, connect peer nodes behind SSRF protection (blocking loopback, private, and cloud metadata IPs), and mirror remote LoRAs with strict SHA-256 + Safetensors validation.
- **Rights-Aware Composition Engine (RACE v2.0)**: Evaluate technical vs. licensing compatibility independently across 6 operations (`local_composition`, `saving_recipe`, `weight_export`, `model_publishing`, `commercial_use`, `redistribution`), detect tampered hashes/signatures, require explicit obligation acknowledgements, and sign backward-compatible **Rights Manifest v2.0** artifacts with full parent provenance preservation.
- **LoRA Composer**: Select active models, adjust adapter strength weights, run RACE evaluations, copy A1111 prompt tokens, and export `.lc-recipe.json` ComfyUI recipes or Rights Manifest v2.0 files.
- **Installable Offline-Ready PWA**: Built with `vite-plugin-pwa`, Workbox runtime caching, custom PNG & Apple Touch icons, an in-app install button, and an offline connectivity indicator.

---

## 🛠️ Tech Stack

- **Backend**: Node.js 22 (`node:sqlite`, `node:crypto`), Express 5, TypeScript, Multer, Server-Sent Events (SSE)
- **Frontend**: React 19, Vite 8, TypeScript, CSS Design Tokens (Cloud Dynasty Obsidian/Gold theme), `vite-plugin-pwa` + Workbox
- **Remote GPU Worker (Optional)**: Python 3, `requests`, `safetensors`, `torch`, `diffusers`, `peft`, `accelerate` (`workers/lora_worker.py`)
- **Quality & Testing**: Node.js native test runner (`node --test`), `oxlint`

---

## 📥 Installation

### Prerequisites

- **Node.js** `22+` (uses built-in `node:sqlite` and native TypeScript stripping)
- **npm** `10+`
- *(Optional, for real GPU training)* **Python 3.10+** with CUDA GPU on a workstation or Colab instance

### Setup Steps

```bash
# 1. Clone the repository
git clone https://github.com/Vedrathod21/lora-commons.git
cd lora-commons

# 2. Install Node.js dependencies
npm install

# 3. Copy environment configuration (optional custom node key / port)
cp .env.example .env

# 4. Start the development server on http://localhost:3000
npm run dev
```

For production builds:

```bash
npm run build
npm start
```

---

## 🚀 How to Use

1. **Upload & Prepare a Dataset**: Open the **Train** tab, upload valid images, and open **Captions & Check** to inspect dimensions, duplicate warnings, and assign trigger-word captions.
2. **Train a LoRA**:
   - Choose **Mock Demo (Instant)** to test manifest generation and library workflows immediately, or
   - Choose **Remote GPU Worker (Queue)**, generate a one-time pairing token under **03 · Remote GPU Workers**, and run on your GPU machine:
     ```bash
     pip install -r workers/requirements.txt
     python workers/lora_worker.py --server http://localhost:3000 --token <YOUR_WORKER_TOKEN>
     ```
     *(Pass `--backend dry-run` to test worker execution on CPU-only machines.)*
3. **Inspect, Sign & Govern Models**: Visit **Library** to search models, upload any local `.safetensors` file for safe header inspection, verify Ed25519 signatures, or issue a creator withdrawal/takedown.
4. **Compose Multi-LoRA Recipes with RACE**: Use **Composer** to tune adapter strength sliders, choose a target operation, toggle Strict Trust mode, review per-adapter licensing & Ed25519/SHA-256 verification status, confirm required acknowledgements, and create a signed **Rights Manifest v2.0** (metadata & provenance recipe; full tensor weight merging requires an external Diffusers/ComfyUI GPU pipeline).
5. **Connect Peer Nodes**: Open **Federation** to inspect your node's Ed25519 Key ID, connect public peer nodes, sync remote catalogs, and mirror verified models locally.

### RACE Documentation

- [RACE Architecture](docs/RACE_ARCHITECTURE.md)
- [License Compatibility Rules](docs/LICENSE_COMPATIBILITY.md)
- [Rights Manifest v2.0 Schema](docs/RIGHTS_MANIFEST_V2.md)
- [RACE API Reference](docs/API_RACE.md)
- [SQLite Migrations](docs/MIGRATIONS.md)

---

## 🏗️ Project Architecture

The project follows a modular architecture:

- **Input Layer**:
  Web PWA React UI (`frontend/src/App.tsx`), PWA install & offline controls (`PWAControls.tsx`), Multer upload middleware with size limits, magic-byte image checks (`validators.ts`), caption forms, and SSRF-validated peer URL inputs.
- **Processing Layer**:
  Dataset intelligence & readiness scorer (`datasetIntel.ts`), bounded pure-JS Safetensors parser (`safetensors.ts`), canonical JSON & Ed25519 cryptographic signing/verification (`cryptoTrust.ts`), remote worker polling/heartbeat/SSE telemetry, and remote catalog fetching (`federation.ts`).
- **Logic Layer**:
  Express 5 API router (`src/server/app.ts`), `node:sqlite` relational storage & transactional RACE tables (`db.ts`), `LicenseNormalizer` & `LicenseCompatibilityEngine` (`src/server/race/`), live hash/signature drift invalidation, token-hashed worker authentication, consent withdrawal enforcement (`410 Gone`), and strict SHA-256 verification before mirroring.
- **Output Layer**:
  Signed Rights Manifests (v1.x & v2.0 `.json`), `.safetensors` weights, `/federation/catalog.json` discovery feeds, A1111 prompt snippets, ComfyUI `.lc-recipe.json` files, immutable provenance records, installable standalone PWA app, and live SSE training progress streams.

---

## 💡 Why use this project?

- **Privacy & Security by Default**: Prevents arbitrary code execution on `.safetensors` inspection, blocks SSRF against local/metadata IP ranges, hashes worker tokens with SHA-256, and verifies file integrity via SHA-256 + Ed25519.
- **Sovereign Federated Sharing**: Independent studios and creators can host their own nodes without relying on a centralized platform.
- **Clear Rights Governance**: Embeds licenses, permissions, warnings, and withdrawable status directly alongside every model artifact.
- **Runs Anywhere**: Full-stack TypeScript web node works out of the box with built-in SQLite, while heavy GPU training stays decoupled on remote workers.

---

## ❓ Frequently Asked Questions (FAQ)

### What is this project?
LoRA Commons is an open-source, federated platform for managing datasets, coordinating LoRA adapter training, attaching cryptographically signed rights manifests, checking LoRA compatibility, and sharing models across independent nodes.

### Is this project free?
Yes. LoRA Commons is open-source and free to self-host, inspect, and customize.

### How can I install it?
Install Node.js 22+, run `npm install`, and start the server with `npm run dev` (or `npm run build && npm start` for production). See [Installation](#-installation) for details.

### Can developers contribute?
Yes! Contributions for new features, bug fixes, worker backends, tests, and documentation are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

### Is it suitable for beginners?
Yes. Beginners can start with the built-in mock training mode, dataset readiness checker, and Safetensors inspector in a few commands without needing a local CUDA GPU, then progressively explore remote GPU workers and federation.

For more answers, see [FAQ.md](FAQ.md).

---

## 🤝 Contributing

Contributions are welcome and appreciated! Please review [CONTRIBUTING.md](CONTRIBUTING.md) and our codebase guidelines, and verify changes locally with:

```bash
npm test
npm run lint
npm run build
```

---

## 🐛 Issues and Feedback

Found a bug or have a feature suggestion? Please open an issue using the [Bug Report Template](.github/ISSUE_TEMPLATE/bug_report.md) on GitHub Issues with clear reproduction steps and environment details.

---

## 📄 License

This project is open-source. Model weights and datasets managed through LoRA Commons carry their creator-declared licenses inside each Rights Manifest (e.g., `CC-BY-4.0`, `CC0-1.0`, `OpenRAIL++-M`).

---

## ⭐ Support

If you find **LoRA Commons · Cloud Dynasty Edition** useful, consider starring the repository, sharing feedback, or connecting with the author ([AUTHOR/ABOUT.md](AUTHOR/ABOUT.md)).

### 🏷️ GitHub Topics / Relevant Keywords

`lora-commons` `lora` `stable-diffusion` `sdxl` `flux` `generative-ai` `federated-ai` `safetensors` `ed25519` `rights-manifest` `pwa` `express` `react` `typescript` `sqlite` `cloud-dynasty`
