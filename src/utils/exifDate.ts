import type { PhotoCoordinates } from '../types/album';

/**
 * Lector local sin dependencias para extraer únicamente la fecha original de captura
 * y las coordenadas GPS incrustadas desde metadatos EXIF de imágenes JPEG,
 * sin modificar ni recodificar los bytes originales.
 */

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

export interface ExifExtractedMetadata {
  capturedAt: number | null;
  gpsCoords: PhotoCoordinates | null;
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

/**
 * Extrae conjuntamente la fecha original de captura y las coordenadas GPS EXIF
 * desde un `ArrayBuffer` JPEG con encabezado EXIF/TIFF. Nunca lanza errores.
 */
export function parseExifMetadataFromBuffer(buffer: ArrayBuffer): ExifExtractedMetadata {
  let capturedAt: number | null = null;
  let gpsCoords: PhotoCoordinates | null = null;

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
          const tiffStart = offset + 8;
          if (tiffStart + 8 > view.byteLength) {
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
            }
          }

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

          if (gpsIfdOffset !== null) {
            gpsCoords = parseGpsIfd(view, tiffStart, gpsIfdOffset, littleEndian, capturedAt);
          }

          return { capturedAt, gpsCoords };
        }
      }

      offset += segmentLength;
    }
  } catch {
    return { capturedAt: null, gpsCoords: null };
  }

  return { capturedAt, gpsCoords };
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
 * Lee únicamente los primeros 256 KB de un archivo JPEG local para obtener
 * su fecha EXIF y coordenadas GPS originales sin alterar ni recodificar el archivo.
 */
export async function extractExifMetadataFromFile(
  file: Blob,
): Promise<ExifExtractedMetadata> {
  if (!file || typeof file.slice !== 'function') {
    return { capturedAt: null, gpsCoords: null };
  }
  const type = (file.type || '').toLowerCase();
  if (type && type !== 'image/jpeg' && type !== 'image/jpg') {
    return { capturedAt: null, gpsCoords: null };
  }
  try {
    const slice = file.slice(0, MAX_EXIF_SCAN_BYTES);
    const buffer = await slice.arrayBuffer();
    return parseExifMetadataFromBuffer(buffer);
  } catch {
    return { capturedAt: null, gpsCoords: null };
  }
}

/**
 * Lee únicamente los primeros 256 KB de un archivo JPEG local para obtener su fecha EXIF.
 */
export async function extractExifCaptureTimestamp(
  file: Blob,
): Promise<number | null> {
  const { capturedAt } = await extractExifMetadataFromFile(file);
  return capturedAt;
}
