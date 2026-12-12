import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ManifestSignature {
  algorithm: 'Ed25519';
  key_id: string;
  public_key: string;
  sig: string;
  signed_at: string;
  attestation_scope: string;
}

export interface SignatureVerificationResult {
  signed: boolean;
  valid: boolean;
  key_id: string | null;
  reason: string;
}

export interface NodeKeyPair {
  keyId: string;
  publicKeyPem: string;
  privateKeyPem: string;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[k] = canonicalizeValue((value as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return value;
}

export function canonicalManifestPayload(manifest: Record<string, unknown>): Buffer {
  const clone: Record<string, unknown> = { ...manifest };
  delete clone.signature;
  const canonical = canonicalizeValue(clone);
  return Buffer.from(JSON.stringify(canonical), 'utf-8');
}

export function computePublicKeyId(publicKeyPem: string): string {
  const digest = crypto.createHash('sha256').update(publicKeyPem.trim(), 'utf-8').digest('hex');
  return `sha256:${digest.slice(0, 16)}`;
}

export function loadOrCreateNodeKeyPair(dataDir: string): NodeKeyPair {
  const envPriv = process.env.LORA_COMMONS_NODE_PRIVATE_KEY?.trim();
  if (envPriv) {
    const privObj = crypto.createPrivateKey(envPriv);
    const pubPem = crypto.createPublicKey(privObj).export({ type: 'spki', format: 'pem' }) as string;
    return {
      keyId: computePublicKeyId(pubPem),
      publicKeyPem: pubPem,
      privateKeyPem: envPriv,
    };
  }

  const keysDir = path.join(dataDir, 'node_keys');
  fs.mkdirSync(keysDir, { recursive: true });
  const privPath = path.join(keysDir, 'node.ed25519.pem');
  const pubPath = path.join(keysDir, 'node.ed25519.pub.pem');

  if (fs.existsSync(privPath) && fs.existsSync(pubPath)) {
    const privateKeyPem = fs.readFileSync(privPath, 'utf-8');
    const publicKeyPem = fs.readFileSync(pubPath, 'utf-8');
    return {
      keyId: computePublicKeyId(publicKeyPem),
      publicKeyPem,
      privateKeyPem,
    };
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey, { mode: 0o644 });

  return {
    keyId: computePublicKeyId(publicKey),
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
  };
}

export function signManifest(manifest: Record<string, unknown>, keyPair: NodeKeyPair): ManifestSignature {
  const payload = canonicalManifestPayload(manifest);
  const sig = crypto.sign(null, payload, keyPair.privateKeyPem).toString('base64');
  return {
    algorithm: 'Ed25519',
    key_id: keyPair.keyId,
    public_key: keyPair.publicKeyPem,
    sig,
    signed_at: new Date().toISOString(),
    attestation_scope: 'node-integrity-only (not legal copyright proof)',
  };
}

export function verifyManifestSignature(manifest: Record<string, unknown>): SignatureVerificationResult {
  const rawSig = manifest.signature;
  if (!rawSig || typeof rawSig !== 'object' || Array.isArray(rawSig)) {
    return {
      signed: false,
      valid: false,
      key_id: null,
      reason: 'Manifest is unsigned',
    };
  }

  const sigObj = rawSig as Partial<ManifestSignature>;
  if (sigObj.algorithm !== 'Ed25519' || typeof sigObj.public_key !== 'string' || typeof sigObj.sig !== 'string') {
    return {
      signed: true,
      valid: false,
      key_id: typeof sigObj.key_id === 'string' ? sigObj.key_id : null,
      reason: 'Malformed or unsupported signature structure',
    };
  }

  try {
    const payload = canonicalManifestPayload(manifest);
    const sigBuf = Buffer.from(sigObj.sig, 'base64');
    const verified = crypto.verify(null, payload, sigObj.public_key, sigBuf);
    const derivedKeyId = computePublicKeyId(sigObj.public_key);
    return {
      signed: true,
      valid: verified,
      key_id: derivedKeyId,
      reason: verified ? 'Ed25519 signature verified against manifest payload' : 'Signature mismatch (manifest modified)',
    };
  } catch {
    return {
      signed: true,
      valid: false,
      key_id: typeof sigObj.key_id === 'string' ? sigObj.key_id : null,
      reason: 'Cryptographic signature verification failed',
    };
  }
}
