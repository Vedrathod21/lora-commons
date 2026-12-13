import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { analyzeDataset } from './datasetIntel.ts';
import {
  loadOrCreateNodeKeyPair,
  signManifest,
  verifyManifestSignature,
} from './cryptoTrust.ts';
import type { ManifestSignature } from './cryptoTrust.ts';
import { CommonsStore, initDatabase } from './db.ts';
import type {
  StoredFederationNode,
  StoredFederatedModel,
  StoredJob,
  StoredModel,
  StoredWorker,
} from './db.ts';
import { validateSafePeerUrl } from './federation.ts';
import { inspectSafetensorsFile } from './safetensors.ts';
import type { SafetensorsInspection } from './safetensors.ts';
import {
  checkBaseModelLicenseWarnings,
  detectImageMagicBytes,
  isValidShortId,
  normalizeBaseModelFamily,
  resolveInsideDir,
  sanitizeFilename,
} from './validators.ts';
import { RightsEvaluationService, RightsServiceError } from './race/rightsService.ts';

export interface RightsPermissions {
  personal_use: boolean;
  commercial_use: boolean;
  redistribution: boolean;
  derivatives: boolean;
}

export interface RightsManifest {
  schema_version?: string;
  name: string;
  version: string;
  type: string;
  base_model: string;
  format: string;
  creator: string;
  license: string;
  permissions: RightsPermissions;
  attribution_required: boolean;
  trigger_word?: string;
  license_warnings?: string[];
  dataset_provenance: string[];
  parent_models: string[];
  file_hash: string | null;
  signature: ManifestSignature | string | null;
  status?: 'active' | 'withdrawn';
  withdrawn_reason?: string;
  withdrawn_at?: string;
  source_node?: string;
  created_at: string;
  cloud_dynasty: {
    brand: string;
    project: string;
    edition: string;
  };
}

export interface TrainingConfig {
  name: string;
  base_model: string;
  rank: number;
  alpha: number;
  learning_rate: number;
  steps: number;
  batch_size: number;
  resolution: number;
  dataset_id: string;
  type: string;
  trigger_word?: string;
  rights?: {
    creator: string;
    license: string;
    permissions: RightsPermissions;
    attribution_required: boolean;
    license_warnings: string[];
  };
}

export interface AppContext {
  app: express.Express;
  store: CommonsStore;
  nodeKeyId: string;
  dirs: {
    dataDir: string;
    datasetsDir: string;
    modelsDir: string;
    manifestsDir: string;
  };
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const content = fs.readFileSync(filePath);
  hash.update(content);
  return `sha256:${hash.digest('hex')}`;
}

function sha256Text(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex');
}

function createDummySafetensors(
  filePath: string,
  name: string,
  metaExtras: Record<string, string>
): void {
  const header = {
    __metadata__: {
      format: 'pt',
      name,
      cloud_dynasty: 'LoRA Commons MVP (Placeholder)',
      ...metaExtras,
    },
  };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf-8');
  const lengthPrefix = Buffer.alloc(8);
  lengthPrefix.writeBigUInt64LE(BigInt(headerBytes.length), 0);
  const placeholder = Buffer.alloc(64, 0);
  fs.writeFileSync(filePath, Buffer.concat([lengthPrefix, headerBytes, placeholder]));
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? Math.round(val) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampFloat(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({ detail: 'Rate limit exceeded. Please wait before retrying.' });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

function serializeModel(row: StoredModel) {
  let safetensorsInfo: SafetensorsInspection | null = null;
  try {
    safetensorsInfo = JSON.parse(row.safetensors_json) as SafetensorsInspection;
  } catch {
    safetensorsInfo = null;
  }
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    base_model: row.base_model,
    creator: row.creator,
    license: row.license,
    commercial_use: Boolean(row.commercial_use),
    status: row.status || 'active',
    signature_valid: Boolean(row.signature_valid),
    source_node: row.source_node || 'local',
    file_path: row.file_path,
    manifest_path: row.manifest_path,
    file_hash: row.file_hash,
    size_bytes: row.size_bytes,
    created_at: row.created_at,
    safetensors_info: safetensorsInfo,
  };
}

async function readResponseBytesWithLimit(res: globalThis.Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = res.headers.get('content-length');
  if (contentLengthHeader) {
    const expected = Number(contentLengthHeader);
    if (Number.isFinite(expected) && expected > maxBytes) {
      throw new Error(`Remote payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`);
    }
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Remote payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`);
    }
    return Buffer.from(ab);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Remote payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`);
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks, total);
}

function serializeJob(j: StoredJob) {
  let logs: string[] = [];
  try {
    logs = JSON.parse(j.logs_json) as string[];
  } catch {
    logs = [];
  }
  const config = JSON.parse(j.config_json) as TrainingConfig;
  return {
    job_id: j.job_id,
    status: j.status,
    mode: j.mode,
    worker_id: j.worker_id,
    config,
    progress: j.progress,
    message: j.message,
    logs,
    model_id: j.model_id,
    license_warnings: config.rights?.license_warnings ?? [],
    created_at: j.created_at,
    updated_at: j.updated_at,
  };
}

export function createApp(options?: {
  dataDir?: string;
  nodeName?: string;
  federationFetch?: typeof fetch;
  validatePeerUrl?: (rawUrl: string) => Promise<URL>;
}): AppContext {
  const dataDir = path.resolve(options?.dataDir ?? path.join(process.cwd(), 'data'));
  const nodeName = options?.nodeName?.trim() || 'Local Cloud Dynasty Node';
  const peerFetch = options?.federationFetch ?? fetch;
  const verifyPeerUrl = options?.validatePeerUrl ?? validateSafePeerUrl;
  const datasetsDir = path.join(dataDir, 'datasets');
  const modelsDir = path.join(dataDir, 'models');
  const manifestsDir = path.join(dataDir, 'manifests');
  const uploadTmpDir = path.join(os.tmpdir(), 'lora-commons-uploads');

  for (const dir of [datasetsDir, modelsDir, manifestsDir, uploadTmpDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const nodeKeys = loadOrCreateNodeKeyPair(dataDir);
  const db = initDatabase(dataDir);
  const store = new CommonsStore(db);
  const rightsService = new RightsEvaluationService({ store, nodeKeys, dataDir });
  const jobSubscribers = new Map<string, Set<Response>>();

  function emitJobUpdate(job: StoredJob): void {
    const subs = jobSubscribers.get(job.job_id);
    if (!subs || subs.size === 0) return;
    const payload = `event: job\ndata: ${JSON.stringify(serializeJob(job))}\n\n`;
    for (const res of subs) {
      res.write(payload);
      if (job.status === 'completed' || job.status === 'failed') {
        res.end();
        subs.delete(res);
      }
    }
    if (subs.size === 0) {
      jobSubscribers.delete(job.job_id);
    }
  }

  // Sync pre-existing datasets from disk into SQLite on startup
  if (fs.existsSync(datasetsDir)) {
    for (const entry of fs.readdirSync(datasetsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isValidShortId(entry.name)) continue;
      const metaPath = resolveInsideDir(datasetsDir, entry.name, 'meta.json');
      if (!metaPath || !fs.existsSync(metaPath)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
          id?: string;
          name?: string;
          files?: string[];
          count?: number;
          created_at?: string;
        };
        const files = Array.isArray(raw.files) ? raw.files : [];
        let totalBytes = 0;
        for (const f of files) {
          const fp = resolveInsideDir(datasetsDir, entry.name, f);
          if (fp && fs.existsSync(fp)) {
            totalBytes += fs.statSync(fp).size;
          }
        }
        store.upsertDataset({
          id: raw.id ?? entry.name,
          name: raw.name ?? entry.name,
          files,
          count: raw.count ?? files.length,
          total_bytes: totalBytes,
          created_at: raw.created_at ?? new Date().toISOString(),
        });
      } catch {
        // Skip malformed dataset metadata
      }
    }
  }

  // Sync pre-existing models & manifests from disk into SQLite on startup
  if (fs.existsSync(manifestsDir)) {
    for (const mf of fs.readdirSync(manifestsDir).filter((f) => f.endsWith('.json'))) {
      try {
        const modelId = path.basename(mf, '.json');
        if (!isValidShortId(modelId)) continue;
        const mfPath = resolveInsideDir(manifestsDir, mf);
        if (!mfPath) continue;
        const data = JSON.parse(fs.readFileSync(mfPath, 'utf-8')) as Partial<RightsManifest>;
        const candidates = fs
          .readdirSync(modelsDir)
          .filter((f) => f.startsWith(`${modelId}_`) && f.endsWith('.safetensors'));
        if (candidates.length === 0) continue;
        const modelPath = resolveInsideDir(modelsDir, candidates[0]);
        if (!modelPath || !fs.existsSync(modelPath)) continue;
        const stat = fs.statSync(modelPath);
        const inspection = inspectSafetensorsFile(modelPath);
        const sigResult = verifyManifestSignature(data as Record<string, unknown>);
        const existingModel = store.getModel(modelId);

        store.upsertModel({
          id: modelId,
          name: data.name ?? modelId,
          type: data.type ?? 'other',
          base_model: data.base_model ?? 'unknown',
          creator: data.creator ?? 'unknown',
          license: data.license ?? 'CC-BY-4.0',
          commercial_use: data.permissions?.commercial_use ? 1 : 0,
          status: data.status === 'withdrawn' ? 'withdrawn' : 'active',
          signature_valid: sigResult.valid ? 1 : 0,
          source_node:
            existingModel?.source_node ||
            (typeof data.source_node === 'string' && data.source_node ? data.source_node : 'local'),
          file_path: modelPath,
          manifest_path: mfPath,
          file_hash: data.file_hash ?? sha256File(modelPath),
          size_bytes: stat.size,
          safetensors_json: JSON.stringify(inspection),
          created_at: data.created_at ?? new Date().toISOString(),
        });
      } catch {
        // Skip malformed manifest entries on startup
      }
    }
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const imageUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadTmpDir),
      filename: (_req, file, cb) => {
        const unique = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${sanitizeFilename(file.originalname)}`;
        cb(null, unique);
      },
    }),
    limits: {
      fileSize: 15 * 1024 * 1024, // 15 MB per image
      files: 25,
      fieldSize: 64 * 1024,
    },
  });

  const safetensorsUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadTmpDir),
      filename: (_req, _file, cb) => {
        cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.safetensors`);
      },
    }),
    limits: {
      fileSize: 50 * 1024 * 1024,
      files: 1,
    },
  });

  const workerModelUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadTmpDir),
      filename: (_req, _file, cb) => {
        cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.safetensors`);
      },
    }),
    limits: {
      fileSize: 250 * 1024 * 1024, // 250 MB trained LoRA limit
      files: 1,
    },
  });

  const mutateLimiter = createRateLimiter(60, 60_000);
  const apiRouter = express.Router();

  function requireWorkerAuth(req: Request, res: Response, next: NextFunction): void {
    const authHeader = req.get('authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ detail: 'Missing worker Bearer token' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.length < 16) {
      res.status(401).json({ detail: 'Invalid worker token' });
      return;
    }
    const tokenHash = sha256Text(token);
    const worker = store.findWorkerByTokenHash(tokenHash);
    if (!worker) {
      res.status(401).json({ detail: 'Unauthorized worker token' });
      return;
    }
    const expectedBuf = Buffer.from(worker.token_hash, 'hex');
    const actualBuf = Buffer.from(tokenHash, 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      res.status(401).json({ detail: 'Unauthorized worker token' });
      return;
    }
    store.touchWorker(worker.worker_id);
    res.locals.worker = worker;
    next();
  }

  apiRouter.get('/info', (_req: Request, res: Response) => {
    res.json({
      project: 'LoRA Commons',
      brand: 'Cloud Dynasty',
      tagline: 'Beyond Boundaries. Beyond Time.',
      version: '0.4.0-level3',
      status: 'operational',
      node_name: nodeName,
      node_key_id: nodeKeys.keyId,
      modules: [
        'LoRA Trainer (Mock Demo + Pull-Based Remote GPU Workers)',
        'Dataset Manager (Magic-Byte Validation, Readiness Score & Captions)',
        'Model Exporter & Safetensors Inspector',
        'Commons Library (Search, Filter & Trust Badges)',
        'Cryptographic Trust (Ed25519 Manifest Signing & Withdrawal)',
        'Rights-Aware Composition Engine (RACE v2.0 & Provenance)',
        'Cross-Node Federation Sync & Verifiable Mirroring',
        'Progressive Web App (Offline Cache & Installable)',
      ],
    });
  });

  apiRouter.get('/health', (_req: Request, res: Response) => {
    const workers = store.listWorkers();
    const now = Date.now();
    const onlineWorkers = workers.filter((w) => now - Date.parse(w.last_seen_at) < 90_000).length;
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      persistence: 'sqlite',
      node_key_id: nodeKeys.keyId,
      counts: {
        models: store.countModels(),
        datasets: store.listDatasets().length,
        jobs: store.listJobs(1000).length,
        workers_online: onlineWorkers,
        federation_nodes: store.listFederationNodes().length,
      },
      data_dirs: {
        datasets: datasetsDir,
        models: modelsDir,
        manifests: manifestsDir,
      },
    });
  });

  // -------------------------------------------------------------------------
  // Dataset Endpoints & Intelligence
  // -------------------------------------------------------------------------
  apiRouter.post(
    '/datasets/upload',
    mutateLimiter,
    imageUpload.array('files'),
    (req: Request, res: Response) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      try {
        const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const name = rawName.slice(0, 120);

        if (!name) {
          res.status(400).json({ detail: 'Dataset name is required' });
          return;
        }
        if (files.length === 0) {
          res.status(400).json({ detail: 'At least one image file is required' });
          return;
        }

        const datasetId = crypto.randomUUID().slice(0, 8);
        const dest = resolveInsideDir(datasetsDir, datasetId);
        if (!dest) {
          res.status(400).json({ detail: 'Invalid dataset destination' });
          return;
        }
        fs.mkdirSync(dest, { recursive: true });

        const saved: string[] = [];
        const rejected: string[] = [];
        const usedNames = new Set<string>();
        let totalBytes = 0;

        for (const f of files) {
          const buf = fs.readFileSync(f.path);
          const check = detectImageMagicBytes(buf);
          if (!check.valid || !check.detectedType) {
            rejected.push(f.originalname || 'unknown');
            continue;
          }

          const extMap: Record<string, string> = {
            jpeg: '.jpg',
            png: '.png',
            webp: '.webp',
            gif: '.gif',
          };
          let safeName = sanitizeFilename(
            f.originalname || `image${extMap[check.detectedType]}`,
            extMap[check.detectedType]
          );
          let counter = 1;
          while (usedNames.has(safeName)) {
            const parsed = path.parse(safeName);
            safeName = `${parsed.name}_${counter}${parsed.ext}`;
            counter++;
          }
          usedNames.add(safeName);

          const targetPath = resolveInsideDir(dest, safeName);
          if (!targetPath) {
            rejected.push(f.originalname || safeName);
            continue;
          }
          fs.writeFileSync(targetPath, buf);
          saved.push(safeName);
          totalBytes += buf.length;
        }

        if (saved.length === 0) {
          fs.rmSync(dest, { recursive: true, force: true });
          res.status(400).json({
            detail: 'No valid image files detected (only JPEG, PNG, WebP, or GIF magic bytes are accepted)',
            rejected,
          });
          return;
        }

        const createdAt = new Date().toISOString();
        const meta = {
          id: datasetId,
          name,
          files: saved,
          count: saved.length,
          total_bytes: totalBytes,
          created_at: createdAt,
        };
        const metaPath = resolveInsideDir(dest, 'meta.json');
        if (metaPath) {
          fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8');
        }

        store.upsertDataset({
          id: datasetId,
          name,
          files: saved,
          count: saved.length,
          total_bytes: totalBytes,
          created_at: createdAt,
        });

        res.json({
          dataset_id: datasetId,
          name,
          files: saved,
          rejected,
          count: saved.length,
          total_bytes: totalBytes,
        });
      } finally {
        for (const f of files) {
          if (f.path && fs.existsSync(f.path)) {
            fs.rmSync(f.path, { force: true });
          }
        }
      }
    }
  );

  apiRouter.get('/datasets', (_req: Request, res: Response) => {
    res.json({ datasets: store.listDatasets() });
  });

  apiRouter.get('/datasets/:dataset_id/details', (req: Request, res: Response) => {
    const datasetId = String(req.params.dataset_id);
    if (!isValidShortId(datasetId)) {
      res.status(400).json({ detail: 'Invalid dataset ID' });
      return;
    }
    const dataset = store.getDataset(datasetId);
    if (!dataset) {
      res.status(404).json({ detail: 'Dataset not found' });
      return;
    }
    const captions = store.getDatasetCaptions(datasetId);
    const readiness = analyzeDataset(datasetsDir, datasetId, dataset.files, captions);
    res.json({ dataset, readiness });
  });

  apiRouter.get('/datasets/:dataset_id/files/:filename', (req: Request, res: Response) => {
    const datasetId = String(req.params.dataset_id);
    const filename = path.basename(String(req.params.filename));
    if (!isValidShortId(datasetId)) {
      res.status(400).json({ detail: 'Invalid dataset ID' });
      return;
    }
    const targetPath = resolveInsideDir(datasetsDir, datasetId, filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ detail: 'Image file not found' });
      return;
    }
    res.sendFile(targetPath);
  });

  apiRouter.put('/datasets/:dataset_id/captions', mutateLimiter, (req: Request, res: Response) => {
    const datasetId = String(req.params.dataset_id);
    if (!isValidShortId(datasetId)) {
      res.status(400).json({ detail: 'Invalid dataset ID' });
      return;
    }
    const dataset = store.getDataset(datasetId);
    if (!dataset) {
      res.status(404).json({ detail: 'Dataset not found' });
      return;
    }

    const body = (req.body ?? {}) as { captions?: Record<string, unknown> };
    if (!body.captions || typeof body.captions !== 'object' || Array.isArray(body.captions)) {
      res.status(400).json({ detail: 'captions object is required' });
      return;
    }

    const validFiles = new Set(dataset.files);
    for (const [fname, rawCap] of Object.entries(body.captions)) {
      const safeFile = path.basename(fname);
      if (!validFiles.has(safeFile)) continue;
      const cap = typeof rawCap === 'string' ? rawCap.trim().slice(0, 1000) : '';
      store.upsertDatasetCaption(datasetId, safeFile, cap);
    }

    const updated = store.getDatasetCaptions(datasetId);
    const capPath = resolveInsideDir(datasetsDir, datasetId, 'captions.json');
    if (capPath) {
      fs.writeFileSync(capPath, JSON.stringify(updated, null, 2), 'utf-8');
    }

    res.json({ dataset_id: datasetId, captions: updated });
  });

  apiRouter.delete('/datasets/:dataset_id', mutateLimiter, (req: Request, res: Response) => {
    const datasetId = String(req.params.dataset_id);
    if (!isValidShortId(datasetId)) {
      res.status(400).json({ detail: 'Invalid dataset ID' });
      return;
    }
    const dest = resolveInsideDir(datasetsDir, datasetId);
    if (!dest) {
      res.status(400).json({ detail: 'Invalid dataset path' });
      return;
    }
    const existed = store.deleteDataset(datasetId);
    if (fs.existsSync(dest)) {
      fs.rmSync(dest, { recursive: true, force: true });
    } else if (!existed) {
      res.status(404).json({ detail: 'Dataset not found' });
      return;
    }
    res.json({ deleted: true, dataset_id: datasetId });
  });

  // -------------------------------------------------------------------------
  // Training & Live Telemetry (Mock + Remote Worker Queue)
  // -------------------------------------------------------------------------
  function finalizeModelForJob(params: {
    job: StoredJob;
    config: TrainingConfig;
    modelFilePath: string;
    message: string;
  }): StoredJob {
    const { job, config, modelFilePath, message } = params;
    const modelId = path.basename(modelFilePath).split('_')[0];
    const manifestPath = resolveInsideDir(manifestsDir, `${modelId}.json`);
    if (!manifestPath) {
      throw new Error('Failed to resolve manifest path');
    }

    const creator = config.rights?.creator || 'LoRA Commons User';
    const license = config.rights?.license || 'CC-BY-4.0';
    const permissions: RightsPermissions = config.rights?.permissions ?? {
      personal_use: true,
      commercial_use: false,
      redistribution: true,
      derivatives: true,
    };
    const attributionRequired = config.rights?.attribution_required ?? true;
    const licenseWarnings = config.rights?.license_warnings ?? [];

    const fileHash = sha256File(modelFilePath);
    const inspection = inspectSafetensorsFile(modelFilePath);
    const completedAt = new Date().toISOString();

    const manifest: RightsManifest = {
      schema_version: '1.2.0',
      name: config.name,
      version: '1.0.0',
      type: config.type,
      base_model: config.base_model.split('/').pop() ?? config.base_model,
      format: 'safetensors',
      creator,
      license,
      permissions,
      attribution_required: attributionRequired,
      ...(config.trigger_word ? { trigger_word: config.trigger_word } : {}),
      ...(licenseWarnings.length > 0 ? { license_warnings: licenseWarnings } : {}),
      dataset_provenance: [config.dataset_id],
      parent_models: [],
      file_hash: fileHash,
      status: 'active',
      source_node: 'local',
      signature: null,
      created_at: completedAt,
      cloud_dynasty: {
        brand: 'Cloud Dynasty',
        project: 'LoRA Commons',
        edition: 'Level-3',
      },
    };
    manifest.signature = signManifest(manifest as unknown as Record<string, unknown>, nodeKeys);

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
    const stat = fs.statSync(modelFilePath);

    store.upsertModel({
      id: modelId,
      name: config.name,
      type: config.type,
      base_model: config.base_model,
      creator,
      license,
      commercial_use: permissions.commercial_use ? 1 : 0,
      status: 'active',
      signature_valid: 1,
      source_node: 'local',
      file_path: modelFilePath,
      manifest_path: manifestPath,
      file_hash: fileHash,
      size_bytes: stat.size,
      safetensors_json: JSON.stringify(inspection),
      created_at: completedAt,
    });

    const existingLogs = JSON.parse(job.logs_json || '[]') as string[];
    existingLogs.push(`[${completedAt}] ${message}`);

    const updatedJob: StoredJob = {
      ...job,
      status: 'completed',
      progress: 1.0,
      message,
      logs_json: JSON.stringify(existingLogs.slice(-100)),
      model_id: modelId,
      updated_at: completedAt,
    };
    store.upsertJob(updatedJob);
    emitJobUpdate(updatedJob);
    return updatedJob;
  }

  apiRouter.post('/train', mutateLimiter, (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Partial<TrainingConfig> & {
      mode?: string;
      creator?: string;
      license?: string;
      permissions?: Partial<RightsPermissions>;
      attribution_required?: boolean;
    };

    const loraName = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const datasetId = typeof body.dataset_id === 'string' ? body.dataset_id.trim() : '';

    if (!loraName || !datasetId) {
      res.status(400).json({ detail: 'name and dataset_id are required' });
      return;
    }
    if (!isValidShortId(datasetId)) {
      res.status(400).json({ detail: 'Invalid dataset_id format' });
      return;
    }

    const datasetPath = resolveInsideDir(datasetsDir, datasetId);
    if (!datasetPath || (!fs.existsSync(datasetPath) && !store.getDataset(datasetId))) {
      res.status(404).json({ detail: `Dataset ${datasetId} not found` });
      return;
    }

    const mode = body.mode === 'worker' ? 'worker' : 'mock';
    const allowedTypes = new Set(['character', 'style', 'concept', 'other']);
    const loraType = typeof body.type === 'string' && allowedTypes.has(body.type) ? body.type : 'character';
    const baseModel =
      typeof body.base_model === 'string' && body.base_model.trim()
        ? body.base_model.trim().slice(0, 160)
        : 'stabilityai/stable-diffusion-xl-base-1.0';
    const triggerWord = typeof body.trigger_word === 'string' ? body.trigger_word.trim().slice(0, 64) : '';

    const creator =
      typeof body.creator === 'string' && body.creator.trim()
        ? body.creator.trim().slice(0, 100)
        : 'LoRA Commons User';
    const license =
      typeof body.license === 'string' && body.license.trim()
        ? body.license.trim().slice(0, 64)
        : 'CC-BY-4.0';

    const permissions: RightsPermissions = {
      personal_use: body.permissions?.personal_use ?? true,
      commercial_use: body.permissions?.commercial_use ?? false,
      redistribution: body.permissions?.redistribution ?? true,
      derivatives: body.permissions?.derivatives ?? true,
    };
    const attributionRequired = body.attribution_required ?? true;
    const licenseWarnings = checkBaseModelLicenseWarnings(baseModel, permissions.commercial_use);

    const config: TrainingConfig = {
      name: loraName,
      base_model: baseModel,
      rank: clampInt(body.rank, 1, 128, 16),
      alpha: clampInt(body.alpha, 1, 128, 16),
      learning_rate: clampFloat(body.learning_rate, 1e-7, 1e-1, 1e-4),
      steps: clampInt(body.steps, 10, 10000, 500),
      batch_size: clampInt(body.batch_size, 1, 16, 1),
      resolution: clampInt(body.resolution, 256, 2048, 1024),
      dataset_id: datasetId,
      type: loraType,
      ...(triggerWord ? { trigger_word: triggerWord } : {}),
      rights: {
        creator,
        license,
        permissions,
        attribution_required: attributionRequired,
        license_warnings: licenseWarnings,
      },
    };

    const jobId = crypto.randomUUID().slice(0, 8);
    const createdAt = new Date().toISOString();

    if (mode === 'worker') {
      const queuedJob: StoredJob = {
        job_id: jobId,
        status: 'queued',
        mode: 'worker',
        worker_id: null,
        config_json: JSON.stringify(config),
        progress: 0.0,
        message: 'Queued for remote GPU worker. Waiting for lora_worker.py to claim job...',
        logs_json: JSON.stringify([`[${createdAt}] Job ${jobId} queued for remote GPU worker.`]),
        model_id: null,
        created_at: createdAt,
        updated_at: createdAt,
      };
      store.upsertJob(queuedJob);
      res.json(serializeJob(queuedJob));
      return;
    }

    const runningJob: StoredJob = {
      job_id: jobId,
      status: 'running',
      mode: 'mock',
      worker_id: null,
      config_json: JSON.stringify(config),
      progress: 0.4,
      message: 'Simulating LoRA training (mock demo worker)...',
      logs_json: JSON.stringify([`[${createdAt}] Started mock training pipeline.`]),
      model_id: null,
      created_at: createdAt,
      updated_at: createdAt,
    };
    store.upsertJob(runningJob);

    const modelId = crypto.randomUUID().slice(0, 8);
    const slug = config.name.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'lora';
    const modelFile = resolveInsideDir(modelsDir, `${modelId}_${slug}.safetensors`);
    if (!modelFile) {
      res.status(500).json({ detail: 'Failed to resolve artifact paths' });
      return;
    }

    createDummySafetensors(modelFile, config.name, {
      base_model: config.base_model,
      license,
      ...(triggerWord ? { trigger_word: triggerWord } : {}),
    });

    const completedJob = finalizeModelForJob({
      job: runningJob,
      config,
      modelFilePath: modelFile,
      message: 'Training completed (mock demo). Placeholder Safetensors & Rights Manifest exported.',
    });

    res.json(serializeJob(completedJob));
  });

  apiRouter.get('/jobs', (_req: Request, res: Response) => {
    const jobs = store.listJobs(50).map(serializeJob);
    res.json({ jobs });
  });

  apiRouter.get('/jobs/:job_id/events', (req: Request, res: Response) => {
    const jobId = String(req.params.job_id);
    if (!isValidShortId(jobId)) {
      res.status(400).json({ detail: 'Invalid job ID' });
      return;
    }
    const job = store.getJob(jobId);
    if (!job) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: job\ndata: ${JSON.stringify(serializeJob(job))}\n\n`);
    if (job.status === 'completed' || job.status === 'failed') {
      res.end();
      return;
    }

    let subs = jobSubscribers.get(jobId);
    if (!subs) {
      subs = new Set();
      jobSubscribers.set(jobId, subs);
    }
    subs.add(res);

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      subs?.delete(res);
      if (subs && subs.size === 0) {
        jobSubscribers.delete(jobId);
      }
    });
  });

  apiRouter.get('/train/:job_id', (req: Request, res: Response) => {
    const jobId = String(req.params.job_id);
    if (!isValidShortId(jobId)) {
      res.status(400).json({ detail: 'Invalid job ID' });
      return;
    }
    const j = store.getJob(jobId);
    if (!j) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }
    res.json(serializeJob(j));
  });

  // -------------------------------------------------------------------------
  // Remote GPU Worker Endpoints (Token-Authenticated)
  // -------------------------------------------------------------------------
  apiRouter.post('/workers/register', mutateLimiter, (req: Request, res: Response) => {
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const name = rawName.slice(0, 80) || 'GPU Workstation';
    const workerId = `w_${crypto.randomUUID().slice(0, 8)}`;
    const rawToken = `lcw_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = sha256Text(rawToken);
    const now = new Date().toISOString();

    store.registerWorker({
      worker_id: workerId,
      name,
      token_hash: tokenHash,
      hardware_json: JSON.stringify({}),
      status: 'registered',
      last_seen_at: now,
      created_at: now,
    });

    res.json({
      worker_id: workerId,
      name,
      token: rawToken,
      note: 'Save this token securely; it is hashed on the server and will not be shown again.',
    });
  });

  apiRouter.get('/workers', (_req: Request, res: Response) => {
    const now = Date.now();
    const workers = store.listWorkers().map((w) => {
      let hardware: Record<string, unknown> = {};
      try {
        hardware = JSON.parse(w.hardware_json) as Record<string, unknown>;
      } catch {
        hardware = {};
      }
      const isOnline = now - Date.parse(w.last_seen_at) < 90_000;
      return {
        worker_id: w.worker_id,
        name: w.name,
        hardware,
        status: w.status === 'registered' && !isOnline ? 'registered' : isOnline ? 'online' : 'offline',
        last_seen_at: w.last_seen_at,
        created_at: w.created_at,
      };
    });
    res.json({ workers });
  });

  apiRouter.delete('/workers/:worker_id', mutateLimiter, (req: Request, res: Response) => {
    const workerId = String(req.params.worker_id);
    if (!isValidShortId(workerId)) {
      res.status(400).json({ detail: 'Invalid worker ID' });
      return;
    }
    const deleted = store.deleteWorker(workerId);
    if (!deleted) {
      res.status(404).json({ detail: 'Worker not found' });
      return;
    }
    res.json({ deleted: true, worker_id: workerId });
  });

  apiRouter.post('/workers/heartbeat', requireWorkerAuth, (req: Request, res: Response) => {
    const worker = res.locals.worker as StoredWorker;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hardware = {
      gpu: typeof body.gpu === 'string' ? body.gpu.slice(0, 100) : 'Unknown',
      vram_gb: typeof body.vram_gb === 'number' ? body.vram_gb : null,
      backend: typeof body.backend === 'string' ? body.backend.slice(0, 64) : 'diffusers',
    };
    store.touchWorker(worker.worker_id, JSON.stringify(hardware));
    res.json({ ok: true, worker_id: worker.worker_id, hardware });
  });

  apiRouter.post('/workers/poll', requireWorkerAuth, (_req: Request, res: Response) => {
    const worker = res.locals.worker as StoredWorker;
    const leased = store.leaseNextWorkerJob(worker.worker_id);
    if (!leased) {
      res.json({ job: null });
      return;
    }
    const config = JSON.parse(leased.config_json) as TrainingConfig;
    const dataset = store.getDataset(config.dataset_id);
    const captions = store.getDatasetCaptions(config.dataset_id);

    const logs = JSON.parse(leased.logs_json || '[]') as string[];
    logs.push(`[${leased.updated_at}] Leased by worker ${worker.name} (${worker.worker_id}).`);
    const updated: StoredJob = {
      ...leased,
      logs_json: JSON.stringify(logs.slice(-100)),
    };
    store.upsertJob(updated);
    emitJobUpdate(updated);

    res.json({
      job: {
        ...serializeJob(updated),
        dataset_files: dataset?.files ?? [],
        captions,
      },
    });
  });

  apiRouter.get('/workers/datasets/:dataset_id/files/:filename', requireWorkerAuth, (req: Request, res: Response) => {
    const datasetId = String(req.params.dataset_id);
    const filename = path.basename(String(req.params.filename));
    if (!isValidShortId(datasetId)) {
      res.status(400).json({ detail: 'Invalid dataset ID' });
      return;
    }
    const targetPath = resolveInsideDir(datasetsDir, datasetId, filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ detail: 'Dataset file not found' });
      return;
    }
    res.sendFile(targetPath);
  });

  apiRouter.post('/workers/jobs/:job_id/progress', requireWorkerAuth, (req: Request, res: Response) => {
    const worker = res.locals.worker as StoredWorker;
    const jobId = String(req.params.job_id);
    if (!isValidShortId(jobId)) {
      res.status(400).json({ detail: 'Invalid job ID' });
      return;
    }
    const job = store.getJob(jobId);
    if (!job) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }
    if (job.worker_id !== worker.worker_id) {
      res.status(403).json({ detail: 'Job is not leased by this worker' });
      return;
    }

    const body = (req.body ?? {}) as { progress?: unknown; message?: unknown; log?: unknown };
    const progress = clampFloat(body.progress, 0, 0.99, job.progress);
    const message =
      typeof body.message === 'string' && body.message.trim()
        ? body.message.trim().slice(0, 240)
        : job.message;
    const now = new Date().toISOString();
    const logs = JSON.parse(job.logs_json || '[]') as string[];
    if (typeof body.log === 'string' && body.log.trim()) {
      logs.push(`[${now}] ${body.log.trim().slice(0, 500)}`);
    }

    const updated: StoredJob = {
      ...job,
      status: 'running',
      progress,
      message,
      logs_json: JSON.stringify(logs.slice(-100)),
      updated_at: now,
    };
    store.upsertJob(updated);
    emitJobUpdate(updated);
    res.json(serializeJob(updated));
  });

  apiRouter.post(
    '/workers/jobs/:job_id/complete',
    requireWorkerAuth,
    workerModelUpload.single('file'),
    (req: Request, res: Response) => {
      const worker = res.locals.worker as StoredWorker;
      const jobId = String(req.params.job_id);
      const file = req.file;

      try {
        if (!isValidShortId(jobId)) {
          res.status(400).json({ detail: 'Invalid job ID' });
          return;
        }
        const job = store.getJob(jobId);
        if (!job) {
          res.status(404).json({ detail: 'Job not found' });
          return;
        }
        if (job.worker_id !== worker.worker_id) {
          res.status(403).json({ detail: 'Job is not leased by this worker' });
          return;
        }
        if (!file) {
          res.status(400).json({ detail: 'Trained .safetensors file is required' });
          return;
        }

        const inspection = inspectSafetensorsFile(file.path);
        if (!inspection.valid) {
          res.status(400).json({ detail: inspection.error || 'Invalid Safetensors artifact' });
          return;
        }

        const config = JSON.parse(job.config_json) as TrainingConfig;
        const modelId = crypto.randomUUID().slice(0, 8);
        const slug = config.name.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'lora';
        const destModelPath = resolveInsideDir(modelsDir, `${modelId}_${slug}.safetensors`);
        if (!destModelPath) {
          res.status(500).json({ detail: 'Invalid model path' });
          return;
        }

        fs.copyFileSync(file.path, destModelPath);
        const completed = finalizeModelForJob({
          job,
          config,
          modelFilePath: destModelPath,
          message: `Completed by GPU worker ${worker.name} (${inspection.tensor_count} tensors, ${inspection.inferred_architecture}).`,
        });

        res.json(serializeJob(completed));
      } finally {
        if (file?.path && fs.existsSync(file.path)) {
          fs.rmSync(file.path, { force: true });
        }
      }
    }
  );

  apiRouter.post('/workers/jobs/:job_id/fail', requireWorkerAuth, (req: Request, res: Response) => {
    const worker = res.locals.worker as StoredWorker;
    const jobId = String(req.params.job_id);
    if (!isValidShortId(jobId)) {
      res.status(400).json({ detail: 'Invalid job ID' });
      return;
    }
    const job = store.getJob(jobId);
    if (!job) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }
    if (job.worker_id !== worker.worker_id) {
      res.status(403).json({ detail: 'Job is not leased by this worker' });
      return;
    }

    const reason =
      typeof req.body?.message === 'string' && req.body.message.trim()
        ? req.body.message.trim().slice(0, 300)
        : 'Worker reported training failure';
    const now = new Date().toISOString();
    const logs = JSON.parse(job.logs_json || '[]') as string[];
    logs.push(`[${now}] ERROR: ${reason}`);

    const failed: StoredJob = {
      ...job,
      status: 'failed',
      message: reason,
      logs_json: JSON.stringify(logs.slice(-100)),
      updated_at: now,
    };
    store.upsertJob(failed);
    emitJobUpdate(failed);
    res.json(serializeJob(failed));
  });

  // -------------------------------------------------------------------------
  // Model Registry & Safetensors Inspector
  // -------------------------------------------------------------------------
  apiRouter.get('/models', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const typeFilter = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
    const baseFilter = typeof req.query.base_model === 'string' ? req.query.base_model.trim().toLowerCase() : '';
    const commercialOnly = req.query.commercial_use === 'true';

    let models = store.listModels().map(serializeModel);

    if (q) {
      models = models.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.creator.toLowerCase().includes(q) ||
          m.base_model.toLowerCase().includes(q) ||
          m.license.toLowerCase().includes(q)
      );
    }
    if (typeFilter && typeFilter !== 'all') {
      models = models.filter((m) => m.type.toLowerCase() === typeFilter);
    }
    if (baseFilter && baseFilter !== 'all') {
      models = models.filter((m) => normalizeBaseModelFamily(m.base_model).toLowerCase() === baseFilter);
    }
    if (commercialOnly) {
      models = models.filter((m) => m.commercial_use);
    }

    res.json({ models });
  });

  apiRouter.get('/models/:model_id', (req: Request, res: Response) => {
    const modelId = String(req.params.model_id);
    if (!isValidShortId(modelId)) {
      res.status(400).json({ detail: 'Invalid model ID' });
      return;
    }
    const entry = store.getModel(modelId);
    if (!entry) {
      res.status(404).json({ detail: 'Model not found' });
      return;
    }
    let manifest: Record<string, unknown> = {};
    if (fs.existsSync(entry.manifest_path)) {
      manifest = JSON.parse(fs.readFileSync(entry.manifest_path, 'utf-8')) as Record<string, unknown>;
    }
    const signatureVerification = verifyManifestSignature(manifest);
    const serialized = serializeModel(entry);
    res.json({
      entry: serialized,
      manifest,
      safetensors_info: serialized.safetensors_info,
      signature_verification: signatureVerification,
    });
  });

  apiRouter.post('/models/:model_id/sign', mutateLimiter, (req: Request, res: Response) => {
    const modelId = String(req.params.model_id);
    if (!isValidShortId(modelId)) {
      res.status(400).json({ detail: 'Invalid model ID' });
      return;
    }
    const entry = store.getModel(modelId);
    if (!entry) {
      res.status(404).json({ detail: 'Model not found' });
      return;
    }
    const safeMf = resolveInsideDir(manifestsDir, path.basename(entry.manifest_path));
    if (!safeMf || !fs.existsSync(safeMf)) {
      res.status(404).json({ detail: 'Manifest file missing' });
      return;
    }
    const manifest = JSON.parse(fs.readFileSync(safeMf, 'utf-8')) as Record<string, unknown>;
    if (!manifest.status) {
      manifest.status = entry.status || 'active';
    }
    manifest.signature = signManifest(manifest, nodeKeys);
    fs.writeFileSync(safeMf, JSON.stringify(manifest, null, 2), 'utf-8');

    const updated: StoredModel = {
      ...entry,
      signature_valid: 1,
    };
    store.upsertModel(updated);
    store.invalidateActiveEvaluationsForAdapter(modelId, `Parent adapter ${modelId} manifest was re-signed.`);

    res.json({
      entry: serializeModel(updated),
      manifest,
      signature_verification: verifyManifestSignature(manifest),
    });
  });

  apiRouter.post('/models/:model_id/withdraw', mutateLimiter, (req: Request, res: Response) => {
    const modelId = String(req.params.model_id);
    if (!isValidShortId(modelId)) {
      res.status(400).json({ detail: 'Invalid model ID' });
      return;
    }
    const entry = store.getModel(modelId);
    if (!entry) {
      res.status(404).json({ detail: 'Model not found' });
      return;
    }
    const safeMf = resolveInsideDir(manifestsDir, path.basename(entry.manifest_path));
    if (!safeMf || !fs.existsSync(safeMf)) {
      res.status(404).json({ detail: 'Manifest file missing' });
      return;
    }
    const rawReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const reason = rawReason.slice(0, 300) || 'Creator requested withdrawal / consent takedown';
    const manifest = JSON.parse(fs.readFileSync(safeMf, 'utf-8')) as Record<string, unknown>;
    manifest.status = 'withdrawn';
    manifest.withdrawn_reason = reason;
    manifest.withdrawn_at = new Date().toISOString();
    manifest.signature = signManifest(manifest, nodeKeys);
    fs.writeFileSync(safeMf, JSON.stringify(manifest, null, 2), 'utf-8');

    const updated: StoredModel = {
      ...entry,
      status: 'withdrawn',
      signature_valid: 1,
    };
    store.upsertModel(updated);
    store.invalidateActiveEvaluationsForAdapter(modelId, `Parent adapter ${modelId} was withdrawn.`);

    res.json({
      entry: serializeModel(updated),
      manifest,
      signature_verification: verifyManifestSignature(manifest),
    });
  });

  apiRouter.get('/models/:model_id/download', (req: Request, res: Response) => {
    const modelId = String(req.params.model_id);
    if (!isValidShortId(modelId)) {
      res.status(400).json({ detail: 'Invalid model ID' });
      return;
    }
    const entry = store.getModel(modelId);
    if (!entry) {
      res.status(404).json({ detail: 'Model not found' });
      return;
    }
    if (entry.status === 'withdrawn') {
      res.status(410).json({ detail: 'Model has been withdrawn by its creator or node maintainer.' });
      return;
    }
    const safePath = resolveInsideDir(modelsDir, path.basename(entry.file_path));
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ detail: 'File missing' });
      return;
    }
    res.download(safePath, path.basename(safePath));
  });

  apiRouter.get('/models/:model_id/manifest', (req: Request, res: Response) => {
    const modelId = String(req.params.model_id);
    if (!isValidShortId(modelId)) {
      res.status(400).json({ detail: 'Invalid model ID' });
      return;
    }
    const entry = store.getModel(modelId);
    if (!entry) {
      res.status(404).json({ detail: 'Model not found' });
      return;
    }
    const safePath = resolveInsideDir(manifestsDir, path.basename(entry.manifest_path));
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ detail: 'Manifest missing' });
      return;
    }
    res.type('application/json').sendFile(safePath);
  });

  apiRouter.post(
    '/models/inspect',
    mutateLimiter,
    safetensorsUpload.single('file'),
    (req: Request, res: Response) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ detail: 'A .safetensors file is required' });
        return;
      }
      try {
        const inspection = inspectSafetensorsFile(file.path);
        const hash = sha256File(file.path);
        res.status(inspection.valid ? 200 : 400).json({
          filename: sanitizeFilename(file.originalname || 'model.safetensors', '.safetensors'),
          size_bytes: file.size,
          file_hash: hash,
          inspection,
        });
      } finally {
        if (file.path && fs.existsSync(file.path)) {
          fs.rmSync(file.path, { force: true });
        }
      }
    }
  );

  // -------------------------------------------------------------------------
  // LoRA Composer & Rights-Aware Composition Engine (RACE)
  // -------------------------------------------------------------------------
  apiRouter.post('/composer/preview', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      lora_ids?: unknown;
      weights?: unknown;
      requested_operation?: unknown;
      strict_trust?: unknown;
    };
    const loraIds = Array.isArray(body.lora_ids) ? body.lora_ids.map(String) : [];
    const weights = Array.isArray(body.weights) ? body.weights.map(Number) : [];

    if (loraIds.length === 0) {
      res.status(400).json({ detail: 'At least one LoRA id required' });
      return;
    }

    const selected = [];
    const families = new Set<string>();
    const warnings: string[] = [];
    const promptTokens: string[] = [];

    for (let i = 0; i < loraIds.length; i++) {
      const mid = loraIds[i];
      if (!isValidShortId(mid)) {
        res.status(400).json({ detail: `Invalid model ID: ${mid}` });
        return;
      }
      const model = store.getModel(mid);
      if (!model) {
        res.status(404).json({ detail: `Model ${mid} not found` });
        return;
      }
      if (model.status === 'withdrawn') {
        res.status(410).json({ detail: `Model ${model.name} has been withdrawn and cannot be composed.` });
        return;
      }
      const rawW = i < weights.length && Number.isFinite(weights[i]) ? weights[i] : 0.8;
      const weight = Math.round(Math.max(-2.0, Math.min(2.0, rawW)) * 100) / 100;
      const family = normalizeBaseModelFamily(model.base_model);
      families.add(family);

      let triggerWord = '';
      if (fs.existsSync(model.manifest_path)) {
        try {
          const mf = JSON.parse(fs.readFileSync(model.manifest_path, 'utf-8')) as Partial<RightsManifest>;
          if (mf.trigger_word) triggerWord = mf.trigger_word;
        } catch {
          // ignore
        }
      }

      if (!model.commercial_use) {
        warnings.push(`${model.name} (${model.license}) restricts commercial use.`);
      }

      const slug = model.name.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
      promptTokens.push(`<lora:${slug}:${weight}>${triggerWord ? ` ${triggerWord}` : ''}`);

      selected.push({
        id: mid,
        name: model.name,
        type: model.type,
        base_model: model.base_model,
        base_family: family,
        license: model.license,
        commercial_use: Boolean(model.commercial_use),
        weight,
        ...(triggerWord ? { trigger_word: triggerWord } : {}),
      });
    }

    const familyList = Array.from(families);
    const compatible = familyList.length <= 1;
    if (!compatible) {
      warnings.unshift(
        `Incompatible base model families selected (${familyList.join(' + ')}). Inference engines cannot merge LoRAs trained on different architectures.`
      );
    }

    let rightsEvaluation = null;
    try {
      const racePreview = rightsService.evaluateComposition({
        loraIds,
        weights,
        requestedOperation: body.requested_operation,
        strictTrust: body.strict_trust,
        persist: false,
      });
      rightsEvaluation = racePreview.evaluation;
    } catch {
      rightsEvaluation = null;
    }

    res.json({
      composition: selected,
      compatible,
      base_model_families: familyList,
      warnings,
      a1111_prompt: promptTokens.join(', '),
      comfyui_recipe: {
        schema: 'lora-commons-composition/v1',
        compatible,
        adapters: selected.map((s) => ({
          id: s.id,
          name: s.name,
          strength_model: s.weight,
          strength_clip: s.weight,
          base_family: s.base_family,
        })),
      },
      rights_evaluation: rightsEvaluation,
      note: 'Metadata & rights compatibility evaluation. Full tensor merging requires a compatible Diffusers/ComfyUI GPU pipeline.',
      cloud_dynasty: true,
    });
  });

  apiRouter.post('/rights/evaluate-composition', mutateLimiter, (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        lora_ids?: unknown;
        weights?: unknown;
        requested_operation?: unknown;
        strict_trust?: unknown;
      };
      if (!Array.isArray(body.lora_ids)) {
        res.status(400).json({ detail: 'lora_ids array is required' });
        return;
      }
      const loraIds = body.lora_ids.map(String);
      const weights = Array.isArray(body.weights) ? body.weights.map(Number) : [];
      const result = rightsService.evaluateComposition({
        loraIds,
        weights,
        requestedOperation: body.requested_operation,
        strictTrust: body.strict_trust,
        persist: true,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof RightsServiceError) {
        res.status(err.statusCode).json({ detail: err.message, ...err.details });
        return;
      }
      res.status(500).json({ detail: 'Failed to evaluate composition rights' });
    }
  });

  apiRouter.post('/rights/validate-manifest', mutateLimiter, (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { manifest?: unknown; model_id?: unknown };
      if (!body.manifest || typeof body.manifest !== 'object' || Array.isArray(body.manifest)) {
        res.status(400).json({ detail: 'manifest JSON object is required' });
        return;
      }
      const modelId = typeof body.model_id === 'string' && body.model_id.trim() ? body.model_id.trim() : undefined;
      const report = rightsService.validateManifest({
        manifest: body.manifest as Record<string, unknown>,
        modelId,
      });
      res.json(report);
    } catch (err) {
      if (err instanceof RightsServiceError) {
        res.status(err.statusCode).json({ detail: err.message, ...err.details });
        return;
      }
      res.status(500).json({ detail: 'Failed to validate manifest' });
    }
  });

  apiRouter.post('/rights/create-composition-manifest', mutateLimiter, (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        evaluation_id?: unknown;
        lora_ids?: unknown;
        weights?: unknown;
        requested_operation?: unknown;
        strict_trust?: unknown;
        name?: unknown;
        creator?: unknown;
        acknowledgements?: unknown;
      };
      const result = rightsService.createCompositionManifest({
        evaluationId: typeof body.evaluation_id === 'string' ? body.evaluation_id.trim() : undefined,
        loraIds: Array.isArray(body.lora_ids) ? body.lora_ids.map(String) : undefined,
        weights: Array.isArray(body.weights) ? body.weights.map(Number) : undefined,
        requestedOperation: body.requested_operation,
        strictTrust: body.strict_trust,
        name: typeof body.name === 'string' ? body.name : undefined,
        creator: typeof body.creator === 'string' ? body.creator : undefined,
        acknowledgements: Array.isArray(body.acknowledgements) ? body.acknowledgements.map(String) : [],
      });
      res.status(201).json({
        composition_id: result.composition.composition_id,
        evaluation_id: result.composition.evaluation_id,
        manifest_version: result.composition.manifest_version,
        manifest_hash: result.composition.manifest_hash,
        a1111_prompt: result.composition.a1111_prompt,
        overall_decision: result.composition.overall_decision,
        manifest: result.manifest,
        evaluation: result.evaluation,
      });
    } catch (err) {
      if (err instanceof RightsServiceError) {
        res.status(err.statusCode).json({ detail: err.message, ...err.details });
        return;
      }
      res.status(500).json({ detail: 'Failed to create composition manifest' });
    }
  });

  apiRouter.get('/rights/compositions', (_req: Request, res: Response) => {
    const items = store.listCompositions(50).map((c) => ({
      composition_id: c.composition_id,
      evaluation_id: c.evaluation_id,
      name: c.name,
      creator: c.creator,
      base_model: c.base_model,
      requested_operation: c.requested_operation,
      overall_decision: c.overall_decision,
      manifest_version: c.manifest_version,
      manifest_hash: c.manifest_hash,
      a1111_prompt: c.a1111_prompt,
      created_at: c.created_at,
    }));
    res.json({ compositions: items });
  });

  apiRouter.get('/rights/composition/:id', (req: Request, res: Response) => {
    try {
      const compId = String(req.params.id);
      const data = rightsService.getCompositionDetails(compId);
      res.json({
        composition: {
          composition_id: data.composition.composition_id,
          evaluation_id: data.composition.evaluation_id,
          name: data.composition.name,
          creator: data.composition.creator,
          base_model: data.composition.base_model,
          requested_operation: data.composition.requested_operation,
          overall_decision: data.composition.overall_decision,
          manifest_version: data.composition.manifest_version,
          manifest_hash: data.composition.manifest_hash,
          a1111_prompt: data.composition.a1111_prompt,
          created_at: data.composition.created_at,
        },
        parents: data.parents,
        manifest: data.manifest,
        provenance: data.provenance,
      });
    } catch (err) {
      if (err instanceof RightsServiceError) {
        res.status(err.statusCode).json({ detail: err.message });
        return;
      }
      res.status(500).json({ detail: 'Failed to retrieve composition' });
    }
  });

  apiRouter.get('/rights/composition/:id/manifest', (req: Request, res: Response) => {
    try {
      const compId = String(req.params.id);
      const data = rightsService.getCompositionDetails(compId);
      res.type('application/json').send(JSON.stringify(data.manifest, null, 2));
    } catch (err) {
      if (err instanceof RightsServiceError) {
        res.status(err.statusCode).json({ detail: err.message });
        return;
      }
      res.status(500).json({ detail: 'Failed to retrieve composition manifest' });
    }
  });

  apiRouter.get('/rights/provenance/:id', (req: Request, res: Response) => {
    try {
      const artifactId = String(req.params.id);
      const provenance = rightsService.getProvenance(artifactId);
      res.json(provenance);
    } catch (err) {
      if (err instanceof RightsServiceError) {
        res.status(err.statusCode).json({ detail: err.message });
        return;
      }
      res.status(500).json({ detail: 'Failed to retrieve provenance record' });
    }
  });

  apiRouter.get('/rights/audit', (_req: Request, res: Response) => {
    const events = store.listRightsAuditEvents(50).map((e) => ({
      ...e,
      details: JSON.parse(e.details_json),
    }));
    res.json({ events });
  });

  // -------------------------------------------------------------------------
  // Cross-Node Federation Protocol (SSRF-Protected & Cryptographically Verified)
  // -------------------------------------------------------------------------
  async function syncFederationNode(node: StoredFederationNode): Promise<{
    node: StoredFederationNode;
    synced_models: number;
    error: string | null;
  }> {
    const now = new Date().toISOString();
    try {
      const parsedBase = await verifyPeerUrl(node.url);
      const baseStr = parsedBase.toString().replace(/\/+$/, '');
      const catalogUrl = `${baseStr}/federation/catalog.json`;

      const resp = await peerFetch(catalogUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        throw new Error(`Peer returned HTTP ${resp.status}`);
      }

      const rawBytes = await readResponseBytesWithLimit(resp, 2 * 1024 * 1024);
      const catalog = JSON.parse(rawBytes.toString('utf-8')) as {
        protocol?: string;
        name?: string;
        public_key?: string;
        models?: Array<{
          id?: string;
          name?: string;
          type?: string;
          base_model?: string;
          creator?: string;
          license?: string;
          commercial_use?: boolean;
          status?: string;
          file_hash?: string;
          size_bytes?: number;
          download_path?: string;
          manifest_path?: string;
          manifest?: Record<string, unknown>;
        }>;
      };

      if (catalog.protocol !== 'lora-commons-fed/v1' || !Array.isArray(catalog.models)) {
        throw new Error('Peer catalog does not implement lora-commons-fed/v1');
      }

      const syncedModels: StoredFederatedModel[] = [];
      for (const item of catalog.models) {
        if (!item.id || !isValidShortId(item.id)) continue;
        if (item.status === 'withdrawn') continue;
        if (!item.file_hash || typeof item.file_hash !== 'string') continue;

        const dlPath = item.download_path || `/models/${item.id}/download`;
        const mfPath = item.manifest_path || `/models/${item.id}/manifest`;
        const downloadUrl = new URL(dlPath, parsedBase.origin);
        const manifestUrl = new URL(mfPath, parsedBase.origin);
        if (downloadUrl.origin !== parsedBase.origin || manifestUrl.origin !== parsedBase.origin) {
          continue; // Prevent cross-origin redirect/SSRF via catalog entries
        }

        const mfObj =
          item.manifest && typeof item.manifest === 'object' && !Array.isArray(item.manifest)
            ? item.manifest
            : {};
        if (mfObj.status === 'withdrawn') continue;

        const sigCheck = verifyManifestSignature(mfObj);
        syncedModels.push({
          uid: `${node.node_id}_${item.id}`,
          node_id: node.node_id,
          remote_model_id: item.id,
          name: String(item.name || item.id).slice(0, 120),
          type: String(item.type || 'other').slice(0, 32),
          base_model: String(item.base_model || 'unknown').slice(0, 160),
          creator: String(item.creator || 'unknown').slice(0, 100),
          license: String(item.license || 'CC-BY-4.0').slice(0, 64),
          commercial_use: item.commercial_use ? 1 : 0,
          file_hash: item.file_hash,
          size_bytes: typeof item.size_bytes === 'number' ? item.size_bytes : 0,
          signature_valid: sigCheck.valid ? 1 : 0,
          download_url: downloadUrl.toString(),
          manifest_url: manifestUrl.toString(),
          manifest_json: JSON.stringify(mfObj),
          synced_at: now,
        });
      }

      store.replaceNodeFederatedModels(node.node_id, syncedModels);
      const updatedNode: StoredFederationNode = {
        ...node,
        name: typeof catalog.name === 'string' && catalog.name.trim() ? catalog.name.trim().slice(0, 100) : node.name,
        status: 'online',
        public_key: typeof catalog.public_key === 'string' ? catalog.public_key : node.public_key,
        model_count: syncedModels.length,
        last_sync_at: now,
        last_error: null,
      };
      store.upsertFederationNode(updatedNode);
      return { node: updatedNode, synced_models: syncedModels.length, error: null };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Federation sync failed';
      const failedNode: StoredFederationNode = {
        ...node,
        status: 'error',
        last_sync_at: now,
        last_error: message.slice(0, 300),
      };
      store.upsertFederationNode(failedNode);
      return { node: failedNode, synced_models: 0, error: message };
    }
  }

  apiRouter.get('/federation/catalog.json', (_req: Request, res: Response) => {
    const activeModels = store
      .listModels()
      .filter((m) => m.status !== 'withdrawn')
      .map((m) => {
        let manifest: Record<string, unknown> = {};
        if (fs.existsSync(m.manifest_path)) {
          try {
            manifest = JSON.parse(fs.readFileSync(m.manifest_path, 'utf-8')) as Record<string, unknown>;
          } catch {
            manifest = {};
          }
        }
        return {
          id: m.id,
          name: m.name,
          type: m.type,
          base_model: m.base_model,
          creator: m.creator,
          license: m.license,
          commercial_use: Boolean(m.commercial_use),
          status: m.status || 'active',
          file_hash: m.file_hash,
          size_bytes: m.size_bytes,
          signature_valid: Boolean(m.signature_valid),
          created_at: m.created_at,
          download_path: `/models/${m.id}/download`,
          manifest_path: `/models/${m.id}/manifest`,
          manifest,
        };
      });

    res.json({
      protocol: 'lora-commons-fed/v1',
      node_id: 'local',
      name: nodeName,
      key_id: nodeKeys.keyId,
      public_key: nodeKeys.publicKeyPem,
      generated_at: new Date().toISOString(),
      models: activeModels,
    });
  });

  apiRouter.get('/federation/nodes', (req: Request, res: Response) => {
    const host = req.get('host') ?? 'localhost:3000';
    const proto = req.protocol || 'http';
    const localNode = {
      id: 'local',
      name: nodeName,
      url: `${proto}://${host}`,
      status: 'online',
      key_id: nodeKeys.keyId,
      public_key: nodeKeys.publicKeyPem,
      models: store.countModels(),
    };
    const peers = store.listFederationNodes();
    res.json({
      local_node: localNode,
      peers,
      nodes: [localNode, ...peers],
    });
  });

  apiRouter.post('/federation/nodes', mutateLimiter, async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const rawTrust = typeof req.body?.trust_level === 'string' ? req.body.trust_level.trim() : 'community';
    const allowedTrust = new Set(['verified', 'community', 'sandbox']);
    const trustLevel = allowedTrust.has(rawTrust) ? rawTrust : 'community';

    if (!rawUrl) {
      res.status(400).json({ detail: 'Peer node url is required' });
      return;
    }

    let parsed: URL;
    try {
      parsed = await verifyPeerUrl(rawUrl);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Blocked or invalid peer URL' });
      return;
    }

    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    const normalizedUrl = `${parsed.origin}${cleanPath}`;
    const nodeId = `fed_${crypto.createHash('sha256').update(normalizedUrl).digest('hex').slice(0, 8)}`;
    const now = new Date().toISOString();

    const initialNode: StoredFederationNode = {
      node_id: nodeId,
      name: rawName.slice(0, 100) || parsed.hostname,
      url: normalizedUrl,
      trust_level: trustLevel,
      status: 'pending',
      public_key: '',
      model_count: 0,
      last_sync_at: null,
      last_error: null,
      created_at: now,
    };
    store.upsertFederationNode(initialNode);
    const persisted = store.getFederationNode(nodeId) ?? initialNode;
    const syncOutcome = await syncFederationNode(persisted);

    res.json({
      node: syncOutcome.node,
      synced_models: syncOutcome.synced_models,
      sync_error: syncOutcome.error,
    });
  });

  apiRouter.post('/federation/nodes/:node_id/sync', mutateLimiter, async (req: Request, res: Response) => {
    const nodeId = String(req.params.node_id);
    if (!isValidShortId(nodeId)) {
      res.status(400).json({ detail: 'Invalid node ID' });
      return;
    }
    const node = store.getFederationNode(nodeId);
    if (!node) {
      res.status(404).json({ detail: 'Federation node not found' });
      return;
    }
    const syncOutcome = await syncFederationNode(node);
    res.json(syncOutcome);
  });

  apiRouter.delete('/federation/nodes/:node_id', mutateLimiter, (req: Request, res: Response) => {
    const nodeId = String(req.params.node_id);
    if (!isValidShortId(nodeId)) {
      res.status(400).json({ detail: 'Invalid node ID' });
      return;
    }
    const deleted = store.deleteFederationNode(nodeId);
    if (!deleted) {
      res.status(404).json({ detail: 'Federation node not found' });
      return;
    }
    res.json({ deleted: true, node_id: nodeId });
  });

  apiRouter.get('/federation/models', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const nodeFilter = typeof req.query.node_id === 'string' ? req.query.node_id.trim() : '';
    const peerMap = new Map(store.listFederationNodes().map((n) => [n.node_id, n]));

    let items = store.listFederatedModels().map((m) => ({
      uid: m.uid,
      node_id: m.node_id,
      node_name: peerMap.get(m.node_id)?.name ?? m.node_id,
      remote_model_id: m.remote_model_id,
      name: m.name,
      type: m.type,
      base_model: m.base_model,
      creator: m.creator,
      license: m.license,
      commercial_use: Boolean(m.commercial_use),
      file_hash: m.file_hash,
      size_bytes: m.size_bytes,
      signature_valid: Boolean(m.signature_valid),
      download_url: m.download_url,
      manifest_url: m.manifest_url,
      synced_at: m.synced_at,
    }));

    if (nodeFilter) {
      items = items.filter((m) => m.node_id === nodeFilter);
    }
    if (q) {
      items = items.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.creator.toLowerCase().includes(q) ||
          m.base_model.toLowerCase().includes(q) ||
          m.node_name.toLowerCase().includes(q)
      );
    }
    res.json({ models: items });
  });

  apiRouter.post('/federation/models/:uid/mirror', mutateLimiter, async (req: Request, res: Response) => {
    const uid = String(req.params.uid);
    if (!isValidShortId(uid)) {
      res.status(400).json({ detail: 'Invalid federated model ID' });
      return;
    }
    const fedModel = store.getFederatedModel(uid);
    if (!fedModel) {
      res.status(404).json({ detail: 'Federated model not found' });
      return;
    }
    const peerNode = store.getFederationNode(fedModel.node_id);
    if (!peerNode) {
      res.status(404).json({ detail: 'Parent federation node not found' });
      return;
    }

    try {
      await verifyPeerUrl(fedModel.download_url);
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Blocked mirror download URL' });
      return;
    }

    let tmpFilePath: string | null = null;
    try {
      const resp = await peerFetch(fedModel.download_url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (!resp.ok) {
        res.status(502).json({ detail: `Remote node failed download with HTTP ${resp.status}` });
        return;
      }

      const buf = await readResponseBytesWithLimit(resp, 250 * 1024 * 1024);
      const actualDigest = `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
      if (actualDigest !== fedModel.file_hash) {
        res.status(422).json({
          detail: `SHA-256 verification failed: expected ${fedModel.file_hash}, got ${actualDigest}`,
        });
        return;
      }

      tmpFilePath = path.join(uploadTmpDir, `mirror-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.safetensors`);
      fs.writeFileSync(tmpFilePath, buf);

      const inspection = inspectSafetensorsFile(tmpFilePath);
      if (!inspection.valid) {
        res.status(422).json({
          detail: inspection.error || 'Downloaded artifact failed Safetensors header safety check',
        });
        return;
      }

      const localModelId = crypto.randomUUID().slice(0, 8);
      const slug = fedModel.name.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'lora';
      const destModelPath = resolveInsideDir(modelsDir, `${localModelId}_${slug}.safetensors`);
      const destMfPath = resolveInsideDir(manifestsDir, `${localModelId}.json`);
      if (!destModelPath || !destMfPath) {
        res.status(500).json({ detail: 'Invalid local mirror storage paths' });
        return;
      }

      fs.copyFileSync(tmpFilePath, destModelPath);

      let parsedManifest: Record<string, unknown> = {};
      try {
        parsedManifest = JSON.parse(fedModel.manifest_json) as Record<string, unknown>;
      } catch {
        parsedManifest = {};
      }
      const sigCheck = verifyManifestSignature(parsedManifest);
      const manifestToSave: Record<string, unknown> = sigCheck.valid
        ? parsedManifest
        : {
            ...parsedManifest,
            name: parsedManifest.name ?? fedModel.name,
            type: parsedManifest.type ?? fedModel.type,
            base_model: parsedManifest.base_model ?? fedModel.base_model,
            creator: parsedManifest.creator ?? fedModel.creator,
            license: parsedManifest.license ?? fedModel.license,
            file_hash: actualDigest,
            status: 'active',
            source_node: peerNode.name,
          };
      // Preserve verified remote Ed25519 signature bytes intact; track mirror source in SQLite
      fs.writeFileSync(destMfPath, JSON.stringify(manifestToSave, null, 2), 'utf-8');

      const storedModel: StoredModel = {
        id: localModelId,
        name: fedModel.name,
        type: fedModel.type,
        base_model: fedModel.base_model,
        creator: fedModel.creator,
        license: fedModel.license,
        commercial_use: fedModel.commercial_use,
        status: 'active',
        signature_valid: sigCheck.valid ? 1 : 0,
        source_node: peerNode.name,
        file_path: destModelPath,
        manifest_path: destMfPath,
        file_hash: actualDigest,
        size_bytes: buf.length,
        safetensors_json: JSON.stringify(inspection),
        created_at: new Date().toISOString(),
      };
      store.upsertModel(storedModel);

      res.json({
        mirrored: true,
        entry: serializeModel(storedModel),
        signature_verification: sigCheck,
      });
    } catch (err) {
      res.status(502).json({ detail: err instanceof Error ? err.message : 'Mirror download failed' });
    } finally {
      if (tmpFilePath && fs.existsSync(tmpFilePath)) {
        fs.rmSync(tmpFilePath, { force: true });
      }
    }
  });

  app.use('/api', apiRouter);
  app.use('/', apiRouter);

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(status).json({ detail: `Upload error: ${err.message}` });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ detail: 'Invalid JSON request body' });
      return;
    }
    next(err);
  });

  return {
    app,
    store,
    nodeKeyId: nodeKeys.keyId,
    dirs: { dataDir, datasetsDir, modelsDir, manifestsDir },
  };
}
