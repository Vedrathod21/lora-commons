export type DecisionOutcome = 'ALLOW' | 'WARN' | 'BLOCK' | 'REVIEW_REQUIRED';

export type OperationType =
  | 'local_composition'
  | 'saving_recipe'
  | 'weight_export'
  | 'model_publishing'
  | 'commercial_use'
  | 'redistribution';

export const ALL_OPERATIONS: OperationType[] = [
  'local_composition',
  'saving_recipe',
  'weight_export',
  'model_publishing',
  'commercial_use',
  'redistribution',
];

export type TriStatePermission = boolean | 'unknown';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface CustomRightsPolicy {
  prohibits_combination?: boolean;
  allow_composition?: boolean;
  no_derivatives?: boolean;
  share_alike?: boolean;
  share_alike_license?: string | null;
  incompatible_with?: string[];
  use_based_restrictions?: string[];
  custom_terms?: string[];
  non_commercial?: boolean;
  modification?: boolean;
  redistribution?: boolean;
  commercial_use?: boolean;
  derivatives?: boolean;
  attribution_required?: boolean;
  retain_notices?: boolean;
  source_disclosure?: boolean;
}

export interface NormalizedLicenseProfile {
  original_license_id: string;
  normalized_license_id: string;
  spdx_id: string | null;
  is_spdx: boolean;
  is_custom: boolean;
  license_family: 'CC' | 'Permissive' | 'Copyleft' | 'OpenRAIL' | 'Custom' | 'Proprietary' | 'Unknown';
  permissions: {
    personal_use: TriStatePermission;
    commercial_use: TriStatePermission;
    redistribution: TriStatePermission;
    derivatives: TriStatePermission;
    modification: TriStatePermission;
  };
  obligations: {
    attribution_required: TriStatePermission;
    share_alike: boolean;
    share_alike_license: string | null;
    retain_notices: boolean;
    source_disclosure: boolean;
  };
  restrictions: {
    non_commercial: boolean;
    no_derivatives: boolean;
    prohibits_combination: boolean;
    incompatible_with: string[];
    custom_terms: string[];
    use_based_restrictions: string[];
  };
  confidence: ConfidenceLevel;
  missing_information: string[];
  notes: string[];
}

export interface AdapterVerificationReport {
  manifest_present: boolean;
  manifest_version: string | null;
  file_exists: boolean;
  hash_verified: boolean;
  expected_file_hash: string | null;
  actual_file_hash: string | null;
  signature_status: 'valid' | 'unsigned' | 'invalid' | 'missing_manifest';
  signature_key_id: string | null;
  signature_reason: string;
  model_status: string;
}

export interface AdapterRightsEvaluation {
  source_adapter_id: string;
  name: string;
  creator: string;
  original_license_id: string;
  normalized_license_id: string;
  spdx_id: string | null;
  is_spdx: boolean;
  is_custom: boolean;
  license_family: string;
  base_model: string;
  base_family: string;
  weight: number;
  permissions: NormalizedLicenseProfile['permissions'];
  obligations: NormalizedLicenseProfile['obligations'];
  restrictions: NormalizedLicenseProfile['restrictions'];
  verification: AdapterVerificationReport;
  evaluation_result: DecisionOutcome;
  reasoning: string[];
  confidence: ConfidenceLevel;
  missing_information: string[];
  required_user_actions: string[];
  dataset_provenance: string[];
  parent_models: string[];
  file_hash: string;
  manifest_hash: string | null;
}

export interface OperationEvaluation {
  operation: OperationType;
  label: string;
  decision: DecisionOutcome;
  allowed: boolean;
  requires_acknowledgement: boolean;
  reasons: string[];
  required_actions: string[];
  obligations: string[];
}

export interface TechnicalTensorCheck {
  adapter_id: string;
  name: string;
  valid: boolean;
  inferred_architecture: string;
  is_placeholder: boolean;
  tensor_count: number;
  error?: string;
}

export interface TechnicalCompatibilityResult {
  compatible: boolean;
  base_model_families: string[];
  tensor_checks: TechnicalTensorCheck[];
  notes: string[];
}

export interface AttributionObligation {
  adapter_id: string;
  name: string;
  creator: string;
  license: string;
  text: string;
}

export interface RequiredAcknowledgement {
  id: string;
  category: 'attribution' | 'non_commercial' | 'share_alike' | 'use_restriction' | 'trust' | 'review';
  label: string;
  required: boolean;
}

export interface RightsEvaluationResult {
  evaluation_id: string;
  engine_version: string;
  evaluated_at: string;
  requested_operation: OperationType;
  strict_trust: boolean;
  overall_decision: DecisionOutcome;
  requested_operation_decision: DecisionOutcome;
  technical_compatibility: TechnicalCompatibilityResult;
  licensing_compatibility: {
    decision: DecisionOutcome;
    commercial_use_allowed: TriStatePermission;
    redistribution_allowed: TriStatePermission;
    derivatives_allowed: TriStatePermission;
    share_alike_obligations: string[];
    attribution_obligations: AttributionObligation[];
    conflicts: string[];
    warnings: string[];
    missing_information: string[];
    required_user_actions: string[];
  };
  operations: Record<OperationType, OperationEvaluation>;
  adapters: AdapterRightsEvaluation[];
  required_acknowledgements: RequiredAcknowledgement[];
  can_create_composition: boolean;
  input_fingerprint: string;
}

export interface CompositionParentSnapshot {
  adapter_id: string;
  name: string;
  creator: string;
  original_license_id: string;
  normalized_license_id: string;
  weight: number;
  base_model: string;
  base_family: string;
  file_hash: string;
  manifest_hash: string | null;
  manifest_version: string | null;
  signature_status: 'valid' | 'unsigned' | 'invalid' | 'missing_manifest';
  signature_key_id: string | null;
  dataset_provenance: string[];
  parent_models: string[];
  permissions: NormalizedLicenseProfile['permissions'];
  restrictions: NormalizedLicenseProfile['restrictions'];
  evaluation_result: DecisionOutcome;
}

export interface RightsManifestV2 {
  manifest_version: '2.0';
  schema_version: '2.0.0';
  artifact_type: 'composed_lora';
  composition_id: string;
  name: string;
  version: string;
  type: 'composed';
  base_model: string;
  format: 'safetensors' | 'recipe';
  creator: string;
  license: string;
  permissions: {
    personal_use: boolean;
    commercial_use: boolean;
    redistribution: boolean;
    derivatives: boolean;
  };
  attribution_required: boolean;
  license_warnings: string[];
  dataset_provenance: string[];
  parent_models: string[];
  file_hash: string | null;
  status: 'active' | 'withdrawn';
  source_node: string;
  created_at: string;
  cloud_dynasty: {
    brand: string;
    project: string;
    edition: string;
  };
  composition: {
    parents: CompositionParentSnapshot[];
    compatibility_result: {
      overall_decision: DecisionOutcome;
      requested_operation: OperationType;
      technical_compatible: boolean;
      licensing_decision: DecisionOutcome;
      conflicts: string[];
      warnings: string[];
      missing_information: string[];
    };
    operations: Record<OperationType, OperationEvaluation>;
    composition_parameters: {
      weights: Array<{ adapter_id: string; weight: number }>;
      merge_method: string;
      a1111_prompt: string;
    };
    evaluation_reference: {
      evaluation_id: string;
      engine_version: string;
      evaluated_at: string;
      input_fingerprint: string;
      strict_trust: boolean;
    };
    preserved_licenses: Array<{
      adapter_id: string;
      adapter_name: string;
      creator: string;
      original_license_id: string;
      normalized_license_id: string;
      share_alike: boolean;
      non_commercial: boolean;
    }>;
    preserved_attributions: AttributionObligation[];
    user_acknowledgements: Array<{
      id: string;
      label: string;
      acknowledged_at: string;
    }>;
  };
  signature: unknown;
}
