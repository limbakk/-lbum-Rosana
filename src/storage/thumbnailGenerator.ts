import { computeThumbnailDimensions } from '../utils/albumLogic';

export interface GeneratedThumbnailResult {
  thumbnailBlob: Blob;
  originalWidth: number;
  originalHeight: number;
  thumbnailWidth: number;
  thumbnailHeight: number;
}

const DEFAULT_MAX_EDGE = 760;

async function decodeImageSource(
  blob: Blob,
): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: 'from-image',
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement below for formats or browsers that reject options.
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.decoding = 'async';
      element.onload = () => resolve(element);
      element.onerror = () =>
        reject(new Error('No se pudo decodificar la imagen en este navegador.'));
      element.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('No se pudieron determinar las dimensiones de la imagen.');
    }
    return {
      source: img,
      width,
      height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

async function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Generates an optimized orientation-aware thumbnail Blob without modifying
 * the original File/Blob. Uses WebP when supported with JPEG fallback.
 */
export async function generateThumbnail(
  file: Blob,
  maxEdge: number = DEFAULT_MAX_EDGE,
): Promise<GeneratedThumbnailResult> {
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('Formato de archivo no compatible.');
  }

  const decoded = await decodeImageSource(file);
  try {
    const target = computeThumbnailDimensions(
      decoded.width,
      decoded.height,
      maxEdge,
    );

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo inicializar el lienzo para crear la miniatura.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);

    const webpBlob = await encodeCanvasBlob(canvas, 'image/webp', 0.82);
    const thumbnailBlob =
      webpBlob && webpBlob.type === 'image/webp'
        ? webpBlob
        : await encodeCanvasBlob(canvas, 'image/jpeg', 0.84);

    if (!thumbnailBlob) {
      throw new Error('No se pudo codificar la miniatura de la imagen.');
    }

    return {
      thumbnailBlob,
      originalWidth: decoded.width,
      originalHeight: decoded.height,
      thumbnailWidth: target.width,
      thumbnailHeight: target.height,
    };
  } finally {
    decoded.cleanup();
  }
}
