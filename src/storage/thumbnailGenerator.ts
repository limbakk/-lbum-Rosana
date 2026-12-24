import { computeThumbnailDimensions } from '../utils/albumLogic';
import {
  extractExifMetadataFromFile,
  type ExifExtractedMetadata,
} from '../utils/exifDate';
import {
  detectImageFormatFromBytes,
  inferImageMimeFromExtension,
  isHeicFormat,
  isHeicMimeOrName,
  mimeTypeFromDetectedImageFormat,
  replaceFileExtensionWithJpg,
} from '../utils/mediaHelpers';

export interface GeneratedThumbnailResult {
  thumbnailBlob: Blob;
  originalWidth: number;
  originalHeight: number;
  thumbnailWidth: number;
  thumbnailHeight: number;
}

export interface PreparedImageImportResult extends GeneratedThumbnailResult {
  fileToStore: File;
  mimeType: string;
  convertedFromHeic: boolean;
  exifMeta: ExifExtractedMetadata;
}

const DEFAULT_MAX_EDGE = 760;
const HEIC_JPEG_QUALITY = 0.92;

interface DecodedSource {
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeViaHtmlImage(blob: Blob): Promise<DecodedSource> {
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
      throw new Error('corrupt-image: no se pudieron determinar las dimensiones de la imagen.');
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

async function decodeImageSourceNative(
  blob: Blob,
  requireHtmlImageDisplay: boolean,
): Promise<DecodedSource> {
  // Para HEIC/HEIF confirmamos que el <img> nativo del navegador puede mostrarla
  // directamente (así conservamos el original intacto solo cuando el visor lo soporta).
  if (requireHtmlImageDisplay) {
    return decodeViaHtmlImage(blob);
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: 'from-image',
      });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      // Algunos navegadores móviles rechazan la opción imageOrientation en ciertos formatos.
    }

    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      // Recurrimos a HTMLImageElement abajo.
    }
  }

  return decodeViaHtmlImage(blob);
}

async function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

async function renderThumbnailFromDecoded(
  decoded: DecodedSource,
  maxEdge: number,
): Promise<GeneratedThumbnailResult> {
  const target = computeThumbnailDimensions(
    decoded.width,
    decoded.height,
    maxEdge,
  );

  const canvas = document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('memory-limit: no se pudo inicializar el lienzo para crear la miniatura.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);

    const webpBlob = await encodeCanvasBlob(canvas, 'image/webp', 0.82);
    const thumbnailBlob =
      webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0
        ? webpBlob
        : await encodeCanvasBlob(canvas, 'image/jpeg', 0.84);

    if (!thumbnailBlob || thumbnailBlob.size === 0) {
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
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function sniffImageFormatAndMime(
  file: Blob,
  fileName?: string,
): Promise<{
  effectiveMime: string;
  isHeic: boolean;
}> {
  if (file.size <= 0) {
    throw new Error('corrupt-image: el archivo seleccionado está vacío.');
  }

  let headBytes = new Uint8Array(0);
  try {
    headBytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  } catch {
    throw new Error('corrupt-image: no se pudo leer el contenido del archivo.');
  }

  const detectedFormat = detectImageFormatFromBytes(headBytes);
  const sniffedMime = mimeTypeFromDetectedImageFormat(detectedFormat);
  const rawMime = (file.type ?? '').toLowerCase();
  const isGenericMime = !rawMime || rawMime === 'application/octet-stream';
  const inferredFromExt = inferImageMimeFromExtension(fileName);

  const effectiveMime =
    sniffedMime ??
    (!isGenericMime && rawMime.startsWith('image/') ? rawMime : inferredFromExt);

  if (!effectiveMime || !effectiveMime.startsWith('image/')) {
    throw new Error('Formato de archivo no compatible.');
  }

  const isHeic =
    isHeicFormat(detectedFormat) ||
    isHeicMimeOrName(effectiveMime, fileName);

  return { effectiveMime, isHeic };
}

/**
 * Pipeline unificado de importación local de fotografías:
 * 1. Identifica el formato real mediante bytes mágicos (soporta MIME vacío en iPhone).
 * 2. Extrae EXIF (fecha y GPS) ANTES de cualquier conversión (JPEG y HEIC/HEIF).
 * 3. Intenta decodificación nativa primero para conservar los bytes originales intactos.
 * 4. Si el navegador no puede mostrar un HEIC/HEIF nativamente, carga bajo demanda
 *    el decodificador WASM offline y convierte localmente a JPEG (calidad 0.92,
 *    dimensiones originales completas).
 */
export async function prepareImageForImport(
  file: File,
  maxEdge: number = DEFAULT_MAX_EDGE,
): Promise<PreparedImageImportResult> {
  const { effectiveMime, isHeic } = await sniffImageFormatAndMime(file, file.name);
  const exifMeta = await extractExifMetadataFromFile(file);

  // Aseguramos un Blob con MIME preciso al decodificar sin copiar innecesariamente los bytes.
  const decodeBlob =
    file.type === effectiveMime ? file : file.slice(0, file.size, effectiveMime);

  try {
    const decoded = await decodeImageSourceNative(decodeBlob, isHeic);
    try {
      const thumb = await renderThumbnailFromDecoded(decoded, maxEdge);
      // Conservamos el archivo original byte a byte; solo normalizamos la etiqueta MIME si venía vacía.
      const fileToStore =
        file.type === effectiveMime
          ? file
          : new File([file], file.name, {
              type: effectiveMime,
              lastModified: file.lastModified,
            });
      return {
        ...thumb,
        fileToStore,
        mimeType: effectiveMime,
        convertedFromHeic: false,
        exifMeta,
      };
    } finally {
      decoded.cleanup();
    }
  } catch (nativeError) {
    if (!isHeic) {
      throw nativeError;
    }
  }

  // Respaldo local offline para HEIC/HEIF cuando el navegador no lo muestra nativamente.
  const { decodeHeicToJpegAndThumbnail } = await import('../utils/heicDecoder');
  const converted = await decodeHeicToJpegAndThumbnail(decodeBlob, {
    jpegQuality: HEIC_JPEG_QUALITY,
    thumbnailMaxEdge: maxEdge,
  });

  const convertedName = replaceFileExtensionWithJpg(file.name);
  const jpegFile = new File([converted.jpegBlob], convertedName, {
    type: 'image/jpeg',
    lastModified: file.lastModified || Date.now(),
  });

  return {
    fileToStore: jpegFile,
    mimeType: 'image/jpeg',
    convertedFromHeic: true,
    exifMeta,
    thumbnailBlob: converted.thumbnailBlob,
    originalWidth: converted.originalWidth,
    originalHeight: converted.originalHeight,
    thumbnailWidth: converted.thumbnailWidth,
    thumbnailHeight: converted.thumbnailHeight,
  };
}

/**
 * Generates an optimized orientation-aware thumbnail Blob without modifying
 * the original File/Blob. Uses WebP when supported with JPEG fallback, and
 * falls back to local offline HEIC/HEIF decoding when needed.
 */
export async function generateThumbnail(
  file: Blob,
  maxEdge: number = DEFAULT_MAX_EDGE,
): Promise<GeneratedThumbnailResult> {
  const fileName = file instanceof File ? file.name : undefined;
  const { effectiveMime, isHeic } = await sniffImageFormatAndMime(file, fileName);
  const decodeBlob =
    file.type === effectiveMime ? file : file.slice(0, file.size, effectiveMime);

  try {
    const decoded = await decodeImageSourceNative(decodeBlob, false);
    try {
      return await renderThumbnailFromDecoded(decoded, maxEdge);
    } finally {
      decoded.cleanup();
    }
  } catch (nativeError) {
    if (!isHeic) {
      throw nativeError;
    }
  }

  const { decodeHeicToJpegAndThumbnail } = await import('../utils/heicDecoder');
  const converted = await decodeHeicToJpegAndThumbnail(decodeBlob, {
    jpegQuality: HEIC_JPEG_QUALITY,
    thumbnailMaxEdge: maxEdge,
  });
  return {
    thumbnailBlob: converted.thumbnailBlob,
    originalWidth: converted.originalWidth,
    originalHeight: converted.originalHeight,
    thumbnailWidth: converted.thumbnailWidth,
    thumbnailHeight: converted.thumbnailHeight,
  };
}
