import type { AlbumSection, PhotoItem } from '../types/album';
import type { BackupScope } from '../security/backupCrypto';

export const LARGE_VIDEO_BACKUP_WARNING_BYTES = 50 * 1024 * 1024;
export const SUPPORTED_VIDEO_ACCEPT = 'image/*,video/mp4,video/quicktime,.mp4,.mov';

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
  if ((file.type ?? '').toLowerCase().startsWith('image/')) {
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
