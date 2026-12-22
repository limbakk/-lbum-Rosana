import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LARGE_VIDEO_BACKUP_WARNING_BYTES,
  computeBackupMediaStats,
  formatMediaBytes,
  formatVideoDuration,
  isSupportedMediaFile,
  isVideoFile,
  isVideoItem,
  normalizeVideoMimeType,
} from './mediaHelpers';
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
