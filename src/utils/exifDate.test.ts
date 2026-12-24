import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractExifCaptureTimestamp,
  extractExifGpsCoordinatesFromBuffer,
  extractExifMetadataFromFile,
  parseExifCaptureTimestampFromBuffer,
  parseExifDateString,
  parseExifMetadataFromBuffer,
  parseHeifExifMetadataFromBuffer,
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

function buildIsobmffBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payload, 8);
  return out;
}

function buildIsobmffFullBox(
  type: string,
  version: number,
  flags: number,
  payload: Uint8Array,
): Uint8Array {
  const full = new Uint8Array(4 + payload.length);
  full[0] = version;
  full[1] = (flags >> 16) & 0xff;
  full[2] = (flags >> 8) & 0xff;
  full[3] = flags & 0xff;
  full.set(payload, 4);
  return buildIsobmffBox(type, full);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function buildSyntheticHeicWithExif(options: {
  jpegOptions: Parameters<typeof buildSyntheticExifJpeg>[0];
  orientation?: number;
  constructionMethod?: 0 | 1;
  paddingBeforeExifBytes?: number;
  majorBrand?: string;
}): Uint8Array<ArrayBuffer> {
  const method = options.constructionMethod ?? 0;
  const brand = options.majorBrand ?? 'heic';
  const paddingBytes = options.paddingBeforeExifBytes ?? 0;

  // Reuse TIFF payload from buildSyntheticExifJpeg (starts at byte 12).
  const jpegBytes = new Uint8Array(buildSyntheticExifJpeg(options.jpegOptions));
  const segLen = (jpegBytes[4] << 8) | jpegBytes[5];
  const tiffLen = segLen - 8;
  const tiffBytes = jpegBytes.slice(12, 12 + tiffLen);

  // Build HEIF Exif item payload: 4-byte offset (0) + TIFF header bytes
  const exifItem = new Uint8Array(4 + tiffBytes.length);
  exifItem.set(tiffBytes, 4);

  // ftyp box
  const ftypPayload = new Uint8Array(12);
  for (let i = 0; i < 4; i++) ftypPayload[i] = brand.charCodeAt(i);
  ftypPayload.set([0x6d, 0x69, 0x66, 0x31], 8); // compatible: mif1
  const ftyp = buildIsobmffBox('ftyp', ftypPayload);

  // infe v2 for Exif item (item_ID = 2)
  const infePayload = new Uint8Array(8);
  const infeView = new DataView(infePayload.buffer);
  infeView.setUint16(0, 2, false);
  infeView.setUint16(2, 0, false);
  infePayload.set([0x45, 0x78, 0x69, 0x66], 4); // "Exif"
  const infe = buildIsobmffFullBox('infe', 2, 0, infePayload);

  // iinf v0
  const iinfPayload = new Uint8Array(2 + infe.length);
  new DataView(iinfPayload.buffer).setUint16(0, 1, false);
  iinfPayload.set(infe, 2);
  const iinf = buildIsobmffFullBox('iinf', 0, 0, iinfPayload);

  const buildIloc = (extentOffset: number) => {
    // iloc version 1: offset_size=4, length_size=4, base_offset_size=0, index_size=0
    const payload = new Uint8Array(2 + 2 + 2 + 2 + 2 + 2 + 4 + 4);
    const v = new DataView(payload.buffer);
    payload[0] = 0x44; // offset_size=4, length_size=4
    payload[1] = 0x00; // base_offset_size=0, index_size=0
    v.setUint16(2, 1, false); // item_count = 1
    v.setUint16(4, 2, false); // item_ID = 2
    v.setUint16(6, method, false); // construction_method
    v.setUint16(8, 0, false); // data_reference_index
    v.setUint16(10, 1, false); // extent_count = 1
    v.setUint32(12, extentOffset, false);
    v.setUint32(16, exifItem.length, false);
    return buildIsobmffFullBox('iloc', 1, 0, payload);
  };

  if (method === 1) {
    const idat = buildIsobmffBox('idat', exifItem);
    const iloc = buildIloc(0);
    const meta = buildIsobmffFullBox('meta', 0, 0, concatBytes([iinf, iloc, idat]));
    return concatBytes([ftyp, meta]);
  }

  // First build placeholder iloc to compute exact file offset for mdat payload.
  const placeholderIloc = buildIloc(0);
  const metaHeaderPlusChildren = 8 + 4 + iinf.length + placeholderIloc.length;
  const exifFileOffset = ftyp.length + metaHeaderPlusChildren + 8 + paddingBytes;
  const iloc = buildIloc(exifFileOffset);
  const meta = buildIsobmffFullBox('meta', 0, 0, concatBytes([iinf, iloc]));
  const padding = new Uint8Array(paddingBytes);
  const mdat = buildIsobmffBox('mdat', concatBytes([padding, exifItem]));
  return concatBytes([ftyp, meta, mdat]);
}

test('parseHeifExifMetadataFromBuffer and extractExifMetadataFromFile read HEIC date and GPS past 256 KB', async () => {
  const heicPast256k = buildSyntheticHeicWithExif({
    constructionMethod: 0,
    paddingBeforeExifBytes: 300 * 1024,
    majorBrand: 'heic',
    jpegOptions: {
      littleEndian: true,
      dateTimeOriginal: '2025:09:14 11:25:00',
      gps: {
        latRef: 'N',
        latDms: [37, 23, 20.76],
        lngRef: 'W',
        lngDms: [5, 59, 4.2],
      },
    },
  });

  const fromBuf = parseHeifExifMetadataFromBuffer(heicPast256k.buffer);
  assert.ok(fromBuf.capturedAt !== null);
  assert.equal(new Date(fromBuf.capturedAt!).getFullYear(), 2025);
  assert.equal(new Date(fromBuf.capturedAt!).getMonth(), 8);
  assert.equal(new Date(fromBuf.capturedAt!).getDate(), 14);
  assert.ok(fromBuf.gpsCoords !== null);
  assert.ok(Math.abs(fromBuf.gpsCoords!.latitude - 37.3891) < 0.001);
  assert.ok(Math.abs(fromBuf.gpsCoords!.longitude - -5.9845) < 0.001);

  const heicBlob = new Blob([heicPast256k], { type: '' });
  const fromBlob = await extractExifMetadataFromFile(heicBlob);
  assert.ok(fromBlob.capturedAt !== null);
  assert.ok(fromBlob.gpsCoords !== null);
  assert.ok(Math.abs(fromBlob.gpsCoords!.latitude - 37.3891) < 0.001);
  assert.ok(Math.abs(fromBlob.gpsCoords!.longitude - -5.9845) < 0.001);
});

test('extractExifMetadataFromFile reads HEIF idat Exif items and stays safe on malformed HEIC', async () => {
  const heifIdat = buildSyntheticHeicWithExif({
    constructionMethod: 1,
    majorBrand: 'mif1',
    jpegOptions: {
      littleEndian: false,
      dateTimeOriginal: '2024:03:02 16:40:00',
      gps: {
        latRef: 'S',
        latDms: [33, 52, 7.68],
        lngRef: 'E',
        lngDms: [151, 12, 33.48],
      },
    },
  });
  const meta = await extractExifMetadataFromFile(new Blob([heifIdat], { type: 'image/heif' }));
  assert.ok(meta.capturedAt !== null);
  assert.equal(new Date(meta.capturedAt!).getFullYear(), 2024);
  assert.ok(meta.gpsCoords !== null);
  assert.ok(Math.abs(meta.gpsCoords!.latitude - -33.8688) < 0.001);
  assert.ok(Math.abs(meta.gpsCoords!.longitude - 151.2093) < 0.001);

  // Malformed short HEIC header must never throw
  const badHeic = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]);
  const badMeta = await extractExifMetadataFromFile(new Blob([badHeic], { type: 'image/heic' }));
  assert.equal(badMeta.capturedAt, null);
  assert.equal(badMeta.gpsCoords, null);
});
