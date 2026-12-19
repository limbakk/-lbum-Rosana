import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isCarouselManual,
  persistManualCarouselId,
} from '../utils/photoOrientation';

const AUTO_SCROLL_SPEED_PX_PER_SEC = 18;
const END_PAUSE_MS = 950;
const MAX_FRAME_DELTA_MS = 64;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  return reduced;
}

interface UseAutoCarouselScrollOptions {
  carouselId: string;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  hasOverflow: boolean;
  isTemporarilyPaused: boolean;
  onScrollTick?: () => void;
}

export interface AutoCarouselScrollState {
  isManual: boolean;
  isAutoActive: boolean;
  prefersReducedMotion: boolean;
  switchToManual: () => void;
}

/**
 * Avance horizontal continuo, lento y uniforme por carrusel con reversión suave
 * en los extremos (ping-pong). Al primer gesto o navegación humana, ese carrusel
 * concreto pasa de forma permanente a modo manual y se recuerda en localStorage.
 */
export function useAutoCarouselScroll({
  carouselId,
  scrollerRef,
  hasOverflow,
  isTemporarilyPaused,
  onScrollTick,
}: UseAutoCarouselScrollOptions): AutoCarouselScrollState {
  const prefersReducedMotion = usePrefersReducedMotion();
  const [isManual, setIsManual] = useState<boolean>(() => isCarouselManual(carouselId));
  const [isDocumentHidden, setIsDocumentHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );

  const directionRef = useRef<1 | -1>(1);
  const virtualPosRef = useRef<number>(0);
  const pauseUntilRef = useRef<number>(0);
  const isManualRef = useRef<boolean>(isManual);

  useEffect(() => {
    isManualRef.current = isManual;
  }, [isManual]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const handleVisibility = () => setIsDocumentHidden(document.hidden);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const switchToManual = useCallback(() => {
    if (isManualRef.current) {
      return;
    }
    isManualRef.current = true;
    setIsManual(true);
    persistManualCarouselId(carouselId);
  }, [carouselId]);

  const isAutoActive =
    !isManual &&
    !prefersReducedMotion &&
    hasOverflow &&
    !isTemporarilyPaused &&
    !isDocumentHidden;

  useEffect(() => {
    if (!isAutoActive) {
      return;
    }

    const el = scrollerRef.current;
    if (!el) {
      return;
    }

    virtualPosRef.current = el.scrollLeft;
    let rafId = 0;
    let lastTs: number | null = null;

    const step = (ts: number) => {
      if (isManualRef.current) {
        return;
      }
      const node = scrollerRef.current;
      if (!node) {
        return;
      }

      if (lastTs === null) {
        lastTs = ts;
        rafId = window.requestAnimationFrame(step);
        return;
      }

      const dtMs = Math.min(MAX_FRAME_DELTA_MS, Math.max(0, ts - lastTs));
      lastTs = ts;

      const maxScroll = Math.max(0, node.scrollWidth - node.clientWidth);
      if (maxScroll <= 1) {
        rafId = window.requestAnimationFrame(step);
        return;
      }

      if (pauseUntilRef.current > ts) {
        rafId = window.requestAnimationFrame(step);
        return;
      }

      // Acumulador en coma flotante para evitar redondeo a 0 px en velocidades lentas.
      let nextPos =
        virtualPosRef.current +
        directionRef.current * (AUTO_SCROLL_SPEED_PX_PER_SEC * (dtMs / 1000));

      if (nextPos >= maxScroll) {
        nextPos = maxScroll;
        directionRef.current = -1;
        pauseUntilRef.current = ts + END_PAUSE_MS;
      } else if (nextPos <= 0) {
        nextPos = 0;
        directionRef.current = 1;
        pauseUntilRef.current = ts + END_PAUSE_MS;
      }

      virtualPosRef.current = nextPos;
      node.scrollLeft = nextPos;
      onScrollTick?.();

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isAutoActive, scrollerRef, onScrollTick]);

  return {
    isManual,
    isAutoActive,
    prefersReducedMotion,
    switchToManual,
  };
}
