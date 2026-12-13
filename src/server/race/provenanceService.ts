import crypto from 'node:crypto';
import fs from 'node:fs';
import { signManifest, verifyManifestSignature } from '../cryptoTrust.ts';
import type { NodeKeyPair } from '../cryptoTrust.ts';
import type { StoredModel } from '../db.ts';
import { inspectSafetensorsFile } from '../safetensors.ts';
import { normalizeBaseModelFamily } from '../validators.ts';
import { ENGINE_VERSION, LicenseNormalizer, LicenseParser } from './licenseEngine.ts';
import type { AdapterEvaluationInput } from './licenseEngine.ts';
import type {
  AdapterRightsEvaluation,
  AdapterVerificationReport,
  CompositionParentSnapshot,
  OperationType,
  RightsEvaluationResult,
  RightsManifestV2,
  TechnicalTensorCheck,
} from './types.ts';

export function computeBufferSha256(buf: Buffer): string {
  return `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
}

export function computeFileSha256(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return computeBufferSha256(buf);
}

export interface InspectedAdapterArtifacts {
  evaluationInput: AdapterEvaluationInput;
  rawManifest: Record<string, unknown> | null;
}

export class SignatureVerificationService {
  static inspectAdapter(model: StoredModel, weight: number): InspectedAdapterArtifacts {
    const fileExists = Boolean(model.file_path && fs.existsSync(model.file_path));
    const actualFileHash = fileExists ? computeFileSha256(model.file_path) : null;

    let rawManifest: Record<string, unknown> | null = null;
    let manifestPresent = false;
    let manifestHash: string | null = null;
    let manifestMalformed = false;

    if (model.manifest_path && fs.existsSync(model.manifest_path)) {
      try {
        const mfBuf = fs.readFileSync(model.manifest_path);
        manifestHash = computeBufferSha256(mfBuf);
        const parsed = JSON.parse(mfBuf.toString('utf-8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          rawManifest = parsed as Record<string, unknown>;
          manifestPresent = true;
        } else {
          manifestMalformed = true;
        }
      } catch {
        manifestMalformed = true;
      }
    }

    const manifestFileHash =
      rawManifest && typeof rawManifest.file_hash === 'string' && rawManifest.file_hash.trim()
        ? rawManifest.file_hash.trim()
        : null;
    const expectedFileHash = manifestFileHash ?? (model.file_hash || null);
    const hashVerified = Boolean(
      fileExists &&
        actualFileHash &&
        expectedFileHash &&
        actualFileHash === expectedFileHash &&
        (!model.file_hash || actualFileHash === model.file_hash)
    );

    let sigStatus: AdapterVerificationReport['signature_status'] = 'missing_manifest';
    let sigKeyId: string | null = null;
    let sigReason = 'Manifest JSON is missing on disk.';

    if (manifestMalformed) {
      sigStatus = 'invalid';
      sigReason = 'Manifest JSON on disk is malformed or unreadable.';
    } else if (manifestPresent && rawManifest) {
      const sigResult = verifyManifestSignature(rawManifest);
      sigKeyId = sigResult.key_id;
      sigReason = sigResult.reason;
      if (!sigResult.signed) {
        sigStatus = 'unsigned';
      } else if (sigResult.valid) {
        sigStatus = 'valid';
      } else {
        sigStatus = 'invalid';
      }
    }

    const inspection = fileExists
      ? inspectSafetensorsFile(model.file_path)
      : {
          valid: false,
          error: 'Safetensors file missing on disk',
          header_bytes: 0,
          tensor_count: 0,
          dtypes: [],
          sample_keys: [],
          inferred_architecture: 'Missing',
          is_placeholder: false,
          metadata: {},
        };

    const tensorCheck: TechnicalTensorCheck = {
      adapter_id: model.id,
      name: model.name,
      valid: inspection.valid,
      inferred_architecture: inspection.inferred_architecture,
      is_placeholder: inspection.is_placeholder,
      tensor_count: inspection.tensor_count,
      ...(inspection.error ? { error: inspection.error } : {}),
    };

    const rawLicense =
      rawManifest && typeof rawManifest.license === 'string'
        ? rawManifest.license
        : manifestPresent
          ? ''
          : model.license || '';

    const manifestPermissions =
      rawManifest && rawManifest.permissions && typeof rawManifest.permissions === 'object' && !Array.isArray(rawManifest.permissions)
        ? (rawManifest.permissions as Record<string, unknown>)
        : undefined;

    const policy = rawManifest ? LicenseParser.parseManifestPolicy(rawManifest) : null;
    const licenseProfile = LicenseNormalizer.normalize({
      rawLicense,
      manifestPermissions,
      manifestAttributionRequired: rawManifest?.attribution_required,
      rightsPolicy: policy,
      baseModel: (rawManifest && typeof rawManifest.base_model === 'string' && rawManifest.base_model) || model.base_model,
      manifestPresent,
    });

    const datasetProvenance =
      rawManifest && Array.isArray(rawManifest.dataset_provenance)
        ? rawManifest.dataset_provenance.filter((x): x is string => typeof x === 'string')
        : [];
    const parentModels =
      rawManifest && Array.isArray(rawManifest.parent_models)
        ? rawManifest.parent_models.filter((x): x is string => typeof x === 'string')
        : [];

    const manifestVersion =
      rawManifest && typeof rawManifest.manifest_version === 'string'
        ? rawManifest.manifest_version
        : rawManifest && typeof rawManifest.schema_version === 'string'
          ? rawManifest.schema_version
          : null;

    const verification: AdapterVerificationReport = {
      manifest_present: manifestPresent,
      manifest_version: manifestVersion,
      file_exists: fileExists,
      hash_verified: hashVerified,
      expected_file_hash: expectedFileHash,
      actual_file_hash: actualFileHash,
      signature_status: sigStatus,
      signature_key_id: sigKeyId,
      signature_reason: sigReason,
      model_status:
        rawManifest && rawManifest.status === 'withdrawn' ? 'withdrawn' : model.status || 'active',
    };

    return {
      evaluationInput: {
        adapter_id: model.id,
        name: (rawManifest && typeof rawManifest.name === 'string' && rawManifest.name) || model.name,
        creator: (rawManifest && typeof rawManifest.creator === 'string' && rawManifest.creator) || model.creator,
        base_model: (rawManifest && typeof rawManifest.base_model === 'string' && rawManifest.base_model) || model.base_model,
        weight,
        file_hash: actualFileHash ?? model.file_hash,
        manifest_hash: manifestHash,
        dataset_provenance: datasetProvenance,
        parent_models: parentModels,
        license_profile: licenseProfile,
        verification,
        tensor_check: tensorCheck,
      },
      rawManifest,
    };
  }
}

export class ProvenanceService {
  static buildParentSnapshots(adapters: AdapterRightsEvaluation[]): CompositionParentSnapshot[] {
    return adapters.map((a) => ({
      adapter_id: a.source_adapter_id,
      name: a.name,
      creator: a.creator,
      original_license_id: a.original_license_id,
      normalized_license_id: a.normalized_license_id,
      weight: a.weight,
      base_model: a.base_model,
      base_family: a.base_family,
      file_hash: a.file_hash,
      manifest_hash: a.manifest_hash,
      manifest_version: a.verification.manifest_version,
      signature_status: a.verification.signature_status,
      signature_key_id: a.verification.signature_key_id,
      dataset_provenance: a.dataset_provenance,
      parent_models: a.parent_models,
      permissions: a.permissions,
      restrictions: a.restrictions,
      evaluation_result: a.evaluation_result,
    }));
  }

  static collectDatasetProvenance(adapters: AdapterRightsEvaluation[]): string[] {
    const set = new Set<string>();
    for (const a of adapters) {
      for (const ds of a.dataset_provenance) {
        if (ds.trim()) set.add(ds.trim());
      }
    }
    return Array.from(set);
  }
}

export interface ManifestValidationReport {
  valid: boolean;
  manifest_version: string;
  artifact_type: string;
  errors: string[];
  warnings: string[];
  signature_verification: {
    signed: boolean;
    valid: boolean;
    key_id: string | null;
    reason: string;
    attestation_note: string;
  };
  hash_verification: {
    checked: boolean;
    valid: boolean | null;
    expected: string | null;
    actual: string | null;
    reason: string;
  };
  parent_references: string[];
}

export class ManifestCompositionService {
  static buildV2Manifest(params: {
    compositionId: string;
    name: string;
    creator: string;
    evaluation: RightsEvaluationResult;
    a1111Prompt: string;
    acknowledgementIds: string[];
    nodeKeys: NodeKeyPair;
  }): RightsManifestV2 {
    const { compositionId, name, creator, evaluation, a1111Prompt, acknowledgementIds, nodeKeys } = params;
    const now = new Date().toISOString();
    const parents = ProvenanceService.buildParentSnapshots(evaluation.adapters);
    const datasetProvenance = ProvenanceService.collectDatasetProvenance(evaluation.adapters);

    const uniqueLicenses = Array.from(new Set(evaluation.adapters.map((a) => a.original_license_id)));
    const topLevelLicense =
      uniqueLicenses.length === 1 ? uniqueLicenses[0] : `MULTI-LICENSE (${uniqueLicenses.join(' + ')})`;

    const baseFamilies = evaluation.technical_compatibility.base_model_families;
    const primaryBaseModel =
      baseFamilies.length === 1
        ? evaluation.adapters[0]?.base_model ?? baseFamilies[0]
        : `Mixed (${baseFamilies.join(' + ')})`;

    const ackMap = new Map(evaluation.required_acknowledgements.map((r) => [r.id, r.label]));
    const ackRecords = acknowledgementIds.map((id) => ({
      id,
      label: ackMap.get(id) ?? id,
      acknowledged_at: now,
    }));

    const licenseWarnings = Array.from(
      new Set([
        ...evaluation.licensing_compatibility.warnings,
        ...evaluation.licensing_compatibility.conflicts,
      ])
    );

    const manifestBody: RightsManifestV2 = {
      manifest_version: '2.0',
      schema_version: '2.0.0',
      artifact_type: 'composed_lora',
      composition_id: compositionId,
      name,
      version: '1.0.0',
      type: 'composed',
      base_model: primaryBaseModel,
      format: 'recipe',
      creator,
      license: topLevelLicense,
      permissions: {
        personal_use: true,
        commercial_use: evaluation.licensing_compatibility.commercial_use_allowed === true,
        redistribution: evaluation.licensing_compatibility.redistribution_allowed === true,
        derivatives: evaluation.licensing_compatibility.derivatives_allowed === true,
      },
      attribution_required: evaluation.licensing_compatibility.attribution_obligations.length > 0,
      license_warnings: licenseWarnings,
      dataset_provenance: datasetProvenance,
      parent_models: evaluation.adapters.map((a) => a.source_adapter_id),
      file_hash: null,
      status: 'active',
      source_node: 'local',
      created_at: now,
      cloud_dynasty: {
        brand: 'Cloud Dynasty',
        project: 'LoRA Commons',
        edition: 'RACE-v2.0',
      },
      composition: {
        parents,
        compatibility_result: {
          overall_decision: evaluation.overall_decision,
          requested_operation: evaluation.requested_operation,
          technical_compatible: evaluation.technical_compatibility.compatible,
          licensing_decision: evaluation.licensing_compatibility.decision,
          conflicts: evaluation.licensing_compatibility.conflicts,
          warnings: evaluation.licensing_compatibility.warnings,
          missing_information: evaluation.licensing_compatibility.missing_information,
        },
        operations: evaluation.operations,
        composition_parameters: {
          weights: evaluation.adapters.map((a) => ({
            adapter_id: a.source_adapter_id,
            weight: a.weight,
          })),
          merge_method: 'weighted_recipe_metadata',
          a1111_prompt: a1111Prompt,
        },
        evaluation_reference: {
          evaluation_id: evaluation.evaluation_id,
          engine_version: ENGINE_VERSION,
          evaluated_at: evaluation.evaluated_at,
          input_fingerprint: evaluation.input_fingerprint,
          strict_trust: evaluation.strict_trust,
        },
        preserved_licenses: evaluation.adapters.map((a) => ({
          adapter_id: a.source_adapter_id,
          adapter_name: a.name,
          creator: a.creator,
          original_license_id: a.original_license_id,
          normalized_license_id: a.normalized_license_id,
          share_alike: a.obligations.share_alike,
          non_commercial: a.restrictions.non_commercial,
        })),
        preserved_attributions: evaluation.licensing_compatibility.attribution_obligations,
        user_acknowledgements: ackRecords,
      },
      signature: null,
    };

    manifestBody.signature = signManifest(manifestBody as unknown as Record<string, unknown>, nodeKeys);
    return manifestBody;
  }

  static validateManifest(params: {
    manifest: Record<string, unknown>;
    linkedModel?: StoredModel | null;
  }): ManifestValidationReport {
    const { manifest, linkedModel } = params;
    const errors: string[] = [];
    const warnings: string[] = [];

    const isV2 = manifest.manifest_version === '2.0';
    const manifestVersion = isV2
      ? '2.0'
      : typeof manifest.schema_version === 'string'
        ? manifest.schema_version
        : '1.x-legacy';
    const artifactType =
      typeof manifest.artifact_type === 'string'
        ? manifest.artifact_type
        : typeof manifest.type === 'string'
          ? manifest.type
          : 'single_lora';

    for (const field of ['name', 'creator', 'license', 'base_model']) {
      if (typeof manifest[field] !== 'string' || !String(manifest[field]).trim()) {
        errors.push(`Missing or invalid required field: ${field}`);
      }
    }

    if (!manifest.permissions || typeof manifest.permissions !== 'object' || Array.isArray(manifest.permissions)) {
      errors.push('Missing or invalid permissions object');
    }

    if (isV2) {
      if (manifest.artifact_type !== 'composed_lora') {
        errors.push('v2.0 composition manifest must specify artifact_type="composed_lora"');
      }
      const comp = manifest.composition as Record<string, unknown> | undefined;
      if (!comp || typeof comp !== 'object' || Array.isArray(comp)) {
        errors.push('v2.0 manifest is missing structured "composition" object');
      } else {
        if (!Array.isArray(comp.parents) || comp.parents.length === 0) {
          errors.push('v2.0 composition.parents must contain at least one parent adapter record');
        }
        if (!comp.compatibility_result || typeof comp.compatibility_result !== 'object') {
          errors.push('v2.0 composition.compatibility_result is missing');
        }
        if (!comp.operations || typeof comp.operations !== 'object') {
          errors.push('v2.0 composition.operations is missing');
        }
        if (!Array.isArray(comp.preserved_licenses) || comp.preserved_licenses.length === 0) {
          errors.push('v2.0 composition.preserved_licenses must preserve all parent licenses');
        }
        if (!Array.isArray(comp.preserved_attributions)) {
          errors.push('v2.0 composition.preserved_attributions must be an array');
        }
      }
    } else {
      warnings.push('Legacy v1 manifest format validated in backward-compatible mode.');
    }

    const sigRes = verifyManifestSignature(manifest);
    if (!sigRes.signed) {
      warnings.push('Manifest is unsigned; authenticity relies on disk/registry hash only.');
    } else if (!sigRes.valid) {
      errors.push(`Manifest Ed25519 signature invalid: ${sigRes.reason}`);
    }

    let hashCheck: ManifestValidationReport['hash_verification'] = {
      checked: false,
      valid: null,
      expected: typeof manifest.file_hash === 'string' ? manifest.file_hash : null,
      actual: null,
      reason: 'No linked artifact file provided for hash verification',
    };

    if (linkedModel) {
      const expected = typeof manifest.file_hash === 'string' ? manifest.file_hash : linkedModel.file_hash;
      if (!linkedModel.file_path || !fs.existsSync(linkedModel.file_path)) {
        hashCheck = {
          checked: true,
          valid: false,
          expected,
          actual: null,
          reason: 'Linked Safetensors file is missing on disk',
        };
        errors.push('Linked Safetensors file missing on disk');
      } else {
        const actual = computeFileSha256(linkedModel.file_path);
        const matches = Boolean(expected && actual === expected);
        hashCheck = {
          checked: true,
          valid: matches,
          expected,
          actual,
          reason: matches ? 'SHA-256 disk hash matches manifest file_hash' : 'SHA-256 disk hash mismatch',
        };
        if (!matches) {
          errors.push(`Artifact SHA-256 mismatch (expected ${expected ?? 'none'}, actual ${actual})`);
        }
      }
    }

    const parentRefs = Array.isArray(manifest.parent_models)
      ? manifest.parent_models.filter((x): x is string => typeof x === 'string')
      : [];

    return {
      valid: errors.length === 0,
      manifest_version: manifestVersion,
      artifact_type: artifactType,
      errors,
      warnings,
      signature_verification: {
        ...sigRes,
        attestation_note:
          'Ed25519 signature attests manifest integrity and signer key control only; it does not establish legal copyright ownership.',
      },
      hash_verification: hashCheck,
      parent_references: parentRefs,
    };
  }
}

export function buildA1111Prompt(models: Array<{ name: string; weight: number; trigger_word?: string }>): string {
  return models
    .map((m) => {
      const slug = m.name.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
      return `<lora:${slug}:${m.weight}>${m.trigger_word ? ` ${m.trigger_word}` : ''}`;
    })
    .join(', ');
}

export function getNormalizedFamily(baseModel: string): string {
  return normalizeBaseModelFamily(baseModel);
}

export function isValidOperation(op: unknown): op is OperationType {
  return (
    op === 'local_composition' ||
    op === 'saving_recipe' ||
    op === 'weight_export' ||
    op === 'model_publishing' ||
    op === 'commercial_use' ||
    op === 'redistribution'
  );
}
