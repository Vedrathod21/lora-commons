import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface StoredDataset {
  id: string;
  name: string;
  files: string[];
  count: number;
  total_bytes: number;
  created_at: string;
}

export interface StoredJob {
  job_id: string;
  status: string;
  mode: string;
  worker_id: string | null;
  config_json: string;
  progress: number;
  message: string;
  logs_json: string;
  model_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoredModel {
  id: string;
  name: string;
  type: string;
  base_model: string;
  creator: string;
  license: string;
  commercial_use: number;
  status: string;
  signature_valid: number;
  source_node: string;
  file_path: string;
  manifest_path: string;
  file_hash: string;
  size_bytes: number;
  safetensors_json: string;
  created_at: string;
}

export interface StoredWorker {
  worker_id: string;
  name: string;
  token_hash: string;
  hardware_json: string;
  status: string;
  last_seen_at: string;
  created_at: string;
}

export interface StoredFederationNode {
  node_id: string;
  name: string;
  url: string;
  trust_level: string;
  status: string;
  public_key: string;
  model_count: number;
  last_sync_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface StoredFederatedModel {
  uid: string;
  node_id: string;
  remote_model_id: string;
  name: string;
  type: string;
  base_model: string;
  creator: string;
  license: string;
  commercial_use: number;
  file_hash: string;
  size_bytes: number;
  signature_valid: number;
  download_url: string;
  manifest_url: string;
  manifest_json: string;
  synced_at: string;
}

export interface StoredRightsEvaluation {
  evaluation_id: string;
  input_fingerprint: string;
  requested_operation: string;
  strict_trust: number;
  overall_decision: string;
  technical_compatible: number;
  licensing_decision: string;
  can_create_composition: number;
  status: string;
  invalidation_reason: string | null;
  parent_hashes_json: string;
  result_json: string;
  created_at: string;
  invalidated_at: string | null;
}

export interface StoredComposition {
  composition_id: string;
  evaluation_id: string;
  name: string;
  creator: string;
  base_model: string;
  requested_operation: string;
  overall_decision: string;
  manifest_version: string;
  manifest_path: string;
  manifest_hash: string;
  a1111_prompt: string;
  acknowledgements_json: string;
  manifest_json: string;
  created_at: string;
}

export interface StoredCompositionParent {
  composition_id: string;
  parent_index: number;
  adapter_id: string;
  adapter_name: string;
  creator: string;
  original_license_id: string;
  normalized_license_id: string;
  weight: number;
  file_hash: string;
  manifest_hash: string | null;
  signature_status: string;
  evaluation_result: string;
}

export interface StoredProvenanceRecord {
  record_id: string;
  artifact_id: string;
  artifact_type: string;
  parent_ids_json: string;
  dataset_ids_json: string;
  preserved_licenses_json: string;
  preserved_attributions_json: string;
  manifest_hash: string;
  signature_key_id: string | null;
  created_at: string;
}

export interface StoredRightsAuditEvent {
  event_id: string;
  event_type: string;
  evaluation_id: string | null;
  composition_id: string | null;
  decision: string | null;
  actor: string;
  details_json: string;
  created_at: string;
}

export function initDatabase(dataDir: string): DatabaseSync {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'lora_commons.db');
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      files_json TEXT NOT NULL,
      count INTEGER NOT NULL,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      job_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'mock',
      worker_id TEXT,
      config_json TEXT NOT NULL,
      progress REAL NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '',
      logs_json TEXT NOT NULL DEFAULT '[]',
      model_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS models (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_model TEXT NOT NULL,
      creator TEXT NOT NULL,
      license TEXT NOT NULL DEFAULT 'CC-BY-4.0',
      commercial_use INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      signature_valid INTEGER NOT NULL DEFAULT 0,
      source_node TEXT NOT NULL DEFAULT 'local',
      file_path TEXT NOT NULL,
      manifest_path TEXT NOT NULL,
      file_hash TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      safetensors_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workers (
      worker_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      hardware_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'registered',
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dataset_captions (
      dataset_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (dataset_id, filename)
    );
    CREATE TABLE IF NOT EXISTS federation_nodes (
      node_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL UNIQUE,
      trust_level TEXT NOT NULL DEFAULT 'community',
      status TEXT NOT NULL DEFAULT 'pending',
      public_key TEXT NOT NULL DEFAULT '',
      model_count INTEGER NOT NULL DEFAULT 0,
      last_sync_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS federated_models (
      uid TEXT PRIMARY KEY,
      node_id TEXT NOT NULL,
      remote_model_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_model TEXT NOT NULL,
      creator TEXT NOT NULL,
      license TEXT NOT NULL,
      commercial_use INTEGER NOT NULL DEFAULT 0,
      file_hash TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      signature_valid INTEGER NOT NULL DEFAULT 0,
      download_url TEXT NOT NULL,
      manifest_url TEXT NOT NULL,
      manifest_json TEXT NOT NULL DEFAULT '{}',
      synced_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rights_evaluations (
      evaluation_id TEXT PRIMARY KEY,
      input_fingerprint TEXT NOT NULL,
      requested_operation TEXT NOT NULL,
      strict_trust INTEGER NOT NULL DEFAULT 0,
      overall_decision TEXT NOT NULL,
      technical_compatible INTEGER NOT NULL,
      licensing_decision TEXT NOT NULL,
      can_create_composition INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      invalidation_reason TEXT,
      parent_hashes_json TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      invalidated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rights_evaluations_fingerprint ON rights_evaluations(input_fingerprint);
    CREATE TABLE IF NOT EXISTS compositions (
      composition_id TEXT PRIMARY KEY,
      evaluation_id TEXT NOT NULL,
      name TEXT NOT NULL,
      creator TEXT NOT NULL,
      base_model TEXT NOT NULL,
      requested_operation TEXT NOT NULL,
      overall_decision TEXT NOT NULL,
      manifest_version TEXT NOT NULL DEFAULT '2.0',
      manifest_path TEXT NOT NULL,
      manifest_hash TEXT NOT NULL,
      a1111_prompt TEXT NOT NULL,
      acknowledgements_json TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS composition_parents (
      composition_id TEXT NOT NULL,
      parent_index INTEGER NOT NULL,
      adapter_id TEXT NOT NULL,
      adapter_name TEXT NOT NULL,
      creator TEXT NOT NULL,
      original_license_id TEXT NOT NULL,
      normalized_license_id TEXT NOT NULL,
      weight REAL NOT NULL,
      file_hash TEXT NOT NULL,
      manifest_hash TEXT,
      signature_status TEXT NOT NULL,
      evaluation_result TEXT NOT NULL,
      PRIMARY KEY (composition_id, parent_index)
    );
    CREATE INDEX IF NOT EXISTS idx_composition_parents_adapter ON composition_parents(adapter_id);
    CREATE TABLE IF NOT EXISTS provenance_records (
      record_id TEXT PRIMARY KEY,
      artifact_id TEXT NOT NULL,
      artifact_type TEXT NOT NULL,
      parent_ids_json TEXT NOT NULL,
      dataset_ids_json TEXT NOT NULL,
      preserved_licenses_json TEXT NOT NULL,
      preserved_attributions_json TEXT NOT NULL,
      manifest_hash TEXT NOT NULL,
      signature_key_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_provenance_artifact ON provenance_records(artifact_id);
    CREATE TABLE IF NOT EXISTS rights_audit_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      evaluation_id TEXT,
      composition_id TEXT,
      decision TEXT,
      actor TEXT NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Backward-compatible schema migrations
  const jobCols = db.prepare('PRAGMA table_info(jobs)').all() as Array<{ name: string }>;
  const jobColSet = new Set(jobCols.map((c) => c.name));
  if (!jobColSet.has('worker_id')) {
    db.exec('ALTER TABLE jobs ADD COLUMN worker_id TEXT');
  }
  if (!jobColSet.has('logs_json')) {
    db.exec("ALTER TABLE jobs ADD COLUMN logs_json TEXT NOT NULL DEFAULT '[]'");
  }

  const modelCols = db.prepare('PRAGMA table_info(models)').all() as Array<{ name: string }>;
  const modelColSet = new Set(modelCols.map((c) => c.name));
  if (!modelColSet.has('status')) {
    db.exec("ALTER TABLE models ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }
  if (!modelColSet.has('signature_valid')) {
    db.exec('ALTER TABLE models ADD COLUMN signature_valid INTEGER NOT NULL DEFAULT 0');
  }
  if (!modelColSet.has('source_node')) {
    db.exec("ALTER TABLE models ADD COLUMN source_node TEXT NOT NULL DEFAULT 'local'");
  }

  return db;
}

export class CommonsStore {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  upsertDataset(ds: StoredDataset): void {
    this.db
      .prepare(
        `INSERT INTO datasets (id, name, files_json, count, total_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           files_json = excluded.files_json,
           count = excluded.count,
           total_bytes = excluded.total_bytes`
      )
      .run(ds.id, ds.name, JSON.stringify(ds.files), ds.count, ds.total_bytes, ds.created_at);
  }

  listDatasets(): StoredDataset[] {
    const rows = this.db
      .prepare('SELECT id, name, files_json, count, total_bytes, created_at FROM datasets ORDER BY created_at DESC')
      .all() as Array<{
      id: string;
      name: string;
      files_json: string;
      count: number;
      total_bytes: number;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      files: JSON.parse(r.files_json) as string[],
      count: r.count,
      total_bytes: r.total_bytes,
      created_at: r.created_at,
    }));
  }

  getDataset(id: string): StoredDataset | null {
    const row = this.db
      .prepare('SELECT id, name, files_json, count, total_bytes, created_at FROM datasets WHERE id = ?')
      .get(id) as
      | {
          id: string;
          name: string;
          files_json: string;
          count: number;
          total_bytes: number;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      files: JSON.parse(row.files_json) as string[],
      count: row.count,
      total_bytes: row.total_bytes,
      created_at: row.created_at,
    };
  }

  deleteDataset(id: string): boolean {
    this.db.prepare('DELETE FROM dataset_captions WHERE dataset_id = ?').run(id);
    const res = this.db.prepare('DELETE FROM datasets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  upsertDatasetCaption(datasetId: string, filename: string, caption: string): void {
    this.db
      .prepare(
        `INSERT INTO dataset_captions (dataset_id, filename, caption, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(dataset_id, filename) DO UPDATE SET
           caption = excluded.caption,
           updated_at = excluded.updated_at`
      )
      .run(datasetId, filename, caption, new Date().toISOString());
  }

  getDatasetCaptions(datasetId: string): Record<string, string> {
    const rows = this.db
      .prepare('SELECT filename, caption FROM dataset_captions WHERE dataset_id = ?')
      .all(datasetId) as Array<{ filename: string; caption: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) {
      map[r.filename] = r.caption;
    }
    return map;
  }

  upsertJob(job: StoredJob): void {
    this.db
      .prepare(
        `INSERT INTO jobs (job_id, status, mode, worker_id, config_json, progress, message, logs_json, model_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(job_id) DO UPDATE SET
           status = excluded.status,
           mode = excluded.mode,
           worker_id = excluded.worker_id,
           config_json = excluded.config_json,
           progress = excluded.progress,
           message = excluded.message,
           logs_json = excluded.logs_json,
           model_id = excluded.model_id,
           updated_at = excluded.updated_at`
      )
      .run(
        job.job_id,
        job.status,
        job.mode,
        job.worker_id,
        job.config_json,
        job.progress,
        job.message,
        job.logs_json,
        job.model_id,
        job.created_at,
        job.updated_at
      );
  }

  getJob(jobId: string): StoredJob | null {
    const row = this.db
      .prepare(
        `SELECT job_id, status, mode, worker_id, config_json, progress, message, logs_json, model_id, created_at, updated_at
         FROM jobs WHERE job_id = ?`
      )
      .get(jobId) as StoredJob | undefined;
    return row ?? null;
  }

  listJobs(limit = 25): StoredJob[] {
    return this.db
      .prepare(
        `SELECT job_id, status, mode, worker_id, config_json, progress, message, logs_json, model_id, created_at, updated_at
         FROM jobs ORDER BY created_at DESC LIMIT ?`
      )
      .all(limit) as unknown as StoredJob[];
  }

  leaseNextWorkerJob(workerId: string): StoredJob | null {
    const candidate = this.db
      .prepare(
        `SELECT job_id FROM jobs
         WHERE mode = 'worker' AND status = 'queued'
         ORDER BY created_at ASC LIMIT 1`
      )
      .get() as { job_id: string } | undefined;
    if (!candidate) return null;

    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'running', worker_id = ?, progress = 0.05, message = ?, updated_at = ?
         WHERE job_id = ? AND status = 'queued'`
      )
      .run(workerId, `Leased by worker ${workerId}`, now, candidate.job_id);
    if (Number(res.changes) === 0) return null;
    return this.getJob(candidate.job_id);
  }

  upsertModel(model: StoredModel): void {
    this.db
      .prepare(
        `INSERT INTO models (
          id, name, type, base_model, creator, license, commercial_use,
          status, signature_valid, source_node,
          file_path, manifest_path, file_hash, size_bytes, safetensors_json, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          type = excluded.type,
          base_model = excluded.base_model,
          creator = excluded.creator,
          license = excluded.license,
          commercial_use = excluded.commercial_use,
          status = excluded.status,
          signature_valid = excluded.signature_valid,
          source_node = excluded.source_node,
          file_path = excluded.file_path,
          manifest_path = excluded.manifest_path,
          file_hash = excluded.file_hash,
          size_bytes = excluded.size_bytes,
          safetensors_json = excluded.safetensors_json`
      )
      .run(
        model.id,
        model.name,
        model.type,
        model.base_model,
        model.creator,
        model.license,
        model.commercial_use,
        model.status,
        model.signature_valid,
        model.source_node,
        model.file_path,
        model.manifest_path,
        model.file_hash,
        model.size_bytes,
        model.safetensors_json,
        model.created_at
      );
  }

  listModels(): StoredModel[] {
    return this.db
      .prepare(
        `SELECT id, name, type, base_model, creator, license, commercial_use,
                status, signature_valid, source_node,
                file_path, manifest_path, file_hash, size_bytes, safetensors_json, created_at
         FROM models ORDER BY created_at DESC`
      )
      .all() as unknown as StoredModel[];
  }

  getModel(id: string): StoredModel | null {
    const row = this.db
      .prepare(
        `SELECT id, name, type, base_model, creator, license, commercial_use,
                status, signature_valid, source_node,
                file_path, manifest_path, file_hash, size_bytes, safetensors_json, created_at
         FROM models WHERE id = ?`
      )
      .get(id) as StoredModel | undefined;
    return row ?? null;
  }

  countModels(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS cnt FROM models WHERE status != 'withdrawn'").get() as {
      cnt: number;
    };
    return row.cnt;
  }

  registerWorker(worker: StoredWorker): void {
    this.db
      .prepare(
        `INSERT INTO workers (worker_id, name, token_hash, hardware_json, status, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        worker.worker_id,
        worker.name,
        worker.token_hash,
        worker.hardware_json,
        worker.status,
        worker.last_seen_at,
        worker.created_at
      );
  }

  findWorkerByTokenHash(tokenHash: string): StoredWorker | null {
    const row = this.db
      .prepare(
        `SELECT worker_id, name, token_hash, hardware_json, status, last_seen_at, created_at
         FROM workers WHERE token_hash = ?`
      )
      .get(tokenHash) as StoredWorker | undefined;
    return row ?? null;
  }

  touchWorker(workerId: string, hardwareJson?: string): void {
    const now = new Date().toISOString();
    if (hardwareJson) {
      this.db
        .prepare("UPDATE workers SET status = 'online', hardware_json = ?, last_seen_at = ? WHERE worker_id = ?")
        .run(hardwareJson, now, workerId);
    } else {
      this.db
        .prepare("UPDATE workers SET status = 'online', last_seen_at = ? WHERE worker_id = ?")
        .run(now, workerId);
    }
  }

  listWorkers(): StoredWorker[] {
    return this.db
      .prepare(
        `SELECT worker_id, name, token_hash, hardware_json, status, last_seen_at, created_at
         FROM workers ORDER BY created_at DESC`
      )
      .all() as unknown as StoredWorker[];
  }

  deleteWorker(workerId: string): boolean {
    const res = this.db.prepare('DELETE FROM workers WHERE worker_id = ?').run(workerId);
    return Number(res.changes) > 0;
  }

  upsertFederationNode(node: StoredFederationNode): void {
    this.db
      .prepare(
        `INSERT INTO federation_nodes (
          node_id, name, url, trust_level, status, public_key, model_count, last_sync_at, last_error, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(url) DO UPDATE SET
          name = excluded.name,
          trust_level = excluded.trust_level,
          status = excluded.status,
          public_key = excluded.public_key,
          model_count = excluded.model_count,
          last_sync_at = excluded.last_sync_at,
          last_error = excluded.last_error`
      )
      .run(
        node.node_id,
        node.name,
        node.url,
        node.trust_level,
        node.status,
        node.public_key,
        node.model_count,
        node.last_sync_at,
        node.last_error,
        node.created_at
      );
  }

  listFederationNodes(): StoredFederationNode[] {
    return this.db
      .prepare(
        `SELECT node_id, name, url, trust_level, status, public_key, model_count, last_sync_at, last_error, created_at
         FROM federation_nodes ORDER BY created_at DESC`
      )
      .all() as unknown as StoredFederationNode[];
  }

  getFederationNode(nodeId: string): StoredFederationNode | null {
    const row = this.db
      .prepare(
        `SELECT node_id, name, url, trust_level, status, public_key, model_count, last_sync_at, last_error, created_at
         FROM federation_nodes WHERE node_id = ?`
      )
      .get(nodeId) as StoredFederationNode | undefined;
    return row ?? null;
  }

  deleteFederationNode(nodeId: string): boolean {
    this.db.prepare('DELETE FROM federated_models WHERE node_id = ?').run(nodeId);
    const res = this.db.prepare('DELETE FROM federation_nodes WHERE node_id = ?').run(nodeId);
    return Number(res.changes) > 0;
  }

  replaceNodeFederatedModels(nodeId: string, models: StoredFederatedModel[]): void {
    this.db.prepare('DELETE FROM federated_models WHERE node_id = ?').run(nodeId);
    const stmt = this.db.prepare(
      `INSERT INTO federated_models (
        uid, node_id, remote_model_id, name, type, base_model, creator, license,
        commercial_use, file_hash, size_bytes, signature_valid, download_url, manifest_url, manifest_json, synced_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const m of models) {
      stmt.run(
        m.uid,
        m.node_id,
        m.remote_model_id,
        m.name,
        m.type,
        m.base_model,
        m.creator,
        m.license,
        m.commercial_use,
        m.file_hash,
        m.size_bytes,
        m.signature_valid,
        m.download_url,
        m.manifest_url,
        m.manifest_json,
        m.synced_at
      );
    }
  }

  listFederatedModels(): StoredFederatedModel[] {
    return this.db
      .prepare(
        `SELECT uid, node_id, remote_model_id, name, type, base_model, creator, license,
                commercial_use, file_hash, size_bytes, signature_valid, download_url, manifest_url, manifest_json, synced_at
         FROM federated_models ORDER BY synced_at DESC`
      )
      .all() as unknown as StoredFederatedModel[];
  }

  getFederatedModel(uid: string): StoredFederatedModel | null {
    const row = this.db
      .prepare(
        `SELECT uid, node_id, remote_model_id, name, type, base_model, creator, license,
                commercial_use, file_hash, size_bytes, signature_valid, download_url, manifest_url, manifest_json, synced_at
         FROM federated_models WHERE uid = ?`
      )
      .get(uid) as StoredFederatedModel | undefined;
    return row ?? null;
  }

  // -------------------------------------------------------------------------
  // Rights-Aware Composition Engine (RACE) Persistence & Audit History
  // -------------------------------------------------------------------------
  insertRightsEvaluation(ev: StoredRightsEvaluation): void {
    this.db
      .prepare(
        `INSERT INTO rights_evaluations (
          evaluation_id, input_fingerprint, requested_operation, strict_trust,
          overall_decision, technical_compatible, licensing_decision, can_create_composition,
          status, invalidation_reason, parent_hashes_json, result_json, created_at, invalidated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ev.evaluation_id,
        ev.input_fingerprint,
        ev.requested_operation,
        ev.strict_trust,
        ev.overall_decision,
        ev.technical_compatible,
        ev.licensing_decision,
        ev.can_create_composition,
        ev.status,
        ev.invalidation_reason,
        ev.parent_hashes_json,
        ev.result_json,
        ev.created_at,
        ev.invalidated_at
      );
  }

  getRightsEvaluation(evaluationId: string): StoredRightsEvaluation | null {
    const row = this.db
      .prepare(
        `SELECT evaluation_id, input_fingerprint, requested_operation, strict_trust,
                overall_decision, technical_compatible, licensing_decision, can_create_composition,
                status, invalidation_reason, parent_hashes_json, result_json, created_at, invalidated_at
         FROM rights_evaluations WHERE evaluation_id = ?`
      )
      .get(evaluationId) as StoredRightsEvaluation | undefined;
    return row ?? null;
  }

  invalidateRightsEvaluation(evaluationId: string, reason: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE rights_evaluations
         SET status = 'invalidated', invalidation_reason = ?, invalidated_at = ?
         WHERE evaluation_id = ? AND status = 'active'`
      )
      .run(reason, now, evaluationId);
  }

  invalidateActiveEvaluationsForAdapter(adapterId: string, reason: string): number {
    const rows = this.db
      .prepare(
        `SELECT evaluation_id, parent_hashes_json
         FROM rights_evaluations WHERE status = 'active'`
      )
      .all() as Array<{ evaluation_id: string; parent_hashes_json: string }>;
    const now = new Date().toISOString();
    let count = 0;
    const stmt = this.db.prepare(
      `UPDATE rights_evaluations
       SET status = 'invalidated', invalidation_reason = ?, invalidated_at = ?
       WHERE evaluation_id = ?`
    );
    for (const r of rows) {
      try {
        const map = JSON.parse(r.parent_hashes_json) as Record<string, unknown>;
        if (Object.prototype.hasOwnProperty.call(map, adapterId)) {
          stmt.run(reason, now, r.evaluation_id);
          count++;
        }
      } catch {
        // ignore malformed json
      }
    }
    return count;
  }

  createCompositionBundleTransaction(params: {
    composition: StoredComposition;
    parents: StoredCompositionParent[];
    provenance: StoredProvenanceRecord;
    auditEvent: StoredRightsAuditEvent;
  }): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO compositions (
            composition_id, evaluation_id, name, creator, base_model, requested_operation,
            overall_decision, manifest_version, manifest_path, manifest_hash,
            a1111_prompt, acknowledgements_json, manifest_json, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.composition.composition_id,
          params.composition.evaluation_id,
          params.composition.name,
          params.composition.creator,
          params.composition.base_model,
          params.composition.requested_operation,
          params.composition.overall_decision,
          params.composition.manifest_version,
          params.composition.manifest_path,
          params.composition.manifest_hash,
          params.composition.a1111_prompt,
          params.composition.acknowledgements_json,
          params.composition.manifest_json,
          params.composition.created_at
        );

      const parentStmt = this.db.prepare(
        `INSERT INTO composition_parents (
          composition_id, parent_index, adapter_id, adapter_name, creator,
          original_license_id, normalized_license_id, weight, file_hash,
          manifest_hash, signature_status, evaluation_result
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const p of params.parents) {
        parentStmt.run(
          p.composition_id,
          p.parent_index,
          p.adapter_id,
          p.adapter_name,
          p.creator,
          p.original_license_id,
          p.normalized_license_id,
          p.weight,
          p.file_hash,
          p.manifest_hash,
          p.signature_status,
          p.evaluation_result
        );
      }

      this.db
        .prepare(
          `INSERT INTO provenance_records (
            record_id, artifact_id, artifact_type, parent_ids_json, dataset_ids_json,
            preserved_licenses_json, preserved_attributions_json, manifest_hash,
            signature_key_id, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.provenance.record_id,
          params.provenance.artifact_id,
          params.provenance.artifact_type,
          params.provenance.parent_ids_json,
          params.provenance.dataset_ids_json,
          params.provenance.preserved_licenses_json,
          params.provenance.preserved_attributions_json,
          params.provenance.manifest_hash,
          params.provenance.signature_key_id,
          params.provenance.created_at
        );

      this.db
        .prepare(
          `INSERT INTO rights_audit_events (
            event_id, event_type, evaluation_id, composition_id, decision, actor, details_json, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.auditEvent.event_id,
          params.auditEvent.event_type,
          params.auditEvent.evaluation_id,
          params.auditEvent.composition_id,
          params.auditEvent.decision,
          params.auditEvent.actor,
          params.auditEvent.details_json,
          params.auditEvent.created_at
        );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getComposition(compositionId: string): StoredComposition | null {
    const row = this.db
      .prepare(
        `SELECT composition_id, evaluation_id, name, creator, base_model, requested_operation,
                overall_decision, manifest_version, manifest_path, manifest_hash,
                a1111_prompt, acknowledgements_json, manifest_json, created_at
         FROM compositions WHERE composition_id = ?`
      )
      .get(compositionId) as StoredComposition | undefined;
    return row ?? null;
  }

  listCompositions(limit = 30): StoredComposition[] {
    return this.db
      .prepare(
        `SELECT composition_id, evaluation_id, name, creator, base_model, requested_operation,
                overall_decision, manifest_version, manifest_path, manifest_hash,
                a1111_prompt, acknowledgements_json, manifest_json, created_at
         FROM compositions ORDER BY created_at DESC LIMIT ?`
      )
      .all(limit) as unknown as StoredComposition[];
  }

  listCompositionParents(compositionId: string): StoredCompositionParent[] {
    return this.db
      .prepare(
        `SELECT composition_id, parent_index, adapter_id, adapter_name, creator,
                original_license_id, normalized_license_id, weight, file_hash,
                manifest_hash, signature_status, evaluation_result
         FROM composition_parents WHERE composition_id = ? ORDER BY parent_index ASC`
      )
      .all(compositionId) as unknown as StoredCompositionParent[];
  }

  getProvenanceByArtifact(artifactId: string): StoredProvenanceRecord | null {
    const row = this.db
      .prepare(
        `SELECT record_id, artifact_id, artifact_type, parent_ids_json, dataset_ids_json,
                preserved_licenses_json, preserved_attributions_json, manifest_hash,
                signature_key_id, created_at
         FROM provenance_records WHERE artifact_id = ? ORDER BY created_at DESC LIMIT 1`
      )
      .get(artifactId) as StoredProvenanceRecord | undefined;
    return row ?? null;
  }

  appendRightsAuditEvent(event: StoredRightsAuditEvent): void {
    this.db
      .prepare(
        `INSERT INTO rights_audit_events (
          event_id, event_type, evaluation_id, composition_id, decision, actor, details_json, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.event_id,
        event.event_type,
        event.evaluation_id,
        event.composition_id,
        event.decision,
        event.actor,
        event.details_json,
        event.created_at
      );
  }

  listRightsAuditEvents(limit = 50): StoredRightsAuditEvent[] {
    return this.db
      .prepare(
        `SELECT event_id, event_type, evaluation_id, composition_id, decision, actor, details_json, created_at
         FROM rights_audit_events ORDER BY created_at DESC LIMIT ?`
      )
      .all(limit) as unknown as StoredRightsAuditEvent[];
  }
}
