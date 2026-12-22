import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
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

    // mediaFailed sits inside the stable active stage with onAnimationEnd for prev recovery
    const activeBlockStart = viewerSrc.indexOf('data-testid="viewer-active-layer"');
    const mediaFailedIdx = viewerSrc.indexOf('{!mediaFailed ? (', activeBlockStart);
    const animEndIdx = viewerSrc.indexOf('onAnimationEnd={(e) => {', activeBlockStart);
    assert.ok(activeBlockStart > 0 && animEndIdx > activeBlockStart && mediaFailedIdx > animEndIdx);
    assert.match(viewerSrc, /PAGE_TURN_SAFETY_MS = 380/);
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

    // Outgoing prev underlay and incoming active layer use flattened isolated stacking contexts
    // (no translateZ Z-buffer race) and stable keys so ending a turn never remounts the image.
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

    assert.match(viewerSrc, /viewer-page-underlay/);
    assert.match(viewerSrc, /viewer-layer-isolated/);
    assert.match(viewerSrc, /data-photo-index=\{currentIndex\}/);
    assert.match(viewerSrc, /shouldRenderTurningPage\(turningPage, photo\)/);
    assert.equal(viewerSrc.includes('key={turningPage ? `active-'), false);
    assert.match(cssSrc, /\.viewer-page-underlay[\s\S]*isolation:\s*isolate;[\s\S]*transform:\s*none;/);
    assert.match(cssSrc, /\.viewer-layer-isolated[\s\S]*isolation:\s*isolate;/);
    assert.equal(cssSrc.includes('translate3d(0, 0, -2px)'), false);
    assert.equal(cssSrc.includes('translate3d(0, 0, 2px)'), false);
    assert.match(frameSrc, /key=\{assetKey\}/);
    assert.match(frameSrc, /failedKey === failureSignature/);
    assert.match(
      appSrc,
      /handleNavigateViewer[\s\S]*resolveLastViewedPhotoIndex\(\s*activeViewerPhotos,\s*prev\.lastViewedPhotoId,\s*prev\.photoIndex/,
    );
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
    assert.match(appSrc, /behavior:\s*reduced \? 'instant' : 'smooth'/);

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
});
