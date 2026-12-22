import { albumRepository } from '../storage/albumRepository';

export const WELCOME_PORTRAIT_PREF_KEY = 'welcome_portrait_v1';
export const WELCOME_PORTRAIT_MAX_BYTES = 15 * 1024 * 1024; // 15 MB límite local de seguridad

export interface StoredWelcomePortraitRecord {
  blob: Blob;
  mimeType: string;
  originalName?: string;
  width?: number;
  height?: number;
  savedAt: number;
}

export interface WelcomeImageValidationResult {
  ok: boolean;
  error?: string;
}

const SUPPORTED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i;

export function validateWelcomeImageFile(file: {
  type?: string;
  name?: string;
  size: number;
}): WelcomeImageValidationResult {
  const mime = (file.type ?? '').toLowerCase();
  const name = file.name ?? '';
  const looksLikeImage =
    mime.startsWith('image/') || SUPPORTED_IMAGE_EXTENSIONS.test(name);

  if (!looksLikeImage) {
    return {
      ok: false,
      error: 'Selecciona un archivo de imagen válido (JPG, PNG, WebP o similar).',
    };
  }
  if (file.size <= 0) {
    return {
      ok: false,
      error: 'El archivo seleccionado está vacío.',
    };
  }
  if (file.size > WELCOME_PORTRAIT_MAX_BYTES) {
    return {
      ok: false,
      error: 'La imagen es demasiado grande (máximo 15 MB). Elige una más ligera.',
    };
  }
  return { ok: true };
}

export async function loadCustomWelcomePortrait(): Promise<{
  url: string;
  record: StoredWelcomePortraitRecord;
} | null> {
  const record = await albumRepository.getPreference<StoredWelcomePortraitRecord>(
    WELCOME_PORTRAIT_PREF_KEY,
  );
  if (!record || !(record.blob instanceof Blob) || record.blob.size === 0) {
    return null;
  }
  return {
    url: URL.createObjectURL(record.blob),
    record,
  };
}

export async function saveCustomWelcomePortrait(
  file: File,
): Promise<{
  url: string;
  record: StoredWelcomePortraitRecord;
}> {
  const validation = validateWelcomeImageFile(file);
  if (!validation.ok) {
    throw new Error(validation.error ?? 'Imagen no válida.');
  }

  let width: number | undefined;
  let height: number | undefined;
  const previewUrl = URL.createObjectURL(file);

  try {
    await new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          width = img.naturalWidth;
          height = img.naturalHeight;
        }
        resolve();
      };
      img.onerror = () => reject(new Error('No se pudo leer esta imagen en el navegador.'));
      img.src = previewUrl;
    });
  } catch (error) {
    URL.revokeObjectURL(previewUrl);
    throw error;
  }

  const record: StoredWelcomePortraitRecord = {
    blob: file,
    mimeType: file.type || 'image/jpeg',
    originalName: file.name,
    width,
    height,
    savedAt: Date.now(),
  };

  try {
    await albumRepository.setPreference<StoredWelcomePortraitRecord>(
      WELCOME_PORTRAIT_PREF_KEY,
      record,
    );
    return { url: previewUrl, record };
  } catch (error) {
    URL.revokeObjectURL(previewUrl);
    throw error;
  }
}

export async function clearCustomWelcomePortrait(): Promise<void> {
  await albumRepository.deletePreference(WELCOME_PORTRAIT_PREF_KEY);
}
