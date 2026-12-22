export type PhotoOrientation = 'portrait' | 'landscape' | 'square';

/**
 * Constantes compartidas de altura de marco (`--card-frame-h` en index.css)
 * para tarjetas verticales ligeramente más grandes (3:4), cuadradas (1:1)
 * y horizontales sin límite de ancho arbitrario.
 */
export const PORTRAIT_CARD_CLASSES =
  'w-[82vw] max-w-[328px] sm:w-[328px] sm:max-w-none lg:w-[348px]';

const LANDSCAPE_MIN_RATIO = 1.06;
const PORTRAIT_MAX_RATIO = 0.94;
const LANDSCAPE_SAFETY_MAX_RATIO = 4.0;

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
  if (ratio > LANDSCAPE_MIN_RATIO) {
    return 'landscape';
  }
  if (ratio < PORTRAIT_MAX_RATIO) {
    return 'portrait';
  }
  return 'square';
}

export function computeAspectRatio(
  width?: number,
  height?: number,
): number | null {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const raw = width / height;
  return Number(Math.min(LANDSCAPE_SAFETY_MAX_RATIO, Math.max(0.25, raw)).toFixed(4));
}

export function computeLandscapeAspectRatio(
  width?: number,
  height?: number,
): number | null {
  if (detectPhotoOrientation(width, height) !== 'landscape') {
    return null;
  }
  const raw = (width as number) / (height as number);
  return Number(Math.min(LANDSCAPE_SAFETY_MAX_RATIO, Math.max(LANDSCAPE_MIN_RATIO, raw)).toFixed(4));
}

/**
 * Calcula un ancho CSS estrictamente proporcional al área interior de `--card-frame-h`
 * (restando los 18px de borde + paspartú `p-2` del marco) sin recortar ni imponer
 * topes de viewport (`86vw` / `660px`), permitiendo que las fotografías horizontales
 * ocupen todo el espacio horizontal que pide su proporción natural.
 */
export function getLandscapeCardWidthExpression(ratio: number): string {
  const safeRatio = Math.min(
    LANDSCAPE_SAFETY_MAX_RATIO,
    Math.max(LANDSCAPE_MIN_RATIO, ratio),
  );
  return `calc((var(--card-frame-h) - 18px) * ${safeRatio.toFixed(4)} + 18px)`;
}

/**
 * Devuelve el ancho CSS para cualquier orientación conservando proporciones reales:
 * - Horizontal: ancho completo según su relación de aspecto natural.
 * - Cuadrada: `var(--card-frame-h)` (1:1 exacto).
 * - Vertical: `null` (usa `PORTRAIT_CARD_CLASSES`).
 */
export function getPhotoCardWidthExpression(
  width?: number,
  height?: number,
): string | null {
  const orientation = detectPhotoOrientation(width, height);
  if (orientation === 'landscape') {
    const ratio = computeLandscapeAspectRatio(width, height);
    return ratio ? getLandscapeCardWidthExpression(ratio) : null;
  }
  if (orientation === 'square') {
    return 'var(--card-frame-h)';
  }
  return null;
}
