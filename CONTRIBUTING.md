# Contributing Guidelines

Thank you for your interest in contributing to **LoRA Commons · Cloud Dynasty Edition**!

## How to Contribute

1. Fork the repository.
2. Clone your fork:
   ```bash
   git clone https://github.com/<your-username>/lora-commons.git
   cd lora-commons
   ```
3. Create a new branch:
   ```bash
   git checkout -b feature/your-feature-name
   ```
4. Make your changes.
5. Test your changes:
   ```bash
   npm test
   npm run lint
   npm run build
   ```
6. Commit your changes with clear commit messages.
7. Open a Pull Request describing what changed and why.

## Code Guidelines

- Write clean and readable TypeScript (server modules under `src/server/` must use Node 22 erasable TypeScript syntax with explicit `.ts` relative imports).
- Follow existing coding conventions and preserve Cloud Dynasty UI design tokens in `frontend/src/index.css`.
- Keep security boundaries intact (magic-byte upload checks, path traversal confinement, bounded Safetensors parsing, SSRF validation on peer URLs, and Ed25519 manifest integrity).
- Add comments where necessary for non-obvious invariants or protocol rules.
- Update documentation (`README.md`, `FAQ.md`) when adding or changing user-facing features or API routes.
- Test before submitting changes.

## Reporting Issues

Use GitHub Issues (and the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md)) to report bugs or suggest features.

Thank you for helping improve this project!
