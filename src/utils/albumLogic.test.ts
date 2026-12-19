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
  computeSwipeOutcome,
  computeThumbnailDimensions,
  ensureSingleTrailingEmptyAlbum,
  getNextViewerIndex,
  getPhotoAccessibleCaption,
  hashString,
  localizeSeedAlbums,
  movePhotoBetweenAlbums,
  pickQuotationForSlot,
  pickUniqueQuotation,
  removePhotoFromAlbum,
  reorderPhotosInAlbum,
  replacePhotoInAlbum,
  sanitizeAlbumsForStorage,
  selectQuotations,
  setPhotoLocationCoords,
  clearPhotoLocationCoords,
  togglePhotoFavorite,
  extractFavoritePhotos,
  shouldAllowCarouselSwipe,
  toRomanNumeral,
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
        }),
        makePhoto('pending', { src: 'blob:http://localhost/tmp', isSaving: true }),
      ],
    },
  ]);
  assert.equal(sanitized[0].photos.length, 1);
  assert.equal(sanitized[0].photos[0].src, '');
  assert.equal(sanitized[0].photos[0].storageKey, 'key-1');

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

