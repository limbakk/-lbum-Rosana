import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractExifCaptureTimestamp,
  extractExifGpsCoordinatesFromBuffer,
  parseExifCaptureTimestampFromBuffer,
  parseExifDateString,
  parseExifMetadataFromBuffer,
} from './exifDate';

/**
 * Construye un buffer JPEG mínimo con un segmento APP1 EXIF/TIFF sintético
 * para probar fechas y coordenadas GPS en little-endian (II) y big-endian (MM).
 */
function buildSyntheticExifJpeg(options: {
  littleEndian: boolean;
  dateTime?: string;
  dateTimeOriginal?: string;
  dateTimeDigitized?: string;
  gps?: {
    latRef: 'N' | 'S';
    latDms: [number, number, number];
    lngRef: 'E' | 'W';
    lngDms: [number, number, number];
    scale?: number;
  };
}): ArrayBuffer {
  const { littleEndian, dateTime, dateTimeOriginal, dateTimeDigitized, gps } = options;

  const ifd0Entries: Array<{
    tag: number;
    type: number;
    count: number;
    value?: number;
    ascii?: string;
    inlineBytes?: number[];
  }> = [];
  if (dateTime) {
    ifd0Entries.push({ tag: 0x0132, type: 2, count: dateTime.length + 1, ascii: dateTime });
  }
  const hasExifIfd = Boolean(dateTimeOriginal || dateTimeDigitized);
  if (hasExifIfd) {
    ifd0Entries.push({ tag: 0x8769, type: 4, count: 1, value: 0 });
  }
  const hasGpsIfd = Boolean(gps);
  if (hasGpsIfd) {
    ifd0Entries.push({ tag: 0x8825, type: 4, count: 1, value: 0 });
  }

  const exifEntries: Array<{ tag: number; type: number; count: number; ascii: string }> = [];
  if (dateTimeOriginal) {
    exifEntries.push({ tag: 0x9003, type: 2, count: dateTimeOriginal.length + 1, ascii: dateTimeOriginal });
  }
  if (dateTimeDigitized) {
    exifEntries.push({ tag: 0x9004, type: 2, count: dateTimeDigitized.length + 1, ascii: dateTimeDigitized });
  }

  const gpsScale = gps?.scale ?? 1000;
  const gpsEntries: Array<{
    tag: number;
    type: number;
    count: number;
    inlineBytes?: number[];
    rationals?: Array<[number, number]>;
  }> = [];
  if (gps) {
    gpsEntries.push({
      tag: 0x0001,
      type: 2,
      count: 2,
      inlineBytes: [gps.latRef.charCodeAt(0), 0, 0, 0],
    });
    gpsEntries.push({
      tag: 0x0002,
      type: 5,
      count: 3,
      rationals: gps.latDms.map((v) => [Math.round(v * gpsScale), gpsScale]),
    });
    gpsEntries.push({
      tag: 0x0003,
      type: 2,
      count: 2,
      inlineBytes: [gps.lngRef.charCodeAt(0), 0, 0, 0],
    });
    gpsEntries.push({
      tag: 0x0004,
      type: 5,
      count: 3,
      rationals: gps.lngDms.map((v) => [Math.round(v * gpsScale), gpsScale]),
    });
  }

  const ifd0Offset = 8;
  const ifd0Size = 2 + ifd0Entries.length * 12 + 4;
  const exifIfdOffset = ifd0Offset + ifd0Size;
  const exifIfdSize = hasExifIfd ? 2 + exifEntries.length * 12 + 4 : 0;
  const gpsIfdOffset = exifIfdOffset + exifIfdSize;
  const gpsIfdSize = hasGpsIfd ? 2 + gpsEntries.length * 12 + 4 : 0;
  let dataCursor = gpsIfdOffset + gpsIfdSize;

  const asciiChunks: Array<{ offset: number; text: string }> = [];
  for (const entry of ifd0Entries) {
    if (entry.ascii !== undefined) {
      asciiChunks.push({ offset: dataCursor, text: entry.ascii });
      entry.value = dataCursor;
      dataCursor += entry.count;
    } else if (entry.tag === 0x8769) {
      entry.value = exifIfdOffset;
    } else if (entry.tag === 0x8825) {
      entry.value = gpsIfdOffset;
    }
  }
  const exifOffsets: number[] = [];
  for (const entry of exifEntries) {
    asciiChunks.push({ offset: dataCursor, text: entry.ascii });
    exifOffsets.push(dataCursor);
    dataCursor += entry.count;
  }

  const rationalChunks: Array<{ offset: number; values: Array<[number, number]> }> = [];
  const gpsOffsets: number[] = [];
  for (const entry of gpsEntries) {
    if (entry.rationals) {
      rationalChunks.push({ offset: dataCursor, values: entry.rationals });
      gpsOffsets.push(dataCursor);
      dataCursor += entry.rationals.length * 8;
    } else {
      gpsOffsets.push(0);
    }
  }

  const tiffSize = dataCursor;
  const app1PayloadSize = 6 + tiffSize;
  const segmentLength = 2 + app1PayloadSize;
  const totalSize = 2 + 2 + segmentLength + 2;

  const buf = new ArrayBuffer(totalSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  view.setUint16(0, 0xffd8, false);
  view.setUint16(2, 0xffe1, false);
  view.setUint16(4, segmentLength, false);
  bytes.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6);

  const tiffStart = 12;
  view.setUint16(tiffStart, littleEndian ? 0x4949 : 0x4d4d, false);
  view.setUint16(tiffStart + 2, 0x002a, littleEndian);
  view.setUint32(tiffStart + 4, ifd0Offset, littleEndian);

  view.setUint16(tiffStart + ifd0Offset, ifd0Entries.length, littleEndian);
  ifd0Entries.forEach((entry, i) => {
    const pos = tiffStart + ifd0Offset + 2 + i * 12;
    view.setUint16(pos, entry.tag, littleEndian);
    view.setUint16(pos + 2, entry.type, littleEndian);
    view.setUint32(pos + 4, entry.count, littleEndian);
    view.setUint32(pos + 8, entry.value ?? 0, littleEndian);
  });

  if (hasExifIfd) {
    view.setUint16(tiffStart + exifIfdOffset, exifEntries.length, littleEndian);
    exifEntries.forEach((entry, i) => {
      const pos = tiffStart + exifIfdOffset + 2 + i * 12;
      view.setUint16(pos, entry.tag, littleEndian);
      view.setUint16(pos + 2, entry.type, littleEndian);
      view.setUint32(pos + 4, entry.count, littleEndian);
      view.setUint32(pos + 8, exifOffsets[i], littleEndian);
    });
  }

  if (hasGpsIfd) {
    view.setUint16(tiffStart + gpsIfdOffset, gpsEntries.length, littleEndian);
    gpsEntries.forEach((entry, i) => {
      const pos = tiffStart + gpsIfdOffset + 2 + i * 12;
      view.setUint16(pos, entry.tag, littleEndian);
      view.setUint16(pos + 2, entry.type, littleEndian);
      view.setUint32(pos + 4, entry.count, littleEndian);
      if (entry.inlineBytes) {
        bytes.set(entry.inlineBytes, pos + 8);
      } else {
        view.setUint32(pos + 8, gpsOffsets[i], littleEndian);
      }
    });
  }

  for (const chunk of asciiChunks) {
    for (let i = 0; i < chunk.text.length; i++) {
      bytes[tiffStart + chunk.offset + i] = chunk.text.charCodeAt(i);
    }
    bytes[tiffStart + chunk.offset + chunk.text.length] = 0;
  }

  for (const chunk of rationalChunks) {
    chunk.values.forEach(([num, den], idx) => {
      const off = tiffStart + chunk.offset + idx * 8;
      view.setUint32(off, num, littleEndian);
      view.setUint32(off + 4, den, littleEndian);
    });
  }

  view.setUint16(totalSize - 2, 0xffd9, false);
  return buf;
}

test('parseExifDateString parses valid EXIF timestamps and rejects placeholders or invalid dates', () => {
  const valid = parseExifDateString('2024:11:18 17:42:09');
  assert.ok(valid !== null);
  const d = new Date(valid!);
  assert.equal(d.getFullYear(), 2024);
  assert.equal(d.getMonth(), 10);
  assert.equal(d.getDate(), 18);

  assert.equal(parseExifDateString('0000:00:00 00:00:00'), null);
  assert.equal(parseExifDateString('2024:02:31 12:00:00'), null);
  assert.equal(parseExifDateString('no-es-fecha'), null);
  assert.equal(parseExifDateString(undefined), null);
});

test('parseExifCaptureTimestampFromBuffer supports little-endian and big-endian JPEG EXIF priority', () => {
  const leBuf = buildSyntheticExifJpeg({
    littleEndian: true,
    dateTime: '2025:08:01 10:00:00',
    dateTimeDigitized: '2024:06:15 09:00:00',
    dateTimeOriginal: '2023:04:12 08:30:00',
  });
  const leDate = new Date(parseExifCaptureTimestampFromBuffer(leBuf)!);
  assert.equal(leDate.getFullYear(), 2023);
  assert.equal(leDate.getMonth(), 3);
  assert.equal(leDate.getDate(), 12);

  const beDigitized = buildSyntheticExifJpeg({
    littleEndian: false,
    dateTime: '2025:08:01 10:00:00',
    dateTimeDigitized: '2024:10:05 14:20:00',
  });
  const beDate = new Date(parseExifCaptureTimestampFromBuffer(beDigitized)!);
  assert.equal(beDate.getFullYear(), 2024);
  assert.equal(beDate.getMonth(), 9);
  assert.equal(beDate.getDate(), 5);

  const dtOnly = buildSyntheticExifJpeg({
    littleEndian: false,
    dateTime: '2022:12:24 21:00:00',
  });
  const dtDate = new Date(parseExifCaptureTimestampFromBuffer(dtOnly)!);
  assert.equal(dtDate.getFullYear(), 2022);
  assert.equal(dtDate.getMonth(), 11);
  assert.equal(dtDate.getDate(), 24);
});

test('extractExifGpsCoordinatesFromBuffer parses N/S/E/W coordinates in II and MM and rejects (0,0)', () => {
  // Seville (37.3891 N, 5.9845 W) in little-endian
  const sevilleBuf = buildSyntheticExifJpeg({
    littleEndian: true,
    dateTimeOriginal: '2025:05:10 18:20:00',
    gps: {
      latRef: 'N',
      latDms: [37, 23, 20.76],
      lngRef: 'W',
      lngDms: [5, 59, 4.2],
    },
  });
  const meta = parseExifMetadataFromBuffer(sevilleBuf);
  assert.ok(meta.capturedAt !== null);
  assert.ok(meta.gpsCoords !== null);
  assert.ok(Math.abs(meta.gpsCoords!.latitude - 37.3891) < 0.001);
  assert.ok(Math.abs(meta.gpsCoords!.longitude - -5.9845) < 0.001);

  // Southern + Eastern hemisphere (Buenos Aires-ish S, Sydney E) in big-endian
  const seBuf = buildSyntheticExifJpeg({
    littleEndian: false,
    gps: {
      latRef: 'S',
      latDms: [33, 52, 7.68],
      lngRef: 'E',
      lngDms: [151, 12, 33.48],
    },
  });
  const coords = extractExifGpsCoordinatesFromBuffer(seBuf);
  assert.ok(coords !== null);
  assert.ok(Math.abs(coords!.latitude - -33.8688) < 0.001);
  assert.ok(Math.abs(coords!.longitude - 151.2093) < 0.001);

  // Reject (0,0) null-island placeholder
  const zeroBuf = buildSyntheticExifJpeg({
    littleEndian: true,
    gps: {
      latRef: 'N',
      latDms: [0, 0, 0],
      lngRef: 'E',
      lngDms: [0, 0, 0],
    },
  });
  assert.equal(extractExifGpsCoordinatesFromBuffer(zeroBuf), null);

  // Reject out-of-range latitude
  const badBuf = buildSyntheticExifJpeg({
    littleEndian: true,
    gps: {
      latRef: 'N',
      latDms: [120, 0, 0],
      lngRef: 'W',
      lngDms: [5, 0, 0],
    },
  });
  assert.equal(extractExifGpsCoordinatesFromBuffer(badBuf), null);
});

test('parseExifCaptureTimestampFromBuffer and extractExifCaptureTimestamp stay safe for PNG and malformed inputs', async () => {
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  assert.equal(parseExifCaptureTimestampFromBuffer(pngBytes.buffer), null);
  assert.equal(extractExifGpsCoordinatesFromBuffer(pngBytes.buffer), null);

  const truncatedJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40, 0x45, 0x78]);
  assert.equal(parseExifCaptureTimestampFromBuffer(truncatedJpeg.buffer), null);
  assert.equal(extractExifGpsCoordinatesFromBuffer(truncatedJpeg.buffer), null);

  const pngBlob = new Blob([pngBytes], { type: 'image/png' });
  assert.equal(await extractExifCaptureTimestamp(pngBlob), null);

  const validJpegBuf = buildSyntheticExifJpeg({
    littleEndian: true,
    dateTimeOriginal: '2026:07:19 19:15:00',
  });
  const jpegBlob = new Blob([validJpegBuf], { type: 'image/jpeg' });
  const extracted = await extractExifCaptureTimestamp(jpegBlob);
  assert.ok(extracted !== null);
  assert.equal(new Date(extracted!).getFullYear(), 2026);
  assert.equal(new Date(extracted!).getMonth(), 6);
});
