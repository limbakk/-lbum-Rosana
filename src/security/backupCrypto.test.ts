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
  buildGoogleMapsSearchUrl,
  buildGoogleMapsUrl,
  formatShortCoordinates,
  isValidCoordinates,
  resolvePhotoMapsUrl,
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
          location: 'Parque de María Luisa, Sevilla',
          capturedAt: 1715000000000,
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
    assert.equal(
      buildGoogleMapsSearchUrl('  Triana, Sevilla  '),
      'https://www.google.com/maps/search/?api=1&query=Triana%2C%20Sevilla',
    );
    assert.equal(buildGoogleMapsSearchUrl('   '), null);
    // GPS coordinates take priority over manual place text
    assert.equal(
      resolvePhotoMapsUrl({ latitude: 37.3891, longitude: -5.9845 }, 'Triana, Sevilla'),
      'https://www.google.com/maps/search/?api=1&query=37.3891%2C-5.9845',
    );
    // Falls back to Google Maps search URL when only manual place text exists
    assert.equal(
      resolvePhotoMapsUrl(undefined, 'Triana, Sevilla'),
      'https://www.google.com/maps/search/?api=1&query=Triana%2C%20Sevilla',
    );
    // EXIF GPS takes priority over device GPS and manual text
    assert.equal(
      resolvePhotoMapsUrl(
        { latitude: 40.4168, longitude: -3.7038 },
        'Triana, Sevilla',
        { latitude: 37.3891, longitude: -5.9845 },
      ),
      'https://www.google.com/maps/search/?api=1&query=37.3891%2C-5.9845',
    );
    assert.equal(resolvePhotoMapsUrl(undefined, ''), null);
  });

  it('formats short coordinates cleanly without device geolocation helpers', () => {
    assert.equal(
      formatShortCoordinates({ latitude: 37.3891, longitude: -5.9845 }),
      '37.3891° N, 5.9845° O',
    );
  });
});

describe('backupCrypto', () => {
  it('enforces minimum backup password length in Spanish', () => {
    assert.ok(validateBackupPassword('12345')?.includes('6'));
    assert.equal(validateBackupPassword('segura2026'), null);
  });

  it('filters full and selected private backup scopes and respects GPS exclusion', () => {
    const albums = sampleAlbums();
    const fullWithGps = filterAlbumsForBackupScope(albums, 'full', undefined, {
      includeLocations: true,
    });
    assert.equal(fullWithGps[0].photos.length, 2);
    assert.equal(fullWithGps[0].photos.some((p) => Boolean(p.locationCoords)), true);

    const fullNoGps = filterAlbumsForBackupScope(albums, 'full', undefined, {
      includeLocations: false,
    });
    assert.equal(fullNoGps.length, 1);
    assert.equal(fullNoGps[0].photos.length, 2);
    assert.equal(fullNoGps[0].photos.some((p) => Boolean(p.locationCoords)), false);

    const selectedNoGps = filterAlbumsForBackupScope(albums, 'selected', new Set(['p1']), {
      includeLocations: false,
    });
    assert.equal(selectedNoGps.length, 1);
    assert.equal(selectedNoGps[0].photos.length, 1);
    assert.equal(selectedNoGps[0].photos[0].id, 'p1');
    assert.equal(selectedNoGps[0].photos[0].locationCoords, undefined);
    assert.equal(selectedNoGps[0].photos[0].location, 'Parque de María Luisa, Sevilla');
    assert.equal(selectedNoGps[0].photos[0].capturedAt, 1715000000000);

    const selectedWithGps = filterAlbumsForBackupScope(albums, 'selected', new Set(['p1']), {
      includeLocations: true,
    });
    assert.equal(selectedWithGps[0].photos[0].locationCoords?.latitude, 37.3891);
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
    assert.equal(
      decoded.payload.albums[0].photos[0].location,
      'Parque de María Luisa, Sevilla',
    );
    assert.equal(decoded.payload.albums[0].photos[0].capturedAt, 1715000000000);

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

  it('encrypts, strips coordinates safely, filters includeVideos, and restores video blobs losslessly', async () => {
    const videoBytes = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]);
    const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const mixedAlbums: AlbumSection[] = [
      {
        id: 'album-mixed',
        title: 'Verano en familia',
        createdAt: 1000,
        photos: [
          {
            id: 'img-1',
            src: '',
            storageKey: 'sk-img',
            alt: 'Imagen',
            caption: 'Atardecer',
            mediaType: 'image',
            mimeType: 'image/png',
            exifCoords: { latitude: 37.3891, longitude: -5.9845, capturedAt: 1720000000000 },
            locationCoords: { latitude: 40.4168, longitude: -3.7038, capturedAt: 1720000001000 },
            location: 'Cádiz',
            locationSource: 'exif',
            capturedAt: 1720000000000,
            addedAt: 1100,
          },
          {
            id: 'vid-1',
            src: '',
            storageKey: 'sk-vid',
            alt: 'Vídeo',
            caption: 'Olas en la orilla',
            mediaType: 'video',
            mimeType: 'video/mp4',
            originalName: 'olas.mp4',
            byteSize: videoBytes.length,
            durationSeconds: 18.4,
            isFavorite: true,
            favoritedAt: 1500,
            location: 'Playa de la Victoria',
            locationSource: 'manual',
            addedAt: 1200,
          },
        ],
      },
    ];

    const withoutVideos = filterAlbumsForBackupScope(mixedAlbums, 'full', undefined, {
      includeVideos: false,
      includeLocations: false,
    });
    assert.equal(withoutVideos[0].photos.length, 1);
    assert.equal(withoutVideos[0].photos[0].id, 'img-1');
    assert.equal(withoutVideos[0].photos[0].exifCoords, undefined);
    assert.equal(withoutVideos[0].photos[0].locationCoords, undefined);
    assert.equal(withoutVideos[0].photos[0].location, 'Cádiz');
    assert.equal(withoutVideos[0].photos[0].locationSource, 'manual');

    const withVideos = filterAlbumsForBackupScope(mixedAlbums, 'full', undefined, {
      includeVideos: true,
      includeLocations: true,
    });
    assert.equal(withVideos[0].photos.length, 2);

    const envelope = await createEncryptedBackupEnvelope({
      albums: withVideos,
      blobs: {
        'sk-img': {
          mimeType: 'image/png',
          originalName: 'atardecer.png',
          byteSize: imageBytes.length,
          base64: bytesToBase64(imageBytes),
        },
        'sk-vid': {
          mimeType: 'video/mp4',
          originalName: 'olas.mp4',
          byteSize: videoBytes.length,
          base64: bytesToBase64(videoBytes),
        },
      },
      password: 'clave-video-2026',
      scope: 'full',
      exportedAt: 70000,
      iterations: 100_000,
    });

    const raw = serializeBackupEnvelope(envelope);
    assert.equal(raw.includes('olas.mp4'), false);
    assert.equal(raw.includes('Olas en la orilla'), false);

    const decoded = await decryptAndValidateBackup(raw, 'clave-video-2026');
    assert.equal(decoded.summary.photoCount, 2);
    assert.equal(decoded.summary.videoCount, 1);
    assert.equal(decoded.summary.favoriteCount, 1);
    assert.equal(decoded.payload.albums[0].photos[0].exifCoords?.latitude, 37.3891);
    assert.equal(decoded.payload.albums[0].photos[1].mediaType, 'video');
    assert.equal(decoded.payload.albums[0].photos[1].durationSeconds, 18.4);
    assert.equal(decoded.payload.blobs['sk-vid'].mimeType, 'video/mp4');
    assert.equal(decoded.payload.blobs['sk-vid'].base64, bytesToBase64(videoBytes));

    // Verify merge & replace restore plans preserve video entry cleanly
    const mergePlan = prepareRestorePlan(sampleAlbums(), decoded.payload, 'merge', 12345);
    assert.equal(mergePlan.blobsToImport.some((b) => b.entry.mimeType === 'video/mp4'), true);
    const replacePlan = prepareRestorePlan(sampleAlbums(), decoded.payload, 'replace', 12345);
    assert.equal(replacePlan.blobsToImport.some((b) => b.entry.mimeType === 'video/mp4'), true);
    assert.equal(replacePlan.nextAlbums[0].photos[1].mediaType, 'video');
    assert.equal(replacePlan.nextAlbums[0].photos[1].durationSeconds, 18.4);
  });
});

