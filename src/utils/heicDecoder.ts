import { computeThumbnailDimensions } from './albumLogic';

interface HeifImageHandle {
  free: () => void;
  get_width: () => number;
  get_height: () => number;
  is_primary?: () => boolean;
  display: (
    imageData: ImageData,
    callback: (result: ImageData | null) => void,
  ) => void;
}

interface HeifDecoderInstance {
  decoder: number | null;
  decode: (data: Uint8Array) => HeifImageHandle[];
}

interface LibheifModule {
  HeifDecoder: new () => HeifDecoderInstance;
  heif_context_free?: (ctx: number) => void;
}

let cachedModulePromise: Promise<LibheifModule> | null = null;

/**
 * Carga bajo demanda el decodificador libheif-js (WASM empaquetado en local).
 * No realiza peticiones externas ni se incluye en el bundle inicial.
 */
async function loadLibheifModule(): Promise<LibheifModule> {
  if (!cachedModulePromise) {
    cachedModulePromise = import('libheif-js/libheif-wasm/libheif-bundle.mjs')
      .then((mod) => {
        const factory = mod?.default ?? mod;
        const resolved =
          typeof factory === 'function'
            ? (factory as () => LibheifModule)()
            : (factory as LibheifModule);
        if (!resolved || typeof resolved.HeifDecoder !== 'function') {
          throw new Error('heic-decode: decodificador local no disponible.');
        }
        return resolved;
      })
      .catch((error) => {
        cachedModulePromise = null;
        throw error;
      });
  }
  return cachedModulePromise;
}

function isMemoryLikeError(error: unknown): boolean {
  if (error instanceof RangeError) {
    return true;
  }
  const msg = String((error as { message?: string } | null)?.message ?? error ?? '').toLowerCase();
  return (
    msg.includes('out of memory') ||
    msg.includes('cannot allocate') ||
    msg.includes('memory access') ||
    msg.includes('allocation failed') ||
    msg.includes('canvas') && msg.includes('size')
  );
}

async function encodeCanvasToBlob(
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

export interface DecodedHeicResult {
  jpegBlob: Blob;
  thumbnailBlob: Blob;
  originalWidth: number;
  originalHeight: number;
  thumbnailWidth: number;
  thumbnailHeight: number;
}

/**
 * Decodifica un archivo HEIC/HEIF localmente usando WASM offline (`libheif-js`),
 * preservando las dimensiones originales completas y la orientación aplicada por el contenedor.
 * Genera el JPEG final (calidad 0.92 por defecto) y su miniatura desde un único lienzo,
 * liberando toda la memoria WASM y de canvas al finalizar.
 */
export async function decodeHeicToJpegAndThumbnail(
  file: Blob,
  options?: { jpegQuality?: number; thumbnailMaxEdge?: number },
): Promise<DecodedHeicResult> {
  const jpegQuality = options?.jpegQuality ?? 0.92;
  const thumbnailMaxEdge = options?.thumbnailMaxEdge ?? 760;

  let libheif: LibheifModule;
  try {
    libheif = await loadLibheifModule();
  } catch {
    throw new Error('heic-decode: no se pudo iniciar el decodificador local HEIC/HEIF.');
  }

  let rawBytes: Uint8Array;
  try {
    rawBytes = new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    if (isMemoryLikeError(error)) {
      throw new Error('memory-limit: la fotografía es demasiado grande para leerla en memoria.');
    }
    throw new Error('corrupt-image: no se pudieron leer los datos del archivo.');
  }

  if (rawBytes.byteLength === 0) {
    throw new Error('corrupt-image: el archivo seleccionado está vacío.');
  }

  const decoder = new libheif.HeifDecoder();
  let images: HeifImageHandle[] = [];
  let fullCanvas: HTMLCanvasElement | null = null;
  let thumbCanvas: HTMLCanvasElement | null = null;

  try {
    try {
      images = decoder.decode(rawBytes) ?? [];
    } catch (error) {
      if (isMemoryLikeError(error)) {
        throw new Error('memory-limit: memoria insuficiente para decodificar esta fotografía HEIC/HEIF.');
      }
      throw new Error('heic-decode: el archivo HEIC/HEIF no pudo decodificarse.');
    }

    if (images.length === 0) {
      throw new Error('heic-decode: no se encontró ninguna imagen válida dentro del archivo HEIC/HEIF.');
    }

    const primaryImage =
      images.find((item) => {
        try {
          return typeof item.is_primary === 'function' && item.is_primary();
        } catch {
          return false;
        }
      }) ?? images[0];

    const width = Math.max(0, Math.round(primaryImage.get_width()));
    const height = Math.max(0, Math.round(primaryImage.get_height()));
    if (!width || !height) {
      throw new Error('heic-decode: no se pudieron determinar las dimensiones de la imagen HEIC/HEIF.');
    }

    // Comprobación previa de memoria para lienzos extremos (evita cierres bruscos en móvil).
    fullCanvas = document.createElement('canvas');
    fullCanvas.width = width;
    fullCanvas.height = height;

    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) {
      throw new Error('memory-limit: no se pudo reservar el lienzo de resolución completa.');
    }

    let imageData: ImageData;
    try {
      imageData = fullCtx.createImageData(width, height);
    } catch {
      throw new Error('memory-limit: memoria insuficiente para crear el lienzo de resolución completa.');
    }

    try {
      await new Promise<void>((resolve, reject) => {
        primaryImage.display(imageData, (displayData) => {
          if (!displayData) {
            reject(new Error('heic-decode: fallo al renderizar los píxeles HEIC/HEIF.'));
            return;
          }
          resolve();
        });
      });
    } catch (error) {
      if (isMemoryLikeError(error)) {
        throw new Error('memory-limit: memoria insuficiente al procesar esta fotografía HEIC/HEIF.');
      }
      if (error instanceof Error && error.message.startsWith('heic-decode:')) {
        throw error;
      }
      throw new Error('heic-decode: variante HEIC/HEIF no compatible con el decodificador local.');
    }

    // Relleno blanco seguro en caso de canales alfa anómalos antes de codificar a JPEG.
    fullCtx.putImageData(imageData, 0, 0);

    const jpegBlob = await encodeCanvasToBlob(fullCanvas, 'image/jpeg', jpegQuality);
    if (!jpegBlob || jpegBlob.size === 0) {
      throw new Error('memory-limit: no se pudo codificar la fotografía convertida a JPEG.');
    }

    const thumbDims = computeThumbnailDimensions(width, height, thumbnailMaxEdge);
    thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbDims.width;
    thumbCanvas.height = thumbDims.height;

    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) {
      throw new Error('memory-limit: no se pudo inicializar el lienzo de la miniatura.');
    }
    thumbCtx.imageSmoothingEnabled = true;
    thumbCtx.imageSmoothingQuality = 'high';
    thumbCtx.drawImage(fullCanvas, 0, 0, thumbDims.width, thumbDims.height);

    const webpThumb = await encodeCanvasToBlob(thumbCanvas, 'image/webp', 0.82);
    const thumbnailBlob =
      webpThumb && webpThumb.type === 'image/webp' && webpThumb.size > 0
        ? webpThumb
        : await encodeCanvasToBlob(thumbCanvas, 'image/jpeg', 0.84);

    if (!thumbnailBlob || thumbnailBlob.size === 0) {
      throw new Error('memory-limit: no se pudo codificar la miniatura.');
    }

    return {
      jpegBlob,
      thumbnailBlob,
      originalWidth: width,
      originalHeight: height,
      thumbnailWidth: thumbDims.width,
      thumbnailHeight: thumbDims.height,
    };
  } finally {
    for (const img of images) {
      try {
        img.free();
      } catch {
        // Ignorar errores al liberar handles individuales.
      }
    }
    try {
      if (decoder.decoder && typeof libheif.heif_context_free === 'function') {
        libheif.heif_context_free(decoder.decoder);
        decoder.decoder = null;
      }
    } catch {
      // Ignorar errores al liberar el contexto WASM.
    }
    if (fullCanvas) {
      fullCanvas.width = 0;
      fullCanvas.height = 0;
    }
    if (thumbCanvas) {
      thumbCanvas.width = 0;
      thumbCanvas.height = 0;
    }
  }
}
