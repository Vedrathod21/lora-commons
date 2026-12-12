import path from 'node:path';

export interface ImageValidationResult {
  valid: boolean;
  detectedType: 'jpeg' | 'png' | 'webp' | 'gif' | null;
}

export function detectImageMagicBytes(buf: Buffer): ImageValidationResult {
  if (buf.length < 12) {
    return { valid: false, detectedType: null };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { valid: true, detectedType: 'jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { valid: true, detectedType: 'png' };
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { valid: true, detectedType: 'webp' };
  }

  // GIF: GIF87a or GIF89a
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { valid: true, detectedType: 'gif' };
  }

  return { valid: false, detectedType: null };
}

export function sanitizeFilename(originalName: string, fallbackExt = '.jpg'): string {
  const base = path.basename(originalName || 'image');
  const parsed = path.parse(base);
  const safeStem = parsed.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'image';
  const safeExt = parsed.ext.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || fallbackExt;
  return `${safeStem}${safeExt}`;
}

export function isValidShortId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{4,32}$/.test(id);
}

export function resolveInsideDir(baseDir: string, ...segments: string[]): string | null {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

export function normalizeBaseModelFamily(baseModel: string): string {
  const lower = baseModel.toLowerCase();
  if (lower.includes('flux')) return 'FLUX';
  if (lower.includes('xl') || lower.includes('sdxl')) return 'SDXL';
  if (lower.includes('1.5') || lower.includes('v1-5') || lower.includes('sd15')) return 'SD1.5';
  if (lower.includes('sd3')) return 'SD3';
  return baseModel;
}

export function checkBaseModelLicenseWarnings(baseModel: string, commercialUse: boolean): string[] {
  const warnings: string[] = [];
  const lower = baseModel.toLowerCase();
  if (lower.includes('flux.1-dev') && commercialUse) {
    warnings.push(
      'FLUX.1-dev is licensed for non-commercial use by default; claiming commercial_use=true may conflict with upstream weights.'
    );
  }
  return warnings;
}
