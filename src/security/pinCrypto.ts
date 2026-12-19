/**
 * Verificación criptográfica local de PIN y evaluación de cifrado AES-256-GCM
 * mediante Web Crypto API. Ningún PIN en texto plano se guarda, registra ni expone.
 *
 * Limitación honesta: la verificación local en el navegador dificulta el acceso
 * casual en este dispositivo, pero no constituye autenticación de servidor ni
 * protección remota frente a quien controle el dispositivo o las herramientas de desarrollo.
 */

export const PIN_PREFERENCE_KEY = 'privacy_pin_config_v1';
export const DEFAULT_AUTO_LOCK_MINUTES = 5;
export const AUTO_LOCK_OPTIONS = [2, 5, 10, 15] as const;
export const PBKDF2_ITERATIONS = 210_000;
export const MAX_FREE_ATTEMPTS = 3;

export interface StoredPinConfig {
  version: 1;
  algorithm: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  hashBase64: string;
  autoLockMinutes: number;
  lockOnHidden?: boolean;
  failedAttempts: number;
  lockoutUntil: number;
  createdAt: number;
  updatedAt: number;
}

export interface EncryptedLocalPayload {
  version: 1;
  algorithm: 'AES-GCM-256';
  ivBase64: string;
  saltBase64: string;
  iterations: number;
  ciphertextBase64: string;
}

function getSubtleCrypto(): SubtleCrypto {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || !cryptoApi.subtle) {
    throw new Error('Este navegador no ofrece Web Crypto API para proteger el PIN.');
  }
  return cryptoApi.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export function isWebCryptoSupported(): boolean {
  return Boolean(
    typeof globalThis !== 'undefined' &&
      globalThis.crypto &&
      globalThis.crypto.subtle &&
      typeof globalThis.crypto.getRandomValues === 'function',
  );
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

/**
 * Escalado exponencial de espera tras intentos fallidos consecutivos.
 * Los 3 primeros intentos permiten reintento inmediato; a partir del 4.º aumenta la espera.
 */
export function computeLockoutDurationMs(failedAttempts: number): number {
  if (failedAttempts <= MAX_FREE_ATTEMPTS) {
    return 0;
  }
  const tier = failedAttempts - MAX_FREE_ATTEMPTS;
  const seconds = Math.min(300, 15 * Math.pow(2, tier - 1));
  return seconds * 1000;
}

export function getLockoutRemainingSeconds(
  lockoutUntil: number,
  now: number = Date.now(),
): number {
  if (!lockoutUntil || lockoutUntil <= now) {
    return 0;
  }
  return Math.ceil((lockoutUntil - now) / 1000);
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePinHashBytes(
  pin: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      iterations,
    },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

export async function createPinConfig(
  pin: string,
  autoLockMinutes: number = DEFAULT_AUTO_LOCK_MINUTES,
  now: number = Date.now(),
): Promise<StoredPinConfig> {
  if (!isValidPinFormat(pin)) {
    throw new Error('El PIN debe tener entre 4 y 8 dígitos numéricos.');
  }
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const hashBytes = await derivePinHashBytes(pin, salt, PBKDF2_ITERATIONS);

  return {
    version: 1,
    algorithm: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltBase64: bytesToBase64(salt),
    hashBase64: bytesToBase64(hashBytes),
    autoLockMinutes,
    lockOnHidden: true,
    failedAttempts: 0,
    lockoutUntil: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export async function verifyPinAgainstConfig(
  pin: string,
  config: StoredPinConfig,
): Promise<boolean> {
  if (!isValidPinFormat(pin) || !config?.saltBase64 || !config?.hashBase64) {
    return false;
  }
  const salt = base64ToBytes(config.saltBase64);
  const expected = base64ToBytes(config.hashBase64);
  const actual = await derivePinHashBytes(pin, salt, config.iterations);
  return timingSafeEqualBytes(actual, expected);
}

export function formatRemainingWaitSpanish(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  if (safe < 60) {
    return `${safe} ${safe === 1 ? 'segundo' : 'segundos'}`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (secs === 0) {
    return `${mins} ${mins === 1 ? 'minuto' : 'minutos'}`;
  }
  return `${mins} min ${secs} s`;
}

/**
 * Utilidades evaluadas y listas para cifrado local opcional (AES-256-GCM)
 * de metadatos o copias futuras con una clave derivada independientemente del hash del PIN.
 */
export async function deriveLocalEncryptionKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const material = await subtle.importKey(
    'raw',
    encoder.encode(`rdl-local-aes:${passphrase}`),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      iterations,
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptLocalBytes(
  plaintext: Uint8Array,
  passphrase: string,
): Promise<EncryptedLocalPayload> {
  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveLocalEncryptionKey(passphrase, salt, PBKDF2_ITERATIONS);
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintext),
  );

  return {
    version: 1,
    algorithm: 'AES-GCM-256',
    ivBase64: bytesToBase64(iv),
    saltBase64: bytesToBase64(salt),
    iterations: PBKDF2_ITERATIONS,
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptLocalBytes(
  payload: EncryptedLocalPayload,
  passphrase: string,
): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  const salt = base64ToBytes(payload.saltBase64);
  const iv = base64ToBytes(payload.ivBase64);
  const ciphertext = base64ToBytes(payload.ciphertextBase64);

  const key = await deriveLocalEncryptionKey(passphrase, salt, payload.iterations);
  const plaintext = await subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(ciphertext),
  );
  return new Uint8Array(plaintext);
}
