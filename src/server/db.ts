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
}
