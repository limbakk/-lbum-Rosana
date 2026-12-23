import { computeSwipeOutcome } from './albumLogic';
import type { PhotoItem } from '../types/album';

export interface ViewerPointerStart {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
}

export type ViewerGestureAction = 'next' | 'prev' | 'close' | 'toggle-video' | 'none';

export const VIEWER_TAP_SLOP_PX = 18;
export const VIEWER_TAP_MAX_DURATION_MS = 500;
export const VIEWER_GHOST_CLICK_GUARD_MS = 450;
export const VIEWER_GHOST_CLICK_RADIUS_PX = 36;
export const VIEWER_CLICK_OPEN_GUARD_MS = 180;
export const VIEWER_CLICK_SWIPE_GUARD_MS = 320;

export function isMatchingGhostClick(
  origin: { clientX: number; clientY: number; closedAt: number },
  incoming: { clientX: number; clientY: number; now: number },
): boolean {
  const elapsed = incoming.now - origin.closedAt;
  if (elapsed < 0 || elapsed > VIEWER_GHOST_CLICK_GUARD_MS) {
    return false;
  }
  const hasOriginCoords =
    Number.isFinite(origin.clientX) && Number.isFinite(origin.clientY);
  const hasIncomingCoords =
    Number.isFinite(incoming.clientX) && Number.isFinite(incoming.clientY);
  if (!hasOriginCoords || !hasIncomingCoords) {
    return elapsed <= 260;
  }
  // Un clic sintético tras touch suele caer en las mismas coordenadas; algunos navegadores
  // reportan (0, 0) en clics sintetizados, por lo que también cubrimos ese caso.
  if (incoming.clientX === 0 && incoming.clientY === 0) {
    return true;
  }
  return (
    Math.hypot(incoming.clientX - origin.clientX, incoming.clientY - origin.clientY) <=
    VIEWER_GHOST_CLICK_RADIUS_PX
  );
}

export function shouldAllowViewerClickClose(state: {
  isVideo: boolean;
  isVideoControlsTarget: boolean;
  openedAt: number;
  lastSwipeHandledAt: number;
  now: number;
}): boolean {
  if (state.isVideo || state.isVideoControlsTarget) {
    return false;
  }
  if (state.now - state.openedAt < VIEWER_CLICK_OPEN_GUARD_MS) {
    return false;
  }
  if (
    state.lastSwipeHandledAt > 0 &&
    state.now - state.lastSwipeHandledAt < VIEWER_CLICK_SWIPE_GUARD_MS
  ) {
    return false;
  }
  return true;
}

/**
 * Instala un interceptor de un solo uso en fase de captura sobre `window` para absorber
 * el evento `click` de compatibilidad que Android Chrome emite tras un `pointerup` táctil,
 * impidiendo que reabra de inmediato la fotografía situada debajo del visor.
 */
export function suppressFollowingGhostClick(
  clientX: number,
  clientY: number,
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const origin = {
    clientX,
    clientY,
    closedAt: performance.now(),
  };
  let active = true;
  let timerId: number | null = null;

  const cleanup = () => {
    if (!active) {
      return;
    }
    active = false;
    window.removeEventListener('click', handleClickCapture, true);
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const handleClickCapture = (event: MouseEvent) => {
    if (
      isMatchingGhostClick(origin, {
        clientX: event.clientX,
        clientY: event.clientY,
        now: performance.now(),
      })
    ) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      cleanup();
    }
  };

  window.addEventListener('click', handleClickCapture, true);
  timerId = window.setTimeout(cleanup, VIEWER_GHOST_CLICK_GUARD_MS);
  return cleanup;
}

/**
 * Identidad estable del recurso multimedia mostrado.
 * Incluye `storageKey` (o `src` para recursos sin almacenamiento local) para que
 * al reemplazar una fotografía conservando su `id`, no se reutilicen URLs revocadas ni capas previas.
 */
export function getViewerAssetKey(
  photo: Pick<PhotoItem, 'id' | 'storageKey' | 'src' | 'thumbnailUrl'>,
): string {
  if (photo.storageKey && photo.storageKey.trim().length > 0) {
    return `${photo.id}:${photo.storageKey}`;
  }
  return `${photo.id}:${photo.src || photo.thumbnailUrl || ''}`;
}

export function resolveViewerDisplaySrc(
  photo: Pick<PhotoItem, 'id' | 'storageKey' | 'src' | 'thumbnailUrl' | 'mediaType'>,
  resolvedUrls: Record<string, string>,
): string {
  const key = getViewerAssetKey(photo);
  const cached = resolvedUrls[key];
  if (cached) {
    return cached;
  }
  if (photo.mediaType === 'video') {
    return photo.src || '';
  }
  return photo.src || photo.thumbnailUrl || '';
}

export function shouldRenderTurningPage(
  turning: { photoId: string; assetKey: string; src: string } | null,
  activePhoto: Pick<PhotoItem, 'id' | 'storageKey' | 'src' | 'thumbnailUrl'> | null | undefined,
): boolean {
  if (!turning || !activePhoto || !turning.src) {
    return false;
  }
  if (turning.photoId === activePhoto.id) {
    return false;
  }
  if (turning.assetKey === getViewerAssetKey(activePhoto)) {
    return false;
  }
  return true;
}

export interface DecodableImageLike {
  decoding?: string;
  src: string;
  onload: HTMLImageElement['onload'];
  onerror: HTMLImageElement['onerror'];
  decode?: () => Promise<void>;
}

/**
 * Decodifica una fotografía fuera de pantalla antes de promoverla al visor activo.
 * Así, la miniatura lista se muestra al instante y a opacidad completa, y la copia
 * de alta resolución solo la sustituye cuando ya está lista para pintarse sin parpadeos.
 */
export async function preloadAndDecodeImage(
  url: string,
  createImage: (() => DecodableImageLike) | null = typeof Image === 'function'
    ? () => new Image()
    : null,
): Promise<boolean> {
  if (!url) {
    return false;
  }
  if (!createImage) {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(ok);
    };

    const img = createImage();
    img.decoding = 'sync';
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = url;

    if (typeof img.decode === 'function') {
      img.decode().then(
        () => finish(true),
        () => {
          // Si decode() rechaza (p. ej. recurso inválido o abortado), no promovemos la URL.
          finish(false);
        },
      );
    }
  });
}

/**
 * Inicia un gesto solo para punteros primarios.
 * Si un gesto anterior quedó colgado por una interrupción del sistema o del navegador,
 * el nuevo toque primario lo sustituye de inmediato para impedir bloqueos permanentes.
 */
export function resolveNextPointerStart(
  current: ViewerPointerStart | null,
  incoming: {
    pointerId: number;
    clientX: number;
    clientY: number;
    isPrimary: boolean;
    pointerType?: string;
    button?: number;
    now: number;
  },
): ViewerPointerStart | null {
  if (incoming.pointerType === 'mouse' && incoming.button !== undefined && incoming.button !== 0) {
    return current;
  }
  if (!incoming.isPrimary) {
    return current;
  }
  return {
    pointerId: incoming.pointerId,
    startX: incoming.clientX,
    startY: incoming.clientY,
    startTime: incoming.now,
  };
}

/**
 * Determina el resultado de un gesto al soltar el puntero.
 * Respeta primero los umbrales de deslizamiento horizontal/vertical y evita zonas muertas
 * para toques normales en pantallas táctiles.
 */
export function resolveViewerPointerAction(
  start: ViewerPointerStart | null,
  end: {
    pointerId: number;
    clientX: number;
    clientY: number;
    now: number;
  },
  options: {
    isVideo: boolean;
    hasMultiple: boolean;
  },
): { action: ViewerGestureAction; matched: boolean } {
  if (!start || start.pointerId !== end.pointerId) {
    return { action: 'none', matched: false };
  }

  const dx = end.clientX - start.startX;
  const dy = end.clientY - start.startY;
  const elapsed = Math.max(0, end.now - start.startTime);

  const swipeOutcome = computeSwipeOutcome(dx, dy, elapsed, 1);
  if (swipeOutcome === 'close') {
    return { action: 'close', matched: true };
  }
  if (swipeOutcome === 'next') {
    return { action: options.hasMultiple ? 'next' : 'none', matched: true };
  }
  if (swipeOutcome === 'prev') {
    return { action: options.hasMultiple ? 'prev' : 'none', matched: true };
  }

  const isTap =
    Math.hypot(dx, dy) <= VIEWER_TAP_SLOP_PX && elapsed <= VIEWER_TAP_MAX_DURATION_MS;
  if (isTap) {
    return {
      action: options.isVideo ? 'toggle-video' : 'close',
      matched: true,
    };
  }

  return { action: 'none', matched: true };
}
