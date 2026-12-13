import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NodeKeyPair } from '../cryptoTrust.ts';
import type {
  CommonsStore,
  StoredComposition,
  StoredCompositionParent,
  StoredModel,
  StoredProvenanceRecord,
  StoredRightsEvaluation,
} from '../db.ts';
import { isValidShortId, resolveInsideDir } from '../validators.ts';
import { CompositionPolicyService, LicenseCompatibilityEngine } from './licenseEngine.ts';
import type { AdapterEvaluationInput } from './licenseEngine.ts';
import {
  ManifestCompositionService,
  SignatureVerificationService,
  buildA1111Prompt,
  computeBufferSha256,
  isValidOperation,
} from './provenanceService.ts';
import type { ManifestValidationReport } from './provenanceService.ts';
import type { OperationType, RightsEvaluationResult, RightsManifestV2 } from './types.ts';

export class RightsServiceError extends Error {
  statusCode: number;
  details?: Record<string, unknown>;

  constructor(statusCode: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface CompositionRequestItem {
  loraIds: string[];
  weights: number[];
  requestedOperation: OperationType;
  strictTrust: boolean;
}

export class RightsEvaluationService {
  private store: CommonsStore;
  private nodeKeys: NodeKeyPair;
  private compositionsDir: string;

  constructor(params: {
    store: CommonsStore;
    nodeKeys: NodeKeyPair;
    dataDir: string;
  }) {
    this.store = params.store;
    this.nodeKeys = params.nodeKeys;
    this.compositionsDir = path.join(params.dataDir, 'compositions');
    fs.mkdirSync(this.compositionsDir, { recursive: true });
  }

  private resolveModelsAndInspect(
    loraIds: string[],
    weights: number[]
  ): {
    models: StoredModel[];
    inputs: AdapterEvaluationInput[];
    triggerWords: Record<string, string>;
  } {
    if (!Array.isArray(loraIds) || loraIds.length === 0) {
      throw new RightsServiceError(400, 'At least one LoRA adapter ID is required.');
    }
    if (loraIds.length > 16) {
      throw new RightsServiceError(400, 'A maximum of 16 parent adapters may be composed at once.');
    }

    const seen = new Set<string>();
    const models: StoredModel[] = [];
    const inputs: AdapterEvaluationInput[] = [];
    const triggerWords: Record<string, string> = {};

    for (let i = 0; i < loraIds.length; i++) {
      const mid = String(loraIds[i] ?? '').trim();
      if (!isValidShortId(mid)) {
        throw new RightsServiceError(400, `Invalid adapter ID: ${mid}`);
      }
      if (seen.has(mid)) {
        throw new RightsServiceError(400, `Duplicate adapter ID in composition: ${mid}`);
      }
      seen.add(mid);

      const model = this.store.getModel(mid);
      if (!model) {
        throw new RightsServiceError(404, `Adapter ${mid} not found.`);
      }
      models.push(model);

      const rawW = i < weights.length && Number.isFinite(weights[i]) ? weights[i] : 0.8;
      const weight = Math.round(Math.max(-2.0, Math.min(2.0, rawW)) * 100) / 100;

      const inspected = SignatureVerificationService.inspectAdapter(model, weight);
      inputs.push(inspected.evaluationInput);

      if (inspected.rawManifest && typeof inspected.rawManifest.trigger_word === 'string') {
        triggerWords[mid] = inspected.rawManifest.trigger_word;
      }
    }

    return { models, inputs, triggerWords };
  }

  private checkAndInvalidateStaleEvaluations(inputs: AdapterEvaluationInput[]): void {
    for (const item of inputs) {
      if (!item.verification.hash_verified || item.verification.signature_status === 'invalid') {
        const count = this.store.invalidateActiveEvaluationsForAdapter(
          item.adapter_id,
          `Adapter ${item.adapter_id} failed live SHA-256 or signature verification.`
        );
        if (count > 0) {
          this.store.appendRightsAuditEvent({
            event_id: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            event_type: 'evaluation_auto_invalidated',
            evaluation_id: null,
            composition_id: null,
            decision: 'BLOCK',
            actor: 'race-engine',
            details_json: JSON.stringify({
              adapter_id: item.adapter_id,
              invalidated_count: count,
              reason: 'Hash or signature verification failure',
            }),
            created_at: new Date().toISOString(),
          });
        }
      }
    }
  }

  evaluateComposition(params: {
    loraIds: string[];
    weights: number[];
    requestedOperation?: unknown;
    strictTrust?: unknown;
    persist?: boolean;
  }): {
    evaluation: RightsEvaluationResult;
    a1111_prompt: string;
    trigger_words: Record<string, string>;
  } {
    const requestedOperation: OperationType = isValidOperation(params.requestedOperation)
      ? params.requestedOperation
      : 'local_composition';
    const strictTrust = params.strictTrust === true;
    const persist = params.persist !== false;

    const { inputs, triggerWords } = this.resolveModelsAndInspect(params.loraIds, params.weights);
    this.checkAndInvalidateStaleEvaluations(inputs);

    const evaluation = LicenseCompatibilityEngine.evaluate({
      inputs,
      requested_operation: requestedOperation,
      strict_trust: strictTrust,
    });

    const a1111Prompt = buildA1111Prompt(
      evaluation.adapters.map((a) => ({
        name: a.name,
        weight: a.weight,
        trigger_word: triggerWords[a.source_adapter_id],
      }))
    );

    if (persist) {
      const parentHashMap: Record<string, { file_hash: string; manifest_hash: string | null; signature_status: string }> = {};
      for (const a of evaluation.adapters) {
        parentHashMap[a.source_adapter_id] = {
          file_hash: a.file_hash,
          manifest_hash: a.manifest_hash,
          signature_status: a.verification.signature_status,
        };
      }

      const storedEval: StoredRightsEvaluation = {
        evaluation_id: evaluation.evaluation_id,
        input_fingerprint: evaluation.input_fingerprint,
        requested_operation: evaluation.requested_operation,
        strict_trust: strictTrust ? 1 : 0,
        overall_decision: evaluation.overall_decision,
        technical_compatible: evaluation.technical_compatibility.compatible ? 1 : 0,
        licensing_decision: evaluation.licensing_compatibility.decision,
        can_create_composition: evaluation.can_create_composition ? 1 : 0,
        status: 'active',
        invalidation_reason: null,
        parent_hashes_json: JSON.stringify(parentHashMap),
        result_json: JSON.stringify(evaluation),
        created_at: evaluation.evaluated_at,
        invalidated_at: null,
      };
      this.store.insertRightsEvaluation(storedEval);

      this.store.appendRightsAuditEvent({
        event_id: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        event_type: 'composition_evaluated',
        evaluation_id: evaluation.evaluation_id,
        composition_id: null,
        decision: evaluation.overall_decision,
        actor: 'api',
        details_json: JSON.stringify({
          requested_operation: requestedOperation,
          strict_trust: strictTrust,
          adapter_ids: evaluation.adapters.map((a) => a.source_adapter_id),
          input_fingerprint: evaluation.input_fingerprint,
        }),
        created_at: evaluation.evaluated_at,
      });
    }

    return {
      evaluation,
      a1111_prompt: a1111Prompt,
      trigger_words: triggerWords,
    };
  }

  validateManifest(params: {
    manifest: Record<string, unknown>;
    modelId?: string;
  }): ManifestValidationReport {
    let linkedModel: StoredModel | null = null;
    if (params.modelId) {
      if (!isValidShortId(params.modelId)) {
        throw new RightsServiceError(400, 'Invalid model_id format');
      }
      linkedModel = this.store.getModel(params.modelId);
      if (!linkedModel) {
        throw new RightsServiceError(404, `Model ${params.modelId} not found`);
      }
    }
    return ManifestCompositionService.validateManifest({
      manifest: params.manifest,
      linkedModel,
    });
  }

  createCompositionManifest(params: {
    evaluationId?: string;
    loraIds?: string[];
    weights?: number[];
    requestedOperation?: unknown;
    strictTrust?: unknown;
    name?: string;
    creator?: string;
    acknowledgements?: string[];
  }): {
    composition: StoredComposition;
    manifest: RightsManifestV2;
    evaluation: RightsEvaluationResult;
  } {
    const compName = typeof params.name === 'string' && params.name.trim()
      ? params.name.trim().slice(0, 120)
      : 'Composed LoRA Recipe';
    const compCreator = typeof params.creator === 'string' && params.creator.trim()
      ? params.creator.trim().slice(0, 100)
      : 'LoRA Commons Composer';
    const ackIds = Array.isArray(params.acknowledgements)
      ? params.acknowledgements.filter((x): x is string => typeof x === 'string')
      : [];

    let requestedOp: OperationType = isValidOperation(params.requestedOperation)
      ? params.requestedOperation
      : 'local_composition';
    let strictTrust = params.strictTrust === true;
    let loraIds = Array.isArray(params.loraIds) ? params.loraIds.map(String) : [];
    let weights = Array.isArray(params.weights) ? params.weights.map(Number) : [];
    let storedEval: StoredRightsEvaluation | null = null;

    if (params.evaluationId) {
      if (!isValidShortId(params.evaluationId)) {
        throw new RightsServiceError(400, 'Invalid evaluation_id format');
      }
      storedEval = this.store.getRightsEvaluation(params.evaluationId);
      if (!storedEval) {
        throw new RightsServiceError(404, `Evaluation ${params.evaluationId} not found`);
      }
      if (storedEval.status === 'invalidated') {
        throw new RightsServiceError(
          409,
          `Evaluation ${params.evaluationId} was invalidated: ${storedEval.invalidation_reason ?? 'parent state changed'}. Please run a fresh evaluation.`
        );
      }

      const prevResult = JSON.parse(storedEval.result_json) as RightsEvaluationResult;
      if (loraIds.length === 0) {
        loraIds = prevResult.adapters.map((a) => a.source_adapter_id);
        weights = prevResult.adapters.map((a) => a.weight);
      }
      if (!params.requestedOperation) {
        requestedOp = prevResult.requested_operation;
      }
      if (params.strictTrust === undefined) {
        strictTrust = prevResult.strict_trust;
      }
    }

    if (loraIds.length === 0) {
      throw new RightsServiceError(400, 'Either evaluation_id or lora_ids is required.');
    }

    // ALWAYS re-inspect parent files & manifests live from disk to prevent stale/tampered creation!
    const { inputs, triggerWords } = this.resolveModelsAndInspect(loraIds, weights);
    const liveEvaluation = LicenseCompatibilityEngine.evaluate({
      inputs,
      requested_operation: requestedOp,
      strict_trust: strictTrust,
    });

    if (storedEval && liveEvaluation.input_fingerprint !== storedEval.input_fingerprint) {
      const reason = 'Parent adapter artifact hash, manifest, or signature changed after initial evaluation.';
      this.store.invalidateRightsEvaluation(storedEval.evaluation_id, reason);
      this.store.appendRightsAuditEvent({
        event_id: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        event_type: 'evaluation_invalidated_on_drift',
        evaluation_id: storedEval.evaluation_id,
        composition_id: null,
        decision: 'BLOCK',
        actor: 'race-engine',
        details_json: JSON.stringify({
          expected_fingerprint: storedEval.input_fingerprint,
          actual_fingerprint: liveEvaluation.input_fingerprint,
          reason,
        }),
        created_at: new Date().toISOString(),
      });
      throw new RightsServiceError(409, `${reason} Re-evaluate before creating a composition manifest.`, {
        evaluation_invalidated: true,
        evaluation_id: storedEval.evaluation_id,
        live_evaluation: liveEvaluation,
      });
    }

    // Backend policy enforcement (frontend state can NEVER override this!)
    const policyDecision = CompositionPolicyService.enforceCreationPolicy({
      evaluation: liveEvaluation,
      acknowledgementIds: ackIds,
    });

    if (!policyDecision.allowed) {
      this.store.appendRightsAuditEvent({
        event_id: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        event_type: 'composition_creation_denied',
        evaluation_id: storedEval?.evaluation_id ?? liveEvaluation.evaluation_id,
        composition_id: null,
        decision: liveEvaluation.overall_decision,
        actor: compCreator,
        details_json: JSON.stringify({
          requested_operation: requestedOp,
          error: policyDecision.error,
          reasons: policyDecision.reasons,
        }),
        created_at: new Date().toISOString(),
      });
      throw new RightsServiceError(policyDecision.statusCode, policyDecision.error ?? 'Composition denied by Rights Policy', {
        decision: liveEvaluation.overall_decision,
        reasons: policyDecision.reasons,
        required_acknowledgements: liveEvaluation.required_acknowledgements,
      });
    }

    // Persist fresh evaluation if none was passed
    let effectiveEvaluationId = storedEval?.evaluation_id ?? liveEvaluation.evaluation_id;
    if (!storedEval) {
      const parentHashMap: Record<string, { file_hash: string; manifest_hash: string | null; signature_status: string }> = {};
      for (const a of liveEvaluation.adapters) {
        parentHashMap[a.source_adapter_id] = {
          file_hash: a.file_hash,
          manifest_hash: a.manifest_hash,
          signature_status: a.verification.signature_status,
        };
      }
      this.store.insertRightsEvaluation({
        evaluation_id: effectiveEvaluationId,
        input_fingerprint: liveEvaluation.input_fingerprint,
        requested_operation: liveEvaluation.requested_operation,
        strict_trust: strictTrust ? 1 : 0,
        overall_decision: liveEvaluation.overall_decision,
        technical_compatible: liveEvaluation.technical_compatibility.compatible ? 1 : 0,
        licensing_decision: liveEvaluation.licensing_compatibility.decision,
        can_create_composition: liveEvaluation.can_create_composition ? 1 : 0,
        status: 'active',
        invalidation_reason: null,
        parent_hashes_json: JSON.stringify(parentHashMap),
        result_json: JSON.stringify(liveEvaluation),
        created_at: liveEvaluation.evaluated_at,
        invalidated_at: null,
      });
    }

    const compositionId = `comp_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const a1111Prompt = buildA1111Prompt(
      liveEvaluation.adapters.map((a) => ({
        name: a.name,
        weight: a.weight,
        trigger_word: triggerWords[a.source_adapter_id],
      }))
    );

    const manifest = ManifestCompositionService.buildV2Manifest({
      compositionId,
      name: compName,
      creator: compCreator,
      evaluation: {
        ...liveEvaluation,
        evaluation_id: effectiveEvaluationId,
      },
      a1111Prompt,
      acknowledgementIds: ackIds,
      nodeKeys: this.nodeKeys,
    });

    const manifestPath = resolveInsideDir(this.compositionsDir, `${compositionId}.json`);
    if (!manifestPath) {
      throw new RightsServiceError(500, 'Failed to resolve safe composition manifest path.');
    }
    const manifestJson = JSON.stringify(manifest, null, 2);
    const manifestHash = computeBufferSha256(Buffer.from(manifestJson, 'utf-8'));

    fs.writeFileSync(manifestPath, manifestJson, 'utf-8');

    const now = manifest.created_at;
    const storedComposition: StoredComposition = {
      composition_id: compositionId,
      evaluation_id: effectiveEvaluationId,
      name: compName,
      creator: compCreator,
      base_model: manifest.base_model,
      requested_operation: requestedOp,
      overall_decision: liveEvaluation.overall_decision,
      manifest_version: '2.0',
      manifest_path: manifestPath,
      manifest_hash: manifestHash,
      a1111_prompt: a1111Prompt,
      acknowledgements_json: JSON.stringify(manifest.composition.user_acknowledgements),
      manifest_json: manifestJson,
      created_at: now,
    };

    const parentRows: StoredCompositionParent[] = liveEvaluation.adapters.map((a, idx) => ({
      composition_id: compositionId,
      parent_index: idx,
      adapter_id: a.source_adapter_id,
      adapter_name: a.name,
      creator: a.creator,
      original_license_id: a.original_license_id,
      normalized_license_id: a.normalized_license_id,
      weight: a.weight,
      file_hash: a.file_hash,
      manifest_hash: a.manifest_hash,
      signature_status: a.verification.signature_status,
      evaluation_result: a.evaluation_result,
    }));

    const provenanceRow: StoredProvenanceRecord = {
      record_id: `prov_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      artifact_id: compositionId,
      artifact_type: 'composed_lora',
      parent_ids_json: JSON.stringify(manifest.parent_models),
      dataset_ids_json: JSON.stringify(manifest.dataset_provenance),
      preserved_licenses_json: JSON.stringify(manifest.composition.preserved_licenses),
      preserved_attributions_json: JSON.stringify(manifest.composition.preserved_attributions),
      manifest_hash: manifestHash,
      signature_key_id: this.nodeKeys.keyId,
      created_at: now,
    };

    const auditRow = {
      event_id: `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      event_type: 'composition_manifest_created',
      evaluation_id: effectiveEvaluationId,
      composition_id: compositionId,
      decision: liveEvaluation.overall_decision,
      actor: compCreator,
      details_json: JSON.stringify({
        manifest_version: '2.0',
        manifest_hash: manifestHash,
        parent_ids: manifest.parent_models,
        acknowledgements: ackIds,
      }),
      created_at: now,
    };

    try {
      this.store.createCompositionBundleTransaction({
        composition: storedComposition,
        parents: parentRows,
        provenance: provenanceRow,
        auditEvent: auditRow,
      });
    } catch (err) {
      if (fs.existsSync(manifestPath)) {
        fs.rmSync(manifestPath, { force: true });
      }
      throw err;
    }

    return {
      composition: storedComposition,
      manifest,
      evaluation: {
        ...liveEvaluation,
        evaluation_id: effectiveEvaluationId,
      },
    };
  }

  getCompositionDetails(compositionId: string): {
    composition: StoredComposition;
    parents: StoredCompositionParent[];
    manifest: RightsManifestV2;
    provenance: StoredProvenanceRecord | null;
  } {
    if (!isValidShortId(compositionId)) {
      throw new RightsServiceError(400, 'Invalid composition ID');
    }
    const comp = this.store.getComposition(compositionId);
    if (!comp) {
      throw new RightsServiceError(404, `Composition ${compositionId} not found`);
    }
    const parents = this.store.listCompositionParents(compositionId);
    const manifest = JSON.parse(comp.manifest_json) as RightsManifestV2;
    const provenance = this.store.getProvenanceByArtifact(compositionId);
    return { composition: comp, parents, manifest, provenance };
  }

  getProvenance(artifactId: string): Record<string, unknown> {
    if (!isValidShortId(artifactId)) {
      throw new RightsServiceError(400, 'Invalid artifact ID');
    }

    const comp = this.store.getComposition(artifactId);
    if (comp) {
      const prov = this.store.getProvenanceByArtifact(artifactId);
      const parents = this.store.listCompositionParents(artifactId);
      const manifest = JSON.parse(comp.manifest_json) as RightsManifestV2;
      const validation = ManifestCompositionService.validateManifest({
        manifest: manifest as unknown as Record<string, unknown>,
      });
      return {
        artifact_id: artifactId,
        artifact_type: 'composed_lora',
        name: comp.name,
        creator: comp.creator,
        manifest_version: comp.manifest_version,
        manifest_hash: comp.manifest_hash,
        created_at: comp.created_at,
        parent_ids: parents.map((p) => p.adapter_id),
        dataset_ids: manifest.dataset_provenance,
        parents,
        preserved_licenses: prov ? JSON.parse(prov.preserved_licenses_json) : manifest.composition.preserved_licenses,
        preserved_attributions: prov
          ? JSON.parse(prov.preserved_attributions_json)
          : manifest.composition.preserved_attributions,
        signature_verification: validation.signature_verification,
        manifest,
      };
    }

    const model = this.store.getModel(artifactId);
    if (model) {
      const inspected = SignatureVerificationService.inspectAdapter(model, 1.0);
      return {
        artifact_id: artifactId,
        artifact_type: 'single_lora',
        name: inspected.evaluationInput.name,
        creator: inspected.evaluationInput.creator,
        base_model: inspected.evaluationInput.base_model,
        original_license_id: inspected.evaluationInput.license_profile.original_license_id,
        normalized_license_id: inspected.evaluationInput.license_profile.normalized_license_id,
        file_hash: inspected.evaluationInput.file_hash,
        manifest_hash: inspected.evaluationInput.manifest_hash,
        dataset_ids: inspected.evaluationInput.dataset_provenance,
        parent_ids: inspected.evaluationInput.parent_models,
        verification: inspected.evaluationInput.verification,
        permissions: inspected.evaluationInput.license_profile.permissions,
        obligations: inspected.evaluationInput.license_profile.obligations,
        restrictions: inspected.evaluationInput.license_profile.restrictions,
        manifest: inspected.rawManifest,
      };
    }

    throw new RightsServiceError(404, `Provenance record for artifact ${artifactId} not found`);
  }
}
