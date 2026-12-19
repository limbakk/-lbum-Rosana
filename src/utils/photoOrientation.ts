export type PhotoOrientation = 'portrait' | 'landscape' | 'square';

export const MANUAL_CAROUSELS_STORAGE_KEY = 'rdl_manual_carousels_v1';

const LANDSCAPE_RATIO_MIN = 1.06;
const LANDSCAPE_RATIO_MAX = 2.2;

export function detectPhotoOrientation(
  width?: number,
  height?: number,
): PhotoOrientation {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return 'portrait';
  }
  const ratio = width / height;
  if (ratio > LANDSCAPE_RATIO_MIN) {
    return 'landscape';
  }
  if (ratio < 0.94) {
    return 'portrait';
  }
  return 'square';
}

export function computeLandscapeAspectRatio(
  width?: number,
  height?: number,
): number | null {
  if (detectPhotoOrientation(width, height) !== 'landscape') {
    return null;
  }
  const raw = (width as number) / (height as number);
  return Math.min(LANDSCAPE_RATIO_MAX, Math.max(LANDSCAPE_RATIO_MIN, Number(raw.toFixed(4))));
}

/**
 * Calcula un ancho CSS proporcional a la altura de marco compartida (`--card-frame-h`)
 * para que las fotografías horizontales igualen el alto de las verticales y respiren
 * notablemente más anchas dentro del mismo carrusel sin desbordar pantallas móviles.
 */
export function getLandscapeCardWidthExpression(ratio: number): string {
  const safeRatio = Math.min(LANDSCAPE_RATIO_MAX, Math.max(LANDSCAPE_RATIO_MIN, ratio));
  return `min(calc(var(--card-frame-h) * ${safeRatio.toFixed(4)}), 86vw, 660px)`;
}

export function parseManualCarouselIds(raw: string | null): Set<string> {
  if (!raw) {
    return new Set();
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return new Set();
    }
    return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0));
  } catch {
    return new Set();
  }
}

export function readManualCarouselIds(): Set<string> {
  if (typeof window === 'undefined') {
    return new Set();
  }
  try {
    return parseManualCarouselIds(window.localStorage.getItem(MANUAL_CAROUSELS_STORAGE_KEY));
  } catch {
    return new Set();
  }
}

export function persistManualCarouselId(carouselId: string): void {
  if (typeof window === 'undefined' || !carouselId) {
    return;
  }
  try {
    const current = readManualCarouselIds();
    if (current.has(carouselId)) {
      return;
    }
    current.add(carouselId);
    window.localStorage.setItem(
      MANUAL_CAROUSELS_STORAGE_KEY,
      JSON.stringify(Array.from(current)),
    );
  } catch {
    // Preferencia no crítica: si localStorage está restringido, se mantiene solo en sesión.
  }
}

export function isCarouselManual(carouselId: string): boolean {
  return readManualCarouselIds().has(carouselId);
}
