import type { AlbumSection, PhotoItem } from '../types/album';
import {
  ensureSingleTrailingEmptyAlbum,
  sanitizeAlbumsForStorage,
} from '../utils/albumLogic';
import { isValidCoordinates } from '../utils/locationHelpers';
import {
  PBKDF2_ITERATIONS,
  timingSafeEqualBytes,
} from './pinCrypto';

export const BACKUP_FORMAT_MAGIC = 'rdl-encrypted-backup';
export const BACKUP_VERSION = 1;
export const BACKUP_FILE_EXTENSION = '.rdlbackup';
export const MIN_BACKUP_PASSWORD_LENGTH = 6;
export const MAX_BACKUP_FILE_BYTES = 250 * 1024 * 1024;
const MAX_ALLOWED_ITERATIONS = 1_000_000;
const MIN_ALLOWED_ITERATIONS = 100_000;

export type BackupScope = 'full' | 'selected';
export type RestoreMode = 'merge' | 'replace';

export interface BackupBlobEntry {
  mimeType: string;
  originalName?: string;
  byteSize: number;
  width?: number;
  height?: number;
  base64: string;
}

export interface BackupInnerPayload {
  version: 1;
  app: 'Rosana Díaz López';
  scope: BackupScope;
  exportedAt: number;
  checksumSha256: string;
  albums: AlbumSection[];
  blobs: Record<string, BackupBlobEntry>;
}

export interface EncryptedBackupEnvelope {
  format: typeof BACKUP_FORMAT_MAGIC;
  version: typeof BACKUP_VERSION;
  algorithm: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

export interface BackupSummary {
  scope: BackupScope;
  exportedAt: number;
  chapterCount: number;
  photoCount: number;
  videoCount: number;
  favoriteCount: number;
  locatedCount: number;
  blobCount: number;
}

export interface DecodedBackupResult {
  payload: BackupInnerPayload;
  summary: BackupSummary;
}

function getSubtleCrypto(): SubtleCrypto {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || !cryptoApi.subtle) {
    throw new Error('Este navegador no ofrece Web Crypto API para cifrar copias.');
  }
  return cryptoApi.subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return globalThis.btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const bytes = base64ToBytes(base64);
  return new Blob([toArrayBuffer(bytes)], {
    type: mimeType || 'application/octet-stream',
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

async function sha256HexBytes(input: string): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  const data = new TextEncoder().encode(input);
  const digest = await subtle.digest('SHA-256', toArrayBuffer(data));
  return new Uint8Array(digest);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function computePayloadChecksum(
  albums: AlbumSection[],
  blobs: Record<string, BackupBlobEntry>,
  exportedAt: number,
  scope: BackupScope,
): Promise<Uint8Array> {
  const blobKeys = Object.keys(blobs).sort();
  const blobDigests = blobKeys.map((k) => {
    const b = blobs[k];
    return `${k}:${b.mimeType}:${b.byteSize}:${b.base64.length}:${b.base64.slice(0, 32)}:${b.base64.slice(-32)}`;
  });
  const canonical = JSON.stringify({ scope, exportedAt, albums, blobDigests });
  return sha256HexBytes(canonical);
}

async function deriveBackupKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const material = await subtle.importKey(
    'raw',
    new TextEncoder().encode(`rdl-backup-v1:${password}`),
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

export function validateBackupPassword(password: string): string | null {
  if (typeof password !== 'string' || password.trim().length < MIN_BACKUP_PASSWORD_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_BACKUP_PASSWORD_LENGTH} caracteres.`;
  }
  return null;
}

export function summarizeBackupPayload(payload: BackupInnerPayload): BackupSummary {
  let chapterCount = 0;
  let photoCount = 0;
  let videoCount = 0;
  let favoriteCount = 0;
  let locatedCount = 0;

  for (const album of payload.albums) {
    if (album.photos.length > 0) {
      chapterCount += 1;
    }
    for (const photo of album.photos) {
      photoCount += 1;
      const mime = (photo.mimeType ?? '').toLowerCase();
      if (photo.mediaType === 'video' || mime === 'video/mp4' || mime === 'video/quicktime') {
        videoCount += 1;
      }
      if (photo.isFavorite) {
        favoriteCount += 1;
      }
      if (
        isValidCoordinates(photo.exifCoords) ||
        isValidCoordinates(photo.locationCoords)
      ) {
        locatedCount += 1;
      }
    }
  }

  return {
    scope: payload.scope,
    exportedAt: payload.exportedAt,
    chapterCount,
    photoCount,
    videoCount,
    favoriteCount,
    locatedCount,
    blobCount: Object.keys(payload.blobs).length,
  };
}

export function stripLocationsFromAlbums(albums: AlbumSection[]): AlbumSection[] {
  return albums.map((album) => ({
    ...album,
    photos: album.photos.map((photo) => {
      if (!photo.locationCoords && !photo.exifCoords) {
        return photo;
      }
      const { locationCoords: _omittedDevice, exifCoords: _omittedExif, ...rest } = photo;
      if (rest.location && rest.location.trim().length > 0) {
        return { ...rest, locationSource: 'manual' as const };
      }
      const { locationSource: _omittedSrc, ...clean } = rest;
      return clean;
    }),
  }));
}

export function filterAlbumsForBackupScope(
  albums: AlbumSection[],
  scope: BackupScope,
  selectedPhotoIds?: Set<string>,
  options?: { includeLocations?: boolean; includeVideos?: boolean },
): AlbumSection[] {
  const clean = sanitizeAlbumsForStorage(albums);
  const allowVideos = options?.includeVideos !== false;
  const isItemVideo = (photo: PhotoItem) => {
    const mime = (photo.mimeType ?? '').toLowerCase();
    return photo.mediaType === 'video' || mime === 'video/mp4' || mime === 'video/quicktime';
  };

  let scoped: AlbumSection[];
  if (scope === 'full') {
    scoped = clean
      .map((album) => ({
        ...album,
        photos: allowVideos ? album.photos : album.photos.filter((p) => !isItemVideo(p)),
      }))
      .filter((album) => album.photos.length > 0 || album.title.trim().length > 0);
  } else {
    const allow = selectedPhotoIds ?? new Set<string>();
    scoped = clean
      .map((album) => ({
        ...album,
        photos: album.photos.filter(
          (photo) => allow.has(photo.id) && (allowVideos || !isItemVideo(photo)),
        ),
      }))
      .filter((album) => album.photos.length > 0);
  }

  return options?.includeLocations === false ? stripLocationsFromAlbums(scoped) : scoped;
}

/**
 * Construye y cifra un archivo de copia completo o selectivo mediante PBKDF2-SHA256 + AES-256-GCM.
 * El envoltorio exterior no expone nombres de capítulos, fotografías, ubicaciones ni favoritos.
 */
export async function createEncryptedBackupEnvelope(options: {
  albums: AlbumSection[];
  blobs: Record<string, BackupBlobEntry>;
  password: string;
  scope: BackupScope;
  exportedAt?: number;
  iterations?: number;
}): Promise<EncryptedBackupEnvelope> {
  const pwError = validateBackupPassword(options.password);
  if (pwError) {
    throw new Error(pwError);
  }

  const exportedAt = options.exportedAt ?? Date.now();
  const iterations = options.iterations ?? PBKDF2_ITERATIONS;
  const cleanAlbums = sanitizeAlbumsForStorage(options.albums);
  const checksumBytes = await computePayloadChecksum(
    cleanAlbums,
    options.blobs,
    exportedAt,
    options.scope,
  );

  const payload: BackupInnerPayload = {
    version: 1,
    app: 'Rosana Díaz López',
    scope: options.scope,
    exportedAt,
    checksumSha256: bytesToHex(checksumBytes),
    albums: cleanAlbums,
    blobs: options.blobs,
  };

  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveBackupKey(options.password, salt, iterations);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded),
  );

  return {
    format: BACKUP_FORMAT_MAGIC,
    version: BACKUP_VERSION,
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export function serializeBackupEnvelope(envelope: EncryptedBackupEnvelope): string {
  return JSON.stringify(envelope);
}

export function parseEncryptedBackupEnvelope(rawText: string): EncryptedBackupEnvelope {
  if (!rawText || rawText.length === 0) {
    throw new Error('El archivo de copia está vacío.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('El archivo seleccionado no es una copia válida de Rosana Díaz López.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('El formato del archivo de copia no es válido.');
  }

  const candidate = parsed as Partial<EncryptedBackupEnvelope>;
  if (candidate.format !== BACKUP_FORMAT_MAGIC || candidate.version !== BACKUP_VERSION) {
    throw new Error('El archivo no corresponde a un formato de copia compatible.');
  }
  if (candidate.algorithm !== 'AES-GCM-256' || candidate.kdf !== 'PBKDF2-SHA256') {
    throw new Error('El método de cifrado de esta copia no es compatible.');
  }
  if (
    typeof candidate.iterations !== 'number' ||
    !Number.isInteger(candidate.iterations) ||
    candidate.iterations < MIN_ALLOWED_ITERATIONS ||
    candidate.iterations > MAX_ALLOWED_ITERATIONS
  ) {
    throw new Error('Los parámetros criptográficos de esta copia no son válidos.');
  }
  if (
    typeof candidate.saltBase64 !== 'string' ||
    typeof candidate.ivBase64 !== 'string' ||
    typeof candidate.ciphertextBase64 !== 'string' ||
    !candidate.saltBase64 ||
    !candidate.ivBase64 ||
    !candidate.ciphertextBase64
  ) {
    throw new Error('La copia cifrada está incompleta o dañada.');
  }

  return candidate as EncryptedBackupEnvelope;
}

function validateDecodedInnerPayload(raw: unknown): BackupInnerPayload {
  if (!raw || typeof raw !== 'object') {
    throw new Error('El contenido descifrado de la copia no es válido.');
  }
  const obj = raw as Partial<BackupInnerPayload>;
  if (obj.version !== 1 || !Array.isArray(obj.albums) || !obj.blobs || typeof obj.blobs !== 'object') {
    throw new Error('La estructura interna de la copia está incompleta o dañada.');
  }
  if (obj.scope !== 'full' && obj.scope !== 'selected') {
    throw new Error('El tipo de exportación de la copia no es válido.');
  }
  if (typeof obj.exportedAt !== 'number' || !Number.isFinite(obj.exportedAt)) {
    throw new Error('La fecha de exportación de la copia no es válida.');
  }
  if (typeof obj.checksumSha256 !== 'string' || !hexToBytes(obj.checksumSha256)) {
    throw new Error('La huella de integridad de la copia no es válida.');
  }

  for (const album of obj.albums) {
    if (
      !album ||
      typeof album.id !== 'string' ||
      typeof album.title !== 'string' ||
      !Array.isArray(album.photos)
    ) {
      throw new Error('Uno de los capítulos de la copia tiene un formato inválido.');
    }
    for (const photo of album.photos) {
      if (!photo || typeof photo.id !== 'string' || typeof photo.addedAt !== 'number') {
        throw new Error('Una fotografía dentro de la copia tiene metadatos dañados.');
      }
      if (photo.exifCoords && !isValidCoordinates(photo.exifCoords)) {
        throw new Error('Una fotografía contiene coordenadas EXIF inválidas.');
      }
      if (photo.locationCoords && !isValidCoordinates(photo.locationCoords)) {
        throw new Error('Una fotografía contiene coordenadas de ubicación inválidas.');
      }
      if (photo.storageKey && !(photo.storageKey in obj.blobs)) {
        throw new Error('Faltan datos multimedia para un elemento de la copia.');
      }
    }
  }

  return obj as BackupInnerPayload;
}

/**
 * Descifra, comprueba la autenticidad AES-GCM y verifica la huella SHA-256 antes de devolver
 * cualquier vista previa de restauración. Si algo falla, no se modifica IndexedDB.
 */
export async function decryptAndValidateBackup(
  rawText: string,
  password: string,
): Promise<DecodedBackupResult> {
  const envelope = parseEncryptedBackupEnvelope(rawText);
  if (!password) {
    throw new Error('Introduce la contraseña con la que se protegió la copia.');
  }

  const subtle = getSubtleCrypto();
  let salt: Uint8Array;
  let iv: Uint8Array;
  let ciphertext: Uint8Array;

  try {
    salt = base64ToBytes(envelope.saltBase64);
    iv = base64ToBytes(envelope.ivBase64);
    ciphertext = base64ToBytes(envelope.ciphertextBase64);
  } catch {
    throw new Error('La copia cifrada contiene datos corruptos y no se pudo leer.');
  }

  if (salt.length < 8 || iv.length !== 12 || ciphertext.length < 16) {
    throw new Error('La copia cifrada está incompleta o alterada.');
  }

  let decryptedBytes: ArrayBuffer;
  try {
    const key = await deriveBackupKey(password, salt, envelope.iterations);
    decryptedBytes = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext),
    );
  } catch {
    throw new Error(
      'Contraseña incorrecta o archivo alterado. No se ha modificado ningún dato de tu álbum.',
    );
  }

  let parsedPayload: unknown;
  try {
    const json = new TextDecoder().decode(decryptedBytes);
    parsedPayload = JSON.parse(json);
  } catch {
    throw new Error('No se pudo leer el contenido interno de la copia descifrada.');
  }

  const payload = validateDecodedInnerPayload(parsedPayload);
  const expectedBytes = hexToBytes(payload.checksumSha256);
  const actualBytes = await computePayloadChecksum(
    payload.albums,
    payload.blobs,
    payload.exportedAt,
    payload.scope,
  );
  if (!expectedBytes || !timingSafeEqualBytes(expectedBytes, actualBytes)) {
    throw new Error(
      'La verificación de integridad de la copia ha fallado. Tu álbum actual no se ha modificado.',
    );
  }

  return {
    payload,
    summary: summarizeBackupPayload(payload),
  };
}

export interface PreparedRestorePlan {
  nextAlbums: AlbumSection[];
  blobsToImport: Array<{
    oldStorageKey: string;
    newStorageKey: string;
    entry: BackupBlobEntry;
  }>;
  storageKeysToRemoveAfter: string[];
}

/**
 * Prepara la restauración sin colisiones de ID ni pérdida de fotos previas:
 * - En modo `merge`: añade los capítulos/fotos restaurados con nuevos identificadores únicos.
 * - En modo `replace`: escribe primero los nuevos registros y solo después indica qué claves antiguas limpiar.
 */
export function prepareRestorePlan(
  currentAlbums: AlbumSection[],
  payload: BackupInnerPayload,
  mode: RestoreMode,
  now: number = Date.now(),
): PreparedRestorePlan {
  const stamp = `${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const blobsToImport: PreparedRestorePlan['blobsToImport'] = [];

  const clonedRestoredAlbums: AlbumSection[] = payload.albums
    .filter((album) => album.photos.length > 0 || album.title.trim().length > 0)
    .map((album, aIdx) => {
      const nextAlbumId =
        mode === 'merge' ? `album-imp-${stamp}-${aIdx}` : album.id;
      const nextPhotos: PhotoItem[] = album.photos.map((photo, pIdx) => {
        const nextPhotoId =
          mode === 'merge' ? `photo-imp-${stamp}-${aIdx}-${pIdx}` : photo.id;
        let nextStorageKey = photo.storageKey;
        if (photo.storageKey && payload.blobs[photo.storageKey]) {
          nextStorageKey = `imp-${stamp}-${aIdx}-${pIdx}`;
          blobsToImport.push({
            oldStorageKey: photo.storageKey,
            newStorageKey: nextStorageKey,
            entry: payload.blobs[photo.storageKey],
          });
        }
        return {
          ...photo,
          id: nextPhotoId,
          storageKey: nextStorageKey,
          src: nextStorageKey ? '' : photo.src,
          thumbnailUrl: nextStorageKey ? '' : photo.thumbnailUrl,
          isSaving: false,
          loadError: false,
        };
      });

      return {
        ...album,
        id: nextAlbumId,
        photos: nextPhotos,
        isDraftSlot: false,
      };
    });

  if (mode === 'merge') {
    const existingPopulated = currentAlbums.filter(
      (a) => a.photos.length > 0 || !a.isDraftSlot,
    );
    const nextAlbums = ensureSingleTrailingEmptyAlbum(
      [...existingPopulated, ...clonedRestoredAlbums],
      now,
    );
    return {
      nextAlbums,
      blobsToImport,
      storageKeysToRemoveAfter: [],
    };
  }

  const oldKeys = new Set<string>();
  for (const album of currentAlbums) {
    for (const photo of album.photos) {
      if (photo.storageKey) {
        oldKeys.add(photo.storageKey);
      }
    }
  }
  const newKeys = new Set(blobsToImport.map((b) => b.newStorageKey));
  const storageKeysToRemoveAfter = Array.from(oldKeys).filter((k) => !newKeys.has(k));

  return {
    nextAlbums: ensureSingleTrailingEmptyAlbum(clonedRestoredAlbums, now),
    blobsToImport,
    storageKeysToRemoveAfter,
  };
}

export function formatBackupFilename(scope: BackupScope, date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const suffix = scope === 'full' ? 'album-completo' : 'seleccion-fotos';
  return `rosana-diaz-lopez-${suffix}-${yyyy}-${mm}-${dd}${BACKUP_FILE_EXTENSION}`;
}
