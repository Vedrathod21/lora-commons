# RACE License Compatibility Rules

## Decision Outcomes

RACE assigns one of four outcomes per adapter, per operation, and overall:

| Outcome | Meaning | Manifest Creation |
| --- | --- | --- |
| `ALLOW` | All integrity, trust, and licensing checks pass for the operation | Allowed (after any attribution acknowledgement) |
| `WARN` | Operation is permitted with explicit obligations or restrictions (e.g., Non-Commercial, ShareAlike, OpenRAIL, unsigned legacy manifest) | Allowed after explicit user acknowledgement |
| `REVIEW_REQUIRED` | Missing manifest, unknown license, or incomplete permission metadata requires human review | Allowed in standard mode after manual review acknowledgement; blocked under `strict_trust` |
| `BLOCK` | Prohibited by license (`NoDerivatives`, `prohibits_combination`, NC in `commercial_use`), missing/tampered file hash, invalid Ed25519 signature, or withdrawn status | Rejected by backend (`403 Forbidden` / `409 Conflict`) |

## Supported License Families

- **SPDX Permissive**: `CC0-1.0`, `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`
- **Creative Commons 4.0**: `CC-BY-4.0`, `CC-BY-SA-4.0`, `CC-BY-NC-4.0`, `CC-BY-ND-4.0`, `CC-BY-NC-SA-4.0`, `CC-BY-NC-ND-4.0`
- **Strong Copyleft**: `GPL-3.0-only`, `GPL-3.0-or-later`
- **Responsible AI Licenses**: `CreativeML OpenRAIL++-M`, `CreativeML OpenRAIL-M`, `OpenRAIL-M`
- **Custom / Non-SPDX**: `Non-Commercial`, `Proprietary` / `All Rights Reserved`, and custom creator-declared identifiers paired with structured `permissions` and `rights_policy` fields
- **Unknown / Incomplete**: Marked with `confidence: "low"` and tri-state `'unknown'` permissions

## Independent 6-Operation Matrix

1. `local_composition` — Personal/research local composition
2. `saving_recipe` — Saving composition recipe metadata
3. `weight_export` — Exporting merged Safetensors weights (blocks on architecture mismatch)
4. `model_publishing` — Publishing to a catalog or hub (blocks on `redistribution: false` or ShareAlike conflicts)
5. `commercial_use` — Commercial usage (blocks on any non-commercial parent license or `FLUX.1-dev` upstream commercial conflict)
6. `redistribution` — Redistributing derived weights or packages

## Key Compatibility Rules

- **Non-Commercial Propagation**: Mixing a commercial-permissive license (`MIT`, `CC-BY-4.0`) with a non-commercial license (`CC-BY-NC-4.0`, `Non-Commercial`) sets `commercial_use` to `BLOCK` and warns on local/non-commercial flows.
- **NoDerivatives / Combination Restrictions**: `CC-BY-ND-4.0`, `CC-BY-NC-ND-4.0`, or `rights_policy.prohibits_combination: true` sets derivative composition operations to `BLOCK`.
- **ShareAlike Conflicts**: Mixing `CC-BY-SA-4.0` or `GPL-3.0-*` with non-commercial or non-redistributable adapters blocks `redistribution` and `model_publishing`.
- **Tampering & Trust**: Live disk SHA-256 mismatches or invalid Ed25519 signatures always return `BLOCK`.
