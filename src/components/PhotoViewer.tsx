import { useCallback, useEffect, useRef, useState } from 'react';
import type { PhotoItem } from '../types/album';
import {
  clampPanOffset,
  clampZoomScale,
  computeFocalZoomPan,
  computeSwipeOutcome,
  shouldAllowCarouselSwipe,
} from '../utils/albumLogic';

interface PhotoViewerProps {
  isOpen: boolean;
  photos: PhotoItem[];
  currentIndex: number;
  onClose: () => void;
  onNavigate: (direction: 'prev' | 'next') => void;
  resolveOriginalPhotoUrl: (photo: PhotoItem) => Promise<string>;
}

interface Point {
  x: number;
  y: number;
}

interface GestureState {
  mode: 'idle' | 'swipe' | 'pan' | 'pinch';
  startX: number;
  startY: number;
  startTime: number;
  startPanX: number;
  startPanY: number;
  startScale: number;
  startDist: number;
  startMidX: number;
  startMidY: number;
  hadMultiTouch: boolean;
}

const DOUBLE_TAP_WINDOW_MS = 280;
const SINGLE_TAP_CLOSE_DELAY_MS = 260;
const TAP_SLOP_PX = 10;
const DOUBLE_TAP_ZOOM = 2.5;

function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function midpointBetween(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function PhotoViewer({
  isOpen,
  photos,
  currentIndex,
  onClose,
  onNavigate,
  resolveOriginalPhotoUrl,
}: PhotoViewerProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointersRef = useRef<Map<number, Point>>(new Map());
  const gestureRef = useRef<GestureState>({
    mode: 'idle',
    startX: 0,
    startY: 0,
    startTime: 0,
    startPanX: 0,
    startPanY: 0,
    startScale: 1,
    startDist: 0,
    startMidX: 0,
    startMidY: 0,
    hadMultiTouch: false,
  });
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [dragOffset, setDragOffset] = useState<Point>({ x: 0, y: 0 });
  const [isInteracting, setIsInteracting] = useState(false);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});

  const scaleRef = useRef(1);
  const panRef = useRef<Point>({ x: 0, y: 0 });

  const photo = photos[currentIndex];
  const hasMultiple = photos.length > 1;

  const setZoomTransform = useCallback((nextScale: number, nextPan: Point) => {
    scaleRef.current = nextScale;
    panRef.current = nextPan;
    setScale(nextScale);
    setPan(nextPan);
  }, []);

  const clearPendingSingleTap = useCallback(() => {
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);

  // Restablece el zoom y desplazamiento al cambiar de fotografía o cerrar.
  useEffect(() => {
    clearPendingSingleTap();
    setZoomTransform(1, { x: 0, y: 0 });
    setDragOffset({ x: 0, y: 0 });
    setIsInteracting(false);
    pointersRef.current.clear();
    gestureRef.current.mode = 'idle';
    gestureRef.current.hadMultiTouch = false;
  }, [photo?.id, isOpen, clearPendingSingleTap, setZoomTransform]);

  // Hidratación diferida del archivo original de alta resolución desde IndexedDB.
  useEffect(() => {
    if (!isOpen || !photo?.storageKey) {
      return;
    }
    let active = true;
    resolveOriginalPhotoUrl(photo).then((url) => {
      if (active && url) {
        setResolvedUrls((prev) =>
          prev[photo.id] === url ? prev : { ...prev, [photo.id]: url },
        );
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen, photo, resolveOriginalPhotoUrl]);

  // Bloqueo del scroll del documento y atajos de teclado (Escape, flechas).
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        clearPendingSingleTap();
        onClose();
      } else if (event.key === 'ArrowRight' && hasMultiple) {
        event.preventDefault();
        clearPendingSingleTap();
        onNavigate('next');
      } else if (event.key === 'ArrowLeft' && hasMultiple) {
        event.preventDefault();
        clearPendingSingleTap();
        onNavigate('prev');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    stageRef.current?.focus({ preventScroll: true });

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      clearPendingSingleTap();
    };
  }, [isOpen, hasMultiple, onClose, onNavigate, clearPendingSingleTap]);

  const getStageMetrics = () => {
    const rect = stageRef.current?.getBoundingClientRect();
    const width = rect?.width || window.innerWidth;
    const height = rect?.height || window.innerHeight;
    const centerX = (rect?.left ?? 0) + width / 2;
    const centerY = (rect?.top ?? 0) + height / 2;
    return { width, height, centerX, centerY };
  };

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
      }

      const point: Point = { x: event.clientX, y: event.clientY };
      pointersRef.current.set(event.pointerId, point);
      event.currentTarget.setPointerCapture?.(event.pointerId);

      const activePointers = Array.from(pointersRef.current.values());

      if (activePointers.length >= 2) {
        clearPendingSingleTap();
        const [a, b] = activePointers;
        const mid = midpointBetween(a, b);
        gestureRef.current = {
          mode: 'pinch',
          startX: mid.x,
          startY: mid.y,
          startTime: performance.now(),
          startPanX: panRef.current.x,
          startPanY: panRef.current.y,
          startScale: scaleRef.current,
          startDist: Math.max(1, distanceBetween(a, b)),
          startMidX: mid.x,
          startMidY: mid.y,
          hadMultiTouch: true,
        };
        setDragOffset({ x: 0, y: 0 });
        setIsInteracting(true);
        return;
      }

      const currentScale = scaleRef.current;
      gestureRef.current = {
        mode: currentScale > 1.01 ? 'pan' : 'swipe',
        startX: point.x,
        startY: point.y,
        startTime: performance.now(),
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
        startScale: currentScale,
        startDist: 0,
        startMidX: point.x,
        startMidY: point.y,
        hadMultiTouch: false,
      };
      setIsInteracting(true);
    },
    [clearPendingSingleTap],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!pointersRef.current.has(event.pointerId)) {
        return;
      }
      pointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });

      const gesture = gestureRef.current;
      const activePointers = Array.from(pointersRef.current.values());
      const { width, height, centerX, centerY } = getStageMetrics();

      if (gesture.mode === 'pinch' && activePointers.length >= 2) {
        const [a, b] = activePointers;
        const dist = Math.max(1, distanceBetween(a, b));
        const mid = midpointBetween(a, b);
        const nextScale = clampZoomScale(
          gesture.startScale * (dist / gesture.startDist),
          1,
          4,
        );
        const anchoredPan = computeFocalZoomPan(
          gesture.startScale,
          nextScale,
          gesture.startPanX,
          gesture.startPanY,
          gesture.startMidX,
          gesture.startMidY,
          centerX,
          centerY,
          width,
          height,
        );
        const shiftedPan = clampPanOffset(
          anchoredPan.x + (mid.x - gesture.startMidX),
          anchoredPan.y + (mid.y - gesture.startMidY),
          nextScale,
          width,
          height,
        );
        setZoomTransform(nextScale, shiftedPan);
        return;
      }

      if (activePointers.length === 1) {
        const dx = event.clientX - gesture.startX;
        const dy = event.clientY - gesture.startY;

        if (gesture.mode === 'pan') {
          const nextPan = clampPanOffset(
            gesture.startPanX + dx,
            gesture.startPanY + dy,
            scaleRef.current,
            width,
            height,
          );
          setZoomTransform(scaleRef.current, nextPan);
        } else if (gesture.mode === 'swipe' && !gesture.hadMultiTouch) {
          setDragOffset({ x: dx, y: Math.max(0, dy) });
        }
      }
    },
    [setZoomTransform],
  );

  const handlePointerEnd = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!pointersRef.current.has(event.pointerId)) {
        return;
      }
      pointersRef.current.delete(event.pointerId);

      const remaining = Array.from(pointersRef.current.values());
      const gesture = gestureRef.current;

      // Si se levanta un dedo después de pellizcar, continuar desplazando suavemente.
      if (remaining.length === 1) {
        const [p] = remaining;
        gestureRef.current = {
          ...gesture,
          mode: scaleRef.current > 1.01 ? 'pan' : 'idle',
          startX: p.x,
          startY: p.y,
          startPanX: panRef.current.x,
          startPanY: panRef.current.y,
          hadMultiTouch: true,
        };
        return;
      }

      if (remaining.length > 0) {
        return;
      }

      setIsInteracting(false);
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      const elapsed = performance.now() - gesture.startTime;

      if (gesture.hadMultiTouch) {
        setDragOffset({ x: 0, y: 0 });
        if (scaleRef.current < 1.06) {
          setZoomTransform(1, { x: 0, y: 0 });
        }
        gestureRef.current.mode = 'idle';
        return;
      }

      const isTap = Math.hypot(dx, dy) < TAP_SLOP_PX && elapsed < 320;
      if (isTap) {
        setDragOffset({ x: 0, y: 0 });
        const now = performance.now();
        const prevTap = lastTapRef.current;
        const isDoubleTap =
          prevTap !== null &&
          now - prevTap.time < DOUBLE_TAP_WINDOW_MS &&
          Math.hypot(event.clientX - prevTap.x, event.clientY - prevTap.y) < 36;

        if (isDoubleTap) {
          clearPendingSingleTap();
          lastTapRef.current = null;
          const { width, height, centerX, centerY } = getStageMetrics();
          if (scaleRef.current > 1.05) {
            setZoomTransform(1, { x: 0, y: 0 });
          } else {
            const nextPan = computeFocalZoomPan(
              scaleRef.current,
              DOUBLE_TAP_ZOOM,
              panRef.current.x,
              panRef.current.y,
              event.clientX,
              event.clientY,
              centerX,
              centerY,
              width,
              height,
            );
            setZoomTransform(DOUBLE_TAP_ZOOM, nextPan);
          }
        } else {
          lastTapRef.current = {
            time: now,
            x: event.clientX,
            y: event.clientY,
          };
          if (shouldAllowCarouselSwipe(scaleRef.current)) {
            clearPendingSingleTap();
            singleTapTimerRef.current = window.setTimeout(() => {
              singleTapTimerRef.current = null;
              onClose();
            }, SINGLE_TAP_CLOSE_DELAY_MS);
          }
        }
        gestureRef.current.mode = 'idle';
        return;
      }

      // Al desplazarse o hacer zoom, nunca cambiar de foto ni cerrar accidentalmente.
      if (gesture.mode === 'pan' || !shouldAllowCarouselSwipe(scaleRef.current)) {
        setDragOffset({ x: 0, y: 0 });
        gestureRef.current.mode = 'idle';
        return;
      }

      const outcome = computeSwipeOutcome(dx, dy, elapsed, scaleRef.current);
      setDragOffset({ x: 0, y: 0 });
      gestureRef.current.mode = 'idle';

      if (outcome === 'close') {
        clearPendingSingleTap();
        onClose();
      } else if (outcome === 'next' && hasMultiple) {
        clearPendingSingleTap();
        onNavigate('next');
      } else if (outcome === 'prev' && hasMultiple) {
        clearPendingSingleTap();
        onNavigate('prev');
      }
    },
    [clearPendingSingleTap, hasMultiple, onClose, onNavigate, setZoomTransform],
  );

  if (!isOpen || !photo) {
    return null;
  }

  const isSwipingAtBase = isInteracting && shouldAllowCarouselSwipe(scale);
  const backdropOpacity = isSwipingAtBase
    ? Math.max(0.55, 1 - Math.abs(dragOffset.y) / 360)
    : 1;
  const displaySrc =
    resolvedUrls[photo.id] || photo.src || photo.thumbnailUrl || '';
  const mediaFailed = failedId === photo.id || Boolean(photo.loadError) || !displaySrc;

  const translateX = scale > 1.001 ? pan.x : dragOffset.x;
  const translateY = scale > 1.001 ? pan.y : dragOffset.y;
  const renderScale =
    scale > 1.001 ? scale : Math.max(0.92, 1 - dragOffset.y / 1400);

  return (
    <div
      ref={stageRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Visor de fotografías a pantalla completa"
      data-testid="photo-viewer"
      data-zoom-scale={scale.toFixed(2)}
      className="fixed inset-0 z-50 flex h-dvh w-screen touch-none select-none items-center justify-center overflow-hidden outline-none animate-viewer-backdrop"
      style={{ backgroundColor: `rgba(5, 5, 4, ${backdropOpacity})` }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      <div
        key={photo.id}
        className={`flex h-full w-full items-center justify-center ${
          isInteracting
            ? ''
            : 'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] animate-viewer-media'
        }`}
        style={{
          transform: `translate3d(${translateX}px, ${translateY}px, 0) scale(${renderScale})`,
          transformOrigin: 'center center',
        }}
      >
        {!mediaFailed ? (
          <img
            src={displaySrc}
            alt={photo.alt}
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setFailedId(photo.id)}
            className="h-full w-full max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="sr-only">
            Fotografía local no disponible
          </span>
        )}
      </div>
    </div>
  );
}
