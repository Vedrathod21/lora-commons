# RACE Database Migrations (`node:sqlite`)

`initDatabase(dataDir)` in `src/server/db.ts` executes additive, idempotent `CREATE TABLE IF NOT EXISTS` statements alongside existing `datasets`, `jobs`, `models`, `workers`, `dataset_captions`, `federation_nodes`, and `federated_models` tables.

## New Tables

- `rights_evaluations`: Persists evaluation outcomes, `input_fingerprint`, `parent_hashes_json`, `status` (`active` or `invalidated`), and `invalidation_reason`.
- `compositions`: Stores generated composition metadata, `manifest_version` (`2.0`), `manifest_path`, `manifest_hash`, `acknowledgements_json`, and full `manifest_json`.
- `composition_parents`: Records every parent adapter snapshot (`adapter_id`, `original_license_id`, `normalized_license_id`, `weight`, `file_hash`, `manifest_hash`, `signature_status`, `evaluation_result`).
- `provenance_records`: Stores immutable lineage records (`parent_ids_json`, `dataset_ids_json`, `preserved_licenses_json`, `preserved_attributions_json`, `manifest_hash`, `signature_key_id`).
- `rights_audit_events`: Append-only audit trail for `composition_evaluated`, `composition_manifest_created`, `composition_creation_denied`, `evaluation_auto_invalidated`, and `evaluation_invalidated_on_drift`.

## Transactional Integrity

`CommonsStore.createCompositionBundleTransaction(...)` wraps inserts into `compositions`, `composition_parents`, `provenance_records`, and `rights_audit_events` inside `BEGIN IMMEDIATE` / `COMMIT` with automatic `ROLLBACK` and disk manifest cleanup on failure.
