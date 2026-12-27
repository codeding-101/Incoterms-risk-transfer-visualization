import { computeAuditEvidenceStamp } from './auditFingerprint'

export const ENCRYPTED_VAULT_SCHEMA = 'freightlint-encrypted-vault'
export const DEFAULT_PBKDF2_ITERATIONS = 210_000
const MIN_PBKDF2_ITERATIONS = 10_000
const MAX_PBKDF2_ITERATIONS = 2_000_000
const MIN_PASSPHRASE_LENGTH = 6

export interface EncryptedVaultEnvelope {
  schema: typeof ENCRYPTED_VAULT_SCHEMA
  version: 1
  kdf: 'PBKDF2-SHA256'
  iterations: number
  cipher: 'AES-256-GCM'
  saltB64: string
  ivB64: string
  ciphertextB64: string
  plaintextDigestShort: string
  createdAt: string
}

function getSubtleCrypto(): Crypto {
  const c = globalThis.crypto
  if (!c || !c.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this environment')
  }
  return c
}

function bytesToBase64(bytes: Uint8Array): string {
  // Chunked conversion avoids call-stack limits on multi-megabyte workspace snapshots
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64)
  const buf = new ArrayBuffer(binary.length)
  const out = new Uint8Array(buf)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const cryptoApi = getSubtleCrypto()
  const enc = new TextEncoder()
  const baseKey = await cryptoApi.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  )
}

/**
 * Checks whether a raw JSON string is a FreightLint AES-256-GCM encrypted `.flvault` envelope.
 */
export function isEncryptedVaultJson(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as Partial<EncryptedVaultEnvelope>
    return (
      Boolean(parsed) &&
      parsed.schema === ENCRYPTED_VAULT_SCHEMA &&
      parsed.version === 1 &&
      parsed.cipher === 'AES-256-GCM'
    )
  } catch {
    return false
  }
}

/**
 * Encrypts a serialized workspace backup string locally using Web Crypto PBKDF2-SHA256 + AES-256-GCM.
 */
export async function encryptVaultPayload(
  plaintext: string,
  passphrase: string,
  options?: { iterations?: number },
): Promise<EncryptedVaultEnvelope> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`)
  }

  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS
  if (iterations < MIN_PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) {
    throw new Error('PBKDF2 iteration count out of safe bounds')
  }

  const cryptoApi = getSubtleCrypto()
  const salt = new Uint8Array(new ArrayBuffer(16))
  const iv = new Uint8Array(new ArrayBuffer(12))
  cryptoApi.getRandomValues(salt)
  cryptoApi.getRandomValues(iv)

  const key = await deriveAesKey(passphrase, salt, iterations, ['encrypt'])
  const plainBytes = new TextEncoder().encode(plaintext)
  const cipherBuf = await cryptoApi.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes)

  const digest = computeAuditEvidenceStamp(plaintext)

  return {
    schema: ENCRYPTED_VAULT_SCHEMA,
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    cipher: 'AES-256-GCM',
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
    plaintextDigestShort: digest.shortCode,
    createdAt: new Date().toISOString(),
  }
}

/**
 * Decrypts and authenticates a FreightLint `.flvault` envelope locally using AES-256-GCM.
 * Fails cleanly if the passphrase is wrong or any byte of ciphertext/IV/salt was tampered with.
 */
export async function decryptVaultPayload(
  envelopeOrJson: string | EncryptedVaultEnvelope,
  passphrase: string,
): Promise<string> {
  if (!passphrase) {
    throw new Error('Passphrase is required to decrypt vault file')
  }

  const env =
    typeof envelopeOrJson === 'string'
      ? (JSON.parse(envelopeOrJson) as Partial<EncryptedVaultEnvelope>)
      : envelopeOrJson

  if (
    !env ||
    env.schema !== ENCRYPTED_VAULT_SCHEMA ||
    env.version !== 1 ||
    env.kdf !== 'PBKDF2-SHA256' ||
    env.cipher !== 'AES-256-GCM' ||
    typeof env.iterations !== 'number' ||
    env.iterations < MIN_PBKDF2_ITERATIONS ||
    env.iterations > MAX_PBKDF2_ITERATIONS ||
    typeof env.saltB64 !== 'string' ||
    typeof env.ivB64 !== 'string' ||
    typeof env.ciphertextB64 !== 'string'
  ) {
    throw new Error('Invalid or unsupported .flvault envelope structure')
  }

  const cryptoApi = getSubtleCrypto()
  const salt = base64ToBytes(env.saltB64)
  const iv = base64ToBytes(env.ivB64)
  const ciphertext = base64ToBytes(env.ciphertextB64)

  const key = await deriveAesKey(passphrase, salt, env.iterations, ['decrypt'])
  try {
    const plainBuf = await cryptoApi.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext)
    return new TextDecoder().decode(plainBuf)
  } catch {
    throw new Error('Incorrect passphrase or tampered .flvault file')
  }
}
