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

export function formatShortCoordinates(
  coords: Pick<PhotoCoordinates, 'latitude' | 'longitude'>,
): string {
  const latDir = coords.latitude >= 0 ? 'N' : 'S';
  const lngDir = coords.longitude >= 0 ? 'E' : 'O';
  return `${Math.abs(coords.latitude).toFixed(4)}° ${latDir}, ${Math.abs(
    coords.longitude,
  ).toFixed(4)}° ${lngDir}`;
}

export interface LocationRequestResult {
  ok: boolean;
  coords?: PhotoCoordinates;
  error?: string;
  errorCode?: 'unsupported' | 'insecure' | 'denied' | 'unavailable' | 'timeout' | 'unknown';
}

export function mapGeolocationErrorToSpanish(
  code?: number,
): Pick<LocationRequestResult, 'error' | 'errorCode'> {
  switch (code) {
    case 1: // PERMISSION_DENIED
      return {
        errorCode: 'denied',
        error:
          'Permiso de ubicación denegado. Puedes activarlo en los ajustes del navegador cuando quieras intentarlo de nuevo.',
      };
    case 2: // POSITION_UNAVAILABLE
      return {
        errorCode: 'unavailable',
        error:
          'No se pudo obtener la posición GPS en este momento. Comprueba la señal o inténtalo más tarde.',
      };
    case 3: // TIMEOUT
      return {
        errorCode: 'timeout',
        error:
          'La búsqueda de ubicación tardó demasiado. Inténtalo de nuevo en un lugar con mejor señal.',
      };
    default:
      return {
        errorCode: 'unknown',
        error: 'No se pudo obtener la ubicación actual del dispositivo.',
      };
  }
}

/**
 * Solicita la ubicación del dispositivo únicamente tras una acción explícita de la usuaria.
 * Jamás realiza seguimiento en segundo plano ni envía coordenadas a servidores externos.
 */
export function requestCurrentDeviceLocation(
  timeoutMs: number = 12_000,
): Promise<LocationRequestResult> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return Promise.resolve({
      ok: false,
      errorCode: 'unsupported',
      error: 'Este entorno no permite consultar la ubicación del dispositivo.',
    });
  }

  if (
    window.isSecureContext === false &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    return Promise.resolve({
      ok: false,
      errorCode: 'insecure',
      error:
        'Para solicitar la ubicación GPS, la aplicación debe abrirse mediante una conexión segura (HTTPS).',
    });
  }

  if (!('geolocation' in navigator) || typeof navigator.geolocation.getCurrentPosition !== 'function') {
    return Promise.resolve({
      ok: false,
      errorCode: 'unsupported',
      error: 'Tu navegador no ofrece servicios de ubicación GPS.',
    });
  }

  return new Promise<LocationRequestResult>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const candidate: PhotoCoordinates = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : undefined,
          capturedAt: Date.now(),
        };

        if (!isValidCoordinates(candidate)) {
          resolve({
            ok: false,
            errorCode: 'unavailable',
            error: 'Las coordenadas recibidas no son válidas. Inténtalo de nuevo.',
          });
          return;
        }

        resolve({ ok: true, coords: candidate });
      },
      (err) => {
        const mapped = mapGeolocationErrorToSpanish(err?.code);
        resolve({ ok: false, ...mapped });
      },
      {
        enableHighAccuracy: true,
        timeout: timeoutMs,
        maximumAge: 0,
      },
    );
  });
}
