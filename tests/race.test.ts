import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { AppContext } from '../src/server/app.ts';
import { loadOrCreateNodeKeyPair, signManifest } from '../src/server/cryptoTrust.ts';

let server: http.Server;
let baseUrl = '';
let tempDataDir = '';
let ctx: AppContext;

function buildPlaceholderSafetensors(name: string): Buffer {
  const header = {
    __metadata__: {
      format: 'pt',
      name,
    },
  };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf-8');
  const lenPrefix = Buffer.alloc(8);
  lenPrefix.writeBigUInt64LE(BigInt(headerBytes.length), 0);
  return Buffer.concat([lenPrefix, headerBytes, Buffer.alloc(64, 0)]);
}

function sha256Buffer(buf: Buffer): string {
  return `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
}

function registerSyntheticAdapter(opts: {
  id: string;
  name: string;
  creator: string;
  baseModel?: string;
  license: string;
  permissions?: Record<string, unknown>;
  rightsPolicy?: Record<string, unknown>;
  attributionRequired?: boolean;
  sign?: boolean;
  tamperSignature?: boolean;
  omitManifest?: boolean;
  legacyUnsigned?: boolean;
}): { id: string; modelPath: string; manifestPath: string } {
  const baseModel = opts.baseModel ?? 'stabilityai/stable-diffusion-xl-base-1.0';
  const slug = opts.name.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
  const modelPath = path.join(ctx.dirs.modelsDir, `${opts.id}_${slug}.safetensors`);
  const manifestPath = path.join(ctx.dirs.manifestsDir, `${opts.id}.json`);
  const buf = buildPlaceholderSafetensors(opts.name);
  fs.writeFileSync(modelPath, buf);
  const fileHash = sha256Buffer(buf);
  const now = new Date().toISOString();

  const permissions = opts.permissions ?? {
    personal_use: true,
    commercial_use: true,
    redistribution: true,
    derivatives: true,
  };

  let sigValid = 0;

  if (!opts.omitManifest) {
    const manifest: Record<string, unknown> = {
      ...(opts.legacyUnsigned ? {} : { schema_version: '1.2.0' }),
      name: opts.name,
      version: '1.0.0',
      type: 'character',
      base_model: baseModel,
      format: 'safetensors',
      creator: opts.creator,
      license: opts.license,
      permissions,
      attribution_required: opts.attributionRequired ?? true,
      ...(opts.rightsPolicy ? { rights_policy: opts.rightsPolicy } : {}),
      dataset_provenance: ['ds_test01'],
      parent_models: [],
      file_hash: fileHash,
      status: 'active',
      source_node: 'local',
      signature: null,
      created_at: now,
      cloud_dynasty: {
        brand: 'Cloud Dynasty',
        project: 'LoRA Commons',
        edition: opts.legacyUnsigned ? 'MVP-0.1' : 'Level-3',
      },
    };

    if (opts.sign !== false && !opts.legacyUnsigned) {
      const keys = loadOrCreateNodeKeyPair(tempDataDir);
      manifest.signature = signManifest(manifest, keys);
      sigValid = 1;
      if (opts.tamperSignature) {
        manifest.creator = 'Tampered Impostor';
        sigValid = 0;
      }
    }

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
  }

  ctx.store.upsertModel({
    id: opts.id,
    name: opts.name,
    type: 'character',
    base_model: baseModel,
    creator: opts.creator,
    license: opts.license,
    commercial_use: permissions.commercial_use === true ? 1 : 0,
    status: 'active',
    signature_valid: sigValid,
    source_node: 'local',
    file_path: modelPath,
    manifest_path: manifestPath,
    file_hash: fileHash,
    size_bytes: buf.length,
    safetensors_json: JSON.stringify({ valid: true, tensor_count: 0, is_placeholder: true, inferred_architecture: 'Demo Placeholder (0 tensors)' }),
    created_at: now,
  });

  return { id: opts.id, modelPath, manifestPath };
}

before(async () => {
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lora-commons-race-'));
  ctx = createApp({ dataDir: tempDataDir });
  await new Promise<void>((resolve) => {
    server = ctx.app.listen(0, '127.0.0.1', () => {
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

test('Case A & Case E: Compatible permissive adapters (MIT + CC-BY-4.0) return ALLOW, preserve both attributions, and create signed Rights Manifest v2.0', async () => {
  const a1 = registerSyntheticAdapter({
    id: 'casea_mit1',
    name: 'MIT Linework',
    creator: 'Alice Studio',
    license: 'MIT',
  });
  const a2 = registerSyntheticAdapter({
    id: 'casea_ccby',
    name: 'CCBY Lighting',
    creator: 'Bob Lab',
    license: 'CC-BY-4.0',
  });

  const evalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lora_ids: [a1.id, a2.id],
      weights: [0.8, 0.7],
      requested_operation: 'commercial_use',
    }),
  });
  assert.equal(evalRes.status, 200);
  const evalBody = (await evalRes.json()) as {
    evaluation: {
      evaluation_id: string;
      overall_decision: string;
      technical_compatibility: { compatible: boolean };
      licensing_compatibility: {
        decision: string;
        attribution_obligations: Array<{ adapter_id: string; creator: string; license: string }>;
      };
      required_acknowledgements: Array<{ id: string }>;
    };
  };

  assert.equal(evalBody.evaluation.overall_decision, 'ALLOW');
  assert.equal(evalBody.evaluation.technical_compatibility.compatible, true);
  assert.equal(evalBody.evaluation.licensing_compatibility.decision, 'ALLOW');
  // Case E: both parent attributions preserved, never collapsed into one
  assert.equal(evalBody.evaluation.licensing_compatibility.attribution_obligations.length, 2);

  // Creating without required attribution acknowledgement must fail with 400
  const unackedRes = await fetch(`${baseUrl}/api/rights/create-composition-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      evaluation_id: evalBody.evaluation.evaluation_id,
      name: 'MIT + CCBY Blend',
      creator: 'Composer Tester',
      acknowledgements: [],
    }),
  });
  assert.equal(unackedRes.status, 400);

  // Creating with explicit acknowledgement succeeds and creates v2.0 manifest
  const createRes = await fetch(`${baseUrl}/api/rights/create-composition-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      evaluation_id: evalBody.evaluation.evaluation_id,
      name: 'MIT + CCBY Blend',
      creator: 'Composer Tester',
      acknowledgements: evalBody.evaluation.required_acknowledgements.map((r) => r.id),
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as {
    composition_id: string;
    manifest_version: string;
    manifest: {
      manifest_version: string;
      artifact_type: string;
      composition: {
        preserved_licenses: Array<{ original_license_id: string }>;
        preserved_attributions: Array<{ creator: string }>;
      };
    };
  };
  assert.equal(created.manifest_version, '2.0');
  assert.equal(created.manifest.artifact_type, 'composed_lora');
  assert.equal(created.manifest.composition.preserved_licenses.length, 2);
  assert.equal(created.manifest.composition.preserved_attributions.length, 2);

  // Validate generated v2.0 manifest via /api/rights/validate-manifest
  const valRes = await fetch(`${baseUrl}/api/rights/validate-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ manifest: created.manifest }),
  });
  assert.equal(valRes.status, 200);
  const valBody = (await valRes.json()) as { valid: boolean; manifest_version: string; signature_verification: { valid: boolean } };
  assert.equal(valBody.valid, true);
  assert.equal(valBody.manifest_version, '2.0');
  assert.equal(valBody.signature_verification.valid, true);

  // Fetch persisted composition & provenance endpoints
  const getComp = await fetch(`${baseUrl}/api/rights/composition/${created.composition_id}`);
  assert.equal(getComp.status, 200);
  const getProv = await fetch(`${baseUrl}/api/rights/provenance/${created.composition_id}`);
  assert.equal(getProv.status, 200);
  const provBody = (await getProv.json()) as { parent_ids: string[]; preserved_attributions: unknown[] };
  assert.deepEqual(provBody.parent_ids, [a1.id, a2.id]);
  assert.equal(provBody.preserved_attributions.length, 2);
});

test('Case B: Mixed commercial + non-commercial blocks commercial_use (403 on backend) while permitting local_composition with WARN & acknowledgement', async () => {
  const comm = registerSyntheticAdapter({
    id: 'caseb_comm',
    name: 'Commercial Base',
    creator: 'Studio C',
    license: 'CC-BY-4.0',
  });
  const nc = registerSyntheticAdapter({
    id: 'caseb_nc01',
    name: 'Research NC',
    creator: 'Academic D',
    license: 'CC-BY-NC-4.0',
    permissions: { personal_use: true, commercial_use: false, redistribution: true, derivatives: true },
  });

  // Commercial evaluation -> BLOCK
  const commEvalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lora_ids: [comm.id, nc.id],
      weights: [0.8, 0.5],
      requested_operation: 'commercial_use',
    }),
  });
  assert.equal(commEvalRes.status, 200);
  const commEval = (await commEvalRes.json()) as { evaluation: { evaluation_id: string; overall_decision: string } };
  assert.equal(commEval.evaluation.overall_decision, 'BLOCK');

  // Backend policy enforcement must reject creating a commercial_use composition even if client tries
  const blockedCreate = await fetch(`${baseUrl}/api/rights/create-composition-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      evaluation_id: commEval.evaluation.evaluation_id,
      name: 'Illegal Commercial Mix',
      creator: 'Bad Actor',
      acknowledgements: ['ack_preserve_attributions', 'ack_non_commercial'],
    }),
  });
  assert.equal(blockedCreate.status, 403);

  // Local composition -> WARN and creatable after acknowledgements
  const localEvalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lora_ids: [comm.id, nc.id],
      weights: [0.8, 0.5],
      requested_operation: 'local_composition',
    }),
  });
  const localEval = (await localEvalRes.json()) as {
    evaluation: {
      evaluation_id: string;
      overall_decision: string;
      operations: { commercial_use: { decision: string }; local_composition: { decision: string } };
      required_acknowledgements: Array<{ id: string }>;
    };
  };
  assert.equal(localEval.evaluation.overall_decision, 'WARN');
  assert.equal(localEval.evaluation.operations.local_composition.decision, 'WARN');
  assert.equal(localEval.evaluation.operations.commercial_use.decision, 'BLOCK');
});

test('Case C: Explicit combination restriction (prohibits_combination / NoDerivatives) returns BLOCK and rejects creation', async () => {
  const normal = registerSyntheticAdapter({
    id: 'casec_ok01',
    name: 'Open Style',
    creator: 'Open Creator',
    license: 'MIT',
  });
  const noCombine = registerSyntheticAdapter({
    id: 'casec_nd01',
    name: 'No Combine Character',
    creator: 'Strict Creator',
    license: 'Custom-Standalone',
    permissions: { personal_use: true, commercial_use: false, redistribution: true, derivatives: true },
    rightsPolicy: { prohibits_combination: true },
  });

  const evalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [normal.id, noCombine.id], weights: [0.7, 0.7] }),
  });
  assert.equal(evalRes.status, 200);
  const body = (await evalRes.json()) as { evaluation: { evaluation_id: string; overall_decision: string; can_create_composition: boolean } };
  assert.equal(body.evaluation.overall_decision, 'BLOCK');
  assert.equal(body.evaluation.can_create_composition, false);

  const createRes = await fetch(`${baseUrl}/api/rights/create-composition-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ evaluation_id: body.evaluation.evaluation_id, name: 'Blocked Mix', creator: 'Tester' }),
  });
  assert.equal(createRes.status, 403);
});

test('Case D: Unknown or incomplete license triggers REVIEW_REQUIRED (never silently ALLOW) and BLOCK under strict_trust', async () => {
  const unknownAdapter = registerSyntheticAdapter({
    id: 'cased_unk1',
    name: 'Mystery Adapter',
    creator: 'Mystery Author',
    license: 'UNKNOWN',
    permissions: {},
  });

  const stdRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [unknownAdapter.id], weights: [1.0], strict_trust: false }),
  });
  assert.equal(stdRes.status, 200);
  const stdBody = (await stdRes.json()) as {
    evaluation: {
      overall_decision: string;
      adapters: Array<{ confidence: string; missing_information: string[] }>;
    };
  };
  assert.equal(stdBody.evaluation.overall_decision, 'REVIEW_REQUIRED');
  assert.equal(stdBody.evaluation.adapters[0].confidence, 'low');
  assert.ok(stdBody.evaluation.adapters[0].missing_information.length > 0);

  const strictRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [unknownAdapter.id], weights: [1.0], strict_trust: true }),
  });
  const strictBody = (await strictRes.json()) as { evaluation: { overall_decision: string } };
  assert.equal(strictBody.evaluation.overall_decision, 'BLOCK');
});

test('Case F: Invalid Ed25519 parent signature rejects trusted composition with BLOCK and 403', async () => {
  const tamperedSig = registerSyntheticAdapter({
    id: 'casef_bad1',
    name: 'Tampered Sig LoRA',
    creator: 'Original Author',
    license: 'MIT',
    tamperSignature: true,
  });

  const evalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [tamperedSig.id], weights: [0.8] }),
  });
  assert.equal(evalRes.status, 200);
  const evalBody = (await evalRes.json()) as {
    evaluation: {
      evaluation_id: string;
      overall_decision: string;
      adapters: Array<{ verification: { signature_status: string } }>;
    };
  };
  assert.equal(evalBody.evaluation.overall_decision, 'BLOCK');
  assert.equal(evalBody.evaluation.adapters[0].verification.signature_status, 'invalid');

  const createRes = await fetch(`${baseUrl}/api/rights/create-composition-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ evaluation_id: evalBody.evaluation.evaluation_id, name: 'Bad Sig Mix', creator: 'Tester' }),
  });
  assert.equal(createRes.status, 403);
});

test('Case G: Parent SHA-256 mismatch invalidates prior evaluation (409) and blocks fresh evaluation', async () => {
  const adapter = registerSyntheticAdapter({
    id: 'caseg_mod1',
    name: 'Mutable Disk Adapter',
    creator: 'Hash Tester',
    license: 'CC0-1.0',
  });

  const evalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [adapter.id], weights: [0.9] }),
  });
  assert.equal(evalRes.status, 200);
  const evalBody = (await evalRes.json()) as { evaluation: { evaluation_id: string; overall_decision: string } };
  assert.equal(evalBody.evaluation.overall_decision, 'ALLOW');

  // Mutate parent Safetensors file on disk after evaluation
  fs.appendFileSync(adapter.modelPath, Buffer.from('TAMPERED_BYTES'));

  // Attempting to create composition manifest from prior evaluation_id must fail with 409 and invalidate it
  const staleCreateRes = await fetch(`${baseUrl}/api/rights/create-composition-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ evaluation_id: evalBody.evaluation.evaluation_id, name: 'Stale Eval Mix', creator: 'Tester' }),
  });
  assert.equal(staleCreateRes.status, 409);

  // Fresh evaluation must report BLOCK due to hash mismatch
  const freshEvalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [adapter.id], weights: [0.9] }),
  });
  const freshEval = (await freshEvalRes.json()) as {
    evaluation: { overall_decision: string; adapters: Array<{ verification: { hash_verified: boolean } }> };
  };
  assert.equal(freshEval.evaluation.overall_decision, 'BLOCK');
  assert.equal(freshEval.evaluation.adapters[0].verification.hash_verified, false);
});

test('Case H: Local composition allowed while redistribution is blocked', async () => {
  const localOnly = registerSyntheticAdapter({
    id: 'caseh_loc1',
    name: 'Local Only Brush',
    creator: 'Artist H',
    license: 'Custom-LocalOnly',
    permissions: { personal_use: true, commercial_use: true, redistribution: false, derivatives: true },
  });

  const evalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lora_ids: [localOnly.id],
      weights: [0.85],
      requested_operation: 'local_composition',
    }),
  });
  assert.equal(evalRes.status, 200);
  const body = (await evalRes.json()) as {
    evaluation: {
      overall_decision: string;
      operations: {
        local_composition: { decision: string; allowed: boolean };
        redistribution: { decision: string; allowed: boolean };
        model_publishing: { decision: string; allowed: boolean };
      };
    };
  };
  assert.equal(body.evaluation.overall_decision, 'ALLOW');
  assert.equal(body.evaluation.operations.local_composition.decision, 'ALLOW');
  assert.equal(body.evaluation.operations.local_composition.allowed, true);
  assert.equal(body.evaluation.operations.redistribution.decision, 'BLOCK');
  assert.equal(body.evaluation.operations.redistribution.allowed, false);
  assert.equal(body.evaluation.operations.model_publishing.decision, 'BLOCK');
});

test('Case I: Missing parent manifest triggers REVIEW_REQUIRED by default and BLOCK under strict_trust', async () => {
  const noManifest = registerSyntheticAdapter({
    id: 'casei_nomf',
    name: 'Unmanifested Adapter',
    creator: 'Unknown Creator',
    license: 'CC-BY-4.0',
    omitManifest: true,
  });

  const stdRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [noManifest.id], weights: [0.8], strict_trust: false }),
  });
  const stdBody = (await stdRes.json()) as {
    evaluation: { overall_decision: string; adapters: Array<{ verification: { manifest_present: boolean } }> };
  };
  assert.equal(stdBody.evaluation.adapters[0].verification.manifest_present, false);
  assert.equal(stdBody.evaluation.overall_decision, 'REVIEW_REQUIRED');

  const strictRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [noManifest.id], weights: [0.8], strict_trust: true }),
  });
  const strictBody = (await strictRes.json()) as { evaluation: { overall_decision: string } };
  assert.equal(strictBody.evaluation.overall_decision, 'BLOCK');
});

test('Case J: Legacy v1 manifest (523c4ade-style unsigned) validates and composes cleanly in backward-compatible mode', async () => {
  const legacy = registerSyntheticAdapter({
    id: 'casej_leg1',
    name: 'Legacy Test LoRA',
    creator: 'LoRA Commons User',
    license: 'CC-BY-4.0',
    permissions: { personal_use: true, commercial_use: false, redistribution: true, derivatives: true },
    legacyUnsigned: true,
  });

  const rawManifest = JSON.parse(fs.readFileSync(legacy.manifestPath, 'utf-8')) as Record<string, unknown>;
  const valRes = await fetch(`${baseUrl}/api/rights/validate-manifest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ manifest: rawManifest, model_id: legacy.id }),
  });
  assert.equal(valRes.status, 200);
  const valBody = (await valRes.json()) as {
    valid: boolean;
    manifest_version: string;
    hash_verification: { valid: boolean };
    warnings: string[];
  };
  assert.equal(valBody.valid, true);
  assert.equal(valBody.manifest_version, '1.x-legacy');
  assert.equal(valBody.hash_verification.valid, true);
  assert.ok(valBody.warnings.some((w) => /unsigned/i.test(w)));

  const evalRes = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: [legacy.id], weights: [0.75], requested_operation: 'local_composition' }),
  });
  assert.equal(evalRes.status, 200);
  const evalBody = (await evalRes.json()) as { evaluation: { overall_decision: string } };
  assert.equal(evalBody.evaluation.overall_decision, 'WARN');
});

test('Malformed requests, /composer/preview consistency, and audit endpoint work reliably', async () => {
  const badIds = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: ['../bad'] }),
  });
  assert.equal(badIds.status, 400);

  const missingModel = await fetch(`${baseUrl}/api/rights/evaluate-composition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: ['doesnotexist'] }),
  });
  assert.equal(missingModel.status, 404);

  const missingProv = await fetch(`${baseUrl}/api/rights/provenance/nope1234`);
  assert.equal(missingProv.status, 404);

  // Verify /composer/preview embeds consistent rights_evaluation
  const previewRes = await fetch(`${baseUrl}/api/composer/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lora_ids: ['casea_mit1', 'casea_ccby'], weights: [0.8, 0.7] }),
  });
  assert.equal(previewRes.status, 200);
  const previewBody = (await previewRes.json()) as {
    compatible: boolean;
    rights_evaluation: { overall_decision: string; adapters: unknown[] } | null;
  };
  assert.equal(previewBody.compatible, true);
  assert.ok(previewBody.rights_evaluation);
  assert.equal(previewBody.rights_evaluation.overall_decision, 'ALLOW');
  assert.equal(previewBody.rights_evaluation.adapters.length, 2);

  const auditRes = await fetch(`${baseUrl}/api/rights/audit`);
  assert.equal(auditRes.status, 200);
  const auditBody = (await auditRes.json()) as { events: Array<{ event_type: string }> };
  assert.ok(auditBody.events.length > 0);
});
