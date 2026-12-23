import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  computeAdjacentCenteredScrollLeft,
  computeCarouselEdgePadding,
  computeScrollLeftToCenterItem,
  computeScrollLeftToRevealItem,
  getNextViewerIndex,
  resolveLastViewedPhotoIndex,
} from './albumLogic';
import {
  VIEWER_CLICK_OPEN_GUARD_MS,
  VIEWER_CLICK_SWIPE_GUARD_MS,
  VIEWER_GHOST_CLICK_GUARD_MS,
  VIEWER_TAP_MAX_DURATION_MS,
  VIEWER_TAP_SLOP_PX,
  getViewerAssetKey,
  isMatchingGhostClick,
  preloadAndDecodeImage,
  resolveNextPointerStart,
  resolveViewerDisplaySrc,
  resolveViewerPointerAction,
  shouldAllowViewerClickClose,
  shouldRenderTurningPage,
} from './viewerGestures';

describe('viewerGestures', () => {
  it('replaces a stranded primary pointer so interrupted gestures never lock subsequent taps', () => {
    const stranded = resolveNextPointerStart(null, {
      pointerId: 1,
      clientX: 180,
      clientY: 400,
      isPrimary: true,
      pointerType: 'touch',
      now: 1000,
    });
    assert.ok(stranded);
    assert.equal(stranded.pointerId, 1);

    // Secondary finger (e.g. pinch attempt) is ignored and leaves primary gesture intact
    const withSecondFinger = resolveNextPointerStart(stranded, {
      pointerId: 2,
      clientX: 240,
      clientY: 420,
      isPrimary: false,
      pointerType: 'touch',
      now: 1050,
    });
    assert.equal(withSecondFinger, stranded);

    // Non-left mouse click is ignored
    const withRightClick = resolveNextPointerStart(stranded, {
      pointerId: 3,
      clientX: 180,
      clientY: 400,
      isPrimary: true,
      pointerType: 'mouse',
      button: 2,
      now: 1060,
    });
    assert.equal(withRightClick, stranded);

    // New primary tap after an interrupted gesture recovers immediately
    const recovered = resolveNextPointerStart(stranded, {
      pointerId: 4,
      clientX: 195,
      clientY: 410,
      isPrimary: true,
      pointerType: 'touch',
      now: 1500,
    });
    assert.ok(recovered);
    assert.equal(recovered.pointerId, 4);

    // Mismatched pointerId from old interrupted gesture does not match or close
    const mismatched = resolveViewerPointerAction(
      recovered,
      { pointerId: 1, clientX: 195, clientY: 410, now: 1580 },
      { isVideo: false, hasMultiple: true },
    );
    assert.deepEqual(mismatched, { action: 'none', matched: false });

    // Valid release on new gesture closes reliably
    const tapAfterRecover = resolveViewerPointerAction(
      recovered,
      { pointerId: 4, clientX: 198, clientY: 412, now: 1620 },
      { isVideo: false, hasMultiple: true },
    );
    assert.deepEqual(tapAfterRecover, { action: 'close', matched: true });
  });

  it('closes reliably on normal mobile taps without dead zones while toggling video on tap', () => {
    assert.equal(VIEWER_TAP_SLOP_PX >= 14, true);
    assert.equal(VIEWER_TAP_MAX_DURATION_MS >= 450, true);

    const start = { pointerId: 10, startX: 200, startY: 420, startTime: 2000 };

    // Slight thumb drift (14px) and modest duration (440ms) previously hit the dead zone
    const driftedMobileTap = resolveViewerPointerAction(
      start,
      { pointerId: 10, clientX: 214, clientY: 420, now: 2440 },
      { isVideo: false, hasMultiple: true },
    );
    assert.deepEqual(driftedMobileTap, { action: 'close', matched: true });

    // Video tap toggles playback instead of closing
    const videoTap = resolveViewerPointerAction(
      start,
      { pointerId: 10, clientX: 202, clientY: 422, now: 2120 },
      { isVideo: true, hasMultiple: true },
    );
    assert.deepEqual(videoTap, { action: 'toggle-video', matched: true });

    // Deliberate long press is ignored
    const longHold = resolveViewerPointerAction(
      start,
      { pointerId: 10, clientX: 202, clientY: 422, now: 2800 },
      { isVideo: false, hasMultiple: true },
    );
    assert.deepEqual(longHold, { action: 'none', matched: true });
  });

  it('supports downward-swipe closing and preserves horizontal next/prev swipe thresholds', () => {
    const start = { pointerId: 20, startX: 200, startY: 400, startTime: 3000 };

    // Fast downward swipe closes photo or video
    assert.deepEqual(
      resolveViewerPointerAction(
        start,
        { pointerId: 20, clientX: 204, clientY: 465, now: 3180 },
        { isVideo: false, hasMultiple: true },
      ),
      { action: 'close', matched: true },
    );
    assert.deepEqual(
      resolveViewerPointerAction(
        start,
        { pointerId: 20, clientX: 200, clientY: 510, now: 3420 },
        { isVideo: true, hasMultiple: true },
      ),
      { action: 'close', matched: true },
    );

    // Fast horizontal swipes trigger next/prev
    assert.deepEqual(
      resolveViewerPointerAction(
        start,
        { pointerId: 20, clientX: 160, clientY: 402, now: 3180 },
        { isVideo: false, hasMultiple: true },
      ),
      { action: 'next', matched: true },
    );
    assert.deepEqual(
      resolveViewerPointerAction(
        start,
        { pointerId: 20, clientX: 245, clientY: 398, now: 3180 },
        { isVideo: false, hasMultiple: true },
      ),
      { action: 'prev', matched: true },
    );

    // Single-photo album ignores horizontal navigation
    assert.deepEqual(
      resolveViewerPointerAction(
        start,
        { pointerId: 20, clientX: 120, clientY: 400, now: 3180 },
        { isVideo: false, hasMultiple: false },
      ),
      { action: 'none', matched: true },
    );
  });

  it('removes the X close button, keeps window gesture cleanup, and covers mediaFailed prev transitions', () => {
    const viewerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoViewer.tsx'),
      'utf8',
    );

    // Visible X button and associated handlers removed
    assert.equal(viewerSrc.includes('viewer-close-btn'), false);
    assert.equal(viewerSrc.includes('Cerrar visor'), false);
    assert.equal(viewerSrc.includes(', X }'), false);
    assert.equal(viewerSrc.includes('<X '), false);

    // Window capture listeners + recovery hooks
    assert.match(viewerSrc, /window\.addEventListener\('pointerup', onWindowPointerUp, true\)/);
    assert.match(viewerSrc, /window\.addEventListener\('pointercancel', onWindowPointerCancel, true\)/);
    assert.match(viewerSrc, /window\.removeEventListener\('pointerup', onWindowPointerUp, true\)/);
    assert.match(viewerSrc, /window\.removeEventListener\('pointercancel', onWindowPointerCancel, true\)/);
    assert.match(viewerSrc, /clearActiveGesture/);

    // Video controls stay guarded from viewer swipe/tap handling
    assert.match(viewerSrc, /closest\('\[data-testid="viewer-video-controls"\]'\)/);

    // Escape closing preserved
    assert.match(viewerSrc, /event\.key === 'Escape'/);

    // mediaFailed sits inside the single opaque active stage with zero stale turning timers
    const activeBlockStart = viewerSrc.indexOf('data-testid="viewer-active-layer"');
    const mediaFailedIdx = viewerSrc.indexOf('{!mediaFailed ? (', activeBlockStart);
    assert.ok(activeBlockStart > 0 && mediaFailedIdx > activeBlockStart);
    assert.equal(viewerSrc.includes('PAGE_TURN_SAFETY_MS'), false);
    assert.equal(viewerSrc.includes('viewer-underlay-prev'), false);
    assert.equal(viewerSrc.includes('viewer-overlay-next'), false);
  });

  it('preserves prev/next wrapping and last-viewed-photo restoration math', () => {
    assert.equal(getNextViewerIndex(0, 4, 'prev'), 3);
    assert.equal(getNextViewerIndex(3, 4, 'next'), 0);

    const photos = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    assert.equal(resolveLastViewedPhotoIndex(photos, 'c', 0), 2);
    assert.equal(resolveLastViewedPhotoIndex(photos, 'missing', 1), 1);

    // Reveals photo scrolled off to the right cleanly
    assert.equal(computeScrollLeftToRevealItem(0, 390, 2000, 620, 320, 20), 570);
  });

  it('navigates backwards cleanly across mixed portrait and landscape photo sequences and isolates prev 3D layer', () => {
    const mixed = [
      { id: 'p-1', width: 896, height: 1200 },
      { id: 'l-1', width: 1600, height: 900 },
      { id: 'p-2', width: 896, height: 1200 },
      { id: 'l-2', width: 1920, height: 1080 },
    ];

    // Step forward through all mixed orientations, then step backward past wrap boundary
    let idx = 0;
    for (const expected of [1, 2, 3, 0]) {
      idx = getNextViewerIndex(idx, mixed.length, 'next');
      assert.equal(idx, expected);
    }
    for (const expected of [3, 2, 1, 0, 3]) {
      idx = getNextViewerIndex(idx, mixed.length, 'prev');
      assert.equal(idx, expected);
    }

    // Even if stored photoIndex is stale, resolving by lastViewedPhotoId prevents sticking on the same photo
    const staleIndex = 2;
    const resolvedCurrent = resolveLastViewedPhotoIndex(mixed, 'l-2', staleIndex);
    assert.equal(resolvedCurrent, 3);
    assert.equal(mixed[getNextViewerIndex(resolvedCurrent, mixed.length, 'prev')].id, 'p-2');

    // Single opaque active image layer eliminates double-exposure, ghosting, and stacked
    // layers under rapid repeated swipes (strictly zero opacity animations on photo slides).
    const viewerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoViewer.tsx'),
      'utf8',
    );
    const frameSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoFrame.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');

    assert.equal(viewerSrc.includes('viewer-page-underlay'), false);
    assert.equal(viewerSrc.includes('viewer-shadow-sweep'), false);
    assert.equal(viewerSrc.includes('viewer-shadow-cast'), false);
    assert.equal(viewerSrc.includes('turningPage'), false);
    assert.equal(viewerSrc.includes('animate-viewer-slide-next'), false);
    assert.equal(viewerSrc.includes('animate-viewer-slide-prev'), false);
    assert.equal(viewerSrc.includes('animate-viewer-backdrop'), false);
    assert.equal(viewerSrc.includes(':${turnToken}'), false);
    assert.equal(viewerSrc.includes('turnToken >'), false);
    assert.match(viewerSrc, /viewer-layer-isolated/);
    assert.match(viewerSrc, /data-photo-index=\{currentIndex\}/);
    assert.match(viewerSrc, /data-transition="none"/);
    assert.match(viewerSrc, /key=\{photoAssetKey\}/);
    assert.match(viewerSrc, /decoding="sync"/);
    assert.equal((viewerSrc.match(/<img\b/g) ?? []).length, 1);

    // Zero photo-slide keyframes or animation classes remain in index.css
    // while shared animate-viewer-backdrop stays intact for unrelated sheets.
    assert.equal(cssSrc.includes('viewer-slide-in-next'), false);
    assert.equal(cssSrc.includes('viewer-slide-in-prev'), false);
    assert.equal(cssSrc.includes('.animate-viewer-slide-next'), false);
    assert.equal(cssSrc.includes('.animate-viewer-slide-prev'), false);
    assert.match(cssSrc, /\.animate-viewer-backdrop/);

    assert.match(cssSrc, /\.viewer-layer-isolated[\s\S]*isolation:\s*isolate;/);
    assert.equal(cssSrc.includes('translate3d(0, 0, -2px)'), false);
    assert.equal(cssSrc.includes('translate3d(0, 0, 2px)'), false);
    assert.match(frameSrc, /key=\{assetKey\}/);
    assert.match(frameSrc, /failedKey === failureSignature/);
    assert.match(
      appSrc,
      /handleNavigateViewer[\s\S]*resolveLastViewedPhotoIndex\(\s*activeViewerPhotos,\s*prev\.lastViewedPhotoId,\s*prev\.photoIndex/,
    );

    // Rapid repeated swipe sequence always lands on the exact latest photo with no wrap drift
    // 0 -> 1 -> 2 -> 3 -> 2 -> 3 -> 0 -> 3 -> 2 (net +5 - 3 = +2 mod 4 = 2 -> p-2)
    let rapidIdx = 0;
    for (const dir of ['next', 'next', 'next', 'prev', 'next', 'next', 'prev', 'prev'] as const) {
      rapidIdx = getNextViewerIndex(rapidIdx, mixed.length, dir);
    }
    assert.equal(mixed[rapidIdx].id, 'p-2');
  });

  it('decodes full-resolution photo URLs silently offscreen before promotion', async () => {
    assert.equal(await preloadAndDecodeImage(''), false);

    const decodedOk = await preloadAndDecodeImage('blob:full-ok', () => ({
      src: '',
      onload: null,
      onerror: null,
      decode: () => Promise.resolve(),
    }));
    assert.equal(decodedOk, true);

    const decodeRejected = await preloadAndDecodeImage('blob:full-corrupt', () => ({
      src: '',
      onload: null,
      onerror: null,
      decode: () => Promise.reject(new Error('decode failed')),
    }));
    assert.equal(decodeRejected, false);

    const onloadFallback = await preloadAndDecodeImage('blob:full-legacy', () => {
      const img = {
        src: '',
        onload: null as HTMLImageElement['onload'],
        onerror: null as HTMLImageElement['onerror'],
      };
      queueMicrotask(() => {
        if (img.onload) {
          (img.onload as (ev: Event) => unknown)({} as Event);
        }
      });
      return img;
    });
    assert.equal(onloadFallback, true);
  });

  it('keys resolved URLs by asset identity and blocks duplicate turning layers', () => {
    const oldAsset = {
      id: 'photo-1',
      storageKey: 'local-old',
      src: 'blob:old',
      thumbnailUrl: 'blob:old-thumb',
      mediaType: 'image' as const,
    };
    const replacedSameId = {
      id: 'photo-1',
      storageKey: 'local-new',
      src: 'blob:new',
      thumbnailUrl: 'blob:new-thumb',
      mediaType: 'image' as const,
    };
    const otherPhoto = {
      id: 'photo-2',
      storageKey: 'local-2',
      src: 'blob:2',
      thumbnailUrl: 'blob:2-thumb',
      mediaType: 'image' as const,
    };

    const oldKey = getViewerAssetKey(oldAsset);
    const newKey = getViewerAssetKey(replacedSameId);
    assert.notEqual(oldKey, newKey);

    const cache = { [oldKey]: 'blob:cached-old-revoked' };
    assert.equal(resolveViewerDisplaySrc(replacedSameId, cache), 'blob:new');
    assert.equal(resolveViewerDisplaySrc(oldAsset, cache), 'blob:cached-old-revoked');

    // Never show an outgoing turning page whose photoId or assetKey matches the active photo
    assert.equal(
      shouldRenderTurningPage({ photoId: oldAsset.id, assetKey: oldKey, src: 'blob:old' }, oldAsset),
      false,
    );
    assert.equal(
      shouldRenderTurningPage(
        { photoId: oldAsset.id, assetKey: oldKey, src: 'blob:old' },
        replacedSameId,
      ),
      false,
    );
    assert.equal(
      shouldRenderTurningPage({ photoId: oldAsset.id, assetKey: oldKey, src: 'blob:old' }, otherPhoto),
      true,
    );
  });

  it('suppresses synthesized post-close ghost clicks and safely guards click-to-close fallback', () => {
    const origin = { clientX: 180, clientY: 520, closedAt: 1000 };

    // Immediate synthesized compatibility click on same spot is absorbed
    assert.equal(
      isMatchingGhostClick(origin, { clientX: 182, clientY: 518, now: 1020 }),
      true,
    );
    // Synthetic click reporting (0, 0) within window is also absorbed
    assert.equal(
      isMatchingGhostClick(origin, { clientX: 0, clientY: 0, now: 1060 }),
      true,
    );
    // Distant intentional click is NOT absorbed
    assert.equal(
      isMatchingGhostClick(origin, { clientX: 320, clientY: 220, now: 1080 }),
      false,
    );
    // Intentional tap on same spot after guard window is NOT absorbed
    assert.equal(
      isMatchingGhostClick(origin, {
        clientX: 180,
        clientY: 520,
        now: 1000 + VIEWER_GHOST_CLICK_GUARD_MS + 10,
      }),
      false,
    );

    // Click fallback blocks opening-event leak, recent swipe tail, video, and video controls
    assert.equal(
      shouldAllowViewerClickClose({
        isVideo: false,
        isVideoControlsTarget: false,
        openedAt: 2000,
        lastSwipeHandledAt: 0,
        now: 2050,
      }),
      false,
    );
    assert.equal(
      shouldAllowViewerClickClose({
        isVideo: false,
        isVideoControlsTarget: false,
        openedAt: 2000,
        lastSwipeHandledAt: 2400,
        now: 2400 + VIEWER_CLICK_SWIPE_GUARD_MS - 20,
      }),
      false,
    );
    assert.equal(
      shouldAllowViewerClickClose({
        isVideo: true,
        isVideoControlsTarget: false,
        openedAt: 2000,
        lastSwipeHandledAt: 0,
        now: 2500,
      }),
      false,
    );
    assert.equal(
      shouldAllowViewerClickClose({
        isVideo: false,
        isVideoControlsTarget: true,
        openedAt: 2000,
        lastSwipeHandledAt: 0,
        now: 2500,
      }),
      false,
    );
    // Normal stationary image tap after opening guard succeeds even if pointercancel fired
    assert.equal(
      shouldAllowViewerClickClose({
        isVideo: false,
        isVideoControlsTarget: false,
        openedAt: 2000,
        lastSwipeHandledAt: 0,
        now: 2000 + VIEWER_CLICK_OPEN_GUARD_MS + 40,
      }),
      true,
    );

    const viewerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoViewer.tsx'),
      'utf8',
    );
    assert.match(viewerSrc, /suppressFollowingGhostClick/);
    assert.match(viewerSrc, /onClick=\{handleStageClick\}/);
    assert.match(viewerSrc, /touch-none object-contain/);
  });

  it('centers selected carousel item on close and separates video back button and controls from video content', () => {
    // Centers middle card exactly: 700 + 320/2 - 390/2 = 665
    assert.equal(computeScrollLeftToCenterItem(0, 390, 2000, 700, 320), 665);
    // Clamps cleanly at start and end edges
    assert.equal(computeScrollLeftToCenterItem(100, 390, 2000, 20, 320), 0);
    assert.equal(computeScrollLeftToCenterItem(500, 390, 1200, 950, 320), 810);
    // Wide landscape card centers its midpoint inside a 390px viewport
    assert.equal(computeScrollLeftToCenterItem(0, 390, 2400, 600, 700), 755);
    // No overflow returns 0
    assert.equal(computeScrollLeftToCenterItem(0, 390, 360, 20, 320), 0);
    // Tiny delta within 2px deadband keeps current scroll to avoid jitter
    assert.equal(computeScrollLeftToCenterItem(664, 390, 2000, 700, 320), 664);

    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const viewerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoViewer.tsx'),
      'utf8',
    );
    assert.match(appSrc, /computeScrollLeftToCenterItem\(/);
    assert.match(appSrc, /applyInstantHorizontalScroll\(/);
    assert.equal(appSrc.includes("scroller.scrollTo({\n            left: targetScrollLeft,\n            behavior: reduced ? 'instant' : 'smooth'"), false);

    // Video branch renders top back bar + flex-1 video frame + non-fixed bottom controls dock
    const videoStart = viewerSrc.indexOf('{isCurrentVideo ? (');
    const photoStart = viewerSrc.indexOf('data-testid="viewer-active-layer"');
    assert.ok(videoStart > 0 && photoStart > videoStart);

    const videoBranch = viewerSrc.slice(videoStart, photoStart);
    const photoBranch = viewerSrc.slice(photoStart);

    assert.match(videoBranch, /flex h-full w-full touch-none flex-col/);
    assert.match(videoBranch, /data-testid="viewer-video-topbar"/);
    assert.match(videoBranch, /data-testid="video-viewer-back-btn"/);
    assert.match(videoBranch, /data-testid="viewer-video-frame"/);
    assert.match(videoBranch, /data-testid="viewer-video-controls"/);
    assert.equal(videoBranch.includes('fixed inset-x-4 bottom-5'), false);

    // Photo branch never contains the video back button
    assert.equal(photoBranch.includes('video-viewer-back-btn'), false);
    assert.equal(photoBranch.includes('viewer-video-topbar'), false);
    assert.match(viewerSrc, /closest\('\[data-testid="viewer-video-topbar"\]'\)/);
  });

  it('computes dynamic edge padding and mixed-ratio adjacent center stepping for snap carousels', () => {
    // 390px viewport with 320px portrait first and last cards centers both at 35px edge padding
    assert.deepEqual(computeCarouselEdgePadding(390, 320, 320, 20), { start: 35, end: 35 });
    // Wide landscape edge card keeps minimum edge padding rather than negative space
    assert.deepEqual(computeCarouselEdgePadding(390, 744, 426, 20), { start: 20, end: 20 });
    // Zero/unmeasured viewport falls back safely to min padding
    assert.deepEqual(computeCarouselEdgePadding(0, 320, 320, 20), { start: 20, end: 20 });
    // Different first/last widths compute independent symmetric offsets
    assert.deepEqual(computeCarouselEdgePadding(1000, 320, 464, 32), { start: 340, end: 268 });

    // Mixed portrait (320), landscape (744), square (426), portrait (320) items with 16px gaps
    const mixedItems = [
      { left: 35, width: 320 },   // center 195
      { left: 371, width: 744 },  // center 743
      { left: 1131, width: 426 }, // center 1344
      { left: 1573, width: 320 }, // center 1733
    ];
    const vp = 390;
    const totalW = 1928; // maxScroll = 1538

    // Step forward from portrait #0 (center 195) to landscape #1 (center 743 -> scrollLeft 548)
    assert.equal(computeAdjacentCenteredScrollLeft(0, vp, totalW, mixedItems, 'next'), 548);
    // Step forward from landscape #1 to square #2 (center 1344 -> scrollLeft 1149)
    assert.equal(computeAdjacentCenteredScrollLeft(548, vp, totalW, mixedItems, 'next'), 1149);
    // Step forward from square #2 to last portrait #3 (center 1733 -> clamped 1538)
    assert.equal(computeAdjacentCenteredScrollLeft(1149, vp, totalW, mixedItems, 'next'), 1538);
    // Step forward past end clamps cleanly at maxScroll
    assert.equal(computeAdjacentCenteredScrollLeft(1538, vp, totalW, mixedItems, 'next'), 1538);
    // Step backward from square #2 to landscape #1 (scrollLeft 548)
    assert.equal(computeAdjacentCenteredScrollLeft(1149, vp, totalW, mixedItems, 'prev'), 548);
    // Step backward from landscape #1 to portrait #0 (scrollLeft 0)
    assert.equal(computeAdjacentCenteredScrollLeft(548, vp, totalW, mixedItems, 'prev'), 0);
    // Empty item list is a safe no-op
    assert.equal(computeAdjacentCenteredScrollLeft(120, vp, totalW, [], 'next'), 120);

    const albumSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AlbumCarousel.tsx'),
      'utf8',
    );
    const favSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/FavoritesView.tsx'),
      'utf8',
    );
    const quoteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/QuotationSlot.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

    assert.match(albumSrc, /snap-x snap-mandatory/);
    assert.match(albumSrc, /snap-center/);
    assert.match(albumSrc, /computeCarouselEdgePadding/);
    assert.match(albumSrc, /computeAdjacentCenteredScrollLeft/);
    assert.match(albumSrc, /data-carousel-item="true"/);

    assert.match(favSrc, /snap-x snap-mandatory/);
    assert.match(favSrc, /snap-center/);
    assert.match(favSrc, /computeCarouselEdgePadding/);
    assert.match(favSrc, /computeAdjacentCenteredScrollLeft/);

    assert.match(quoteSrc, /snap-center/);
    assert.match(quoteSrc, /data-carousel-item="true"/);

    assert.match(appSrc, /closest<HTMLElement>\('\[data-carousel-item="true"\]'\)/);
  });

  it('locks scroll position cleanly without re-locking during viewer navigation and precaches ambient WAV tracks', () => {
    const viewerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhotoViewer.tsx'),
      'utf8',
    );
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    const viteSrc = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');

    // Scroll lock is isolated to [isOpen] and pins body at -savedScrollY with instant restore
    assert.match(viewerSrc, /const savedScrollY = window\.scrollY;/);
    assert.match(viewerSrc, /bodyEl\.style\.position = 'fixed';/);
    assert.match(viewerSrc, /bodyEl\.style\.top = `-\$\{savedScrollY\}px`;/);
    assert.match(viewerSrc, /useLayoutEffect\(\(\) => \{/);
    assert.match(viewerSrc, /applyInstantVerticalScroll\(savedScrollY\);/);
    // Ensure the scroll-lock effect closes with [isOpen] only (never re-runs on isCurrentVideo)
    const lockIdx = viewerSrc.indexOf('const savedScrollY = window.scrollY;');
    const lockSlice = viewerSrc.slice(lockIdx, lockIdx + 1600);
    assert.match(lockSlice, /\}, \[isOpen\]\);/);

    // App cancels pending restoration frames on open/unmount/user interrupt
    assert.match(appSrc, /const cancelPendingRestore = useCallback/);
    assert.match(appSrc, /window\.addEventListener\('touchstart', onUserInterrupt/);
    assert.match(appSrc, /window\.addEventListener\('wheel', onUserInterrupt/);
    assert.match(appSrc, /Math\.abs\(window\.scrollY - restore\.windowScrollY\) > 1/);

    // Carousels opt out of browser scroll anchoring
    assert.match(cssSrc, /\.carousel-momentum\s*\{[\s\S]*overflow-anchor:\s*none;/);

    // Workbox precache includes local WAV ambient tracks
    assert.match(viteSrc, /globPatterns:\s*\['\*\*\/\*\.\{[^']*wav[^']*\}'\]/);
  });
});
