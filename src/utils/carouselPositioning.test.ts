import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  applyInstantHorizontalScroll,
  computeScrollTopToCenterRect,
  isAlignmentSettled,
  runPreOpenAlignment,
} from './carouselPositioning.ts';

function createMockDomEnv(initialScrollY: number) {
  const scrollCalls: Array<{ top?: number; left?: number; behavior?: string }> = [];
  const rafQueue: FrameRequestCallback[] = [];
  let nextRafId = 1;
  let nowMs = 0;

  const win = {
    scrollY: initialScrollY,
    innerHeight: 844,
    scrollTo: (opts: ScrollToOptions) => {
      scrollCalls.push({ top: opts.top, behavior: opts.behavior });
      if (typeof opts.top === 'number' && opts.behavior === 'instant') {
        win.scrollY = opts.top;
      }
    },
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextRafId++;
    },
    cancelAnimationFrame: () => {
      rafQueue.length = 0;
    },
  };

  const doc = {
    documentElement: {
      style: { scrollBehavior: '' },
    },
  };

  const perf = {
    now: () => nowMs,
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevPerf = (globalThis as { performance?: unknown }).performance;

  (globalThis as { window?: unknown }).window = win;
  (globalThis as { document?: unknown }).document = doc;
  (globalThis as { performance?: unknown }).performance = perf;

  const flushFrame = (advanceMs: number = 16) => {
    nowMs += advanceMs;
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const cb of batch) {
      cb(nowMs);
    }
  };

  const restore = () => {
    (globalThis as { window?: unknown }).window = prevWindow;
    (globalThis as { document?: unknown }).document = prevDocument;
    (globalThis as { performance?: unknown }).performance = prevPerf;
  };

  return { win, doc, scrollCalls, flushFrame, restore };
}

describe('carouselPositioning (Prompt 12 failure reproductions)', () => {
  it('centers a cut-off media frame vertically in the live visible viewport before opening', () => {
    // Reproduces the exact recorded bug: frame cut off above viewport (-220..206 on 844px screen)
    const targetFromTopCutoff = computeScrollTopToCenterRect(
      567, // currentScrollY
      -220, // frame top (cut off!)
      426, // frame height only (caption excluded)
      0, // visualViewport.offsetTop
      844, // visualViewport.height
      3200, // document scrollHeight
      844, // innerHeight
      0,
      0,
    );
    // frame center = -7, desired center = 422 -> delta = -429 -> target = 138
    assert.equal(targetFromTopCutoff, 138);

    // Frame cut off below the viewport (620..1046 on 844px screen with 59px safe bottom bar)
    const targetFromBottomCutoff = computeScrollTopToCenterRect(
      200,
      620,
      426,
      0,
      844,
      3200,
      844,
      44,
      34,
    );
    // usable top = 44, usable height = 766, usableCenter = 427, itemCenter = 833 -> delta = +406 -> 606
    assert.equal(targetFromBottomCutoff, 606);

    // Clamps cleanly at top and bottom document boundaries
    assert.equal(computeScrollTopToCenterRect(40, -100, 426, 0, 844, 3200, 844), 0);
    assert.equal(computeScrollTopToCenterRect(2200, 700, 426, 0, 844, 3200, 844), 2356);

    // Already centered within 2px tolerance keeps exact current scroll
    assert.equal(computeScrollTopToCenterRect(500, 209, 426, 0, 844, 3200, 844), 500);
    assert.equal(isAlignmentSettled(500, 501, 1219, 1220), true);
    assert.equal(isAlignmentSettled(567, 138, 0, 1219), false);
  });

  it('waits for pre-open glide to stabilize before opening and cancels cleanly on interrupt', () => {
    const env = createMockDomEnv(567);
    try {
      const scrollerScrollCalls: Array<{ left?: number; behavior?: string }> = [];
      const mockScroller = {
        scrollLeft: 0,
        scrollWidth: 3600,
        clientWidth: 390,
        style: { scrollSnapType: '', scrollBehavior: '' },
        scrollTo: (opts: ScrollToOptions) => {
          scrollerScrollCalls.push({ left: opts.left, behavior: opts.behavior });
        },
      } as unknown as HTMLElement;

      let openedWith: { windowScrollY: number; scrollLeft: number } | null = null;
      runPreOpenAlignment({
        targetScrollY: 138,
        scroller: mockScroller,
        targetScrollLeft: 1219,
        reducedMotion: false,
        onComplete: (finalState) => {
          openedWith = finalState;
        },
      });

      // Viewer must NOT open immediately while still cut off!
      assert.equal(openedWith, null);
      assert.deepEqual(env.scrollCalls[0], { top: 138, behavior: 'smooth' });
      assert.deepEqual(scrollerScrollCalls[0], { left: 1219, behavior: 'smooth' });

      // Mid-glide frame: still moving, viewer must remain closed
      env.win.scrollY = 300;
      (mockScroller as { scrollLeft: number }).scrollLeft = 600;
      env.flushFrame(16);
      assert.equal(openedWith, null);

      // Reaches target on arrival frame, then must hold steady for 2 consecutive frames
      env.win.scrollY = 138;
      (mockScroller as { scrollLeft: number }).scrollLeft = 1219;
      env.flushFrame(16); // arrival frame (delta from previous frame > 0.5)
      assert.equal(openedWith, null);
      env.flushFrame(16); // steady frame 1
      assert.equal(openedWith, null);
      env.flushFrame(16); // steady frame 2 -> opens!
      assert.deepEqual(openedWith, { windowScrollY: 138, scrollLeft: 1219 });

      // Interrupt mid-glide: viewer must NEVER open
      env.win.scrollY = 567;
      let cancelledOpened = false;
      const cancel = runPreOpenAlignment({
        targetScrollY: 138,
        scroller: mockScroller,
        targetScrollLeft: 1219,
        reducedMotion: false,
        onComplete: () => {
          cancelledOpened = true;
        },
      });
      cancel();
      env.flushFrame(700);
      assert.equal(cancelledOpened, false);
    } finally {
      env.restore();
    }
  });

  it('restores exact horizontal carousel position immediately with zero smooth travel or reset-to-zero', () => {
    // Reproduces the exact recorded bug: navigating item 0 -> item 5 and closing
    // must jump directly to 2372 without touching 0 or calling behavior: 'smooth'.
    const writes: number[] = [];
    const scrollToCalls: Array<{ left?: number; behavior?: string }> = [];
    let currentLeft = 0;

    const mockScroller = {
      get scrollLeft() {
        return currentLeft;
      },
      set scrollLeft(v: number) {
        currentLeft = v;
        writes.push(v);
      },
      scrollWidth: 3695,
      clientWidth: 390,
      style: { scrollSnapType: 'x mandatory', scrollBehavior: 'smooth' },
      scrollTo: (opts: ScrollToOptions) => {
        scrollToCalls.push({ left: opts.left, behavior: opts.behavior });
        if (typeof opts.left === 'number') {
          currentLeft = opts.left;
        }
      },
    } as unknown as HTMLElement;

    const restoreStyles = applyInstantHorizontalScroll(mockScroller, 2372);

    // Temporarily disables snapping & smooth scroll during synchronous jump
    assert.equal(mockScroller.style.scrollSnapType, 'none');
    assert.equal(mockScroller.style.scrollBehavior, 'auto');
    assert.equal(currentLeft, 2372);
    assert.deepEqual(writes, [2372]);
    assert.deepEqual(scrollToCalls, [{ left: 2372, behavior: 'instant' }]);
    assert.equal(
      writes.includes(0),
      false,
      'Restoration must never write scrollLeft = 0',
    );
    assert.equal(
      scrollToCalls.some((c) => c.behavior === 'smooth'),
      false,
      'Restoration must never animate smoothly across intermediate items',
    );

    // Cleanup restores original inline snap & behavior styles
    restoreStyles();
    assert.equal(mockScroller.style.scrollSnapType, 'x mandatory');
    assert.equal(mockScroller.style.scrollBehavior, 'smooth');
  });

  it('wires frame-only alignment marker and synchronous pre-paint close restoration', () => {
    const frameSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoFrame.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const viewerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoViewer.tsx'),
      'utf8',
    );

    assert.match(frameSrc, /data-photo-frame-box="true"/);
    assert.match(appSrc, /querySelector<HTMLElement>\('\[data-photo-frame-box="true"\]'\)/);
    assert.match(appSrc, /runPreOpenAlignment\(/);
    assert.match(appSrc, /useLayoutEffect\(\(\) => \{[\s\S]*pendingCloseRestoreRef\.current/);
    assert.match(appSrc, /applyInstantHorizontalScroll\(scroller,/);
    assert.match(viewerSrc, /useLayoutEffect\(\(\) => \{[\s\S]*applyInstantVerticalScroll\(savedScrollY\);/);
  });
});
