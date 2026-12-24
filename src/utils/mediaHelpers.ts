import type { AlbumSection, PhotoItem } from '../types/album';
import type { BackupScope } from '../security/backupCrypto';

export const LARGE_VIDEO_BACKUP_WARNING_BYTES = 50 * 1024 * 1024;
export const SUPPORTED_IMAGE_ACCEPT =
  'image/*,image/heic,image/heif,image/heic-sequence,image/heif-sequence,.heic,.heif,.jpg,.jpeg,.png,.webp,.gif,.avif,.bmp';
export const SUPPORTED_VIDEO_ACCEPT =
  `${SUPPORTED_IMAGE_ACCEPT},video/mp4,video/quicktime,.mp4,.mov`;

export type DetectedImageFormat =
  | 'jpeg'
  | 'png'
  | 'webp'
  | 'gif'
  | 'avif'
  | 'bmp'
  | 'heic'
  | 'heif'
  | 'unknown';

const SUPPORTED_IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i;
const HEIC_EXTENSION_RE = /\.(heic|heif)$/i;

const HEIC_EXACT_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs']);
const HEIF_CONTAINER_BRANDS = new Set(['mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);
const VIDEO_ISOBMFF_BRANDS = new Set(['mp41', 'mp42', 'isom', 'iso2', 'avc1', 'M4V ', 'qt  ']);

function readFourCC(bytes: Uint8Array, offset: number): string {
  if (offset < 0 || offset + 4 > bytes.length) {
    return '';
  }
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

/**
 * Detecta el formato real de imagen leyendo los bytes mágicos (sin subir nada),
 * incluyendo contenedores ISOBMFF de iPhone (HEIC/HEIF/AVIF).
 */
export function detectImageFormatFromBytes(bytes: Uint8Array): DetectedImageFormat {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'gif';
  }
  if (
    bytes.length >= 12 &&
    readFourCC(bytes, 0) === 'RIFF' &&
    readFourCC(bytes, 8) === 'WEBP'
  ) {
    return 'webp';
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp';
  }
  if (bytes.length >= 12 && readFourCC(bytes, 4) === 'ftyp') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const boxSize = Math.min(view.getUint32(0, false) || bytes.length, bytes.length);
    const majorBrand = readFourCC(bytes, 8);
    const brands: string[] = [majorBrand];
    for (let pos = 16; pos + 4 <= boxSize; pos += 4) {
      brands.push(readFourCC(bytes, pos));
    }

    if (brands.some((b) => HEIC_EXACT_BRANDS.has(b))) {
      return 'heic';
    }
    if (brands.some((b) => AVIF_BRANDS.has(b))) {
      return 'avif';
    }
    if (brands.some((b) => HEIF_CONTAINER_BRANDS.has(b))) {
      return 'heif';
    }
    // Contenedor MP4/MOV sin marcas de imagen fija.
    if (VIDEO_ISOBMFF_BRANDS.has(majorBrand)) {
      return 'unknown';
    }
  }
  return 'unknown';
}

export function mimeTypeFromDetectedImageFormat(format: DetectedImageFormat): string | null {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'avif':
      return 'image/avif';
    case 'bmp':
      return 'image/bmp';
    case 'heic':
      return 'image/heic';
    case 'heif':
      return 'image/heif';
    default:
      return null;
  }
}

export function isHeicFormat(format: DetectedImageFormat): boolean {
  return format === 'heic' || format === 'heif';
}

export function isHeicMimeOrName(
  mimeType?: string | null,
  originalName?: string | null,
): boolean {
  const mime = (mimeType ?? '').toLowerCase();
  if (
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/heic-sequence' ||
    mime === 'image/heif-sequence'
  ) {
    return true;
  }
  return HEIC_EXTENSION_RE.test(originalName ?? '');
}

export function inferImageMimeFromExtension(originalName?: string | null): string | null {
  const name = (originalName ?? '').toLowerCase();
  if (name.endsWith('.heic')) return 'image/heic';
  if (name.endsWith('.heif')) return 'image/heif';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.gif')) return 'image/gif';
  if (name.endsWith('.avif')) return 'image/avif';
  if (name.endsWith('.bmp')) return 'image/bmp';
  return null;
}

export function isSupportedImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = (file.type ?? '').toLowerCase();
  if (mime.startsWith('image/')) {
    return true;
  }
  if (!mime || mime === 'application/octet-stream') {
    return SUPPORTED_IMAGE_EXTENSION_RE.test(file.name ?? '');
  }
  return false;
}

export function replaceFileExtensionWithJpg(originalName?: string | null): string {
  const raw = (originalName ?? '').trim();
  if (!raw) {
    return 'fotografia.jpg';
  }
  if (/\.[a-z0-9]{1,8}$/i.test(raw)) {
    return raw.replace(/\.[a-z0-9]{1,8}$/i, '.jpg');
  }
  return `${raw}.jpg`;
}

export function isSupportedVideoMimeOrName(
  mimeType?: string | null,
  originalName?: string | null,
): boolean {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime === 'video/mp4' || mime === 'video/quicktime' || mime.startsWith('video/')) {
    return mime === 'video/mp4' || mime === 'video/quicktime';
  }
  const name = (originalName ?? '').toLowerCase();
  return name.endsWith('.mp4') || name.endsWith('.mov') || name.endsWith('.m4v');
}

export function isVideoFile(file: Pick<File, 'type' | 'name'>): boolean {
  return isSupportedVideoMimeOrName(file.type, file.name);
}

export function isSupportedMediaFile(file: Pick<File, 'type' | 'name'>): boolean {
  if (isSupportedImageFile(file)) {
    return true;
  }
  return isVideoFile(file);
}

export function normalizeVideoMimeType(file: Pick<File, 'type' | 'name'>): string {
  const mime = (file.type ?? '').toLowerCase();
  if (mime === 'video/mp4' || mime === 'video/quicktime') {
    return mime;
  }
  const name = (file.name ?? '').toLowerCase();
  if (name.endsWith('.mov')) {
    return 'video/quicktime';
  }
  return 'video/mp4';
}

export function isVideoItem(item: Pick<PhotoItem, 'mediaType' | 'mimeType' | 'originalName'> | null | undefined): boolean {
  if (!item) {
    return false;
  }
  if (item.mediaType === 'video') {
    return true;
  }
  if (item.mediaType === 'image') {
    return false;
  }
  return isSupportedVideoMimeOrName(item.mimeType, item.originalName);
}

export function canBrowserPlayVideoMime(mimeType: string): boolean {
  if (typeof document === 'undefined') {
    return true;
  }
  const probe = document.createElement('video');
  const support = probe.canPlayType(mimeType);
  return support === 'probably' || support === 'maybe';
}

export function formatVideoDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    return '';
  }
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatMediaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 KB';
  }
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 0 : 1).replace('.', ',')} MB`;
}

export interface VideoMetadataResult {
  durationSeconds?: number;
  width: number;
  height: number;
  thumbnailBlob: Blob | null;
  thumbnailWidth: number;
  thumbnailHeight: number;
  codecWarning?: string;
}

const MAX_POSTER_DIMENSION = 640;

/**
 * Extrae metadatos (duración y dimensiones) y un único fotograma JPEG como póster
 * desde un archivo MP4/MOV local sin mantener una segunda copia del vídeo en memoria.
 */
export async function extractVideoMetadataAndPoster(
  file: Blob,
  mimeType: string,
): Promise<VideoMetadataResult> {
  const codecWarning = canBrowserPlayVideoMime(mimeType)
    ? undefined
    : 'Este navegador puede no reproducir este formato de vídeo (por ejemplo, MOV/HEVC). El archivo original se conserva intacto.';

  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return {
      width: 0,
      height: 0,
      thumbnailBlob: null,
      thumbnailWidth: 0,
      thumbnailHeight: 0,
      codecWarning,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.crossOrigin = 'anonymous';

  const cleanup = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  };

  try {
    const metadata = await new Promise<{ duration?: number; width: number; height: number }>(
      (resolve, reject) => {
        const timer = window.setTimeout(() => {
          reject(new Error('timeout'));
        }, 5000);

        video.onloadedmetadata = () => {
          window.clearTimeout(timer);
          resolve({
            duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined,
            width: video.videoWidth || 0,
            height: video.videoHeight || 0,
          });
        };
        video.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error('video-decode-error'));
        };
        video.src = objectUrl;
      },
    );

    let thumbnailBlob: Blob | null = null;
    let thumbnailWidth = 0;
    let thumbnailHeight = 0;

    if (metadata.width > 0 && metadata.height > 0) {
      try {
        const seekTarget = metadata.duration
          ? Math.min(0.25, Math.max(0, metadata.duration * 0.1))
          : 0;
        if (seekTarget > 0) {
          await new Promise<void>((resolve) => {
            const seekTimer = window.setTimeout(() => resolve(), 2500);
            video.onseeked = () => {
              window.clearTimeout(seekTimer);
              resolve();
            };
            try {
              video.currentTime = seekTarget;
            } catch {
              window.clearTimeout(seekTimer);
              resolve();
            }
          });
        }

        const scale = Math.min(1, MAX_POSTER_DIMENSION / Math.max(metadata.width, metadata.height));
        thumbnailWidth = Math.max(1, Math.round(metadata.width * scale));
        thumbnailHeight = Math.max(1, Math.round(metadata.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = thumbnailWidth;
        canvas.height = thumbnailHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, thumbnailWidth, thumbnailHeight);
          thumbnailBlob = await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.82);
          });
        }
      } catch {
        thumbnailBlob = null;
      }
    }

    return {
      durationSeconds: metadata.duration,
      width: metadata.width,
      height: metadata.height,
      thumbnailBlob,
      thumbnailWidth,
      thumbnailHeight,
      codecWarning,
    };
  } catch {
    return {
      width: 0,
      height: 0,
      thumbnailBlob: null,
      thumbnailWidth: 0,
      thumbnailHeight: 0,
      codecWarning:
        codecWarning ??
        'No se pudo generar la vista previa del vídeo en este navegador, pero el archivo original se guardará localmente.',
    };
  } finally {
    cleanup();
  }
}

export interface BackupMediaStats {
  photoCount: number;
  videoCount: number;
  totalVideoBytes: number;
  exceedsLargeVideoThreshold: boolean;
}

export function computeBackupMediaStats(
  albums: AlbumSection[],
  scope: BackupScope,
  selectedIds?: Set<string>,
): BackupMediaStats {
  let photoCount = 0;
  let videoCount = 0;
  let totalVideoBytes = 0;

  for (const album of albums) {
    for (const item of album.photos) {
      if (scope === 'selected' && !(selectedIds?.has(item.id))) {
        continue;
      }
      if (isVideoItem(item)) {
        videoCount += 1;
        totalVideoBytes += item.byteSize ?? 0;
      } else {
        photoCount += 1;
      }
    }
  }

  return {
    photoCount,
    videoCount,
    totalVideoBytes,
    exceedsLargeVideoThreshold: totalVideoBytes > LARGE_VIDEO_BACKUP_WARNING_BYTES,
  };
}
