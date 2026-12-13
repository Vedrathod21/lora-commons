# Rights-Aware Composition Engine (RACE) Architecture

## Overview

The **Rights-Aware Composition Engine (RACE)** extends LoRA Commons with deterministic licensing intelligence, cryptographic integrity checks, per-operation policy enforcement, and immutable provenance tracking whenever multiple LoRA adapters are combined.

## Design Principles

1. **Technical vs. Licensing Separation**: Architecture compatibility (base-model family matching and Safetensors header safety) is evaluated independently from licensing, consent, and trust compatibility.
2. **Never Silently Permissive**: Unknown, missing, or incomplete licenses always evaluate to `REVIEW_REQUIRED` (or `BLOCK` under Strict Trust mode), never `ALLOW`.
3. **Full License & Attribution Preservation**: Combining adapters never collapses distinct parent licenses into a single "strictest" license. All original creators, licenses, SHA-256 digests, and manifest hashes are preserved inside Rights Manifest v2.0.
4. **Honest Cryptographic Scope**: Ed25519 signatures verify manifest integrity and node/signer key control only; they do not establish legal copyright ownership or verify real-world identity.
5. **Server-Side Enforcement**: Policy decisions, live file hash checks, and mandatory user acknowledgements are enforced on the backend before persisting any composition manifest.

## Backend Module Layout (`src/server/race/`)

- `types.ts`: Domain models for normalized license profiles, tri-state permissions, verification reports, 6-operation evaluations, and Rights Manifest v2.0.
- `licenseEngine.ts`:
  - `LicenseParser`: Extracts custom `rights_policy` and `restrictions` metadata from manifests.
  - `LicenseNormalizer`: Normalizes SPDX identifiers, OpenRAIL variants, custom licenses, and unknown/incomplete licenses into tri-state permission profiles.
  - `LicenseCompatibilityEngine`: Evaluates technical compatibility, cross-adapter license rules, and each of the 6 operations independently.
  - `CompositionPolicyService`: Enforces backend policy and required user acknowledgements before manifest creation.
- `provenanceService.ts`:
  - `SignatureVerificationService`: Performs live on-disk SHA-256 verification, Safetensors header inspection, and Ed25519 manifest signature validation.
  - `ProvenanceService`: Builds immutable parent snapshots and aggregates dataset provenance.
  - `ManifestCompositionService`: Generates signed Rights Manifest v2.0 documents and validates both legacy v1.x and v2.0 manifests.
- `rightsService.ts`:
  - `RightsEvaluationService`: Orchestrates evaluations, invalidates stale active evaluations on parent drift/tampering, writes transactional SQLite bundles, and serves composition & provenance queries.

## Implementation Status

- **Production-Ready**: License parsing & normalization, 6-operation compatibility evaluation, live SHA-256 + Ed25519 parent verification, automatic drift invalidation, SQLite persistence & audit logging, Rights Manifest v2.0 creation & validation, and Composer UI workflow.
- **Metadata / Recipe Scope**: Actual GPU tensor weight merging (`ComfyUI` / `Diffusers`) remains decoupled as an external GPU inference/training concern; RACE produces verified composition recipes and signed manifests.
