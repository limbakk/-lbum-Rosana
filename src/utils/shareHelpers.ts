import type { PhotoCoordinates, PhotoItem } from '../types/album';
import { buildGoogleMapsUrl, formatShortCoordinates } from './locationHelpers';

export const RECOMMENDED_DIRECT_SHARE_MAX_BYTES = 18 * 1024 * 1024;
export const RECOMMENDED_ARCHIVE_SHARE_MAX_BYTES = 24 * 1024 * 1024;

export function formatByteSizeSpanish(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 KB';
  }
  if (bytes < 1024 * 1024) {
    const kb = Math.max(1, Math.round(bytes / 1024));
    return `${kb} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 0 : 1).replace('.', ',')} MB`;
}

export function sanitizeShareFilename(
  rawName: string | undefined,
  fallbackBase: string,
  extension: string,
): string {
  const base = (rawName ?? fallbackBase)
    .replace(/\.[^.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48);
  return `${base || fallbackBase}.${extension}`;
}

export function buildLocationShareText(coords?: PhotoCoordinates): string {
  const url = buildGoogleMapsUrl(coords);
  if (!coords || !url) {
    return '';
  }
  return `Ubicación: ${formatShortCoordinates(coords)}\n${url}`;
}

export function canShareFilesNatively(files: File[]): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

async function decodeToCanvasBlob(
  sourceBlob: Blob,
): Promise<{ blob: Blob; mimeType: string; extension: string } | null> {
  try {
    let source: ImageBitmap | HTMLImageElement;
    let width = 0;
    let height = 0;
    let cleanup: () => void = () => {};

    if (typeof createImageBitmap === 'function') {
      try {
        const bm = await createImageBitmap(sourceBlob, { imageOrientation: 'from-image' });
        source = bm;
        width = bm.width;
        height = bm.height;
        cleanup = () => bm.close();
      } catch {
        const url = URL.createObjectURL(sourceBlob);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('decode-error'));
          el.src = url;
        });
        source = img;
        width = img.naturalWidth || img.width;
        height = img.naturalHeight || img.height;
        cleanup = () => URL.revokeObjectURL(url);
      }
    } else {
      const url = URL.createObjectURL(sourceBlob);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode-error'));
        el.src = url;
      });
      source = img;
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      cleanup = () => URL.revokeObjectURL(url);
    }

    try {
      if (!width || !height) {
        return null;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return null;
      }
      ctx.drawImage(source, 0, 0, width, height);

      const keepPng = sourceBlob.type === 'image/png';
      const targetMime = keepPng ? 'image/png' : 'image/jpeg';
      const encoded = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), targetMime, keepPng ? undefined : 0.92);
      });
      if (!encoded) {
        return null;
      }
      return {
        blob: encoded,
        mimeType: targetMime,
        extension: keepPng ? 'png' : 'jpg',
      };
    } finally {
      cleanup();
    }
  } catch {
    return null;
  }
}

export interface PreparedPhotoShareFile {
  file: File;
  strippedMetadata: boolean;
  byteSize: number;
  sizeWarning: string | null;
}

/**
 * Prepara el archivo de imagen real para compartir localmente sin tocar nunca la copia
 * guardada en IndexedDB. Cuando `includeLocation` es false (opción predeterminada),
 * re-codifica una copia limpia en lienzo para retirar metadatos EXIF/GPS incrustados.
 */
export async function preparePhotoFileForSharing(
  sourceBlob: Blob,
  photo: Pick<PhotoItem, 'originalName' | 'id' | 'mimeType'>,
  includeLocation: boolean,
): Promise<PreparedPhotoShareFile> {
  let finalBlob = sourceBlob;
  let finalMime = sourceBlob.type || photo.mimeType || 'image/jpeg';
  let extension = finalMime.includes('png')
    ? 'png'
    : finalMime.includes('webp')
      ? 'webp'
      : 'jpg';
  let strippedMetadata = false;

  if (!includeLocation) {
    const clean = await decodeToCanvasBlob(sourceBlob);
    if (clean) {
      finalBlob = clean.blob;
      finalMime = clean.mimeType;
      extension = clean.extension;
      strippedMetadata = true;
    }
  }

  const filename = sanitizeShareFilename(
    photo.originalName,
    `fotografia-${photo.id.slice(-6) || 'recuerdo'}`,
    extension,
  );
  const file = new File([finalBlob], filename, { type: finalMime });
  const sizeWarning =
    file.size > RECOMMENDED_DIRECT_SHARE_MAX_BYTES
      ? `Esta imagen pesa ${formatByteSizeSpanish(file.size)}. Algunas aplicaciones de mensajería o correo pueden comprimirla o rechazar archivos tan grandes.`
      : null;

  return {
    file,
    strippedMetadata,
    byteSize: file.size,
    sizeWarning,
  };
}

export function triggerFileDownload(file: File | Blob, filename: string): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export type NativeShareOutcome =
  | { status: 'shared' }
  | { status: 'cancelled' }
  | { status: 'unsupported'; reason: string }
  | { status: 'failed'; reason: string };

export async function invokeNativeFileShare(options: {
  file: File;
  title: string;
  text?: string;
}): Promise<NativeShareOutcome> {
  if (!canShareFilesNatively([options.file])) {
    return {
      status: 'unsupported',
      reason:
        'Este navegador o dispositivo no permite enviar archivos directamente a WhatsApp, mensajería o correo desde la web. Puedes descargar el archivo y enviarlo manualmente.',
    };
  }
  try {
    await navigator.share({
      title: options.title,
      text: options.text,
      files: [options.file],
    });
    return { status: 'shared' };
  } catch (error) {
    const err = error as { name?: string };
    if (err?.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    return {
      status: 'failed',
      reason:
        'No se pudo completar el envío en la aplicación elegida (puede no admitir este formato o tamaño). Puedes descargar el archivo e intentarlo manualmente.',
    };
  }
}
