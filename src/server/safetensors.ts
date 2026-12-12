import fs from 'node:fs';

export interface SafetensorsInspection {
  valid: boolean;
  error?: string;
  header_bytes: number;
  tensor_count: number;
  dtypes: string[];
  sample_keys: string[];
  inferred_architecture: string;
  is_placeholder: boolean;
  metadata: Record<string, unknown>;
}

const MAX_HEADER_BYTES = 10 * 1024 * 1024; // 10 MB safety cap against malformed header OOM

export function inspectSafetensorsBuffer(buf: Buffer): SafetensorsInspection {
  if (buf.length < 8) {
    return {
      valid: false,
      error: 'File too small to be valid Safetensors (< 8 bytes)',
      header_bytes: 0,
      tensor_count: 0,
      dtypes: [],
      sample_keys: [],
      inferred_architecture: 'Invalid',
      is_placeholder: false,
      metadata: {},
    };
  }

  const headerLenBig = buf.readBigUInt64LE(0);
  if (headerLenBig <= 0n || headerLenBig > BigInt(MAX_HEADER_BYTES)) {
    return {
      valid: false,
      error: `Safetensors header size out of safe bounds (${headerLenBig.toString()} bytes)`,
      header_bytes: 0,
      tensor_count: 0,
      dtypes: [],
      sample_keys: [],
      inferred_architecture: 'Invalid',
      is_placeholder: false,
      metadata: {},
    };
  }

  const headerLen = Number(headerLenBig);
  if (8 + headerLen > buf.length) {
    return {
      valid: false,
      error: 'Safetensors header length exceeds total file size',
      header_bytes: headerLen,
      tensor_count: 0,
      dtypes: [],
      sample_keys: [],
      inferred_architecture: 'Invalid',
      is_placeholder: false,
      metadata: {},
    };
  }

  let parsed: Record<string, unknown>;
  try {
    const headerStr = buf.subarray(8, 8 + headerLen).toString('utf-8');
    const raw = JSON.parse(headerStr) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Header JSON is not an object');
    }
    parsed = raw as Record<string, unknown>;
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? `Invalid Safetensors JSON header: ${err.message}` : 'Invalid JSON header',
      header_bytes: headerLen,
      tensor_count: 0,
      dtypes: [],
      sample_keys: [],
      inferred_architecture: 'Invalid',
      is_placeholder: false,
      metadata: {},
    };
  }

  const metadata =
    parsed.__metadata__ && typeof parsed.__metadata__ === 'object' && !Array.isArray(parsed.__metadata__)
      ? (parsed.__metadata__ as Record<string, unknown>)
      : {};

  const tensorKeys = Object.keys(parsed).filter((k) => k !== '__metadata__');
  const dtypeSet = new Set<string>();

  for (const key of tensorKeys) {
    const entry = parsed[key];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const dtype = (entry as Record<string, unknown>).dtype;
      if (typeof dtype === 'string') {
        dtypeSet.add(dtype);
      }
    }
  }

  const isPlaceholder = tensorKeys.length === 0;
  let inferredArch = 'Unknown';
  if (isPlaceholder) {
    inferredArch = 'Demo Placeholder (0 tensors)';
  } else {
    const joined = tensorKeys.slice(0, 40).join(' ').toLowerCase();
    if (joined.includes('double_blocks') || joined.includes('single_blocks')) {
      inferredArch = 'FLUX';
    } else if (joined.includes('lora_te2') || joined.includes('conditioner_embedders')) {
      inferredArch = 'SDXL';
    } else if (joined.includes('lora_unet') || joined.includes('lora_te')) {
      inferredArch = 'SD 1.5 / SDXL';
    } else {
      inferredArch = 'Generic PEFT / LoRA';
    }
  }

  return {
    valid: true,
    header_bytes: headerLen,
    tensor_count: tensorKeys.length,
    dtypes: Array.from(dtypeSet),
    sample_keys: tensorKeys.slice(0, 6),
    inferred_architecture: inferredArch,
    is_placeholder: isPlaceholder,
    metadata,
  };
}

export function inspectSafetensorsFile(filePath: string): SafetensorsInspection {
  if (!fs.existsSync(filePath)) {
    return {
      valid: false,
      error: 'File does not exist',
      header_bytes: 0,
      tensor_count: 0,
      dtypes: [],
      sample_keys: [],
      inferred_architecture: 'Missing',
      is_placeholder: false,
      metadata: {},
    };
  }

  const stat = fs.statSync(filePath);
  if (stat.size < 8) {
    return inspectSafetensorsBuffer(fs.readFileSync(filePath));
  }

  const fd = fs.openSync(filePath, 'r');
  try {
    const lenBuf = Buffer.alloc(8);
    fs.readSync(fd, lenBuf, 0, 8, 0);
    const headerLenBig = lenBuf.readBigUInt64LE(0);
    if (headerLenBig <= 0n || headerLenBig > BigInt(MAX_HEADER_BYTES)) {
      return {
        valid: false,
        error: `Safetensors header size out of safe bounds (${headerLenBig.toString()} bytes)`,
        header_bytes: 0,
        tensor_count: 0,
        dtypes: [],
        sample_keys: [],
        inferred_architecture: 'Invalid',
        is_placeholder: false,
        metadata: {},
      };
    }
    const headerLen = Number(headerLenBig);
    if (8 + headerLen > stat.size) {
      return {
        valid: false,
        error: 'Safetensors header length exceeds file size',
        header_bytes: headerLen,
        tensor_count: 0,
        dtypes: [],
        sample_keys: [],
        inferred_architecture: 'Invalid',
        is_placeholder: false,
        metadata: {},
      };
    }
    const headerAndPrefix = Buffer.alloc(8 + headerLen);
    fs.readSync(fd, headerAndPrefix, 0, 8 + headerLen, 0);
    return inspectSafetensorsBuffer(headerAndPrefix);
  } finally {
    fs.closeSync(fd);
  }
}
