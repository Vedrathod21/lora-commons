# RACE Backend API Reference

All endpoints are available under both `/api/rights/*` and `/rights/*`.

## `POST /api/rights/evaluate-composition`

Evaluates technical compatibility, live disk SHA-256 hashes, Ed25519 parent signatures, and all 6 licensing operations, and persists the active evaluation.

**Request**
```json
{
  "lora_ids": ["adapter_1", "adapter_2"],
  "weights": [0.8, 0.7],
  "requested_operation": "local_composition",
  "strict_trust": false
}
```

## `POST /api/rights/validate-manifest`

Validates a v1.x or v2.0 manifest JSON object, verifies its Ed25519 signature, and optionally checks the live disk SHA-256 hash when `model_id` is supplied.

**Request**
```json
{
  "manifest": { "...": "..." },
  "model_id": "523c4ade"
}
```

## `POST /api/rights/create-composition-manifest`

Re-verifies every parent adapter live on disk, enforces backend policy (`403` on blocked operations, `409` if parent artifacts drifted since evaluation, `400` if required acknowledgements are missing), writes the signed Rights Manifest v2.0 file, and commits SQLite records transactionally.

**Request**
```json
{
  "evaluation_id": "eval_...",
  "name": "My Blend",
  "creator": "Studio User",
  "acknowledgements": ["ack_preserve_attributions"]
}
```

## Read Endpoints

- `GET /api/rights/compositions` — List persisted v2.0 compositions.
- `GET /api/rights/composition/:id` — Retrieve stored composition metadata, parents, manifest, and provenance record.
- `GET /api/rights/composition/:id/manifest` — Download raw signed Rights Manifest v2.0 JSON.
- `GET /api/rights/provenance/:id` — Retrieve immutable provenance details for a composition or single adapter ID.
- `GET /api/rights/audit` — Retrieve recent RACE evaluation, invalidation, denial, and creation audit events.
