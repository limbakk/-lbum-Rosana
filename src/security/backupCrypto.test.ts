import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT_MAGIC,
  bytesToBase64,
  createEncryptedBackupEnvelope,
  decryptAndValidateBackup,
  filterAlbumsForBackupScope,
  prepareRestorePlan,
  serializeBackupEnvelope,
  validateBackupPassword,
} from './backupCrypto';
import {
  buildGoogleMapsUrl,
  formatShortCoordinates,
  isValidCoordinates,
  mapGeolocationErrorToSpanish,
} from '../utils/locationHelpers';
import type { AlbumSection } from '../types/album';

function sampleAlbums(): AlbumSection[] {
  return [
    {
      id: 'album-1',
      title: 'Tardes en Sevilla',
      createdAt: 1000,
      photos: [
        {
          id: 'p1',
          src: '',
          storageKey: 'sk-1',
          alt: 'Foto 1',
          caption: 'Paseo por el parque',
          isFavorite: true,
          favoritedAt: 2000,
          locationCoords: {
            latitude: 37.3891,
            longitude: -5.9845,
            accuracy: 15,
            capturedAt: 2100,
          },
          addedAt: 1100,
        },
        {
          id: 'p2',
          src: '',
          storageKey: 'sk-2',
          alt: 'Foto 2',
          caption: 'Café en el patio',
          isFavorite: false,
          addedAt: 1200,
        },
      ],
    },
  ];
}

describe('locationHelpers', () => {
  it('validates coordinates bounds and rejects NaN or out-of-range values', () => {
    assert.equal(isValidCoordinates({ latitude: 37.3891, longitude: -5.9845 }), true);
    assert.equal(isValidCoordinates({ latitude: -90, longitude: 180 }), true);
    assert.equal(isValidCoordinates({ latitude: 91, longitude: 0 }), false);
    assert.equal(isValidCoordinates({ latitude: 0, longitude: -181 }), false);
    assert.equal(isValidCoordinates({ latitude: NaN, longitude: 0 }), false);
    assert.equal(isValidCoordinates(null), false);
  });

  it('builds safe Google Maps search URLs from validated coordinates', () => {
    const url = buildGoogleMapsUrl({ latitude: 37.3891, longitude: -5.9845 });
    assert.equal(
      url,
      'https://www.google.com/maps/search/?api=1&query=37.3891%2C-5.9845',
    );
    assert.equal(buildGoogleMapsUrl({ latitude: 200, longitude: 0 }), null);
    assert.equal(buildGoogleMapsUrl(undefined), null);
  });

  it('formats short coordinates and maps geolocation errors to Spanish', () => {
    assert.equal(
      formatShortCoordinates({ latitude: 37.3891, longitude: -5.9845 }),
      '37.3891° N, 5.9845° O',
    );
    assert.equal(mapGeolocationErrorToSpanish(1).errorCode, 'denied');
    assert.ok(mapGeolocationErrorToSpanish(1).error?.includes('denegado'));
    assert.equal(mapGeolocationErrorToSpanish(2).errorCode, 'unavailable');
    assert.equal(mapGeolocationErrorToSpanish(3).errorCode, 'timeout');
  });
});

describe('backupCrypto', () => {
  it('enforces minimum backup password length in Spanish', () => {
    assert.ok(validateBackupPassword('12345')?.includes('6'));
    assert.equal(validateBackupPassword('segura2026'), null);
  });

  it('filters full, chapter, and selected scopes and respects GPS exclusion', () => {
    const albums = sampleAlbums();
    const full = filterAlbumsForBackupScope(albums, 'full');
    assert.equal(full[0].photos.length, 2);

    const chapterNoGps = filterAlbumsForBackupScope(albums, 'chapter', undefined, {
      chapterId: 'album-1',
      includeLocations: false,
    });
    assert.equal(chapterNoGps.length, 1);
    assert.equal(chapterNoGps[0].photos.length, 2);
    assert.equal(chapterNoGps[0].photos.some((p) => Boolean(p.locationCoords)), false);

    const chapterWithGps = filterAlbumsForBackupScope(albums, 'chapter', undefined, {
      chapterId: 'album-1',
      includeLocations: true,
    });
    assert.equal(chapterWithGps[0].photos.some((p) => Boolean(p.locationCoords)), true);

    const selected = filterAlbumsForBackupScope(albums, 'selected', new Set(['p1']));
    assert.equal(selected.length, 1);
    assert.equal(selected[0].photos.length, 1);
    assert.equal(selected[0].photos[0].id, 'p1');
  });

  it('encrypts without leaking metadata, decrypts accurately, and rejects wrong passwords or tampering', async () => {
    const albums = sampleAlbums();
    const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const blobs = {
      'sk-1': {
        mimeType: 'image/png',
        originalName: 'sevilla.png',
        byteSize: sampleBytes.length,
        base64: bytesToBase64(sampleBytes),
      },
      'sk-2': {
        mimeType: 'image/png',
        originalName: 'cafe.png',
        byteSize: sampleBytes.length,
        base64: bytesToBase64(sampleBytes),
      },
    };

    const envelope = await createEncryptedBackupEnvelope({
      albums,
      blobs,
      password: 'clave-muy-segura',
      scope: 'full',
      exportedAt: 50000,
      iterations: 100_000,
    });
    const raw = serializeBackupEnvelope(envelope);

    // Outer envelope must NEVER leak chapter titles, captions, filenames, or coordinates.
    assert.equal(envelope.format, BACKUP_FORMAT_MAGIC);
    assert.equal(raw.includes('Sevilla'), false);
    assert.equal(raw.includes('Paseo por el parque'), false);
    assert.equal(raw.includes('37.3891'), false);
    assert.equal(raw.includes('clave-muy-segura'), false);

    // Valid round-trip
    const decoded = await decryptAndValidateBackup(raw, 'clave-muy-segura');
    assert.equal(decoded.summary.chapterCount, 1);
    assert.equal(decoded.summary.photoCount, 2);
    assert.equal(decoded.summary.favoriteCount, 1);
    assert.equal(decoded.summary.locatedCount, 1);
    assert.equal(decoded.payload.albums[0].photos[0].locationCoords?.latitude, 37.3891);

    // Wrong password rejected cleanly
    await assert.rejects(() => decryptAndValidateBackup(raw, 'otra-clave'), /Contraseña incorrecta/);

    // Tampered ciphertext rejected cleanly
    const tampered = {
      ...envelope,
      ciphertextBase64:
        envelope.ciphertextBase64.slice(0, -2) +
        (envelope.ciphertextBase64.endsWith('AA') ? 'BB' : 'AA'),
    };
    await assert.rejects(
      () => decryptAndValidateBackup(JSON.stringify(tampered), 'clave-muy-segura'),
      /Contraseña incorrecta o archivo alterado/,
    );
  });

  it('builds collision-free merge and safe replace restore plans', async () => {
    const existing = sampleAlbums();
    const payload = {
      version: 1 as const,
      app: 'Rosana Díaz López' as const,
      scope: 'full' as const,
      exportedAt: 60000,
      checksumSha256: '0'.repeat(64),
      albums: sampleAlbums(),
      blobs: {
        'sk-1': { mimeType: 'image/png', byteSize: 4, base64: 'AAAA' },
        'sk-2': { mimeType: 'image/png', byteSize: 4, base64: 'AAAA' },
      },
    };

    const mergePlan = prepareRestorePlan(existing, payload, 'merge', 9999);
    assert.equal(mergePlan.storageKeysToRemoveAfter.length, 0);
    // Original album + merged album + 1 trailing empty draft album
    assert.equal(mergePlan.nextAlbums.length, 3);
    assert.notEqual(mergePlan.nextAlbums[0].id, mergePlan.nextAlbums[1].id);
    assert.notEqual(
      mergePlan.nextAlbums[0].photos[0].storageKey,
      mergePlan.nextAlbums[1].photos[0].storageKey,
    );

    const replacePlan = prepareRestorePlan(existing, payload, 'replace', 9999);
    assert.deepEqual(replacePlan.storageKeysToRemoveAfter.sort(), ['sk-1', 'sk-2']);
    assert.equal(replacePlan.nextAlbums.length, 2); // 1 restored + 1 trailing empty
  });
});
