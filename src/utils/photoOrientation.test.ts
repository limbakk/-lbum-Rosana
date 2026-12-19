import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeLandscapeAspectRatio,
  detectPhotoOrientation,
  getLandscapeCardWidthExpression,
  parseManualCarouselIds,
} from './photoOrientation';
import {
  buildLocationShareText,
  formatByteSizeSpanish,
  sanitizeShareFilename,
} from './shareHelpers';

describe('photoOrientation', () => {
  it('classifies portrait, square, landscape, and missing dimensions accurately', () => {
    assert.equal(detectPhotoOrientation(undefined, undefined), 'portrait');
    assert.equal(detectPhotoOrientation(0, 0), 'portrait');
    assert.equal(detectPhotoOrientation(800, 1200), 'portrait');
    assert.equal(detectPhotoOrientation(1000, 1000), 'square');
    assert.equal(detectPhotoOrientation(1600, 900), 'landscape');
    assert.equal(detectPhotoOrientation(4000, 3000), 'landscape');
  });

  it('clamps landscape aspect ratios and produces matched-height width expressions', () => {
    assert.equal(computeLandscapeAspectRatio(800, 1200), null);
    assert.equal(computeLandscapeAspectRatio(1600, 1200), 1.3333);
    assert.equal(computeLandscapeAspectRatio(6000, 1000), 2.2);

    const expr = getLandscapeCardWidthExpression(1.5);
    assert.match(expr, /var\(--card-frame-h\) \* 1\.5000/);
    assert.match(expr, /86vw/);
  });

  it('parses persisted manual carousel IDs safely without throwing on bad data', () => {
    assert.equal(parseManualCarouselIds(null).size, 0);
    assert.equal(parseManualCarouselIds('not-json').size, 0);
    assert.equal(parseManualCarouselIds('{}').size, 0);

    const ids = parseManualCarouselIds('["album-1","album-2",42,""]');
    assert.deepEqual(Array.from(ids), ['album-1', 'album-2']);
  });
});

describe('shareHelpers', () => {
  it('formats sizes in natural Spanish and sanitizes filenames safely', () => {
    assert.equal(formatByteSizeSpanish(0), '0 KB');
    assert.equal(formatByteSizeSpanish(2048), '2 KB');
    assert.equal(formatByteSizeSpanish(2.5 * 1024 * 1024), '2,5 MB');
    assert.equal(
      sanitizeShareFilename('Foto Mañana (Sevilla).PNG', 'recuerdo', 'jpg'),
      'foto-manana-sevilla.jpg',
    );
  });

  it('builds Google Maps location text only for valid coordinates', () => {
    assert.equal(buildLocationShareText(undefined), '');
    const text = buildLocationShareText({
      latitude: 37.3891,
      longitude: -5.9845,
      capturedAt: 1000,
    });
    assert.match(text, /Ubicación:/);
    assert.match(text, /https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=37\.3891%2C-5\.9845/);
  });
});
