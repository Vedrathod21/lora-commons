import crypto from 'node:crypto';
import fs from 'node:fs';
import { detectImageMagicBytes, resolveInsideDir } from './validators.ts';

export interface ImageInspectItem {
  filename: string;
  format: string;
  width: number | null;
  height: number | null;
  size_bytes: number;
  sha256: string;
  caption: string;
  duplicate_of?: string;
}

export interface DatasetReadinessReport {
  dataset_id: string;
  image_count: number;
  captioned_count: number;
  duplicate_count: number;
  low_res_count: number;
  readiness_score: number;
  warnings: string[];
  images: ImageInspectItem[];
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function parseGifDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  return {
    width: buf.readUInt16LE(6),
    height: buf.readUInt16LE(8),
  };
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1];
    // SOF0..SOF3 markers contain frame dimensions
    if (marker >= 0xc0 && marker <= 0xc3 && offset + 9 <= buf.length) {
      return {
        height: buf.readUInt16BE(offset + 5),
        width: buf.readUInt16BE(offset + 7),
      };
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 4 > buf.length) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) break;
    offset += 2 + segLen;
  }
  return null;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  const chunk = buf.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8X' && buf.length >= 30) {
    const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { width: w, height: h };
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const w = buf.readUInt16LE(26) & 0x3fff;
    const h = buf.readUInt16LE(28) & 0x3fff;
    return { width: w, height: h };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    const w = (bits & 0x3fff) + 1;
    const h = ((bits >> 14) & 0x3fff) + 1;
    return { width: w, height: h };
  }
  return null;
}

export function getImageDimensions(buf: Buffer): { format: string; width: number | null; height: number | null } {
  const magic = detectImageMagicBytes(buf);
  if (!magic.valid || !magic.detectedType) {
    return { format: 'unknown', width: null, height: null };
  }
  let dims: { width: number; height: number } | null = null;
  if (magic.detectedType === 'png') dims = parsePngDimensions(buf);
  else if (magic.detectedType === 'jpeg') dims = parseJpegDimensions(buf);
  else if (magic.detectedType === 'webp') dims = parseWebpDimensions(buf);
  else if (magic.detectedType === 'gif') dims = parseGifDimensions(buf);

  return {
    format: magic.detectedType,
    width: dims?.width ?? null,
    height: dims?.height ?? null,
  };
}

export function analyzeDataset(
  datasetsDir: string,
  datasetId: string,
  files: string[],
  captions: Record<string, string>
): DatasetReadinessReport {
  const seenHashes = new Map<string, string>();
  const images: ImageInspectItem[] = [];
  let captionedCount = 0;
  let duplicateCount = 0;
  let lowResCount = 0;

  for (const filename of files) {
    const filePath = resolveInsideDir(datasetsDir, datasetId, filename);
    if (!filePath || !fs.existsSync(filePath)) continue;

    const buf = fs.readFileSync(filePath);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const dims = getImageDimensions(buf);
    const caption = captions[filename] ?? '';
    if (caption.trim().length > 0) captionedCount++;

    const dupOf = seenHashes.get(sha);
    if (dupOf) {
      duplicateCount++;
    } else {
      seenHashes.set(sha, filename);
    }

    if (dims.width !== null && dims.height !== null && Math.min(dims.width, dims.height) < 512) {
      lowResCount++;
    }

    images.push({
      filename,
      format: dims.format,
      width: dims.width,
      height: dims.height,
      size_bytes: buf.length,
      sha256: sha,
      caption,
      ...(dupOf ? { duplicate_of: dupOf } : {}),
    });
  }

  const warnings: string[] = [];
  let score = 100;

  if (images.length < 5) {
    warnings.push(`Only ${images.length} image(s). 8–20 varied images are recommended to avoid overfitting.`);
    score -= 30;
  }
  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} exact duplicate image(s) detected; duplicates can bias LoRA weights.`);
    score -= Math.min(25, duplicateCount * 10);
  }
  if (lowResCount > 0) {
    warnings.push(`${lowResCount} image(s) are below 512px on shortest side, which may blur fine detail.`);
    score -= Math.min(20, lowResCount * 5);
  }
  if (images.length > 0 && captionedCount < images.length) {
    warnings.push(`${images.length - captionedCount} image(s) lack captions. Adding descriptive captions improves prompt control.`);
    score -= 15;
  }

  return {
    dataset_id: datasetId,
    image_count: images.length,
    captioned_count: captionedCount,
    duplicate_count: duplicateCount,
    low_res_count: lowResCount,
    readiness_score: Math.max(0, Math.min(100, score)),
    warnings,
    images,
  };
}
