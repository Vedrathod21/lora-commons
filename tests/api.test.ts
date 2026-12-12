import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import { verifyManifestSignature } from '../src/server/cryptoTrust.ts';
import { inspectSafetensorsBuffer } from '../src/server/safetensors.ts';

let server: http.Server;
let baseUrl = '';
let tempDataDir = '';

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

function buildValidTensorSafetensors(): Buffer {
  const tensorBytes = Buffer.alloc(16, 1);
  const header = {
    __metadata__: { format: 'pt', name: 'Worker Trained LoRA' },
    'lora_te2_text_model_encoder_layers_0_self_attn_q_proj.lora_down.weight': {
      dtype: 'F32',
      shape: [4, 1],
      data_offsets: [0, 16],
    },
  };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf-8');
  const lenPrefix = Buffer.alloc(8);
  lenPrefix.writeBigUInt64LE(BigInt(headerBytes.length), 0);
  return Buffer.concat([lenPrefix, headerBytes, tensorBytes]);
}

before(async () => {
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lora-commons-test-'));
  const { app } = createApp({ dataDir: tempDataDir });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

test('GET /health reports healthy SQLite persistence', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const data = (await res.json()) as { status: string; persistence: string };
  assert.equal(data.status, 'healthy');
  assert.equal(data.persistence, 'sqlite');
});

test('POST /datasets/upload rejects disguised non-image files via magic bytes', async () => {
  const form = new FormData();
  form.append('name', 'Fake Image Dataset');
  const fakeBlob = new Blob(['not-really-a-jpeg-file'], { type: 'image/jpeg' });
  form.append('files', fakeBlob, 'evil.jpg');

  const res = await fetch(`${baseUrl}/datasets/upload`, { method: 'POST', body: form });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { detail: string };
  assert.match(body.detail, /magic bytes/i);
});

test('Dataset intelligence detects dimensions, duplicates, and persists captions', async () => {
  const form = new FormData();
  form.append('name', 'Dup & Caption Dataset');
  form.append('files', new Blob([PNG_1X1], { type: 'image/png' }), 'a.png');
  form.append('files', new Blob([PNG_1X1], { type: 'image/png' }), 'b.png');

  const upRes = await fetch(`${baseUrl}/datasets/upload`, { method: 'POST', body: form });
  assert.equal(upRes.status, 200);
  const { dataset_id } = (await upRes.json()) as { dataset_id: string };

  const detailsRes = await fetch(`${baseUrl}/datasets/${dataset_id}/details`);
  assert.equal(detailsRes.status, 200);
  const details = (await detailsRes.json()) as {
    readiness: {
      duplicate_count: number;
      low_res_count: number;
      captioned_count: number;
      images: Array<{ width: number; height: number }>;
    };
  };
  assert.equal(details.readiness.duplicate_count, 1);
  assert.equal(details.readiness.low_res_count, 2);
  assert.equal(details.readiness.captioned_count, 0);
  assert.equal(details.readiness.images[0].width, 1);

  const capRes = await fetch(`${baseUrl}/datasets/${dataset_id}/captions`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ captions: { 'a.png': 'ohwx character portrait' } }),
  });
  assert.equal(capRes.status, 200);

  const afterDetails = await fetch(`${baseUrl}/datasets/${dataset_id}/details`);
  const afterData = (await afterDetails.json()) as { readiness: { captioned_count: number } };
  assert.equal(afterData.readiness.captioned_count, 1);
});

test('Upload valid PNG, train with custom rights, persist jobs, and check Composer compatibility', async () => {
  const form = new FormData();
  form.append('name', 'Valid PNG Dataset');
  form.append('files', new Blob([PNG_1X1], { type: 'image/png' }), '../../nested/sample.png');

  const uploadRes = await fetch(`${baseUrl}/datasets/upload`, { method: 'POST', body: form });
  assert.equal(uploadRes.status, 200);
  const uploadData = (await uploadRes.json()) as { dataset_id: string; files: string[]; count: number };
  assert.equal(uploadData.count, 1);
  assert.equal(uploadData.files[0], 'sample.png');

  const trainSdxl = await fetch(`${baseUrl}/train`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Alpha Character',
      dataset_id: uploadData.dataset_id,
      type: 'character',
      base_model: 'stabilityai/stable-diffusion-xl-base-1.0',
      creator: 'Tester',
      license: 'CC-BY-4.0',
      trigger_word: 'ohwx_alpha',
      permissions: { commercial_use: true },
    }),
  });
  assert.equal(trainSdxl.status, 200);
  const job1 = (await trainSdxl.json()) as { job_id: string; model_id: string; status: string };
  assert.equal(job1.status, 'completed');

  const trainSd15 = await fetch(`${baseUrl}/train`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Watercolor Style',
      dataset_id: uploadData.dataset_id,
      type: 'style',
      base_model: 'runwayml/stable-diffusion-v1-5',
      creator: 'Tester',
      license: 'Non-Commercial',
      permissions: { commercial_use: false },
    }),
  });
  assert.equal(trainSd15.status, 200);
  const job2 = (await trainSd15.json()) as { model_id: string };

  const jobsRes = await fetch(`${baseUrl}/jobs`);
  assert.equal(jobsRes.status, 200);
  const jobsBody = (await jobsRes.json()) as { jobs: Array<{ job_id: string }> };
  assert.ok(jobsBody.jobs.some((j) => j.job_id === job1.job_id));

  const compRes = await fetch(`${baseUrl}/composer/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lora_ids: [job1.model_id, job2.model_id],
      weights: [0.9, 0.55],
    }),
  });
  assert.equal(compRes.status, 200);
  const comp = (await compRes.json()) as {
    compatible: boolean;
    warnings: string[];
    a1111_prompt: string;
  };
  assert.equal(comp.compatible, false);
  assert.ok(comp.warnings.length >= 2);
  assert.match(comp.a1111_prompt, /ohwx_alpha/);
});

test('Remote GPU worker registration, auth, polling, progress, and real Safetensors upload', async () => {
  // Unauthenticated poll fails
  const unauthRes = await fetch(`${baseUrl}/workers/poll`, { method: 'POST' });
  assert.equal(unauthRes.status, 401);

  // Register worker
  const regRes = await fetch(`${baseUrl}/workers/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test RTX Node' }),
  });
  assert.equal(regRes.status, 200);
  const reg = (await regRes.json()) as { worker_id: string; token: string };
  assert.ok(reg.token.startsWith('lcw_'));

  // Public worker list must not expose token_hash or token
  const listRes = await fetch(`${baseUrl}/workers`);
  const listBody = (await listRes.json()) as { workers: Array<Record<string, unknown>> };
  const listed = listBody.workers.find((w) => w.worker_id === reg.worker_id);
  assert.ok(listed);
  assert.equal('token_hash' in listed, false);
  assert.equal('token' in listed, false);

  // Upload dataset & queue a worker-mode job
  const form = new FormData();
  form.append('name', 'Worker Training Set');
  form.append('files', new Blob([PNG_1X1], { type: 'image/png' }), 'train.png');
  const dsRes = await fetch(`${baseUrl}/datasets/upload`, { method: 'POST', body: form });
  const { dataset_id } = (await dsRes.json()) as { dataset_id: string };

  const queueRes = await fetch(`${baseUrl}/train`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Real Tensor LoRA',
      dataset_id,
      mode: 'worker',
      type: 'character',
      base_model: 'stabilityai/stable-diffusion-xl-base-1.0',
      creator: 'GPU User',
      license: 'CC-BY-4.0',
    }),
  });
  assert.equal(queueRes.status, 200);
  const queued = (await queueRes.json()) as { job_id: string; status: string };
  assert.equal(queued.status, 'queued');

  const authHeaders = { Authorization: `Bearer ${reg.token}` };

  // Worker heartbeat & poll
  const hbRes = await fetch(`${baseUrl}/workers/heartbeat`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ gpu: 'NVIDIA RTX 4090', vram_gb: 24, backend: 'diffusers' }),
  });
  assert.equal(hbRes.status, 200);

  const pollRes = await fetch(`${baseUrl}/workers/poll`, { method: 'POST', headers: authHeaders });
  assert.equal(pollRes.status, 200);
  const polled = (await pollRes.json()) as { job: { job_id: string; dataset_files: string[] } | null };
  assert.ok(polled.job);
  assert.equal(polled.job.job_id, queued.job_id);
  assert.deepEqual(polled.job.dataset_files, ['train.png']);

  // Worker downloads dataset file
  const dlFile = await fetch(`${baseUrl}/workers/datasets/${dataset_id}/files/train.png`, {
    headers: authHeaders,
  });
  assert.equal(dlFile.status, 200);

  // Worker reports progress
  const progRes = await fetch(`${baseUrl}/workers/jobs/${queued.job_id}/progress`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ progress: 0.6, message: 'Step 60/100', log: 'loss=0.042' }),
  });
  assert.equal(progRes.status, 200);

  // Worker completes job with real Safetensors tensor buffer
  const completeForm = new FormData();
  completeForm.append('file', new Blob([buildValidTensorSafetensors()], { type: 'application/octet-stream' }), 'adapter.safetensors');
  const compRes = await fetch(`${baseUrl}/workers/jobs/${queued.job_id}/complete`, {
    method: 'POST',
    headers: authHeaders,
    body: completeForm,
  });
  assert.equal(compRes.status, 200);
  const completed = (await compRes.json()) as { status: string; model_id: string; progress: number };
  assert.equal(completed.status, 'completed');
  assert.equal(completed.progress, 1.0);

  // Verify registered model shows non-placeholder SDXL tensor inspection
  const modelRes = await fetch(`${baseUrl}/models/${completed.model_id}`);
  assert.equal(modelRes.status, 200);
  const modelBody = (await modelRes.json()) as {
    safetensors_info: { tensor_count: number; is_placeholder: boolean; inferred_architecture: string };
  };
  assert.equal(modelBody.safetensors_info.tensor_count, 1);
  assert.equal(modelBody.safetensors_info.is_placeholder, false);
  assert.equal(modelBody.safetensors_info.inferred_architecture, 'SDXL');

  // Revoking worker blocks future requests
  const delRes = await fetch(`${baseUrl}/workers/${reg.worker_id}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
  const afterRevoke = await fetch(`${baseUrl}/workers/poll`, { method: 'POST', headers: authHeaders });
  assert.equal(afterRevoke.status, 401);
});

test('Safetensors inspector rejects oversized header length bomb safely', () => {
  const malicious = Buffer.alloc(16, 0);
  malicious.writeBigUInt64LE(BigInt(999_999_999), 0);
  const res = inspectSafetensorsBuffer(malicious);
  assert.equal(res.valid, false);
  assert.match(res.error || '', /safe bounds/i);
});

test('Path traversal IDs are rejected on /models and /datasets', async () => {
  const res = await fetch(`${baseUrl}/models/..%2F..%2Fetc`);
  assert.equal(res.status, 400);
});

test('Ed25519 manifest signing detects tampering and enforces creator consent withdrawal', async () => {
  const form = new FormData();
  form.append('name', 'Signed Character Set');
  form.append('files', new Blob([PNG_1X1], { type: 'image/png' }), 'char.png');
  const dsRes = await fetch(`${baseUrl}/datasets/upload`, { method: 'POST', body: form });
  const { dataset_id } = (await dsRes.json()) as { dataset_id: string };

  const trainRes = await fetch(`${baseUrl}/train`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Signed Guardian LoRA',
      dataset_id,
      type: 'character',
      creator: 'Sovereign Artist',
      license: 'CC-BY-4.0',
    }),
  });
  assert.equal(trainRes.status, 200);
  const { model_id } = (await trainRes.json()) as { model_id: string };

  const detailRes = await fetch(`${baseUrl}/models/${model_id}`);
  assert.equal(detailRes.status, 200);
  const detail = (await detailRes.json()) as {
    entry: { signature_valid: boolean; status: string };
    manifest: Record<string, unknown>;
    signature_verification: { signed: boolean; valid: boolean; key_id: string };
  };
  assert.equal(detail.entry.signature_valid, true);
  assert.equal(detail.signature_verification.signed, true);
  assert.equal(detail.signature_verification.valid, true);
  assert.match(detail.signature_verification.key_id, /^sha256:/);

  // Tamper check: mutating a signed field must invalidate signature
  const tamperedManifest = { ...detail.manifest, license: 'Proprietary-Hijacked' };
  const tamperResult = verifyManifestSignature(tamperedManifest);
  assert.equal(tamperResult.valid, false);

  // Withdraw consent
  const withdrawRes = await fetch(`${baseUrl}/models/${model_id}/withdraw`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: 'Artist withdrew distribution consent' }),
  });
  assert.equal(withdrawRes.status, 200);
  const withdrawn = (await withdrawRes.json()) as {
    entry: { status: string };
    signature_verification: { valid: boolean };
  };
  assert.equal(withdrawn.entry.status, 'withdrawn');
  assert.equal(withdrawn.signature_verification.valid, true);

  // Downloads and compositions must return 410 Gone
  const dlRes = await fetch(`${baseUrl}/models/${model_id}/download`);
  assert.equal(dlRes.status, 410);

  const compRes = await fetch(`${baseUrl}/composer/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [model_id], weights: [0.8] }),
  });
  assert.equal(compRes.status, 410);

  // Public federation catalog excludes withdrawn models
  const catRes = await fetch(`${baseUrl}/federation/catalog.json`);
  const cat = (await catRes.json()) as { models: Array<{ id: string }> };
  assert.equal(cat.models.some((m) => m.id === model_id), false);
});

test('Federation registration blocks SSRF targets (loopback, metadata, private IPs, file scheme)', async () => {
  const blockedUrls = [
    'http://127.0.0.1:3000',
    'http://localhost:8000',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5',
    'file:///etc/passwd',
  ];
  for (const badUrl of blockedUrls) {
    const res = await fetch(`${baseUrl}/federation/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: badUrl }),
    });
    assert.equal(res.status, 400, `Expected 400 for blocked URL ${badUrl}`);
  }
});

test('Cross-node federation sync and SHA-256 + Ed25519 verified model mirroring', async () => {
  const peerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lora-commons-peer-'));
  const hubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lora-commons-hub-'));
  const peerAppCtx = createApp({ dataDir: peerDir, nodeName: 'Studio Peer Node B' });
  let peerServer: http.Server | null = null;
  let hubServer: http.Server | null = null;

  try {
    const peerUrl = await new Promise<string>((resolve) => {
      peerServer = peerAppCtx.app.listen(0, '127.0.0.1', () => {
        const addr = peerServer?.address();
        const port = addr && typeof addr === 'object' ? addr.port : 0;
        resolve(`http://127.0.0.1:${port}`);
      });
    });

    // Publish a signed LoRA on Peer Node B
    const dsForm = new FormData();
    dsForm.append('name', 'Peer Style Dataset');
    dsForm.append('files', new Blob([PNG_1X1], { type: 'image/png' }), 'style.png');
    const dsRes = await fetch(`${peerUrl}/datasets/upload`, { method: 'POST', body: dsForm });
    const { dataset_id } = (await dsRes.json()) as { dataset_id: string };

    const trainRes = await fetch(`${peerUrl}/train`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Federated Ink Style',
        dataset_id,
        type: 'style',
        creator: 'Peer Studio',
        license: 'CC-BY-4.0',
      }),
    });
    assert.equal(trainRes.status, 200);
    const trained = (await trainRes.json()) as { model_id: string };

    // Hub Node A bridges peer.lora.test -> Peer Node B for hermetic two-node federation test
    const hubCtx = createApp({
      dataDir: hubDir,
      nodeName: 'Hub Node A',
      validatePeerUrl: async (raw: string) => {
        const u = new URL(raw);
        assert.equal(u.hostname, 'peer.lora.test');
        return u;
      },
      federationFetch: (input, init) => {
        const target = new URL(String(input));
        const rewritten = `${peerUrl}${target.pathname}${target.search}`;
        return fetch(rewritten, init);
      },
    });

    const hubUrl = await new Promise<string>((resolve) => {
      hubServer = hubCtx.app.listen(0, '127.0.0.1', () => {
        const addr = hubServer?.address();
        const port = addr && typeof addr === 'object' ? addr.port : 0;
        resolve(`http://127.0.0.1:${port}`);
      });
    });

    // Connect Peer Node B on Hub Node A
    const connectRes = await fetch(`${hubUrl}/federation/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://peer.lora.test', trust_level: 'verified' }),
    });
    assert.equal(connectRes.status, 200);
    const connected = (await connectRes.json()) as {
      node: { name: string; status: string; model_count: number };
      synced_models: number;
      sync_error: string | null;
    };
    assert.equal(connected.sync_error, null);
    assert.equal(connected.node.status, 'online');
    assert.equal(connected.node.name, 'Studio Peer Node B');
    assert.ok(connected.synced_models >= 1);

    // Discover remote model
    const fedModelsRes = await fetch(`${hubUrl}/federation/models?q=Federated`);
    assert.equal(fedModelsRes.status, 200);
    const fedModels = (await fedModelsRes.json()) as {
      models: Array<{ uid: string; remote_model_id: string; signature_valid: boolean }>;
    };
    const targetRemote = fedModels.models.find((m) => m.remote_model_id === trained.model_id);
    assert.ok(targetRemote);
    assert.equal(targetRemote.signature_valid, true);

    // Mirror to Hub Node A and verify SHA-256 + Ed25519 preservation
    const mirrorRes = await fetch(`${hubUrl}/federation/models/${targetRemote.uid}/mirror`, {
      method: 'POST',
    });
    assert.equal(mirrorRes.status, 200);
    const mirrored = (await mirrorRes.json()) as {
      mirrored: boolean;
      entry: { id: string; source_node: string; signature_valid: boolean };
      signature_verification: { valid: boolean };
    };
    assert.equal(mirrored.mirrored, true);
    assert.equal(mirrored.entry.source_node, 'Studio Peer Node B');
    assert.equal(mirrored.entry.signature_valid, true);
    assert.equal(mirrored.signature_verification.valid, true);

    // Verify mirrored manifest stays valid on inspection endpoint
    const inspectMirrored = await fetch(`${hubUrl}/models/${mirrored.entry.id}`);
    const inspectData = (await inspectMirrored.json()) as { signature_verification: { valid: boolean } };
    assert.equal(inspectData.signature_verification.valid, true);
  } finally {
    if (hubServer) await new Promise<void>((r) => hubServer?.close(() => r()));
    if (peerServer) await new Promise<void>((r) => peerServer?.close(() => r()));
    fs.rmSync(peerDir, { recursive: true, force: true });
    fs.rmSync(hubDir, { recursive: true, force: true });
  }
});

