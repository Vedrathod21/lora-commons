# Rights Manifest v2.0 Specification

## Backward Compatibility

- **Legacy v1.x Manifests** (e.g. `data/manifests/523c4ade.json`) omit `manifest_version` and `composition`, and may have `signature: null`. RACE continues to read, validate, and compose legacy manifests cleanly.
- **Rights Manifest v2.0** retains all top-level v1 fields (`name`, `version`, `type`, `base_model`, `creator`, `license`, `permissions`, `attribution_required`, `dataset_provenance`, `parent_models`, `signature`, `cloud_dynasty`) and adds structured composition & provenance blocks.

## v2.0 Schema Highlights

```json
{
  "manifest_version": "2.0",
  "schema_version": "2.0.0",
  "artifact_type": "composed_lora",
  "composition_id": "comp_...",
  "parent_models": ["adapter_a", "adapter_b"],
  "dataset_provenance": ["ds_test01"],
  "composition": {
    "parents": [
      {
        "adapter_id": "adapter_a",
        "name": "...",
        "creator": "...",
        "original_license_id": "MIT",
        "normalized_license_id": "MIT",
        "weight": 0.8,
        "file_hash": "sha256:...",
        "manifest_hash": "sha256:...",
        "signature_status": "valid",
        "evaluation_result": "ALLOW"
      }
    ],
    "compatibility_result": {
      "overall_decision": "ALLOW",
      "requested_operation": "commercial_use",
      "technical_compatible": true,
      "licensing_decision": "ALLOW",
      "conflicts": [],
      "warnings": [],
      "missing_information": []
    },
    "operations": {},
    "composition_parameters": {
      "weights": [],
      "merge_method": "weighted_recipe_metadata",
      "a1111_prompt": "..."
    },
    "evaluation_reference": {
      "evaluation_id": "eval_...",
      "engine_version": "race-2.0.0",
      "evaluated_at": "...",
      "input_fingerprint": "sha256:...",
      "strict_trust": false
    },
    "preserved_licenses": [],
    "preserved_attributions": [],
    "user_acknowledgements": []
  },
  "signature": {
    "algorithm": "Ed25519",
    "key_id": "sha256:...",
    "attestation_scope": "node-integrity-only (not legal copyright proof)"
  }
}
```
