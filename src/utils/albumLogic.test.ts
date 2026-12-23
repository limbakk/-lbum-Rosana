import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addPhotoToAlbum,
  checkStorageHeadroom,
  clampPanOffset,
  clampZoomScale,
  classifyStorageError,
  computeFocalZoomPan,
  computeQuotationSlotCount,
  computeScrollLeftToRevealItem,
  computeSwipeOutcome,
  computeThumbnailDimensions,
  ensureSingleTrailingEmptyAlbum,
  formatAlbumPeriodLabel,
  getNextViewerIndex,
  getPhotoAccessibleCaption,
  hashString,
  localizeSeedAlbums,
  movePhotoBetweenAlbums,
  parseAlbumPeriod,
  pickQuotationForSlot,
  pickUniqueQuotation,
  removePhotoFromAlbum,
  reorderAlbums,
  reorderPhotosInAlbum,
  replacePhotoInAlbum,
  resolveLastViewedPhotoIndex,
  sanitizeAlbumsForStorage,
  selectQuotations,
  setPhotoLocationCoords,
  clearPhotoLocationCoords,
  clearPhotoExifCoords,
  clearPhotoManualLocation,
  deriveAlbumPeriodLabel,
  formatSpanishSeasonYear,
  getSpanishSeasonFromMonth,
  parseSpanishDateLabelToTimestamp,
  resolvePhotoEffectiveTimestamp,
  resolvePhotoLocationSource,
  resolvePreferredPhotoCoords,
  setPhotoExifCoords,
  setPhotoManualLocation,
  togglePhotoFavorite,
  extractFavoritePhotos,
  shouldAllowCarouselSwipe,
  toRomanNumeral,
  updateAlbumMetadata,
  updatePhotoInAlbum,
} from './albumLogic';
import { LOCAL_QUOTATIONS } from '../data/quotations';
import type { AlbumSection, PhotoItem, QuotationEntry } from '../types/album';

function makePhoto(id: string, overrides: Partial<PhotoItem> = {}): PhotoItem {
  return {
    id,
    src: `/test/${id}.jpg`,
    alt: `Foto ${id}`,
    caption: `Pie ${id}`,
    addedAt: 1000,
    ...overrides,
  };
}

function makeAlbum(id: string, title: string, photoIds: string[]): AlbumSection {
  return {
    id,
    title,
    photos: photoIds.map((pid) => makePhoto(pid)),
    createdAt: 1000,
  };
}

test('ensureSingleTrailingEmptyAlbum appends one empty album when last is populated', () => {
  const input = [makeAlbum('a1', 'Uno', ['p1']), makeAlbum('a2', 'Dos', ['p2'])];
  const result = ensureSingleTrailingEmptyAlbum(input, 5000);
  assert.equal(result.length, 3);
  assert.equal(result[2].photos.length, 0);
  assert.equal(result[2].isDraftSlot, true);
  assert.equal(result[0].order, 0);
  assert.equal(result[1].order, 1);
  assert.equal(result[2].order, 2);
});

test('addPhotoToAlbum promotes bottom empty album with Spanish default title and spawns another', () => {
  const initial = ensureSingleTrailingEmptyAlbum([makeAlbum('a1', 'Mañana', ['p1'])], 1000);
  const draftId = initial[1].id;
  const updated = addPhotoToAlbum(initial, draftId, makePhoto('p2'), 2000);

  assert.equal(updated.length, 3);
  assert.equal(updated[1].photos.length, 1);
  assert.equal(updated[1].isDraftSlot, false);
  assert.equal(updated[1].title, 'Capítulo 2');
  assert.equal(updated[2].photos.length, 0);
  assert.equal(updated[2].isDraftSlot, true);
});

test('replacePhotoInAlbum replaces targeted photo in place without changing sibling order', () => {
  const initial = [makeAlbum('a1', 'Mañana', ['p1', 'p2', 'p3'])];
  const replacement = makePhoto('p2-new', { storageKey: 'local-new', caption: '' });
  const updated = replacePhotoInAlbum(initial, 'a1', 'p2', replacement);

  assert.deepEqual(
    updated[0].photos.map((p) => p.id),
    ['p1', 'p2-new', 'p3'],
  );
  assert.equal(updated[0].photos[1].storageKey, 'local-new');
});

test('movePhotoBetweenAlbums moves photo cleanly and promotes empty trailing destination', () => {
  const initial = ensureSingleTrailingEmptyAlbum(
    [makeAlbum('a1', 'Luz', ['p1', 'p2']), makeAlbum('a2', 'Tarde', ['p3'])],
    1000,
  );
  const draftId = initial[2].id;
  const updated = movePhotoBetweenAlbums(initial, 'a1', 'p1', draftId, 2000);

  assert.equal(updated.length, 4);
  assert.deepEqual(
    updated[0].photos.map((p) => p.id),
    ['p2'],
  );
  assert.deepEqual(
    updated[2].photos.map((p) => p.id),
    ['p1'],
  );
  assert.equal(updated[2].isDraftSlot, false);
  assert.equal(updated[3].photos.length, 0);
  assert.equal(updated[3].isDraftSlot, true);
});

test('localizeSeedAlbums translates only original English seed strings and leaves custom text untouched', () => {
  const input: AlbumSection[] = [
    {
      id: 'album-morning-light',
      title: 'Morning Light',
      subtitle: 'Windows left open before the house stirred',
      yearLabel: 'Spring · 2024',
      createdAt: 1000,
      photos: [
        makePhoto('photo-morning-window', {
          caption: 'First tea by the north shutter, before the valley warmed.',
          dateLabel: 'April 2024',
        }),
      ],
    },
    {
      id: 'album-custom',
      title: 'Mi viaje a Sevilla',
      subtitle: 'Notas propias',
      createdAt: 2000,
      photos: [
        makePhoto('photo-custom', {
          caption: 'Tarde con familia',
          dateLabel: 'Mayo de 2025',
        }),
      ],
    },
  ];
  const localized = localizeSeedAlbums(input);
  assert.equal(localized[0].title, 'Luz de mañana');
  assert.equal(localized[0].yearLabel, 'Primavera · 2024');
  assert.equal(localized[0].photos[0].dateLabel, 'Abril de 2024');
  assert.equal(localized[1].title, 'Mi viaje a Sevilla');
  assert.equal(localized[1].photos[0].caption, 'Tarde con familia');
});

test('zoom, pan, focal math, and swipe locking behave accurately', () => {
  assert.equal(clampZoomScale(0.4), 1);
  assert.equal(clampZoomScale(6), 4);
  assert.equal(clampZoomScale(2.5), 2.5);

  assert.deepEqual(clampPanOffset(100, -80, 1, 400, 800), { x: 0, y: 0 });
  assert.deepEqual(clampPanOffset(500, -600, 2, 400, 800), { x: 200, y: -400 });

  const focal = computeFocalZoomPan(1, 2.5, 0, 0, 200, 400, 200, 400, 400, 800);
  assert.deepEqual(focal, { x: 0, y: 0 });

  assert.equal(shouldAllowCarouselSwipe(1), true);
  assert.equal(shouldAllowCarouselSwipe(1.6), false);
  assert.equal(computeSwipeOutcome(-120, 4, 200, 2.0), 'none');
  assert.equal(computeSwipeOutcome(4, 150, 200, 2.0), 'none');
  assert.equal(computeSwipeOutcome(-80, 5, 300, 1.0), 'next');
  assert.equal(computeSwipeOutcome(10, 120, 300, 1.0), 'close');
});

test('updatePhotoInAlbum, removePhotoFromAlbum, and reorderPhotosInAlbum preserve invariants', () => {
  const initial = ensureSingleTrailingEmptyAlbum(
    [makeAlbum('a1', 'Uno', ['p1', 'p2', 'p3'])],
    1000,
  );
  const patched = updatePhotoInAlbum(initial, 'a1', 'p2', { isSaving: false, byteSize: 2048 });
  assert.equal(patched[0].photos[1].byteSize, 2048);

  const reordered = reorderPhotosInAlbum(initial, 'a1', 0, 2);
  assert.deepEqual(
    reordered[0].photos.map((p) => p.id),
    ['p2', 'p3', 'p1'],
  );

  const removed = removePhotoFromAlbum(
    ensureSingleTrailingEmptyAlbum([makeAlbum('a1', 'Solo', ['p1'])], 1000),
    'a1',
    'p1',
    2000,
  );
  assert.equal(removed.length, 1);
  assert.equal(removed[0].isDraftSlot, true);
});

test('sanitizeAlbumsForStorage, checkStorageHeadroom, classifyStorageError, and accessible captions work in Spanish', () => {
  const sanitized = sanitizeAlbumsForStorage([
    {
      id: 'a1',
      title: 'Mañana',
      createdAt: 1000,
      photos: [
        makePhoto('saved', {
          src: 'blob:http://localhost/orig',
          thumbnailUrl: 'blob:http://localhost/thumb',
          storageKey: 'key-1',
          caption: '',
          capturedAt: 1700000000000,
          location: 'Triana, Sevilla',
        }),
        makePhoto('pending', { src: 'blob:http://localhost/tmp', isSaving: true }),
      ],
    },
  ]);
  assert.equal(sanitized[0].photos.length, 1);
  assert.equal(sanitized[0].photos[0].src, '');
  assert.equal(sanitized[0].photos[0].storageKey, 'key-1');
  assert.equal(sanitized[0].photos[0].capturedAt, 1700000000000);
  assert.equal(sanitized[0].photos[0].location, 'Triana, Sevilla');

  const low = checkStorageHeadroom(
    { supported: true, usageBytes: 900, quotaBytes: 1000, availableBytes: 100, persisted: false },
    1000,
  );
  assert.equal(low.ok, false);
  assert.ok(low.reason?.includes('espacio'));

  assert.equal(classifyStorageError({ name: 'QuotaExceededError' }).kind, 'quota');
  assert.ok(classifyStorageError({ name: 'QuotaExceededError' }).message.includes('lleno'));

  assert.equal(
    getPhotoAccessibleCaption({ caption: '', dateLabel: 'Diciembre de 2026' }, 'Luz de mañana', '1 de 2'),
    'Abrir fotografía 1 de 2 en Luz de mañana de Diciembre de 2026',
  );
});

test('quotations, viewer index wrapping, and roman numerals remain accurate', () => {
  const pool: QuotationEntry[] = [
    { id: '1', text: 'Uno', category: 'proverb' },
    { id: '2', text: 'Dos', category: 'advice' },
    { id: '3', text: 'Tres', category: 'reflection' },
  ];
  assert.deepEqual(
    selectQuotations(pool, 3, hashString('a')),
    selectQuotations(pool, 3, hashString('a')),
  );
  const first = pickQuotationForSlot(pool, 'a', 0, 0);
  const second = pickQuotationForSlot(pool, 'a', 1, 0, new Set([first.id]));
  assert.notEqual(first.id, second.id);
  assert.equal(getNextViewerIndex(2, 3, 'next'), 0);
  assert.equal(getNextViewerIndex(0, 3, 'prev'), 2);
  assert.equal(toRomanNumeral(4), 'IV');
  assert.equal(computeQuotationSlotCount(0, true), 3);
  assert.equal(computeQuotationSlotCount(2, false), 1);
});

test('LOCAL_QUOTATIONS contains 160 unique, original Spanish motivational messages without attributions', () => {
  assert.equal(LOCAL_QUOTATIONS.length, 160);
  const ids = new Set(LOCAL_QUOTATIONS.map((q) => q.id));
  const texts = new Set(LOCAL_QUOTATIONS.map((q) => q.text.trim().toLowerCase()));
  assert.equal(ids.size, 160);
  assert.equal(texts.size, 160);

  const allowedCategories = new Set([
    'inspiration',
    'positivity',
    'life',
    'family',
    'growth',
    'gratitude',
  ]);
  for (const entry of LOCAL_QUOTATIONS) {
    assert.ok(entry.text.trim().length > 15, `Mensaje demasiado corto: ${entry.id}`);
    assert.ok(entry.text.trim().length <= 120, `Mensaje demasiado largo: ${entry.id} (${entry.text.length})`);
    assert.equal(entry.attribution, undefined, `No debe incluir atribución: ${entry.id}`);
    assert.ok(allowedCategories.has(entry.category), `Categoría inesperada: ${entry.category}`);
  }
});

test('togglePhotoFavorite and extractFavoritePhotos preserve underlying photos', () => {
  const initial = ensureSingleTrailingEmptyAlbum([
    makeAlbum('a1', 'Luz', ['p1', 'p2']),
    makeAlbum('a2', 'Mar', ['p3']),
  ]);

  const favOne = togglePhotoFavorite(initial, 'a1', 'p2', 5000);
  assert.equal(favOne[0].photos[1].isFavorite, true);
  assert.equal(favOne[0].photos[1].favoritedAt, 5000);

  const favTwo = togglePhotoFavorite(favOne, 'a2', 'p3', 9000);
  const extracted = extractFavoritePhotos(favTwo);
  assert.deepEqual(extracted.map((e) => e.photo.id), ['p3', 'p2']);
  assert.equal(extracted[0].albumTitle, 'Mar');

  // Un-favoriting must NOT remove the original photo from its chapter.
  const unFav = togglePhotoFavorite(favTwo, 'a1', 'p2', 10000);
  assert.equal(unFav[0].photos.length, 2);
  assert.equal(unFav[0].photos[1].isFavorite, false);
  assert.deepEqual(extractFavoritePhotos(unFav).map((e) => e.photo.id), ['p3']);
});

test('setPhotoLocationCoords and clearPhotoLocationCoords mutate only the target photo', () => {
  const initial = ensureSingleTrailingEmptyAlbum([makeAlbum('a1', 'Viaje', ['p1', 'p2'])]);
  const coords = { latitude: 37.3891, longitude: -5.9845, accuracy: 18, capturedAt: 1234 };
  const withLoc = setPhotoLocationCoords(initial, 'a1', 'p1', coords);
  assert.deepEqual(withLoc[0].photos[0].locationCoords, coords);
  assert.equal(withLoc[0].photos[1].locationCoords, undefined);

  const cleared = clearPhotoLocationCoords(withLoc, 'a1', 'p1');
  assert.equal(cleared[0].photos[0].locationCoords, undefined);
  assert.equal(cleared[0].photos.length, 2);

  // Manual location editing & clearing preserve GPS coordinates and vice versa
  const withManual = setPhotoManualLocation(withLoc, 'a1', 'p1', '  Triana, Sevilla  ');
  assert.equal(withManual[0].photos[0].location, 'Triana, Sevilla');
  assert.deepEqual(withManual[0].photos[0].locationCoords, coords);
  assert.equal(withManual[0].photos[1].location, undefined);

  const clearedGpsKeepManual = clearPhotoLocationCoords(withManual, 'a1', 'p1');
  assert.equal(clearedGpsKeepManual[0].photos[0].locationCoords, undefined);
  assert.equal(clearedGpsKeepManual[0].photos[0].location, 'Triana, Sevilla');

  const clearedManualKeepGps = clearPhotoManualLocation(withManual, 'a1', 'p1');
  assert.equal(clearedManualKeepGps[0].photos[0].location, undefined);
  assert.deepEqual(clearedManualKeepGps[0].photos[0].locationCoords, coords);
});

test('pickUniqueQuotation avoids global and sibling duplicates and falls back cleanly', () => {
  const pool: QuotationEntry[] = [
    { id: '1', text: 'Uno', category: 'inspiration' },
    { id: '2', text: 'Dos', category: 'positivity' },
    { id: '3', text: 'Tres', category: 'life' },
  ];
  const chosen = pickUniqueQuotation(pool, 'seed-1', new Set(['1', '2']), new Set(['1']));
  assert.equal(chosen.id, '3');

  const fallback = pickUniqueQuotation(pool, 'seed-2', new Set(['1', '2', '3']), new Set(['1', '2']));
  assert.equal(fallback.id, '3');
});

test('automatic Spanish seasons use the most recent photo date preferring EXIF capturedAt', () => {
  assert.equal(getSpanishSeasonFromMonth(0), 'Invierno');
  assert.equal(getSpanishSeasonFromMonth(3), 'Primavera');
  assert.equal(getSpanishSeasonFromMonth(6), 'Verano');
  assert.equal(getSpanishSeasonFromMonth(10), 'Otoño');
  assert.equal(formatSpanishSeasonYear(new Date(2025, 6, 10).getTime()), 'Verano · 2025');

  const nov2024 = parseSpanishDateLabelToTimestamp('Noviembre de 2024');
  assert.ok(nov2024 !== null);
  assert.equal(formatSpanishSeasonYear(nov2024!), 'Otoño · 2024');

  const april2024 = new Date(2024, 3, 12, 12, 0, 0).getTime();
  const sept2025 = new Date(2025, 8, 22, 12, 0, 0).getTime();
  const dec2026 = new Date(2026, 11, 2, 12, 0, 0).getTime();

  // capturedAt takes priority over dateLabel and addedAt
  assert.equal(
    resolvePhotoEffectiveTimestamp(
      makePhoto('exif', { capturedAt: april2024, dateLabel: 'Noviembre de 2024', addedAt: dec2026 }),
    ),
    april2024,
  );
  // Spanish dateLabel takes priority over addedAt when capturedAt is missing
  assert.equal(
    resolvePhotoEffectiveTimestamp(
      makePhoto('label', { dateLabel: 'Noviembre de 2024', addedAt: dec2026 }),
    ),
    nov2024,
  );

  const album: AlbumSection = {
    id: 'multi-date',
    title: 'Estaciones',
    yearLabel: 'Invierno · 2020',
    createdAt: 1000,
    photos: [
      makePhoto('old', { capturedAt: april2024 }),
      makePhoto('newest', { capturedAt: sept2025, addedAt: april2024 }),
    ],
  };
  assert.equal(deriveAlbumPeriodLabel(album), 'Otoño · 2025');

  const emptyAlbum: AlbumSection = {
    id: 'empty',
    title: '',
    yearLabel: 'Primavera · 2024',
    createdAt: 1000,
    photos: [],
  };
  assert.equal(deriveAlbumPeriodLabel(emptyAlbum), 'Primavera · 2024');
});

test('parseAlbumPeriod, formatAlbumPeriodLabel, and updateAlbumMetadata preserve photo metadata and auto dates', () => {
  assert.deepEqual(parseAlbumPeriod({ yearLabel: 'Primavera · 2024' }), {
    season: 'Primavera',
    year: '2024',
  });
  assert.deepEqual(parseAlbumPeriod({ yearLabel: '2025' }), {
    season: '',
    year: '2025',
  });
  assert.equal(formatAlbumPeriodLabel('Otoño', '2026'), 'Otoño · 2026');
  assert.equal(formatAlbumPeriodLabel('Verano', ''), 'Verano');
  assert.equal(formatAlbumPeriodLabel('', ''), '');

  const coords = { latitude: 37.3891, longitude: -5.9845, capturedAt: 555 };
  const initial: AlbumSection[] = [
    {
      id: 'a1',
      title: 'Luz de mañana',
      subtitle: 'Original',
      yearLabel: 'Primavera · 2024',
      season: 'Primavera',
      year: '2024',
      createdAt: 1000,
      photos: [
        makePhoto('p1', {
          caption: 'Recuerdo intacto',
          isFavorite: true,
          favoritedAt: 888,
          location: 'Plaza Nueva',
          locationCoords: coords,
          storageKey: 'sk-1',
        }),
      ],
    },
  ];

  const updated = updateAlbumMetadata(initial, 'a1', {
    title: '  Tardes de Sevilla  ',
    location: '  Andalucía  ',
    subtitle: '  Paseos junto al río  ',
  });

  assert.equal(updated[0].title, 'Tardes de Sevilla');
  assert.equal(updated[0].location, 'Andalucía');
  assert.equal(updated[0].subtitle, 'Paseos junto al río');
  // Editing title/location/subtitle leaves automatic date fields untouched
  assert.equal(updated[0].season, 'Primavera');
  assert.equal(updated[0].year, '2024');
  assert.equal(updated[0].yearLabel, 'Primavera · 2024');
  // All photos and nested metadata stay intact and unduplicated
  assert.equal(updated[0].photos.length, 1);
  assert.equal(updated[0].photos[0].caption, 'Recuerdo intacto');
  assert.equal(updated[0].photos[0].isFavorite, true);
  assert.equal(updated[0].photos[0].favoritedAt, 888);
  assert.equal(updated[0].photos[0].location, 'Plaza Nueva');
  assert.deepEqual(updated[0].photos[0].locationCoords, coords);
  assert.equal(updated[0].photos[0].storageKey, 'sk-1');
});

test('reorderAlbums moves populated albums and keeps trailing empty draft album last', () => {
  const initial = ensureSingleTrailingEmptyAlbum(
    [
      makeAlbum('a1', 'Uno', ['p1']),
      makeAlbum('a2', 'Dos', ['p2']),
      makeAlbum('a3', 'Tres', ['p3']),
    ],
    1000,
  );
  const draftId = initial[3].id;

  const movedDown = reorderAlbums(initial, 0, 2);
  assert.deepEqual(
    movedDown.map((a) => a.id),
    ['a2', 'a3', 'a1', draftId],
  );
  assert.deepEqual(
    movedDown.map((a) => a.order),
    [0, 1, 2, 3],
  );
  assert.equal(movedDown[3].isDraftSlot, true);

  // Refuses to move trailing empty album or out of bounds
  assert.equal(reorderAlbums(initial, 3, 1), initial);
  assert.equal(reorderAlbums(initial, 0, 3), initial);
});

test('resolveLastViewedPhotoIndex and computeScrollLeftToRevealItem restore the last viewed photo accurately', () => {
  const photos = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((id) => ({ id }));
  // Opened photo 0, navigated to p6 (index 5), resolve restores p6
  assert.equal(resolveLastViewedPhotoIndex(photos, 'p6', 5), 5);
  // Even if order shifted, photoId identity wins
  const shifted = ['p0', ...photos.map((p) => p.id)].map((id) => ({ id }));
  assert.equal(resolveLastViewedPhotoIndex(shifted, 'p6', 5), 6);
  // Fallback clamps safely if id missing
  assert.equal(resolveLastViewedPhotoIndex(photos, 'deleted-id', 99), 5);

  // Already comfortably visible -> unchanged scrollLeft
  assert.equal(computeScrollLeftToRevealItem(0, 390, 2000, 40, 300, 20), 0);
  // Photo 6 offscreen right -> scrolls to bring it into view
  const revealedRight = computeScrollLeftToRevealItem(0, 390, 2400, 1700, 320, 20);
  assert.equal(revealedRight, 1650);
  // Offscreen left -> scrolls back to reveal left edge
  const revealedLeft = computeScrollLeftToRevealItem(1200, 390, 2400, 300, 320, 20);
  assert.equal(revealedLeft, 280);
  // Wide landscape photo wider than viewport -> aligns left edge with padding
  const revealedWide = computeScrollLeftToRevealItem(0, 390, 2400, 800, 1000, 20);
  assert.equal(revealedWide, 780);
});

test('viewer displays photos instantly with zero transition animations and UI removes chapter headings, Roman numerals, and manual season/year inputs', () => {
  const viewerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PhotoViewer.tsx'),
    'utf8',
  );
  assert.equal(viewerSrc.includes('animate-viewer-media'), false);
  assert.equal(viewerSrc.includes('animate-viewer-page-out-next'), false);
  assert.equal(viewerSrc.includes('animate-viewer-page-in-prev'), false);
  assert.equal(viewerSrc.includes('animate-viewer-slide-next'), false);
  assert.equal(viewerSrc.includes('animate-viewer-slide-prev'), false);
  assert.equal(viewerSrc.includes('animate-viewer-backdrop'), false);
  assert.equal(viewerSrc.includes('slide-next'), false);
  assert.equal(viewerSrc.includes('slide-prev'), false);
  assert.match(viewerSrc, /viewer-page-stage/);
  assert.match(viewerSrc, /data-transition="none"/);
  assert.match(viewerSrc, /decoding="sync"/);
  assert.match(viewerSrc, /preloadAndDecodeImage/);

  const carouselSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AlbumCarousel.tsx'),
    'utf8',
  );
  assert.equal(carouselSrc.includes('toRomanNumeral'), false);
  assert.equal(carouselSrc.includes('Capítulo {'), false);
  assert.equal(carouselSrc.includes("'fotografía' : 'fotografías'"), false);
  assert.equal(carouselSrc.includes('draftSeason'), false);
  assert.equal(carouselSrc.includes('draftYear'), false);
  assert.match(carouselSrc, /deriveAlbumPeriodLabel/);
  assert.match(carouselSrc, /album-auto-date-note/);
  assert.match(carouselSrc, /album-compact-toggle/);
  assert.match(carouselSrc, /album-edit-toggle/);

  const sheetSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PhotoActionSheet.tsx'),
    'utf8',
  );
  assert.equal(sheetSrc.includes('toRomanNumeral'), false);
  assert.equal(sheetSrc.includes('Capítulo'), false);
  assert.equal(sheetSrc.includes('capítulo'), false);
  assert.match(sheetSrc, /manual-location-input/);
  assert.match(sheetSrc, /location-overwrite-confirm/);
  assert.match(sheetSrc, /alongside-exif/);
  assert.match(sheetSrc, /replace-manual/);
  assert.match(sheetSrc, /resolvePhotoMapsUrl/);
  assert.match(sheetSrc, /saved-exif-location/);
  assert.equal(sheetSrc.includes('device-gps-disabled-note'), false);
  assert.equal(sheetSrc.includes('requestCurrentDeviceLocation'), false);
  assert.equal(sheetSrc.includes('capture-location-btn'), false);
  assert.equal(sheetSrc.includes('deviceGpsEnabled'), false);
  assert.equal(sheetSrc.includes('Abrir Ajustes'), false);

  const settingsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PrivacyAccessSheet.tsx'),
    'utf8',
  );
  assert.equal(settingsSrc.includes('global-gps-toggle'), false);
  assert.equal(settingsSrc.includes('GPS del dispositivo'), false);
  assert.equal(settingsSrc.includes('deviceGpsEnabled'), false);
  assert.equal(settingsSrc.includes('La ubicación GPS solo se consulta'), false);

  const storeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/hooks/useAlbumStore.ts'),
    'utf8',
  );
  assert.equal(storeSrc.includes('savePhotoLocation'), false);
  assert.match(storeSrc, /existingPhoto\.location\s*\?\s*\{\s*location:\s*existingPhoto\.location\s*\}/);
  assert.match(storeSrc, /existingPhoto\.exifCoords\s*\?\s*\{\s*exifCoords:\s*existingPhoto\.exifCoords/);

  const locSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/locationHelpers.ts'),
    'utf8',
  );
  assert.equal(locSrc.includes('navigator.geolocation'), false);
  assert.equal(locSrc.includes('getCurrentPosition'), false);
  assert.equal(locSrc.includes('watchPosition'), false);
  assert.equal(locSrc.includes('requestCurrentDeviceLocation'), false);
  assert.equal(locSrc.includes('mapGeolocationErrorToSpanish'), false);

  // No ornamental golden frame anywhere; viewer stays strictly fixed and full-area
  assert.equal(viewerSrc.includes('ViewerGoldenFrame'), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/components/ViewerGoldenFrame.tsx')), false);
  assert.match(viewerSrc, /data-fixed-viewer="true"/);
  assert.equal(viewerSrc.includes('clampZoomScale'), false);
  assert.equal(viewerSrc.includes('computeFocalZoomPan'), false);
  assert.equal(viewerSrc.includes('clampPanOffset'), false);
  assert.equal(viewerSrc.includes('dragOffset'), false);
  assert.equal((viewerSrc.match(/<img\b/g) ?? []).length, 1);
  assert.match(viewerSrc, /visibilitychange/);
  assert.match(viewerSrc, /window\.addEventListener\('blur'/);

  const frameSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PhotoFrame.tsx'),
    'utf8',
  );
  assert.equal(frameSrc.includes('ViewerGoldenFrame'), false);
  assert.equal(carouselSrc.includes('ViewerGoldenFrame'), false);
});

test('three-source location helpers prioritize EXIF > device GPS > manual and clear independently', () => {
  const exif = { latitude: 37.3891, longitude: -5.9845, capturedAt: 100 };
  const device = { latitude: 40.4168, longitude: -3.7038, accuracy: 20, capturedAt: 200 };
  const initial = ensureSingleTrailingEmptyAlbum([makeAlbum('a1', 'Viaje', ['p1'])]);

  const withExif = setPhotoExifCoords(initial, 'a1', 'p1', exif);
  assert.equal(withExif[0].photos[0].locationSource, 'exif');
  assert.deepEqual(resolvePreferredPhotoCoords(withExif[0].photos[0]), exif);

  const withBoth = setPhotoLocationCoords(withExif, 'a1', 'p1', device);
  assert.equal(resolvePhotoLocationSource(withBoth[0].photos[0]), 'exif');
  assert.deepEqual(resolvePreferredPhotoCoords(withBoth[0].photos[0]), exif);

  const withAll = setPhotoManualLocation(withBoth, 'a1', 'p1', 'Sevilla');
  assert.equal(resolvePhotoLocationSource(withAll[0].photos[0]), 'exif');

  const withoutExif = clearPhotoExifCoords(withAll, 'a1', 'p1');
  assert.equal(withoutExif[0].photos[0].locationSource, 'device');
  assert.deepEqual(resolvePreferredPhotoCoords(withoutExif[0].photos[0]), device);

  const manualOnly = clearPhotoLocationCoords(withoutExif, 'a1', 'p1');
  assert.equal(manualOnly[0].photos[0].locationSource, 'manual');
  assert.equal(resolvePreferredPhotoCoords(manualOnly[0].photos[0]), undefined);
  assert.equal(manualOnly[0].photos[0].location, 'Sevilla');

  const sanitized = sanitizeAlbumsForStorage([
    {
      ...withAll[0],
      photos: [
        {
          ...withAll[0].photos[0],
          mediaType: 'video',
          durationSeconds: 12.5,
        },
      ],
    },
  ]);
  assert.deepEqual(sanitized[0].photos[0].exifCoords, exif);
  assert.equal(sanitized[0].photos[0].mediaType, 'video');
  assert.equal(sanitized[0].photos[0].durationSeconds, 12.5);
});


