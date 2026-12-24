import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LARGE_VIDEO_BACKUP_WARNING_BYTES,
  computeBackupMediaStats,
  detectImageFormatFromBytes,
  formatMediaBytes,
  formatVideoDuration,
  isHeicMimeOrName,
  isSupportedMediaFile,
  isVideoFile,
  isVideoItem,
  mimeTypeFromDetectedImageFormat,
  normalizeVideoMimeType,
  replaceFileExtensionWithJpg,
} from './mediaHelpers';
import { classifyStorageError } from './albumLogic';
import {
  AMBIENT_TRACKS,
  APP_THEMES,
  DEFAULT_APP_PREFERENCES,
  DEFAULT_APP_THEME,
  clampMusicVolume,
  isValidAppThemeId,
  normalizeAppPreferences,
  shouldAmbientMusicPlay,
} from './userPreferences';
import type { AlbumSection } from '../types/album';

test('mediaHelpers detects supported MP4/MOV video files and formats duration and size', () => {
  assert.equal(isVideoFile({ type: 'video/mp4', name: 'clip.mp4' }), true);
  assert.equal(isVideoFile({ type: 'video/quicktime', name: 'clip.mov' }), true);
  assert.equal(isVideoFile({ type: '', name: 'recuerdo.MOV' }), true);
  assert.equal(isVideoFile({ type: 'image/jpeg', name: 'foto.jpg' }), false);

  assert.equal(isSupportedMediaFile({ type: 'image/webp', name: 'a.webp' }), true);
  assert.equal(isSupportedMediaFile({ type: 'video/mp4', name: 'a.mp4' }), true);
  assert.equal(isSupportedMediaFile({ type: 'application/pdf', name: 'doc.pdf' }), false);

  assert.equal(normalizeVideoMimeType({ type: '', name: 'vacaciones.mov' }), 'video/quicktime');
  assert.equal(normalizeVideoMimeType({ type: '', name: 'vacaciones.mp4' }), 'video/mp4');

  assert.equal(isVideoItem({ mediaType: 'video', mimeType: 'video/mp4' }), true);
  assert.equal(isVideoItem({ mediaType: 'image', mimeType: 'image/jpeg' }), false);
  assert.equal(isVideoItem({ originalName: 'tarde.mov' }), true);

  assert.equal(formatVideoDuration(0), '0:00');
  assert.equal(formatVideoDuration(75.4), '1:15');
  assert.equal(formatVideoDuration(undefined), '');

  assert.equal(formatMediaBytes(512), '1 KB');
  assert.equal(formatMediaBytes(5.4 * 1024 * 1024), '5,4 MB');
  assert.equal(formatMediaBytes(62 * 1024 * 1024), '62 MB');
});

test('computeBackupMediaStats flags backups exceeding 50 MB of videos', () => {
  const albums: AlbumSection[] = [
    {
      id: 'a1',
      title: 'Recuerdos',
      createdAt: 1000,
      photos: [
        { id: 'img1', src: '', alt: '', caption: '', addedAt: 1, mediaType: 'image', byteSize: 2_000_000 },
        {
          id: 'vid1',
          src: '',
          alt: '',
          caption: '',
          addedAt: 2,
          mediaType: 'video',
          mimeType: 'video/mp4',
          byteSize: LARGE_VIDEO_BACKUP_WARNING_BYTES + 1024,
        },
      ],
    },
  ];
  const stats = computeBackupMediaStats(albums, 'full');
  assert.equal(stats.photoCount, 1);
  assert.equal(stats.videoCount, 1);
  assert.equal(stats.exceedsLargeVideoThreshold, true);

  const selectedOnlyImg = computeBackupMediaStats(albums, 'selected', new Set(['img1']));
  assert.equal(selectedOnlyImg.videoCount, 0);
  assert.equal(selectedOnlyImg.exceedsLargeVideoThreshold, false);
});

test('userPreferences defaults safely, clamps music volume, and silences music when locked', () => {
  assert.equal(AMBIENT_TRACKS.length, 3);
  for (const track of AMBIENT_TRACKS) {
    const filePath = path.resolve(process.cwd(), 'public', track.src.replace(/^\//, ''));
    assert.equal(fs.existsSync(filePath), true, `Falta el audio local: ${track.src}`);
  }

  assert.equal(clampMusicVolume(-0.5), 0);
  assert.equal(clampMusicVolume(1.8), 1);
  assert.equal(clampMusicVolume(0.2), 0.2);

  assert.equal(DEFAULT_APP_PREFERENCES.music.enabled, true);
  assert.equal(DEFAULT_APP_PREFERENCES.music.trackId, 'luz-de-tarde');
  assert.equal(DEFAULT_APP_PREFERENCES.music.volume, 0.15);

  const normalizedDefault = normalizeAppPreferences(null);
  assert.equal(normalizedDefault.music.enabled, true);
  assert.equal(normalizedDefault.music.trackId, 'luz-de-tarde');
  assert.equal(normalizedDefault.music.volume, 0.15);

  const normalizedExplicitOff = normalizeAppPreferences({
    music: { enabled: false },
  });
  assert.equal(normalizedExplicitOff.music.enabled, false);

  const normalized = normalizeAppPreferences({
    deviceGpsEnabled: true,
    music: { enabled: true, trackId: 'inexistente', volume: 5 },
  });
  assert.equal('deviceGpsEnabled' in normalized, false);
  assert.equal(normalized.music.enabled, true);
  assert.equal(normalized.music.trackId, AMBIENT_TRACKS[0].id);
  assert.equal(normalized.music.volume, 1);

  assert.equal(
    shouldAmbientMusicPlay({ enabled: false, isLocked: false, previewingTrackId: null }),
    false,
  );
  assert.equal(
    shouldAmbientMusicPlay({ enabled: true, isLocked: true, previewingTrackId: 'luz-de-tarde' }),
    false,
  );
  assert.equal(
    shouldAmbientMusicPlay({ enabled: false, isLocked: false, previewingTrackId: 'luz-de-tarde' }),
    true,
  );
  assert.equal(
    shouldAmbientMusicPlay({ enabled: true, isLocked: false, previewingTrackId: null }),
    true,
  );
});

test('global color themes default to black-gold, validate IDs, and preserve music settings', () => {
  assert.deepEqual(
    APP_THEMES.map((t) => t.id),
    ['black-gold', 'cream-sand', 'natural-green', 'burgundy-rose'],
  );
  assert.equal(DEFAULT_APP_THEME, 'black-gold');
  assert.equal(DEFAULT_APP_PREFERENCES.theme, 'black-gold');

  assert.equal(isValidAppThemeId('black-gold'), true);
  assert.equal(isValidAppThemeId('cream-sand'), true);
  assert.equal(isValidAppThemeId('natural-green'), true);
  assert.equal(isValidAppThemeId('burgundy-rose'), true);
  assert.equal(isValidAppThemeId('neon-purple'), false);
  assert.equal(isValidAppThemeId(null), false);

  // Legacy saved preferences without theme keep their music settings and default to black-gold
  const legacyNoTheme = normalizeAppPreferences({
    music: { enabled: false, trackId: 'notas-de-cedro', volume: 0.3 },
  });
  assert.equal(legacyNoTheme.theme, 'black-gold');
  assert.equal(legacyNoTheme.music.enabled, false);
  assert.equal(legacyNoTheme.music.trackId, 'notas-de-cedro');
  assert.equal(legacyNoTheme.music.volume, 0.3);

  // Invalid theme falls back cleanly without wiping music
  const invalidTheme = normalizeAppPreferences({
    theme: 'invalid-theme',
    music: { enabled: true, trackId: 'silencio-dorado', volume: 0.2 },
  });
  assert.equal(invalidTheme.theme, 'black-gold');
  assert.equal(invalidTheme.music.trackId, 'silencio-dorado');

  // Valid themes persist intact
  for (const theme of APP_THEMES) {
    const res = normalizeAppPreferences({ theme: theme.id });
    assert.equal(res.theme, theme.id);
  }
});

test('detectImageFormatFromBytes and mediaHelpers support iPhone HEIC/HEIF even with empty MIME', () => {
  const makeFtyp = (major: string, compat: string[] = []): Uint8Array => {
    const size = 16 + compat.length * 4;
    const out = new Uint8Array(size);
    new DataView(out.buffer).setUint32(0, size, false);
    out.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
    for (let i = 0; i < 4; i++) out[8 + i] = major.charCodeAt(i);
    compat.forEach((brand, idx) => {
      for (let i = 0; i < 4; i++) out[16 + idx * 4 + i] = brand.charCodeAt(i);
    });
    return out;
  };

  assert.equal(detectImageFormatFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
  assert.equal(
    detectImageFormatFromBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'png',
  );
  assert.equal(detectImageFormatFromBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'gif');
  assert.equal(
    detectImageFormatFromBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    'webp',
  );
  assert.equal(detectImageFormatFromBytes(new Uint8Array([0x42, 0x4d, 0, 0])), 'bmp');
  assert.equal(detectImageFormatFromBytes(makeFtyp('heic', ['mif1'])), 'heic');
  assert.equal(detectImageFormatFromBytes(makeFtyp('mif1', ['heix'])), 'heic');
  assert.equal(detectImageFormatFromBytes(makeFtyp('mif1')), 'heif');
  assert.equal(detectImageFormatFromBytes(makeFtyp('avif', ['mif1'])), 'avif');
  assert.equal(detectImageFormatFromBytes(makeFtyp('isom', ['mp42'])), 'unknown');

  assert.equal(mimeTypeFromDetectedImageFormat('heic'), 'image/heic');
  assert.equal(mimeTypeFromDetectedImageFormat('heif'), 'image/heif');
  assert.equal(mimeTypeFromDetectedImageFormat('jpeg'), 'image/jpeg');

  assert.equal(isHeicMimeOrName('image/heic', 'IMG_001.JPG'), true);
  assert.equal(isHeicMimeOrName('', 'IMG_001.HEIC'), true);
  assert.equal(isHeicMimeOrName('application/octet-stream', 'foto.heif'), true);
  assert.equal(isHeicMimeOrName('image/jpeg', 'foto.jpg'), false);

  assert.equal(isSupportedMediaFile({ type: '', name: 'IMG_1024.HEIC' }), true);
  assert.equal(isSupportedMediaFile({ type: 'application/octet-stream', name: 'foto.heif' }), true);
  assert.equal(isSupportedMediaFile({ type: '', name: 'foto.jpg' }), true);
  assert.equal(isSupportedMediaFile({ type: '', name: 'documento.pdf' }), false);

  assert.equal(replaceFileExtensionWithJpg('IMG_1234.HEIC'), 'IMG_1234.jpg');
  assert.equal(replaceFileExtensionWithJpg('vacaciones.heif'), 'vacaciones.jpg');
  assert.equal(replaceFileExtensionWithJpg('sinextension'), 'sinextension.jpg');
});

test('classifyStorageError distinguishes HEIC decode, corrupt, memory, unsupported, quota, and unavailable errors in Spanish', () => {
  const heicErr = classifyStorageError(new Error('heic-decode: fallo al decodificar'));
  assert.equal(heicErr.kind, 'heic_decode');
  assert.match(heicErr.message, /HEIC\/HEIF/);
  assert.match(heicErr.message, /JPG/);

  const corruptErr = classifyStorageError(new Error('corrupt-image: archivo vacío'));
  assert.equal(corruptErr.kind, 'corrupt');
  assert.match(corruptErr.message, /vacío o dañado/);

  const memErr = classifyStorageError(new Error('memory-limit: lienzo demasiado grande'));
  assert.equal(memErr.kind, 'memory');
  assert.match(memErr.message, /memoria/);

  const rangeErr = classifyStorageError(new RangeError('Array buffer allocation failed'));
  assert.equal(rangeErr.kind, 'memory');

  const unsupErr = classifyStorageError(new Error('Formato de archivo no compatible.'));
  assert.equal(unsupErr.kind, 'unsupported');
  assert.match(unsupErr.message, /JPG, PNG, WebP o HEIC\/HEIF/);

  const quotaErr = classifyStorageError({ name: 'QuotaExceededError', message: 'quota' });
  assert.equal(quotaErr.kind, 'quota');

  const idbErr = classifyStorageError({ name: 'SecurityError', message: 'indexeddb blocked' });
  assert.equal(idbErr.kind, 'unavailable');
});
