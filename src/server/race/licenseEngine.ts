import crypto from 'node:crypto';
import { checkBaseModelLicenseWarnings, normalizeBaseModelFamily } from '../validators.ts';
import { ALL_OPERATIONS } from './types.ts';
import type {
  AdapterRightsEvaluation,
  AdapterVerificationReport,
  AttributionObligation,
  ConfidenceLevel,
  CustomRightsPolicy,
  DecisionOutcome,
  NormalizedLicenseProfile,
  OperationEvaluation,
  OperationType,
  RequiredAcknowledgement,
  RightsEvaluationResult,
  TechnicalCompatibilityResult,
  TechnicalTensorCheck,
  TriStatePermission,
} from './types.ts';

export const ENGINE_VERSION = 'race-2.0.0';

export interface ParsedLicenseInput {
  rawLicense: string;
  manifestPermissions?: Partial<{
    personal_use: unknown;
    commercial_use: unknown;
    redistribution: unknown;
    derivatives: unknown;
    modification: unknown;
  }>;
  manifestAttributionRequired?: unknown;
  rightsPolicy?: CustomRightsPolicy | null;
  baseModel: string;
  manifestPresent: boolean;
}

interface CatalogRule {
  canonicalId: string;
  spdxId: string | null;
  isSpdx: boolean;
  family: NormalizedLicenseProfile['license_family'];
  permissions: NormalizedLicenseProfile['permissions'];
  obligations: NormalizedLicenseProfile['obligations'];
  restrictions: {
    non_commercial: boolean;
    no_derivatives: boolean;
    prohibits_combination: boolean;
    use_based_restrictions: string[];
  };
  notes: string[];
}

const CATALOG: Record<string, CatalogRule> = {
  'CC0-1.0': {
    canonicalId: 'CC0-1.0',
    spdxId: 'CC0-1.0',
    isSpdx: true,
    family: 'CC',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: false,
      share_alike: false,
      share_alike_license: null,
      retain_notices: false,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [],
    },
    notes: ['Public domain dedication (CC0 1.0 Universal).'],
  },
  MIT: {
    canonicalId: 'MIT',
    spdxId: 'MIT',
    isSpdx: true,
    family: 'Permissive',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [],
    },
    notes: ['Permissive MIT license; copyright and permission notice must be preserved.'],
  },
  'APACHE-2.0': {
    canonicalId: 'Apache-2.0',
    spdxId: 'Apache-2.0',
    isSpdx: true,
    family: 'Permissive',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [],
    },
    notes: ['Apache 2.0 permissive license; preserve license, NOTICE, and state changes.'],
  },
  'BSD-3-CLAUSE': {
    canonicalId: 'BSD-3-Clause',
    spdxId: 'BSD-3-Clause',
    isSpdx: true,
    family: 'Permissive',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [],
    },
    notes: ['BSD 3-Clause permissive license; retain copyright notice and no-endorsement clause.'],
  },
  'BSD-2-CLAUSE': {
    canonicalId: 'BSD-2-Clause',
    spdxId: 'BSD-2-Clause',
    isSpdx: true,
    family: 'Permissive',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [],
    },
    notes: ['BSD 2-Clause permissive license; retain copyright notice.'],
  },
  'CC-BY-4.0': {
    canonicalId: 'CC-BY-4.0',
    spdxId: 'CC-BY-4.0',
    isSpdx: true,
    family: 'CC',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [],
    },
    notes: ['Creative Commons Attribution 4.0 International; credit creator and indicate modifications.'],
  },
  'CC-BY-SA-4.0': {
    canonicalId: 'CC-BY-SA-4.0',
    spdxId: 'CC-BY-SA-4.0',
    isSpdx: true,
    family: 'CC',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: true,
      share_alike_license: 'CC-BY-SA-4.0',
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [],
    },
    notes: ['CC-BY-SA-4.0 requires attribution and ShareAlike distribution under CC-BY-SA-4.0 or compatible terms.'],
  },
  'CC-BY-NC-4.0': {
    canonicalId: 'CC-BY-NC-4.0',
    spdxId: 'CC-BY-NC-4.0',
    isSpdx: true,
    family: 'CC',
    permissions: {
      personal_use: true,
      commercial_use: false,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: true,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: ['Non-Commercial only'],
    },
    notes: ['CC-BY-NC-4.0 prohibits commercial use and requires creator attribution.'],
  },
  'CC-BY-ND-4.0': {
    canonicalId: 'CC-BY-ND-4.0',
    spdxId: 'CC-BY-ND-4.0',
    isSpdx: true,
    family: 'CC',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: false,
      modification: false,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: true,
      prohibits_combination: true,
      use_based_restrictions: ['NoDerivatives: distributing adapted or merged derivatives is prohibited'],
    },
    notes: ['CC-BY-ND-4.0 forbids distributing modified or composed derivative works.'],
  },
  'CC-BY-NC-SA-4.0': {
    canonicalId: 'CC-BY-NC-SA-4.0',
    spdxId: 'CC-BY-NC-SA-4.0',
    isSpdx: true,
    family: 'CC',
    permissions: {
      personal_use: true,
      commercial_use: false,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: true,
      share_alike_license: 'CC-BY-NC-SA-4.0',
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: true,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: ['Non-Commercial only', 'ShareAlike (CC-BY-NC-SA-4.0)'],
    },
    notes: ['CC-BY-NC-SA-4.0 prohibits commercial use and mandates ShareAlike under CC-BY-NC-SA-4.0.'],
  },
  'CC-BY-NC-ND-4.0': {
    canonicalId: 'CC-BY-NC-ND-4.0',
    spdxId: 'CC-BY-NC-ND-4.0',
    isSpdx: true,
    family: 'CC',
    permissions: {
      personal_use: true,
      commercial_use: false,
      redistribution: true,
      derivatives: false,
      modification: false,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: true,
      no_derivatives: true,
      prohibits_combination: true,
      use_based_restrictions: ['Non-Commercial only', 'NoDerivatives'],
    },
    notes: ['CC-BY-NC-ND-4.0 forbids commercial use and adapted/composed derivatives.'],
  },
  'GPL-3.0-ONLY': {
    canonicalId: 'GPL-3.0-only',
    spdxId: 'GPL-3.0-only',
    isSpdx: true,
    family: 'Copyleft',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: true,
      share_alike_license: 'GPL-3.0-only',
      retain_notices: true,
      source_disclosure: true,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: ['Strong copyleft: distributed derivatives must be GPL-3.0-only with corresponding source/recipe'],
    },
    notes: ['Strong copyleft license requiring GPL-3.0-only licensing on redistributed combinations.'],
  },
  'GPL-3.0-OR-LATER': {
    canonicalId: 'GPL-3.0-or-later',
    spdxId: 'GPL-3.0-or-later',
    isSpdx: true,
    family: 'Copyleft',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: true,
      share_alike_license: 'GPL-3.0-or-later',
      retain_notices: true,
      source_disclosure: true,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: ['Strong copyleft: distributed derivatives require GPL-3.0+ licensing'],
    },
    notes: ['GPL-3.0-or-later strong copyleft license.'],
  },
  'CREATIVEML-OPENRAIL++-M': {
    canonicalId: 'CreativeML-OpenRAIL++-M',
    spdxId: null,
    isSpdx: false,
    family: 'OpenRAIL',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [
        'OpenRAIL++-M behavioral & safety use restrictions must be attached to all downstream derivatives',
      ],
    },
    notes: ['CreativeML OpenRAIL++-M permits commercial use and composition provided use-based restrictions flow downstream.'],
  },
  'CREATIVEML-OPENRAIL-M': {
    canonicalId: 'CreativeML-OpenRAIL-M',
    spdxId: null,
    isSpdx: false,
    family: 'OpenRAIL',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [
        'OpenRAIL-M use-based restrictions must accompany any redistributed derivative weights',
      ],
    },
    notes: ['CreativeML OpenRAIL-M permits commercial use & derivatives with mandatory use-based restrictions.'],
  },
  'OPENRAIL-M': {
    canonicalId: 'OpenRAIL-M',
    spdxId: null,
    isSpdx: false,
    family: 'OpenRAIL',
    permissions: {
      personal_use: true,
      commercial_use: true,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: false,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: [
        'OpenRAIL-M use-based restrictions must travel with redistributed derivatives',
      ],
    },
    notes: ['OpenRAIL-M permits commercial use & derivatives with mandatory use-based restrictions.'],
  },
  'NON-COMMERCIAL': {
    canonicalId: 'Non-Commercial',
    spdxId: null,
    isSpdx: false,
    family: 'Custom',
    permissions: {
      personal_use: true,
      commercial_use: false,
      redistribution: true,
      derivatives: true,
      modification: true,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: true,
      no_derivatives: false,
      prohibits_combination: false,
      use_based_restrictions: ['Non-Commercial license declaration'],
    },
    notes: ['Explicit Non-Commercial declaration; commercial execution or publishing is prohibited.'],
  },
  PROPRIETARY: {
    canonicalId: 'Proprietary',
    spdxId: null,
    isSpdx: false,
    family: 'Proprietary',
    permissions: {
      personal_use: true,
      commercial_use: false,
      redistribution: false,
      derivatives: false,
      modification: false,
    },
    obligations: {
      attribution_required: true,
      share_alike: false,
      share_alike_license: null,
      retain_notices: true,
      source_disclosure: false,
    },
    restrictions: {
      non_commercial: true,
      no_derivatives: true,
      prohibits_combination: true,
      use_based_restrictions: ['Proprietary / All Rights Reserved'],
    },
    notes: ['Proprietary license forbids redistribution and derivative composition unless explicitly licensed.'],
  },
};

function normalizeLookupKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/^CC0(?:-1\.0)?$/, 'CC0-1.0')
    .replace(/^GPL-3\.0$/, 'GPL-3.0-ONLY')
    .replace(/^APACHE2(?:\.0)?$/, 'APACHE-2.0')
    .replace(/^ALL-RIGHTS-RESERVED$/, 'PROPRIETARY')
    .replace(/^CREATIVEML-OPENRAIL\+\+-M$/, 'CREATIVEML-OPENRAIL++-M')
    .replace(/^CREATIVEML-OPENRAIL-M$/, 'CREATIVEML-OPENRAIL-M');
  return cleaned;
}

function isExplicitlyUnknownToken(raw: string): boolean {
  const t = raw.trim().toLowerCase();
  return !t || t === 'unknown' || t === 'unspecified' || t === 'none' || t === 'tbd' || t === 'n/a' || t === 'unlicensed';
}

function boolOrUnknown(val: unknown): TriStatePermission | null {
  if (typeof val === 'boolean') return val;
  return null;
}

export class LicenseParser {
  static parseManifestPolicy(manifest: Record<string, unknown>): CustomRightsPolicy {
    const rawPolicy =
      manifest.rights_policy && typeof manifest.rights_policy === 'object' && !Array.isArray(manifest.rights_policy)
        ? (manifest.rights_policy as Record<string, unknown>)
        : {};
    const rawRestrictions =
      manifest.restrictions && typeof manifest.restrictions === 'object' && !Array.isArray(manifest.restrictions)
        ? (manifest.restrictions as Record<string, unknown>)
        : {};
    const combined = { ...rawRestrictions, ...rawPolicy };

    const incompatibleWith = Array.isArray(combined.incompatible_with)
      ? combined.incompatible_with.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
    const customTerms = Array.isArray(combined.custom_terms)
      ? combined.custom_terms.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
    const useRestrictions = Array.isArray(combined.use_based_restrictions)
      ? combined.use_based_restrictions.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];

    return {
      ...(typeof combined.prohibits_combination === 'boolean' ? { prohibits_combination: combined.prohibits_combination } : {}),
      ...(typeof combined.allow_composition === 'boolean' ? { allow_composition: combined.allow_composition } : {}),
      ...(typeof combined.no_derivatives === 'boolean' ? { no_derivatives: combined.no_derivatives } : {}),
      ...(typeof combined.share_alike === 'boolean' ? { share_alike: combined.share_alike } : {}),
      ...(typeof combined.share_alike_license === 'string' ? { share_alike_license: combined.share_alike_license } : {}),
      ...(incompatibleWith.length > 0 ? { incompatible_with: incompatibleWith } : {}),
      ...(customTerms.length > 0 ? { custom_terms: customTerms } : {}),
      ...(useRestrictions.length > 0 ? { use_based_restrictions: useRestrictions } : {}),
      ...(typeof combined.non_commercial === 'boolean' ? { non_commercial: combined.non_commercial } : {}),
      ...(typeof combined.modification === 'boolean' ? { modification: combined.modification } : {}),
      ...(typeof combined.redistribution === 'boolean' ? { redistribution: combined.redistribution } : {}),
      ...(typeof combined.commercial_use === 'boolean' ? { commercial_use: combined.commercial_use } : {}),
      ...(typeof combined.derivatives === 'boolean' ? { derivatives: combined.derivatives } : {}),
      ...(typeof combined.attribution_required === 'boolean' ? { attribution_required: combined.attribution_required } : {}),
      ...(typeof combined.retain_notices === 'boolean' ? { retain_notices: combined.retain_notices } : {}),
      ...(typeof combined.source_disclosure === 'boolean' ? { source_disclosure: combined.source_disclosure } : {}),
    };
  }
}

export class LicenseNormalizer {
  static normalize(input: ParsedLicenseInput): NormalizedLicenseProfile {
    const rawLicense = input.rawLicense.trim();
    const lookupKey = normalizeLookupKey(rawLicense);
    const catalogRule = CATALOG[lookupKey];
    const policy = input.rightsPolicy ?? {};
    const manifestPerms = input.manifestPermissions ?? {};
    const missingInfo: string[] = [];
    const notes: string[] = [];

    if (!input.manifestPresent) {
      missingInfo.push('Source Rights Manifest JSON is missing on disk.');
    }

    const baseWarnings = checkBaseModelLicenseWarnings(input.baseModel, true);
    const hasNonCommercialBaseModel = baseWarnings.length > 0;

    if (catalogRule) {
      const permissions: NormalizedLicenseProfile['permissions'] = {
        personal_use: boolOrUnknown(manifestPerms.personal_use) ?? catalogRule.permissions.personal_use,
        commercial_use:
          boolOrUnknown(policy.commercial_use) ??
          boolOrUnknown(manifestPerms.commercial_use) ??
          catalogRule.permissions.commercial_use,
        redistribution:
          boolOrUnknown(policy.redistribution) ??
          boolOrUnknown(manifestPerms.redistribution) ??
          catalogRule.permissions.redistribution,
        derivatives:
          boolOrUnknown(policy.derivatives) ??
          boolOrUnknown(manifestPerms.derivatives) ??
          catalogRule.permissions.derivatives,
        modification:
          boolOrUnknown(policy.modification) ??
          boolOrUnknown(manifestPerms.modification) ??
          (boolOrUnknown(manifestPerms.derivatives) ?? catalogRule.permissions.modification),
      };

      // Never allow manifest booleans to silently override strict ND or NC constraints without flagging conflict
      if (catalogRule.restrictions.non_commercial && permissions.commercial_use === true) {
        notes.push(`License ${catalogRule.canonicalId} forbids commercial use; overriding conflicting commercial_use=true flag.`);
        permissions.commercial_use = false;
      }
      if (catalogRule.restrictions.no_derivatives && (permissions.derivatives === true || permissions.modification === true)) {
        notes.push(`License ${catalogRule.canonicalId} forbids derivative adaptations; enforcing no-derivatives restriction.`);
        permissions.derivatives = false;
        permissions.modification = false;
      }
      if (policy.non_commercial === true) {
        permissions.commercial_use = false;
      }
      if (policy.no_derivatives === true) {
        permissions.derivatives = false;
        permissions.modification = false;
      }
      if (hasNonCommercialBaseModel && permissions.commercial_use === true) {
        notes.push(`Base model ${input.baseModel} carries non-commercial upstream terms; commercial use restricted.`);
        permissions.commercial_use = false;
      }

      const prohibitsCombination =
        Boolean(policy.prohibits_combination) ||
        policy.allow_composition === false ||
        Boolean(policy.no_derivatives) ||
        catalogRule.restrictions.prohibits_combination ||
        permissions.derivatives === false;

      const shareAlike = Boolean(policy.share_alike ?? catalogRule.obligations.share_alike);
      const attributionRequired: TriStatePermission =
        boolOrUnknown(policy.attribution_required) ??
        boolOrUnknown(input.manifestAttributionRequired) ??
        catalogRule.obligations.attribution_required;

      const useBasedRestrictions = Array.from(
        new Set([...catalogRule.restrictions.use_based_restrictions, ...(policy.use_based_restrictions ?? [])])
      );

      let confidence: ConfidenceLevel = input.manifestPresent ? 'high' : 'medium';
      if (!input.manifestPresent && catalogRule.family === 'Custom') {
        confidence = 'low';
      }

      return {
        original_license_id: rawLicense || 'UNKNOWN',
        normalized_license_id: catalogRule.canonicalId,
        spdx_id: catalogRule.spdxId,
        is_spdx: catalogRule.isSpdx,
        is_custom: false,
        license_family: catalogRule.family,
        permissions,
        obligations: {
          attribution_required: attributionRequired,
          share_alike: shareAlike,
          share_alike_license: policy.share_alike_license ?? (shareAlike ? catalogRule.canonicalId : null),
          retain_notices: policy.retain_notices ?? catalogRule.obligations.retain_notices,
          source_disclosure: policy.source_disclosure ?? catalogRule.obligations.source_disclosure,
        },
        restrictions: {
          non_commercial: permissions.commercial_use === false || catalogRule.restrictions.non_commercial || hasNonCommercialBaseModel,
          no_derivatives: permissions.derivatives === false || catalogRule.restrictions.no_derivatives,
          prohibits_combination: prohibitsCombination,
          incompatible_with: policy.incompatible_with ?? [],
          custom_terms: policy.custom_terms ?? [],
          use_based_restrictions: useBasedRestrictions,
        },
        confidence,
        missing_information: missingInfo,
        notes: [...catalogRule.notes, ...notes],
      };
    }

    // Unknown or custom creator-declared licenses
    const explicitlyUnknown = isExplicitlyUnknownToken(rawLicense);
    const hasStructuredPermissions =
      input.manifestPresent &&
      (typeof manifestPerms.commercial_use === 'boolean' ||
        typeof manifestPerms.redistribution === 'boolean' ||
        typeof manifestPerms.derivatives === 'boolean' ||
        typeof policy.commercial_use === 'boolean' ||
        typeof policy.prohibits_combination === 'boolean');

    if (explicitlyUnknown || !hasStructuredPermissions) {
      if (explicitlyUnknown) {
        missingInfo.push('License identifier is missing or marked unknown.');
      } else {
        missingInfo.push(`Custom or unrecognized license "${rawLicense}" lacks complete machine-readable permissions.`);
      }
      if (typeof manifestPerms.commercial_use !== 'boolean' && typeof policy.commercial_use !== 'boolean') {
        missingInfo.push('Commercial use permission is unspecified.');
      }
      if (typeof manifestPerms.redistribution !== 'boolean' && typeof policy.redistribution !== 'boolean') {
        missingInfo.push('Redistribution permission is unspecified.');
      }
      if (typeof manifestPerms.derivatives !== 'boolean' && typeof policy.derivatives !== 'boolean') {
        missingInfo.push('Derivative / composition permission is unspecified.');
      }

      const commPerm: TriStatePermission =
        boolOrUnknown(policy.commercial_use) ?? boolOrUnknown(manifestPerms.commercial_use) ?? 'unknown';
      const redistPerm: TriStatePermission =
        boolOrUnknown(policy.redistribution) ?? boolOrUnknown(manifestPerms.redistribution) ?? 'unknown';
      const derivPerm: TriStatePermission =
        boolOrUnknown(policy.derivatives) ?? boolOrUnknown(manifestPerms.derivatives) ?? 'unknown';
      const modPerm: TriStatePermission =
        boolOrUnknown(policy.modification) ?? boolOrUnknown(manifestPerms.modification) ?? derivPerm;

      return {
        original_license_id: rawLicense || 'UNKNOWN',
        normalized_license_id: explicitlyUnknown ? 'UNKNOWN' : `CUSTOM:${rawLicense}`,
        spdx_id: null,
        is_spdx: false,
        is_custom: !explicitlyUnknown,
        license_family: explicitlyUnknown ? 'Unknown' : 'Custom',
        permissions: {
          personal_use: boolOrUnknown(manifestPerms.personal_use) ?? 'unknown',
          commercial_use: hasNonCommercialBaseModel ? false : commPerm,
          redistribution: redistPerm,
          derivatives: derivPerm,
          modification: modPerm,
        },
        obligations: {
          attribution_required:
            boolOrUnknown(policy.attribution_required) ?? boolOrUnknown(input.manifestAttributionRequired) ?? 'unknown',
          share_alike: Boolean(policy.share_alike),
          share_alike_license: policy.share_alike_license ?? null,
          retain_notices: policy.retain_notices ?? true,
          source_disclosure: policy.source_disclosure ?? false,
        },
        restrictions: {
          non_commercial: commPerm === false || Boolean(policy.non_commercial) || hasNonCommercialBaseModel,
          no_derivatives: derivPerm === false || Boolean(policy.no_derivatives),
          prohibits_combination:
            Boolean(policy.prohibits_combination) || policy.allow_composition === false || Boolean(policy.no_derivatives),
          incompatible_with: policy.incompatible_with ?? [],
          custom_terms: policy.custom_terms ?? [],
          use_based_restrictions: policy.use_based_restrictions ?? [],
        },
        confidence: 'low',
        missing_information: missingInfo,
        notes: [
          'Unrecognized or incomplete license declaration; human rights review is required before distribution or commercial use.',
          ...notes,
        ],
      };
    }

    // Custom creator-declared license WITH structured permissions in manifest
    const commPerm: TriStatePermission =
      policy.non_commercial === true || hasNonCommercialBaseModel
        ? false
        : boolOrUnknown(policy.commercial_use) ?? boolOrUnknown(manifestPerms.commercial_use) ?? 'unknown';
    const redistPerm: TriStatePermission =
      boolOrUnknown(policy.redistribution) ?? boolOrUnknown(manifestPerms.redistribution) ?? 'unknown';
    const derivPerm: TriStatePermission =
      policy.no_derivatives === true
        ? false
        : boolOrUnknown(policy.derivatives) ?? boolOrUnknown(manifestPerms.derivatives) ?? 'unknown';
    const modPerm: TriStatePermission =
      policy.no_derivatives === true
        ? false
        : boolOrUnknown(policy.modification) ?? boolOrUnknown(manifestPerms.modification) ?? derivPerm;

    if (commPerm === 'unknown') missingInfo.push('Commercial use permission is unspecified.');
    if (redistPerm === 'unknown') missingInfo.push('Redistribution permission is unspecified.');
    if (derivPerm === 'unknown') missingInfo.push('Derivative permission is unspecified.');

    const prohibitsCombination =
      Boolean(policy.prohibits_combination) ||
      policy.allow_composition === false ||
      Boolean(policy.no_derivatives) ||
      derivPerm === false;

    return {
      original_license_id: rawLicense,
      normalized_license_id: rawLicense.startsWith('Custom:') ? rawLicense : `CUSTOM:${rawLicense}`,
      spdx_id: null,
      is_spdx: false,
      is_custom: true,
      license_family: 'Custom',
      permissions: {
        personal_use: boolOrUnknown(manifestPerms.personal_use) ?? true,
        commercial_use: commPerm,
        redistribution: redistPerm,
        derivatives: derivPerm,
        modification: modPerm,
      },
      obligations: {
        attribution_required:
          boolOrUnknown(policy.attribution_required) ?? boolOrUnknown(input.manifestAttributionRequired) ?? true,
        share_alike: Boolean(policy.share_alike),
        share_alike_license: policy.share_alike_license ?? (policy.share_alike ? rawLicense : null),
        retain_notices: policy.retain_notices ?? true,
        source_disclosure: policy.source_disclosure ?? false,
      },
      restrictions: {
        non_commercial: commPerm === false || Boolean(policy.non_commercial) || hasNonCommercialBaseModel,
        no_derivatives: derivPerm === false || Boolean(policy.no_derivatives),
        prohibits_combination: prohibitsCombination,
        incompatible_with: policy.incompatible_with ?? [],
        custom_terms: policy.custom_terms ?? [],
        use_based_restrictions: policy.use_based_restrictions ?? [],
      },
      confidence: missingInfo.length === 0 ? 'medium' : 'low',
      missing_information: missingInfo,
      notes: [
        `Creator-declared custom license "${rawLicense}" parsed from manifest permissions and policy metadata.`,
        ...notes,
      ],
    };
  }
}

export interface AdapterEvaluationInput {
  adapter_id: string;
  name: string;
  creator: string;
  base_model: string;
  weight: number;
  file_hash: string;
  manifest_hash: string | null;
  dataset_provenance: string[];
  parent_models: string[];
  license_profile: NormalizedLicenseProfile;
  verification: AdapterVerificationReport;
  tensor_check: TechnicalTensorCheck;
}

const OPERATION_LABELS: Record<OperationType, string> = {
  local_composition: 'Local Composition',
  saving_recipe: 'Saving Recipe',
  weight_export: 'Weight Export',
  model_publishing: 'Model Publishing',
  commercial_use: 'Commercial Use',
  redistribution: 'Redistribution',
};

function mergeDecision(a: DecisionOutcome, b: DecisionOutcome): DecisionOutcome {
  const rank: Record<DecisionOutcome, number> = {
    ALLOW: 0,
    WARN: 1,
    REVIEW_REQUIRED: 2,
    BLOCK: 3,
  };
  return rank[a] >= rank[b] ? a : b;
}

export class LicenseCompatibilityEngine {
  static evaluate(params: {
    inputs: AdapterEvaluationInput[];
    requested_operation: OperationType;
    strict_trust: boolean;
  }): RightsEvaluationResult {
    const { inputs, requested_operation, strict_trust } = params;
    const evaluatedAt = new Date().toISOString();

    // 1. Technical Compatibility (strictly separated from legal/licensing)
    const families = Array.from(new Set(inputs.map((i) => normalizeBaseModelFamily(i.base_model))));
    const tensorChecks = inputs.map((i) => i.tensor_check);
    const allTensorsValid = tensorChecks.every((t) => t.valid);
    const sameBaseFamily = families.length <= 1;
    const technicalCompatible = sameBaseFamily && allTensorsValid;
    const technicalNotes: string[] = [];
    if (!sameBaseFamily) {
      technicalNotes.push(
        `Architecture mismatch: adapters target multiple base model families (${families.join(' + ')}). Weight merging requires a single compatible architecture.`
      );
    }
    for (const tc of tensorChecks) {
      if (!tc.valid) {
        technicalNotes.push(`Tensor inspection failed for ${tc.name}: ${tc.error ?? 'invalid Safetensors header'}.`);
      } else if (tc.is_placeholder) {
        technicalNotes.push(`${tc.name} is a demo placeholder Safetensors file (0 tensors); runtime tensor merge requires trained weights.`);
      }
    }

    const technical_compatibility: TechnicalCompatibilityResult = {
      compatible: technicalCompatible,
      base_model_families: families,
      tensor_checks: tensorChecks,
      notes: technicalNotes,
    };

    // 2. Per-Adapter Evaluations (Trust + License Intelligence)
    const adapterEvals: AdapterRightsEvaluation[] = inputs.map((item) => {
      const lp = item.license_profile;
      const ver = item.verification;
      const reasoning: string[] = [];
      const requiredActions: string[] = [];
      const missingInfo = [...lp.missing_information];
      let outcome: DecisionOutcome = 'ALLOW';

      if (ver.model_status === 'withdrawn') {
        outcome = mergeDecision(outcome, 'BLOCK');
        reasoning.push('Adapter has been withdrawn by creator or node maintainer.');
        requiredActions.push('Remove withdrawn adapter from composition.');
      }
      if (!ver.file_exists) {
        outcome = mergeDecision(outcome, 'BLOCK');
        reasoning.push('Adapter Safetensors file is missing on disk.');
        requiredActions.push('Restore or re-mirror adapter weights before composition.');
      } else if (!ver.hash_verified) {
        outcome = mergeDecision(outcome, 'BLOCK');
        reasoning.push(
          `SHA-256 integrity mismatch: expected ${ver.expected_file_hash ?? 'unknown'}, actual ${ver.actual_file_hash ?? 'unknown'}.`
        );
        requiredActions.push('Re-verify or replace tampered adapter artifact.');
      }

      if (!ver.manifest_present) {
        outcome = mergeDecision(outcome, strict_trust ? 'BLOCK' : 'REVIEW_REQUIRED');
        reasoning.push('Rights Manifest is missing; provenance and licensing terms cannot be cryptographically verified.');
        requiredActions.push(
          strict_trust
            ? 'Provide a signed Rights Manifest to satisfy strict trust policy.'
            : 'Obtain or generate a Rights Manifest and confirm license terms before distribution.'
        );
      } else if (ver.signature_status === 'invalid') {
        outcome = mergeDecision(outcome, 'BLOCK');
        reasoning.push(`Ed25519 manifest signature verification failed: ${ver.signature_reason}`);
        requiredActions.push('Reject tampered manifest or re-sign with authorized creator/node key.');
      } else if (ver.signature_status === 'unsigned') {
        outcome = mergeDecision(outcome, strict_trust ? 'BLOCK' : 'WARN');
        reasoning.push('Parent manifest is unsigned (legacy v1 or unsigned export); integrity relies on SHA-256 hash only.');
        if (strict_trust) {
          requiredActions.push('Sign parent manifest with Ed25519 key under strict trust mode.');
        }
      }

      if (lp.restrictions.prohibits_combination || lp.restrictions.no_derivatives) {
        outcome = mergeDecision(outcome, 'BLOCK');
        reasoning.push(
          lp.restrictions.no_derivatives
            ? `License (${lp.normalized_license_id}) prohibits derivative or merged works.`
            : `Adapter policy explicitly prohibits combining with other adapters.`
        );
        requiredActions.push('Remove this adapter from multi-adapter composition.');
      }

      if (lp.license_family === 'Unknown' || lp.confidence === 'low') {
        outcome = mergeDecision(outcome, strict_trust ? 'BLOCK' : 'REVIEW_REQUIRED');
        reasoning.push(`License "${lp.original_license_id}" is unknown or incomplete.`);
        requiredActions.push('Clarify license identifier and machine-readable permissions before publishing.');
      }

      if (lp.restrictions.non_commercial) {
        outcome = mergeDecision(outcome, 'WARN');
        reasoning.push(`Non-commercial restriction applies (${lp.normalized_license_id}).`);
      }

      if (lp.obligations.share_alike) {
        outcome = mergeDecision(outcome, 'WARN');
        reasoning.push(`ShareAlike obligation (${lp.obligations.share_alike_license ?? lp.normalized_license_id}) applies to redistributed derivatives.`);
      }

      if (lp.restrictions.use_based_restrictions.length > 0) {
        reasoning.push(...lp.restrictions.use_based_restrictions);
      }

      if (lp.restrictions.custom_terms.length > 0) {
        outcome = mergeDecision(outcome, 'WARN');
        reasoning.push(...lp.restrictions.custom_terms.map((t) => `Custom term: ${t}`));
      }

      if (lp.obligations.attribution_required === true) {
        reasoning.push(`Attribution required for creator "${item.creator}" (${lp.original_license_id}).`);
      }

      if (reasoning.length === 0) {
        reasoning.push(`Verified ${lp.normalized_license_id} adapter with compatible permissions.`);
      }

      return {
        source_adapter_id: item.adapter_id,
        name: item.name,
        creator: item.creator,
        original_license_id: lp.original_license_id,
        normalized_license_id: lp.normalized_license_id,
        spdx_id: lp.spdx_id,
        is_spdx: lp.is_spdx,
        is_custom: lp.is_custom,
        license_family: lp.license_family,
        base_model: item.base_model,
        base_family: normalizeBaseModelFamily(item.base_model),
        weight: item.weight,
        permissions: lp.permissions,
        obligations: lp.obligations,
        restrictions: lp.restrictions,
        verification: ver,
        evaluation_result: outcome,
        reasoning,
        confidence: lp.confidence,
        missing_information: Array.from(new Set(missingInfo)),
        required_user_actions: Array.from(new Set(requiredActions)),
        dataset_provenance: item.dataset_provenance,
        parent_models: item.parent_models,
        file_hash: item.file_hash,
        manifest_hash: item.manifest_hash,
      };
    });

    // 3. Cross-adapter compatibility analysis
    const conflicts: string[] = [];
    const warnings: string[] = [];
    const missingAll: string[] = [];
    const userActions: string[] = [];
    const attributionObligations: AttributionObligation[] = [];
    const shareAlikeSet = new Set<string>();

    for (const a of adapterEvals) {
      for (const m of a.missing_information) {
        missingAll.push(`${a.name}: ${m}`);
      }
      for (const act of a.required_user_actions) {
        userActions.push(`${a.name}: ${act}`);
      }
      if (a.obligations.attribution_required === true || a.obligations.attribution_required === 'unknown') {
        const attrNote =
          a.obligations.attribution_required === true
            ? `Credit ${a.creator} for "${a.name}" under ${a.original_license_id}`
            : `Verify attribution requirements for ${a.creator} ("${a.name}", ${a.original_license_id})`;
        attributionObligations.push({
          adapter_id: a.source_adapter_id,
          name: a.name,
          creator: a.creator,
          license: a.original_license_id,
          text: attrNote,
        });
      }
      if (a.obligations.share_alike) {
        shareAlikeSet.add(a.obligations.share_alike_license ?? a.normalized_license_id);
      }
    }

    // Check explicit incompatible_with rules across selected adapters
    for (const a of adapterEvals) {
      for (const rule of a.restrictions.incompatible_with) {
        const token = rule.trim().toLowerCase();
        if (!token) continue;
        for (const other of adapterEvals) {
          if (other.source_adapter_id === a.source_adapter_id) continue;
          if (
            other.original_license_id.toLowerCase() === token ||
            other.normalized_license_id.toLowerCase() === token ||
            other.license_family.toLowerCase() === token
          ) {
            conflicts.push(
              `${a.name} (${a.original_license_id}) declares explicit incompatibility with ${other.name} (${other.original_license_id}).`
            );
          }
        }
      }
    }

    const hasTamperedFile = adapterEvals.some((a) => !a.verification.file_exists || !a.verification.hash_verified);
    const hasInvalidSignature = adapterEvals.some((a) => a.verification.signature_status === 'invalid');
    const hasWithdrawn = adapterEvals.some((a) => a.verification.model_status === 'withdrawn');
    const hasMissingManifest = adapterEvals.some((a) => !a.verification.manifest_present);
    const hasUnsignedManifest = adapterEvals.some((a) => a.verification.signature_status === 'unsigned');
    const hasProhibitsCombination = adapterEvals.some(
      (a) => a.restrictions.prohibits_combination || a.restrictions.no_derivatives
    );
    const hasUnknownLicense = adapterEvals.some(
      (a) => a.license_family === 'Unknown' || a.permissions.derivatives === 'unknown'
    );
    const hasNonCommercial = adapterEvals.some(
      (a) => a.restrictions.non_commercial || a.permissions.commercial_use === false
    );
    const hasCommercialAllowed = adapterEvals.some((a) => a.permissions.commercial_use === true);
    const hasUnknownCommercial = adapterEvals.some((a) => a.permissions.commercial_use === 'unknown');
    const hasRedistributionBlocked = adapterEvals.some((a) => a.permissions.redistribution === false);
    const hasRedistributionUnknown = adapterEvals.some((a) => a.permissions.redistribution === 'unknown');
    const hasOpenRAIL = adapterEvals.some((a) => a.license_family === 'OpenRAIL');
    const hasCustomTerms = adapterEvals.some((a) => a.restrictions.custom_terms.length > 0);
    const hasExplicitConflict = conflicts.length > 0;

    // ShareAlike conflicts:
    // 1. Multiple distinct incompatible ShareAlike licenses (e.g. CC-BY-SA-4.0 + GPL-3.0-only or CC-BY-NC-SA-4.0)
    // 2. ShareAlike (commercial-allowing like CC-BY-SA-4.0 or GPL-3.0) + Non-Commercial
    // 3. ShareAlike + Proprietary or redistribution=false
    const shareAlikeList = Array.from(shareAlikeSet);
    let shareAlikeConflict = false;
    if (shareAlikeList.length > 1) {
      shareAlikeConflict = true;
      conflicts.push(
        `Conflicting ShareAlike / Copyleft obligations cannot be reconciled for redistribution: ${shareAlikeList.join(' vs ')}.`
      );
    }
    if (shareAlikeList.some((sa) => sa === 'CC-BY-SA-4.0' || sa.startsWith('GPL-3.0')) && hasNonCommercial) {
      shareAlikeConflict = true;
      conflicts.push(
        `ShareAlike/Copyleft license (${shareAlikeList.join(', ')}) conflicts with non-commercial restriction for redistribution/publishing.`
      );
    }
    if (shareAlikeList.length > 0 && hasRedistributionBlocked) {
      shareAlikeConflict = true;
      conflicts.push(
        `ShareAlike obligation (${shareAlikeList.join(', ')}) conflicts with an adapter that forbids redistribution.`
      );
    }

    if (hasNonCommercial && hasCommercialAllowed) {
      warnings.push(
        'Mixed commercial and non-commercial adapters: commercial use is BLOCKED for this composition; non-commercial terms must be preserved if shared locally or downstream.'
      );
    } else if (hasNonCommercial) {
      warnings.push('One or more parent adapters carry non-commercial restrictions; commercial use is BLOCKED.');
    }

    if (hasRedistributionBlocked) {
      warnings.push('One or more parent adapters forbid redistribution; local composition is possible, but redistribution and publishing are BLOCKED.');
    }
    if (hasOpenRAIL) {
      warnings.push('OpenRAIL behavioral & use-based restrictions apply and must be carried forward into downstream manifests.');
    }
    if (hasUnsignedManifest) {
      warnings.push(
        strict_trust
          ? 'Strict trust mode blocks unsigned parent manifests.'
          : 'One or more parent manifests are unsigned; verified by SHA-256 disk hash only.'
      );
    }
    if (hasMissingManifest) {
      warnings.push('Missing parent manifest(s); manual review required to verify original licensing terms.');
    }

    // 4. Evaluate each of the 6 operations independently
    const operations = {} as Record<OperationType, OperationEvaluation>;

    for (const op of ALL_OPERATIONS) {
      const opReasons: string[] = [];
      const opActions: string[] = [];
      const opObligations: string[] = [];
      let decision: DecisionOutcome = 'ALLOW';

      // Universal integrity & explicit block checks
      if (hasWithdrawn) {
        decision = mergeDecision(decision, 'BLOCK');
        opReasons.push('A selected parent adapter has been withdrawn.');
      }
      if (hasTamperedFile) {
        decision = mergeDecision(decision, 'BLOCK');
        opReasons.push('Parent Safetensors file failed SHA-256 integrity verification or is missing.');
        opActions.push('Restore verified parent adapter files.');
      }
      if (hasInvalidSignature) {
        decision = mergeDecision(decision, 'BLOCK');
        opReasons.push('Parent manifest failed Ed25519 signature verification (possible tampering).');
        opActions.push('Do not trust or compose adapters with invalid signatures.');
      }
      if (hasExplicitConflict) {
        decision = mergeDecision(decision, 'BLOCK');
        opReasons.push(...conflicts);
      }

      // Technical check impacts weight export / merging (not saving recipe)
      if (!technicalCompatible && (op === 'weight_export' || op === 'model_publishing' || op === 'redistribution')) {
        decision = mergeDecision(decision, 'BLOCK');
        opReasons.push(...technicalNotes);
      } else if (!technicalCompatible && op === 'local_composition') {
        decision = mergeDecision(decision, 'WARN');
        opReasons.push('Technical base-model mismatch detected; recipe cannot be directly weight-merged.');
      }

      // Combination prohibition / NoDerivatives blocks derivative artifacts (allow saving_recipe only if not prohibited, else block)
      if (hasProhibitsCombination) {
        decision = mergeDecision(decision, 'BLOCK');
        opReasons.push('Parent adapter license or policy forbids combining or creating derivative works.');
        opActions.push('Remove the restricted adapter before composing.');
      }

      // Strict trust handling for missing / unsigned manifests
      if (hasMissingManifest) {
        if (strict_trust || op === 'model_publishing' || op === 'redistribution' || op === 'commercial_use') {
          decision = mergeDecision(decision, strict_trust ? 'BLOCK' : 'REVIEW_REQUIRED');
        } else {
          decision = mergeDecision(decision, 'REVIEW_REQUIRED');
        }
        opReasons.push('Missing parent Rights Manifest prevents verifying original license terms.');
        opActions.push('Supply missing manifest(s) or complete manual license review.');
      }

      if (hasUnsignedManifest && strict_trust) {
        decision = mergeDecision(decision, 'BLOCK');
        opReasons.push('Strict trust mode requires signed Ed25519 manifests for all parent adapters.');
      }

      // Unknown / incomplete license handling (never silently permissive!)
      if (hasUnknownLicense || (op === 'commercial_use' && hasUnknownCommercial) || ((op === 'redistribution' || op === 'model_publishing') && hasRedistributionUnknown)) {
        decision = mergeDecision(decision, strict_trust ? 'BLOCK' : 'REVIEW_REQUIRED');
        opReasons.push('One or more parent licenses are unknown or lack explicit permission metadata.');
        opActions.push('Complete license verification and supply missing permissions.');
      }

      // Operation-specific legal/policy evaluation
      if (op === 'commercial_use') {
        if (hasNonCommercial) {
          decision = mergeDecision(decision, 'BLOCK');
          opReasons.push('Commercial use is prohibited by one or more non-commercial parent licenses or base models.');
          opActions.push('Remove non-commercial adapters or switch operation to non-commercial local use.');
        }
        if (hasRedistributionBlocked) {
          decision = mergeDecision(decision, 'BLOCK');
          opReasons.push('Commercial distribution is blocked because a parent adapter forbids redistribution.');
        }
        if (shareAlikeConflict) {
          decision = mergeDecision(decision, 'BLOCK');
        }
      }

      if (op === 'redistribution' || op === 'model_publishing') {
        if (hasRedistributionBlocked) {
          decision = mergeDecision(decision, 'BLOCK');
          opReasons.push('Redistribution / publishing is blocked by a parent adapter with redistribution=false.');
          opActions.push('Use locally only or remove the non-redistributable adapter.');
        }
        if (shareAlikeConflict) {
          decision = mergeDecision(decision, 'BLOCK');
          opReasons.push('Conflicting ShareAlike terms prevent legal redistribution of the combined artifact.');
        } else if (shareAlikeList.length > 0) {
          decision = mergeDecision(decision, 'WARN');
          opReasons.push(`ShareAlike obligation applies: redistributed output must honor ${shareAlikeList.join(', ')}.`);
          opObligations.push(`Comply with ShareAlike (${shareAlikeList.join(', ')}) on redistribution.`);
        }
        if (hasNonCommercial) {
          decision = mergeDecision(decision, 'WARN');
          opReasons.push('Published/redistributed composition must explicitly retain Non-Commercial restrictions.');
          opObligations.push('Propagate Non-Commercial restriction to downstream users.');
        }
      }

      if (op === 'local_composition' || op === 'saving_recipe' || op === 'weight_export') {
        if (hasNonCommercial) {
          decision = mergeDecision(decision, 'WARN');
          opReasons.push('Composition includes non-commercial adapters; restrict usage to non-commercial contexts.');
          opObligations.push('Do not deploy or monetize commercially.');
        }
        if (op === 'weight_export' && hasRedistributionBlocked) {
          decision = mergeDecision(decision, 'WARN');
          opReasons.push('Exported weights remain for local use only; parent license forbids redistribution.');
          opObligations.push('Do not redistribute exported weights.');
        }
        if (shareAlikeList.length > 0 && !shareAlikeConflict) {
          decision = mergeDecision(decision, 'WARN');
          opObligations.push(`Retain ShareAlike notice (${shareAlikeList.join(', ')}) if later distributed.`);
        } else if (shareAlikeConflict && op !== 'saving_recipe') {
          decision = mergeDecision(decision, 'WARN');
          opReasons.push('Local composition only: conflicting ShareAlike/non-commercial terms block future redistribution.');
        }
      }

      if (hasOpenRAIL) {
        decision = mergeDecision(decision, 'WARN');
        opObligations.push('Preserve OpenRAIL use-based behavioral restrictions.');
      }
      if (hasCustomTerms) {
        decision = mergeDecision(decision, 'WARN');
        opObligations.push('Review and retain custom creator license terms.');
      }
      if (attributionObligations.length > 0) {
        opObligations.push(`Preserve attribution for ${attributionObligations.map((a) => `${a.creator} (${a.license})`).join('; ')}.`);
      }

      if (opReasons.length === 0) {
        opReasons.push(`${OPERATION_LABELS[op]} satisfies all verified license, provenance, and trust checks.`);
      }

      operations[op] = {
        operation: op,
        label: OPERATION_LABELS[op],
        decision,
        allowed: decision !== 'BLOCK',
        requires_acknowledgement:
          decision === 'WARN' ||
          decision === 'REVIEW_REQUIRED' ||
          attributionObligations.length > 0 ||
          shareAlikeList.length > 0 ||
          hasOpenRAIL,
        reasons: Array.from(new Set(opReasons)),
        required_actions: Array.from(new Set(opActions)),
        obligations: Array.from(new Set(opObligations)),
      };
    }

    // 5. Licensing summary & overall decisions
    let licensingDecision: DecisionOutcome = operations[requested_operation].decision;
    // Keep licensing decision strictly reflective of licensing/trust rather than base-model family mismatch alone
    if (!technicalCompatible && requested_operation !== 'saving_recipe') {
      // Recompute pure licensing decision for the requested operation
      licensingDecision = adapterEvals.reduce<DecisionOutcome>((acc, a) => mergeDecision(acc, a.evaluation_result), 'ALLOW');
      if (hasExplicitConflict || shareAlikeConflict) {
        if (requested_operation === 'redistribution' || requested_operation === 'model_publishing' || requested_operation === 'commercial_use') {
          licensingDecision = 'BLOCK';
        }
      }
      if (requested_operation === 'commercial_use' && hasNonCommercial) {
        licensingDecision = 'BLOCK';
      }
      if ((requested_operation === 'redistribution' || requested_operation === 'model_publishing') && hasRedistributionBlocked) {
        licensingDecision = 'BLOCK';
      }
    }

    const requestedOpDecision = operations[requested_operation].decision;
    const overallDecision = requestedOpDecision;

    const commercialAllowed: TriStatePermission = hasNonCommercial
      ? false
      : hasUnknownCommercial
        ? 'unknown'
        : adapterEvals.every((a) => a.permissions.commercial_use === true);

    const redistributionAllowed: TriStatePermission =
      hasRedistributionBlocked || shareAlikeConflict || hasProhibitsCombination
        ? false
        : hasRedistributionUnknown
          ? 'unknown'
          : adapterEvals.every((a) => a.permissions.redistribution === true);

    const derivativesAllowed: TriStatePermission =
      hasProhibitsCombination || adapterEvals.some((a) => a.permissions.derivatives === false)
        ? false
        : adapterEvals.some((a) => a.permissions.derivatives === 'unknown')
          ? 'unknown'
          : true;

    // 6. Required user acknowledgements for creating Composition Manifest v2.0
    const requiredAcknowledgements: RequiredAcknowledgement[] = [];
    if (attributionObligations.length > 0) {
      requiredAcknowledgements.push({
        id: 'ack_preserve_attributions',
        category: 'attribution',
        label: `I acknowledge and will preserve attribution for all ${attributionObligations.length} source creator(s) and their original licenses.`,
        required: true,
      });
    }
    if (hasNonCommercial) {
      requiredAcknowledgements.push({
        id: 'ack_non_commercial',
        category: 'non_commercial',
        label: 'I acknowledge that non-commercial parent restrictions prohibit commercial usage of this composition.',
        required: true,
      });
    }
    if (shareAlikeList.length > 0) {
      requiredAcknowledgements.push({
        id: 'ack_share_alike',
        category: 'share_alike',
        label: `I acknowledge ShareAlike obligations (${shareAlikeList.join(', ')}) apply if this composition is redistributed.`,
        required: true,
      });
    }
    if (hasOpenRAIL || hasCustomTerms) {
      requiredAcknowledgements.push({
        id: 'ack_use_restrictions',
        category: 'use_restriction',
        label: 'I acknowledge that OpenRAIL / custom use-based restrictions flow forward to downstream artifacts.',
        required: true,
      });
    }
    if (hasMissingManifest || hasUnknownLicense) {
      requiredAcknowledgements.push({
        id: 'ack_manual_review',
        category: 'review',
        label: 'I confirm manual rights review was performed for adapters with missing manifests or incomplete license metadata.',
        required: true,
      });
    }

    const fingerprintInput = JSON.stringify({
      requested_operation,
      strict_trust,
      adapters: adapterEvals.map((a) => ({
        id: a.source_adapter_id,
        weight: a.weight,
        file_hash: a.file_hash,
        manifest_hash: a.manifest_hash,
        sig: a.verification.signature_status,
        license: a.original_license_id,
      })),
    });
    const inputFingerprint = `sha256:${crypto.createHash('sha256').update(fingerprintInput, 'utf-8').digest('hex')}`;

    return {
      evaluation_id: `eval_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      engine_version: ENGINE_VERSION,
      evaluated_at: evaluatedAt,
      requested_operation,
      strict_trust,
      overall_decision: overallDecision,
      requested_operation_decision: requestedOpDecision,
      technical_compatibility,
      licensing_compatibility: {
        decision: licensingDecision,
        commercial_use_allowed: commercialAllowed,
        redistribution_allowed: redistributionAllowed,
        derivatives_allowed: derivativesAllowed,
        share_alike_obligations: shareAlikeList,
        attribution_obligations: attributionObligations,
        conflicts: Array.from(new Set(conflicts)),
        warnings: Array.from(new Set(warnings)),
        missing_information: Array.from(new Set(missingAll)),
        required_user_actions: Array.from(new Set(userActions)),
      },
      operations,
      adapters: adapterEvals,
      required_acknowledgements: requiredAcknowledgements,
      can_create_composition: requestedOpDecision !== 'BLOCK',
      input_fingerprint: inputFingerprint,
    };
  }
}

export class CompositionPolicyService {
  static enforceCreationPolicy(params: {
    evaluation: RightsEvaluationResult;
    acknowledgementIds: string[];
  }): { allowed: boolean; statusCode: number; error?: string; reasons: string[] } {
    const { evaluation, acknowledgementIds } = params;
    const opEval = evaluation.operations[evaluation.requested_operation];

    if (!opEval.allowed || evaluation.overall_decision === 'BLOCK') {
      return {
        allowed: false,
        statusCode: 403,
        error: `Composition blocked by Rights Policy for "${evaluation.requested_operation}": ${opEval.reasons.join(' ')}`,
        reasons: opEval.reasons,
      };
    }

    if (evaluation.strict_trust && evaluation.overall_decision === 'REVIEW_REQUIRED') {
      return {
        allowed: false,
        statusCode: 403,
        error: 'Strict trust mode blocks composition creation while required manifest or license metadata is unresolved.',
        reasons: opEval.reasons,
      };
    }

    const ackSet = new Set(acknowledgementIds.map((x) => x.trim()).filter(Boolean));
    const missingAcks = evaluation.required_acknowledgements.filter((req) => req.required && !ackSet.has(req.id));
    if (missingAcks.length > 0) {
      return {
        allowed: false,
        statusCode: 400,
        error: `Explicit acknowledgement required before creating Composition Manifest v2.0: ${missingAcks.map((a) => a.id).join(', ')}`,
        reasons: missingAcks.map((a) => a.label),
      };
    }

    return {
      allowed: true,
      statusCode: 200,
      reasons: opEval.reasons,
    };
  }
}
