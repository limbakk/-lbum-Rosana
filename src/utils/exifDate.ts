import type { PhotoCoordinates } from '../types/album';

/**
 * Lector local sin dependencias para extraer únicamente la fecha original de captura
 * y las coordenadas GPS incrustadas desde metadatos EXIF de imágenes JPEG,
 * sin modificar ni recodificar los bytes originales.
 */

const EXIF_TAG_ORIENTATION = 0x0112;
const EXIF_TAG_DATETIME = 0x0132;
const EXIF_TAG_EXIF_IFD_POINTER = 0x8769;
const EXIF_TAG_GPS_IFD_POINTER = 0x8825;
const EXIF_TAG_DATETIME_ORIGINAL = 0x9003;
const EXIF_TAG_DATETIME_DIGITIZED = 0x9004;

const GPS_TAG_LATITUDE_REF = 0x0001;
const GPS_TAG_LATITUDE = 0x0002;
const GPS_TAG_LONGITUDE_REF = 0x0003;
const GPS_TAG_LONGITUDE = 0x0004;

const MAX_EXIF_SCAN_BYTES = 256 * 1024;
const MAX_ISOBMFF_META_BYTES = 4 * 1024 * 1024;
const MAX_ISOBMFF_EXIF_ITEM_BYTES = 512 * 1024;

export interface ExifExtractedMetadata {
  capturedAt: number | null;
  gpsCoords: PhotoCoordinates | null;
  orientation?: number;
}

function readAscii(view: DataView, offset: number, length: number): string {
  if (offset < 0 || offset + length > view.byteLength) {
    return '';
  }
  let result = '';
  for (let i = 0; i < length; i++) {
    const code = view.getUint8(offset + i);
    if (code === 0) {
      break;
    }
    result += String.fromCharCode(code);
  }
  return result.trim();
}

function readFourCCFromView(view: DataView, offset: number): string {
  if (offset < 0 || offset + 4 > view.byteLength) {
    return '';
  }
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function readUnsignedIntBE(view: DataView, offset: number, byteSize: number): number | null {
  if (byteSize === 0) {
    return 0;
  }
  if (offset < 0 || offset + byteSize > view.byteLength) {
    return null;
  }
  let value = 0;
  for (let i = 0; i < byteSize; i++) {
    value = value * 256 + view.getUint8(offset + i);
  }
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Convierte una cadena de fecha EXIF estándar ("YYYY:MM:DD HH:MM:SS") a timestamp local.
 * Devuelve `null` si el formato es inválido o corresponde a un valor vacío ("0000:00:00...").
 */
export function parseExifDateString(raw: string | null | undefined): number | null {
  if (!raw) {
    return null;
  }
  const match = raw
    .trim()
    .match(/^(\d{4}):(\d{2}):(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? '12');
  const minute = Number(match[5] ?? '0');
  const second = Number(match[6] ?? '0');

  if (
    year < 1850 ||
    year > 2150 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const parsed = new Date(year, month - 1, day, hour, minute, second);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed.getTime();
}

function readIfdString(
  view: DataView,
  tiffStart: number,
  entryOffset: number,
  littleEndian: boolean,
): string {
  if (entryOffset + 12 > view.byteLength) {
    return '';
  }
  const type = view.getUint16(entryOffset + 2, littleEndian);
  const count = view.getUint32(entryOffset + 4, littleEndian);
  // Tipo 2 = ASCII
  if (type !== 2 || count === 0 || count > 64) {
    return '';
  }
  if (count <= 4) {
    return readAscii(view, entryOffset + 8, count);
  }
  const valueOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
  return readAscii(view, valueOffset, count);
}

function readGpsDmsRational(
  view: DataView,
  tiffStart: number,
  entryOffset: number,
  littleEndian: boolean,
): number | null {
  if (entryOffset + 12 > view.byteLength) {
    return null;
  }
  const type = view.getUint16(entryOffset + 2, littleEndian);
  const count = view.getUint32(entryOffset + 4, littleEndian);
  // Tipo 5 = RATIONAL (2× uint32 numerator/denominator), 3 elementos = grados/minutos/segundos
  if (type !== 5 || count < 3) {
    return null;
  }
  const valueOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
  if (valueOffset < 0 || valueOffset + 24 > view.byteLength) {
    return null;
  }

  const rationals: number[] = [];
  for (let i = 0; i < 3; i++) {
    const pos = valueOffset + i * 8;
    const num = view.getUint32(pos, littleEndian);
    const den = view.getUint32(pos + 4, littleEndian);
    if (den === 0) {
      return null;
    }
    const val = num / den;
    if (!Number.isFinite(val)) {
      return null;
    }
    rationals.push(val);
  }

  return rationals[0] + rationals[1] / 60 + rationals[2] / 3600;
}

function parseGpsIfd(
  view: DataView,
  tiffStart: number,
  gpsIfdOffset: number,
  littleEndian: boolean,
  capturedAt: number | null,
): PhotoCoordinates | null {
  if (gpsIfdOffset < 0 || gpsIfdOffset + 2 > view.byteLength) {
    return null;
  }
  const entryCount = view.getUint16(gpsIfdOffset, littleEndian);
  let latRef = '';
  let lngRef = '';
  let latAbs: number | null = null;
  let lngAbs: number | null = null;

  for (let i = 0; i < entryCount; i++) {
    const entryOffset = gpsIfdOffset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) {
      break;
    }
    const tag = view.getUint16(entryOffset, littleEndian);
    if (tag === GPS_TAG_LATITUDE_REF) {
      latRef = readIfdString(view, tiffStart, entryOffset, littleEndian).toUpperCase();
    } else if (tag === GPS_TAG_LONGITUDE_REF) {
      lngRef = readIfdString(view, tiffStart, entryOffset, littleEndian).toUpperCase();
    } else if (tag === GPS_TAG_LATITUDE) {
      latAbs = readGpsDmsRational(view, tiffStart, entryOffset, littleEndian);
    } else if (tag === GPS_TAG_LONGITUDE) {
      lngAbs = readGpsDmsRational(view, tiffStart, entryOffset, littleEndian);
    }
  }

  if (latAbs === null || lngAbs === null) {
    return null;
  }
  // Descarta coordenadas nulas (0,0) típicas de metadatos vacíos.
  if (latAbs === 0 && lngAbs === 0) {
    return null;
  }
  const latitude = latRef.startsWith('S') ? -latAbs : latAbs;
  const longitude = lngRef.startsWith('W') ? -lngAbs : lngAbs;
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
    capturedAt: capturedAt ?? Date.now(),
  };
}

function parseTiffExifMetadata(
  view: DataView,
  tiffStart: number,
): ExifExtractedMetadata {
  if (tiffStart < 0 || tiffStart + 8 > view.byteLength) {
    return { capturedAt: null, gpsCoords: null };
  }
  const endianTag = view.getUint16(tiffStart, false);
  const littleEndian =
    endianTag === 0x4949 ? true : endianTag === 0x4d4d ? false : null;
  if (littleEndian === null) {
    return { capturedAt: null, gpsCoords: null };
  }
  if (view.getUint16(tiffStart + 2, littleEndian) !== 0x002a) {
    return { capturedAt: null, gpsCoords: null };
  }

  const ifd0Offset = tiffStart + view.getUint32(tiffStart + 4, littleEndian);
  if (ifd0Offset + 2 > view.byteLength) {
    return { capturedAt: null, gpsCoords: null };
  }

  const entryCount = view.getUint16(ifd0Offset, littleEndian);
  let exifIfdOffset: number | null = null;
  let gpsIfdOffset: number | null = null;
  let fallbackDateTime: number | null = null;
  let orientation: number | undefined;

  for (let i = 0; i < entryCount; i++) {
    const entryOffset = ifd0Offset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) {
      break;
    }
    const tag = view.getUint16(entryOffset, littleEndian);
    if (tag === EXIF_TAG_EXIF_IFD_POINTER) {
      exifIfdOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
    } else if (tag === EXIF_TAG_GPS_IFD_POINTER) {
      gpsIfdOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
    } else if (tag === EXIF_TAG_DATETIME) {
      fallbackDateTime = parseExifDateString(
        readIfdString(view, tiffStart, entryOffset, littleEndian),
      );
    } else if (tag === EXIF_TAG_ORIENTATION) {
      const value = view.getUint16(entryOffset + 8, littleEndian);
      if (value >= 1 && value <= 8) {
        orientation = value;
      }
    }
  }

  let capturedAt: number | null = null;
  if (exifIfdOffset !== null && exifIfdOffset + 2 <= view.byteLength) {
    const exifEntryCount = view.getUint16(exifIfdOffset, littleEndian);
    let originalDate: number | null = null;
    let digitizedDate: number | null = null;

    for (let i = 0; i < exifEntryCount; i++) {
      const entryOffset = exifIfdOffset + 2 + i * 12;
      if (entryOffset + 12 > view.byteLength) {
        break;
      }
      const tag = view.getUint16(entryOffset, littleEndian);
      if (tag === EXIF_TAG_DATETIME_ORIGINAL) {
        originalDate = parseExifDateString(
          readIfdString(view, tiffStart, entryOffset, littleEndian),
        );
      } else if (tag === EXIF_TAG_DATETIME_DIGITIZED) {
        digitizedDate = parseExifDateString(
          readIfdString(view, tiffStart, entryOffset, littleEndian),
        );
      }
    }

    capturedAt = originalDate ?? digitizedDate ?? fallbackDateTime;
  } else {
    capturedAt = fallbackDateTime;
  }

  const gpsCoords =
    gpsIfdOffset !== null
      ? parseGpsIfd(view, tiffStart, gpsIfdOffset, littleEndian, capturedAt)
      : null;

  return {
    capturedAt,
    gpsCoords,
    ...(orientation !== undefined ? { orientation } : {}),
  };
}

/**
 * Extrae conjuntamente fecha de captura, coordenadas GPS y orientación EXIF
 * desde un `ArrayBuffer` JPEG con encabezado EXIF/TIFF. Nunca lanza errores.
 */
export function parseExifMetadataFromBuffer(buffer: ArrayBuffer): ExifExtractedMetadata {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12) {
      return { capturedAt: null, gpsCoords: null };
    }
    // Firma JPEG SOI (0xFF 0xD8)
    if (view.getUint16(0, false) !== 0xffd8) {
      return { capturedAt: null, gpsCoords: null };
    }

    let offset = 2;
    while (offset + 4 <= view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;

      if (marker === 0xffda || marker === 0xffd9) {
        break;
      }
      if ((marker & 0xff00) !== 0xff00) {
        break;
      }
      if (offset + 2 > view.byteLength) {
        break;
      }

      const segmentLength = view.getUint16(offset, false);
      if (segmentLength < 2 || offset + segmentLength > view.byteLength) {
        break;
      }

      if (marker === 0xffe1 && segmentLength >= 14) {
        const exifHeader = readAscii(view, offset + 2, 6);
        if (exifHeader === 'Exif') {
          return parseTiffExifMetadata(view, offset + 8);
        }
      }

      offset += segmentLength;
    }
  } catch {
    return { capturedAt: null, gpsCoords: null };
  }

  return { capturedAt: null, gpsCoords: null };
}

interface IsobmffBoxHeader {
  type: string;
  headerSize: number;
  boxSize: number;
  payloadStart: number;
  end: number;
}

function readBoxHeader(
  view: DataView,
  offset: number,
  containerEnd: number,
): IsobmffBoxHeader | null {
  if (offset < 0 || offset + 8 > containerEnd) {
    return null;
  }
  const size32 = view.getUint32(offset, false);
  const type = readFourCCFromView(view, offset + 4);
  if (!type) {
    return null;
  }

  let headerSize = 8;
  let boxSize = size32;
  if (size32 === 1) {
    if (offset + 16 > containerEnd) {
      return null;
    }
    const high = view.getUint32(offset + 8, false);
    const low = view.getUint32(offset + 12, false);
    const size64 = high * 0x100000000 + low;
    if (!Number.isSafeInteger(size64) || size64 < 16) {
      return null;
    }
    headerSize = 16;
    boxSize = size64;
  } else if (size32 === 0) {
    boxSize = containerEnd - offset;
  } else if (size32 < 8) {
    return null;
  }

  const end = Math.min(containerEnd, offset + boxSize);
  const payloadStart = offset + headerSize;
  if (end <= offset || payloadStart > end) {
    return null;
  }

  return { type, headerSize, boxSize, payloadStart, end };
}

interface ExifItemLocation {
  constructionMethod: number;
  extents: Array<{ offset: number; length: number }>;
}

function parseExifItemFromMetaPayload(
  metaView: DataView,
  metaPayloadStart: number,
  metaEnd: number,
): { location: ExifItemLocation | null; idatRange: { start: number; end: number } | null } {
  // `meta` is a FullBox: skip 4 bytes (version + flags).
  let pos = metaPayloadStart + 4;
  if (pos >= metaEnd) {
    return { location: null, idatRange: null };
  }

  const exifItemIds = new Set<number>();
  let ilocBox: IsobmffBoxHeader | null = null;
  let idatRange: { start: number; end: number } | null = null;

  while (pos + 8 <= metaEnd) {
    const box = readBoxHeader(metaView, pos, metaEnd);
    if (!box) {
      break;
    }

    if (box.type === 'iinf' && box.payloadStart + 4 <= box.end) {
      const version = metaView.getUint8(box.payloadStart);
      let cursor = box.payloadStart + 4;
      let entryCount = 0;
      if (version === 0) {
        if (cursor + 2 <= box.end) {
          entryCount = metaView.getUint16(cursor, false);
          cursor += 2;
        }
      } else {
        if (cursor + 4 <= box.end) {
          entryCount = metaView.getUint32(cursor, false);
          cursor += 4;
        }
      }

      for (let i = 0; i < entryCount && cursor + 8 <= box.end; i++) {
        const infe = readBoxHeader(metaView, cursor, box.end);
        if (!infe) {
          break;
        }
        if (infe.type === 'infe' && infe.payloadStart + 4 <= infe.end) {
          const infeVer = metaView.getUint8(infe.payloadStart);
          const p = infe.payloadStart + 4;
          if (infeVer === 2 && p + 8 <= infe.end) {
            const itemId = metaView.getUint16(p, false);
            const itemType = readFourCCFromView(metaView, p + 4);
            if (itemType === 'Exif') {
              exifItemIds.add(itemId);
            }
          } else if (infeVer === 3 && p + 10 <= infe.end) {
            const itemId = metaView.getUint32(p, false);
            const itemType = readFourCCFromView(metaView, p + 6);
            if (itemType === 'Exif') {
              exifItemIds.add(itemId);
            }
          }
        }
        cursor = infe.end;
      }
    } else if (box.type === 'iloc') {
      ilocBox = box;
    } else if (box.type === 'idat') {
      idatRange = { start: box.payloadStart, end: box.end };
    }

    pos = box.end;
  }

  if (exifItemIds.size === 0 || !ilocBox || ilocBox.payloadStart + 8 > ilocBox.end) {
    return { location: null, idatRange };
  }

  const version = metaView.getUint8(ilocBox.payloadStart);
  const sizesByte1 = metaView.getUint8(ilocBox.payloadStart + 4);
  const sizesByte2 = metaView.getUint8(ilocBox.payloadStart + 5);
  const offsetSize = (sizesByte1 >> 4) & 0x0f;
  const lengthSize = sizesByte1 & 0x0f;
  const baseOffsetSize = (sizesByte2 >> 4) & 0x0f;
  const indexSize = version === 1 || version === 2 ? sizesByte2 & 0x0f : 0;

  let cursor = ilocBox.payloadStart + 6;
  let itemCount = 0;
  if (version < 2) {
    if (cursor + 2 > ilocBox.end) return { location: null, idatRange };
    itemCount = metaView.getUint16(cursor, false);
    cursor += 2;
  } else {
    if (cursor + 4 > ilocBox.end) return { location: null, idatRange };
    itemCount = metaView.getUint32(cursor, false);
    cursor += 4;
  }

  for (let i = 0; i < itemCount && cursor < ilocBox.end; i++) {
    let itemId: number;
    if (version < 2) {
      if (cursor + 2 > ilocBox.end) break;
      itemId = metaView.getUint16(cursor, false);
      cursor += 2;
    } else {
      if (cursor + 4 > ilocBox.end) break;
      itemId = metaView.getUint32(cursor, false);
      cursor += 4;
    }

    let constructionMethod = 0;
    if (version === 1 || version === 2) {
      if (cursor + 2 > ilocBox.end) break;
      constructionMethod = metaView.getUint16(cursor, false) & 0x0f;
      cursor += 2;
    }

    if (cursor + 2 > ilocBox.end) break;
    cursor += 2; // data_reference_index

    const baseOffset = readUnsignedIntBE(metaView, cursor, baseOffsetSize);
    if (baseOffset === null) break;
    cursor += baseOffsetSize;

    if (cursor + 2 > ilocBox.end) break;
    const extentCount = metaView.getUint16(cursor, false);
    cursor += 2;

    const extents: Array<{ offset: number; length: number }> = [];
    let valid = true;
    for (let e = 0; e < extentCount; e++) {
      if (indexSize > 0) {
        if (cursor + indexSize > ilocBox.end) {
          valid = false;
          break;
        }
        cursor += indexSize;
      }
      const extOffset = readUnsignedIntBE(metaView, cursor, offsetSize);
      if (extOffset === null) {
        valid = false;
        break;
      }
      cursor += offsetSize;
      const extLength = readUnsignedIntBE(metaView, cursor, lengthSize);
      if (extLength === null) {
        valid = false;
        break;
      }
      cursor += lengthSize;

      extents.push({ offset: baseOffset + extOffset, length: extLength });
    }

    if (!valid) {
      break;
    }

    if (exifItemIds.has(itemId) && extents.length > 0) {
      return {
        location: { constructionMethod, extents },
        idatRange,
      };
    }
  }

  return { location: null, idatRange };
}

function parseHeifExifItemPayload(buffer: ArrayBuffer): ExifExtractedMetadata {
  const view = new DataView(buffer);
  if (view.byteLength < 12) {
    return { capturedAt: null, gpsCoords: null };
  }
  // ISO/IEC 23008-12 Annex A.2.1: first 4 bytes are big-endian offset to TIFF header.
  const tiffOffsetAfterPrefix = view.getUint32(0, false);
  let tiffStart = 4 + tiffOffsetAfterPrefix;
  if (tiffStart + 8 > view.byteLength) {
    return { capturedAt: null, gpsCoords: null };
  }
  if (readAscii(view, tiffStart, 6) === 'Exif') {
    tiffStart += 6;
  }
  return parseTiffExifMetadata(view, tiffStart);
}

/**
 * Extrae metadatos EXIF (fecha original, GPS y orientación) desde un `ArrayBuffer`
 * ISOBMFF (HEIC/HEIF). Nunca lanza errores.
 */
export function parseHeifExifMetadataFromBuffer(buffer: ArrayBuffer): ExifExtractedMetadata {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 24 || readFourCCFromView(view, 4) !== 'ftyp') {
      return { capturedAt: null, gpsCoords: null };
    }

    let pos = 0;
    while (pos + 8 <= view.byteLength) {
      const box = readBoxHeader(view, pos, view.byteLength);
      if (!box) {
        break;
      }
      if (box.type === 'meta') {
        const { location, idatRange } = parseExifItemFromMetaPayload(
          view,
          box.payloadStart,
          box.end,
        );
        if (!location || location.extents.length === 0) {
          return { capturedAt: null, gpsCoords: null };
        }
        const totalLength = location.extents.reduce((sum, ext) => sum + ext.length, 0);
        if (totalLength <= 0 || totalLength > MAX_ISOBMFF_EXIF_ITEM_BYTES) {
          return { capturedAt: null, gpsCoords: null };
        }

        const assembled = new Uint8Array(totalLength);
        let writeCursor = 0;
        for (const ext of location.extents) {
          const base =
            location.constructionMethod === 1 && idatRange ? idatRange.start : 0;
          const start = base + ext.offset;
          const end = start + ext.length;
          if (start < 0 || end > view.byteLength) {
            return { capturedAt: null, gpsCoords: null };
          }
          assembled.set(new Uint8Array(buffer, start, ext.length), writeCursor);
          writeCursor += ext.length;
        }
        return parseHeifExifItemPayload(assembled.buffer);
      }
      pos = box.end;
    }
  } catch {
    return { capturedAt: null, gpsCoords: null };
  }

  return { capturedAt: null, gpsCoords: null };
}

async function extractHeifExifMetadataFromBlob(
  file: Blob,
): Promise<ExifExtractedMetadata> {
  let pos = 0;
  const fileSize = file.size;
  let steps = 0;

  while (pos + 8 <= fileSize && steps < 64) {
    steps += 1;
    const headerBuf = await file.slice(pos, Math.min(fileSize, pos + 16)).arrayBuffer();
    const headerView = new DataView(headerBuf);
    if (headerView.byteLength < 8) {
      break;
    }

    const size32 = headerView.getUint32(0, false);
    const type = readFourCCFromView(headerView, 4);
    let headerSize = 8;
    let boxSize = size32;
    if (size32 === 1) {
      if (headerView.byteLength < 16) break;
      const high = headerView.getUint32(8, false);
      const low = headerView.getUint32(12, false);
      boxSize = high * 0x100000000 + low;
      headerSize = 16;
    } else if (size32 === 0) {
      boxSize = fileSize - pos;
    } else if (size32 < 8) {
      break;
    }

    const end = Math.min(fileSize, pos + boxSize);
    if (end <= pos) {
      break;
    }

    if (type === 'meta') {
      const metaSize = end - pos;
      if (metaSize > MAX_ISOBMFF_META_BYTES) {
        return { capturedAt: null, gpsCoords: null };
      }
      const metaBuf = await file.slice(pos, end).arrayBuffer();
      const metaView = new DataView(metaBuf);
      const { location, idatRange } = parseExifItemFromMetaPayload(
        metaView,
        headerSize,
        metaBuf.byteLength,
      );
      if (!location || location.extents.length === 0) {
        return { capturedAt: null, gpsCoords: null };
      }
      const totalLength = location.extents.reduce((sum, ext) => sum + ext.length, 0);
      if (totalLength <= 0 || totalLength > MAX_ISOBMFF_EXIF_ITEM_BYTES) {
        return { capturedAt: null, gpsCoords: null };
      }

      const assembled = new Uint8Array(totalLength);
      let writeCursor = 0;
      for (const ext of location.extents) {
        const start =
          location.constructionMethod === 1 && idatRange
            ? pos + idatRange.start + ext.offset
            : ext.offset;
        const extEnd = start + ext.length;
        if (start < 0 || extEnd > fileSize) {
          return { capturedAt: null, gpsCoords: null };
        }
        const chunk = new Uint8Array(await file.slice(start, extEnd).arrayBuffer());
        assembled.set(chunk, writeCursor);
        writeCursor += chunk.byteLength;
      }
      return parseHeifExifItemPayload(assembled.buffer);
    }

    pos = end;
  }

  return { capturedAt: null, gpsCoords: null };
}

/**
 * Compatibilidad directa: devuelve solo la fecha de captura EXIF.
 */
export function parseExifCaptureTimestampFromBuffer(buffer: ArrayBuffer): number | null {
  return parseExifMetadataFromBuffer(buffer).capturedAt;
}

/**
 * Devuelve solo las coordenadas GPS EXIF de un `ArrayBuffer` JPEG.
 */
export function extractExifGpsCoordinatesFromBuffer(buffer: ArrayBuffer): PhotoCoordinates | null {
  return parseExifMetadataFromBuffer(buffer).gpsCoords;
}

/**
 * Lee selectivamente los metadatos EXIF (fecha original, GPS y orientación) desde
 * archivos JPEG o HEIC/HEIF locales sin alterar ni subir el archivo completo.
 */
export async function extractExifMetadataFromFile(
  file: Blob,
): Promise<ExifExtractedMetadata> {
  if (!file || typeof file.slice !== 'function' || file.size < 12) {
    return { capturedAt: null, gpsCoords: null };
  }
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    // Firma JPEG SOI (0xFF 0xD8)
    if (head.length >= 2 && head[0] === 0xff && head[1] === 0xd8) {
      const slice = file.slice(0, MAX_EXIF_SCAN_BYTES);
      const buffer = await slice.arrayBuffer();
      return parseExifMetadataFromBuffer(buffer);
    }
    // Firma ISOBMFF (ftyp) para HEIC/HEIF/AVIF
    if (
      head.length >= 8 &&
      head[4] === 0x66 && // f
      head[5] === 0x74 && // t
      head[6] === 0x79 && // y
      head[7] === 0x70    // p
    ) {
      return await extractHeifExifMetadataFromBlob(file);
    }
  } catch {
    return { capturedAt: null, gpsCoords: null };
  }

  return { capturedAt: null, gpsCoords: null };
}

/**
 * Lee selectivamente la fecha EXIF desde un archivo local JPEG o HEIC/HEIF.
 */
export async function extractExifCaptureTimestamp(
  file: Blob,
): Promise<number | null> {
  const { capturedAt } = await extractExifMetadataFromFile(file);
  return capturedAt;
}
