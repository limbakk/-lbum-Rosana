/**
 * Pure positioning helpers and safe, cancellable DOM alignment utilities for
 * mobile viewer pre-open centering and immediate post-close carousel restoration.
 */

export interface LiveViewportBounds {
  top: number;
  height: number;
  centerY: number;
}

export interface AlignmentTarget {
  targetScrollY: number;
  targetScrollLeft: number | null;
  needsVerticalScroll: boolean;
  needsHorizontalScroll: boolean;
}

export const ALIGNMENT_TOLERANCE_PX = 2;
export const ALIGNMENT_MAX_WAIT_MS = 650;

/**
 * Computes the clamped `window.scrollY` needed to vertically center an element
 * rect (such as a photo/video frame without its caption row) inside the live
 * visible viewport, accounting for mobile browser bars and safe-area insets.
 */
export function computeScrollTopToCenterRect(
  currentScrollY: number,
  rectTop: number,
  rectHeight: number,
  viewportTop: number,
  viewportHeight: number,
  documentScrollHeight: number,
  layoutInnerHeight: number,
  safeTopInset: number = 0,
  safeBottomInset: number = 0,
  tolerancePx: number = ALIGNMENT_TOLERANCE_PX,
): number {
  const safeCurrent = Number.isFinite(currentScrollY) ? Math.max(0, currentScrollY) : 0;
  if (viewportHeight <= 0 || layoutInnerHeight <= 0) {
    return Math.round(safeCurrent);
  }
  const usableTop = viewportTop + Math.max(0, safeTopInset);
  const usableHeight = Math.max(
    1,
    viewportHeight - Math.max(0, safeTopInset) - Math.max(0, safeBottomInset),
  );
  const usableCenterY = usableTop + usableHeight / 2;
  const itemCenterY = rectTop + Math.max(0, rectHeight) / 2;
  const deltaY = itemCenterY - usableCenterY;
  const maxScrollY = Math.max(0, documentScrollHeight - layoutInnerHeight);
  const clamped = Math.round(Math.min(maxScrollY, Math.max(0, safeCurrent + deltaY)));
  if (Math.abs(clamped - safeCurrent) <= tolerancePx) {
    return Math.round(safeCurrent);
  }
  return clamped;
}

/**
 * Determines whether the current vertical and horizontal positions already align
 * with their centered targets within the allowed tolerance.
 */
export function isAlignmentSettled(
  currentScrollY: number,
  targetScrollY: number,
  currentScrollLeft: number | null,
  targetScrollLeft: number | null,
  tolerancePx: number = ALIGNMENT_TOLERANCE_PX,
): boolean {
  const verticalOk = Math.abs(targetScrollY - currentScrollY) <= tolerancePx;
  const horizontalOk =
    targetScrollLeft === null ||
    currentScrollLeft === null ||
    Math.abs(targetScrollLeft - currentScrollLeft) <= tolerancePx;
  return verticalOk && horizontalOk;
}

/**
 * Reads the live visible viewport bounds using `window.visualViewport` when
 * available so expanding/collapsing mobile address bars are respected.
 */
export function getLiveViewportBounds(): LiveViewportBounds {
  if (typeof window === 'undefined') {
    return { top: 0, height: 0, centerY: 0 };
  }
  const vv = window.visualViewport;
  const top = vv && Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0;
  const height =
    vv && Number.isFinite(vv.height) && vv.height > 0 ? vv.height : window.innerHeight;
  return { top, height, centerY: top + height / 2 };
}

/**
 * Reads computed safe-area inset values exposed via `:root` custom properties
 * when available, defaulting safely to 0 on desktop/headless environments.
 */
export function getSafeAreaInsets(): { top: number; bottom: number } {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return { top: 0, bottom: 0 };
  }
  const styles = getComputedStyle(document.documentElement);
  const parsePx = (prop: string): number => {
    const raw = styles.getPropertyValue(prop).trim();
    const num = Number.parseFloat(raw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  };
  return {
    top: parsePx('--safe-area-top'),
    bottom: parsePx('--safe-area-bottom'),
  };
}

/**
 * Immediately jumps the window vertically without triggering global smooth scrolling.
 */
export function applyInstantVerticalScroll(targetScrollY: number): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  const htmlEl = document.documentElement;
  const prevBehavior = htmlEl.style.scrollBehavior;
  htmlEl.style.scrollBehavior = 'auto';
  window.scrollTo({ top: targetScrollY, behavior: 'instant' });
  htmlEl.style.scrollBehavior = prevBehavior;
}

/**
 * Immediately sets a horizontal carousel's `scrollLeft` while temporarily
 * disabling `scroll-snap-type` and `scroll-behavior` so mobile WebKit/Blink
 * never hijacks restoration into a glide from the first carousel item.
 *
 * Returns a cleanup callback that restores inline styles (scheduled on the
 * next frame by the caller once paint has settled).
 */
export function applyInstantHorizontalScroll(
  scroller: HTMLElement,
  targetScrollLeft: number,
): () => void {
  const prevSnap = scroller.style.scrollSnapType;
  const prevBehavior = scroller.style.scrollBehavior;
  const clamped = Math.max(
    0,
    Math.min(
      Math.max(0, scroller.scrollWidth - scroller.clientWidth),
      Math.round(targetScrollLeft),
    ),
  );

  scroller.style.scrollSnapType = 'none';
  scroller.style.scrollBehavior = 'auto';
  scroller.scrollLeft = clamped;
  if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo({ left: clamped, behavior: 'instant' });
  }

  let restored = false;
  return () => {
    if (restored) {
      return;
    }
    restored = true;
    scroller.style.scrollSnapType = prevSnap;
    scroller.style.scrollBehavior = prevBehavior;
  };
}

export interface RunPreOpenAlignmentOptions {
  targetScrollY: number;
  scroller: HTMLElement | null;
  targetScrollLeft: number | null;
  reducedMotion: boolean;
  onComplete: (finalState: { windowScrollY: number; scrollLeft: number }) => void;
  maxWaitMs?: number;
}

/**
 * Smoothly glides the page vertically (and the carousel horizontally if provided)
 * until both positions settle and stay stable for 2 consecutive frames, then
 * fires `onComplete`. Respects reduced-motion and returns a cancel callback.
 */
export function runPreOpenAlignment({
  targetScrollY,
  scroller,
  targetScrollLeft,
  reducedMotion,
  onComplete,
  maxWaitMs = ALIGNMENT_MAX_WAIT_MS,
}: RunPreOpenAlignmentOptions): () => void {
  const currentY = window.scrollY;
  const currentLeft = scroller ? scroller.scrollLeft : null;
  const needsY = Math.abs(targetScrollY - currentY) > ALIGNMENT_TOLERANCE_PX;
  const needsX =
    scroller !== null &&
    targetScrollLeft !== null &&
    Math.abs(targetScrollLeft - (currentLeft ?? 0)) > ALIGNMENT_TOLERANCE_PX;

  if (!needsY && !needsX) {
    onComplete({
      windowScrollY: Math.round(currentY),
      scrollLeft: scroller ? Math.round(scroller.scrollLeft) : 0,
    });
    return () => {};
  }

  if (reducedMotion) {
    let restoreSnap: (() => void) | null = null;
    if (needsY) {
      applyInstantVerticalScroll(targetScrollY);
    }
    if (needsX && scroller && targetScrollLeft !== null) {
      restoreSnap = applyInstantHorizontalScroll(scroller, targetScrollLeft);
    }
    const rafId = window.requestAnimationFrame(() => {
      restoreSnap?.();
      onComplete({
        windowScrollY: Math.round(window.scrollY),
        scrollLeft: scroller ? Math.round(scroller.scrollLeft) : 0,
      });
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      restoreSnap?.();
    };
  }

  let cancelled = false;
  let rafId: number | null = null;
  let stableFrames = 0;
  let lastY = currentY;
  let lastLeft = currentLeft ?? 0;
  const startedAt = performance.now();

  if (needsY) {
    window.scrollTo({ top: targetScrollY, behavior: 'smooth' });
  }
  if (needsX && scroller && targetScrollLeft !== null) {
    scroller.scrollTo({ left: targetScrollLeft, behavior: 'smooth' });
  }

  const finish = () => {
    if (cancelled) {
      return;
    }
    cancelled = true;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    let restoreSnap: (() => void) | null = null;
    if (needsY && Math.abs(window.scrollY - targetScrollY) > ALIGNMENT_TOLERANCE_PX) {
      applyInstantVerticalScroll(targetScrollY);
    }
    if (
      needsX &&
      scroller &&
      targetScrollLeft !== null &&
      Math.abs(scroller.scrollLeft - targetScrollLeft) > ALIGNMENT_TOLERANCE_PX
    ) {
      restoreSnap = applyInstantHorizontalScroll(scroller, targetScrollLeft);
    }
    const finalY = Math.round(window.scrollY);
    const finalLeft = scroller ? Math.round(scroller.scrollLeft) : 0;
    restoreSnap?.();
    onComplete({
      windowScrollY: finalY,
      scrollLeft: finalLeft,
    });
  };

  const poll = () => {
    if (cancelled) {
      return;
    }
    const nowY = window.scrollY;
    const nowLeft = scroller ? scroller.scrollLeft : 0;
    const ySettled =
      !needsY ||
      (Math.abs(nowY - targetScrollY) <= ALIGNMENT_TOLERANCE_PX &&
        Math.abs(nowY - lastY) <= 0.5);
    const xSettled =
      !needsX ||
      targetScrollLeft === null ||
      (Math.abs(nowLeft - targetScrollLeft) <= ALIGNMENT_TOLERANCE_PX &&
        Math.abs(nowLeft - lastLeft) <= 0.5);

    if (ySettled && xSettled) {
      stableFrames += 1;
    } else {
      stableFrames = 0;
    }

    lastY = nowY;
    lastLeft = nowLeft;

    if (stableFrames >= 2 || performance.now() - startedAt >= maxWaitMs) {
      finish();
      return;
    }
    rafId = window.requestAnimationFrame(poll);
  };

  rafId = window.requestAnimationFrame(poll);

  return () => {
    cancelled = true;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}
