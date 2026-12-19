export const CANONICAL_ALBUM_SLUG = 'rosana-diaz-lopez';
export const CANONICAL_ALBUM_PATH = `/album/${CANONICAL_ALBUM_SLUG}`;

export interface AlbumEntryRouteInfo {
  isDirectAlbumEntry: boolean;
  isCanonicalPath: boolean;
  viaNfcParam: boolean;
}

export function buildPermanentNfcUrl(origin?: string): string {
  const resolvedOrigin =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const cleanOrigin = resolvedOrigin.replace(/\/+$/, '');
  return `${cleanOrigin}${CANONICAL_ALBUM_PATH}`;
}

/**
 * Valida y detecta el acceso directo desde una etiqueta NFC, código QR o ruta permanente,
 * evitando incluir datos sensibles o PIN en la URL.
 */
export function parseAlbumEntryRoute(
  pathname: string,
  hash: string = '',
  search: string = '',
): AlbumEntryRouteInfo {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const normalizedHash = hash.replace(/^#/, '').replace(/\/+$/, '');
  const params = new URLSearchParams(search);

  const isCanonicalPath = normalizedPath === CANONICAL_ALBUM_PATH;
  const isHashCanonical = normalizedHash === CANONICAL_ALBUM_PATH;
  const viaNfcParam =
    params.get('acceso') === 'nfc' || params.get('album') === CANONICAL_ALBUM_SLUG;

  return {
    isDirectAlbumEntry: isCanonicalPath || isHashCanonical || viaNfcParam,
    isCanonicalPath,
    viaNfcParam,
  };
}
