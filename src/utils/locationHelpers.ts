import type { PhotoCoordinates } from '../types/album';

export function isValidCoordinates(
  coords: unknown,
): coords is Pick<PhotoCoordinates, 'latitude' | 'longitude'> {
  if (!coords || typeof coords !== 'object') {
    return false;
  }
  const { latitude, longitude } = coords as {
    latitude?: unknown;
    longitude?: unknown;
  };
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

/**
 * Construye un enlace seguro hacia Google Maps utilizando únicamente coordenadas validadas.
 * Nunca envía datos a servicios intermedios ni añade información privada a la URL.
 */
export function buildGoogleMapsUrl(
  coords: Pick<PhotoCoordinates, 'latitude' | 'longitude'> | null | undefined,
): string | null {
  if (!isValidCoordinates(coords)) {
    return null;
  }
  const lat = Number(coords.latitude.toFixed(6));
  const lng = Number(coords.longitude.toFixed(6));
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${lat},${lng}`,
  )}`;
}

/**
 * Construye una búsqueda segura en Google Maps a partir de un lugar, pueblo o dirección manual.
 */
export function buildGoogleMapsSearchUrl(
  locationText: string | null | undefined,
): string | null {
  const cleaned = (locationText ?? '').trim();
  if (!cleaned) {
    return null;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleaned)}`;
}

/**
 * Prioriza las coordenadas EXIF originales, luego posibles coordenadas guardadas previamente
 * y finalmente una búsqueda por texto cuando solo hay una ubicación manual guardada.
 */
export function resolvePhotoMapsUrl(
  coords: Pick<PhotoCoordinates, 'latitude' | 'longitude'> | null | undefined,
  manualLocation?: string | null,
  exifCoords?: Pick<PhotoCoordinates, 'latitude' | 'longitude'> | null,
): string | null {
  return (
    buildGoogleMapsUrl(exifCoords) ??
    buildGoogleMapsUrl(coords) ??
    buildGoogleMapsSearchUrl(manualLocation)
  );
}

export function formatShortCoordinates(
  coords: Pick<PhotoCoordinates, 'latitude' | 'longitude'>,
): string {
  const latDir = coords.latitude >= 0 ? 'N' : 'S';
  const lngDir = coords.longitude >= 0 ? 'E' : 'O';
  return `${Math.abs(coords.latitude).toFixed(4)}° ${latDir}, ${Math.abs(
    coords.longitude,
  ).toFixed(4)}° ${lngDir}`;
}
