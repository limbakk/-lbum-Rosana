import { LEGACY_ENGLISH_SEED_MAP } from '../data/seedAlbums';
import type {
  AlbumSection,
  PhotoItem,
  QuotationEntry,
  StorageEstimateInfo,
} from '../types/album';

export function createEmptyAlbumSection(
  index: number,
  now: number = Date.now(),
  idSuffix?: string,
): AlbumSection {
  const uniqueId = idSuffix ?? `${now}-${index}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id: `album-draft-${uniqueId}`,
    title: '',
    subtitle: 'Un espacio tranquilo esperando su primera fotografía',
    photos: [],
    createdAt: now,
    isDraftSlot: true,
  };
}

/**
 * Garantiza que exista siempre exactamente un capítulo vacío al final:
 * - Elimina capítulos vacíos sobrantes al final.
 * - Añade uno nuevo si el último contiene al menos una fotografía o la lista está vacía.
 */
export function ensureSingleTrailingEmptyAlbum(
  albums: AlbumSection[],
  now: number = Date.now(),
): AlbumSection[] {
  const next = albums.map((album) => ({ ...album, photos: [...album.photos] }));

  if (next.length === 0) {
    return [{ ...createEmptyAlbumSection(1, now), order: 0 }];
  }

  while (
    next.length > 1 &&
    next[next.length - 1].photos.length === 0 &&
    next[next.length - 2].photos.length === 0
  ) {
    next.pop();
  }

  const lastAlbum = next[next.length - 1];
  if (lastAlbum.photos.length > 0) {
    next.push(createEmptyAlbumSection(next.length + 1, now));
  } else {
    next[next.length - 1] = { ...lastAlbum, isDraftSlot: true };
  }

  return next.map((album, idx) => ({
    ...album,
    order: idx,
    isDraftSlot: idx === next.length - 1 && album.photos.length === 0,
  }));
}

function translateExactSeed(value: string | undefined): string | undefined {
  if (!value) {
    return value;
  }
  return LEGACY_ENGLISH_SEED_MAP[value] ?? value;
}

/**
 * Localiza de forma no destructiva los textos semilla originales guardados previamente
 * en inglés dentro de IndexedDB, sin tocar capítulos renombrados ni fotos de la usuaria.
 */
export function localizeSeedAlbums(albums: AlbumSection[]): AlbumSection[] {
  const chapterMatch = /^Chapter (\d+)$/;

  return albums.map((album) => {
    const chMatch = album.title.match(chapterMatch);
    const nextTitle = chMatch
      ? `Capítulo ${chMatch[1]}`
      : (translateExactSeed(album.title) ?? album.title);

    return {
      ...album,
      title: nextTitle,
      subtitle: translateExactSeed(album.subtitle),
      yearLabel: translateExactSeed(album.yearLabel),
      photos: album.photos.map((photo) => {
        const nextAlt = photo.alt.startsWith('Photograph from ')
          ? `Fotografía de ${photo.alt.slice('Photograph from '.length)}`
          : (translateExactSeed(photo.alt) ?? photo.alt);
        return {
          ...photo,
          alt: nextAlt,
          caption: translateExactSeed(photo.caption) ?? photo.caption,
          dateLabel: translateExactSeed(photo.dateLabel),
          location: translateExactSeed(photo.location),
        };
      }),
    };
  });
}

export function addPhotoToAlbum(
  albums: AlbumSection[],
  albumId: string,
  photo: PhotoItem,
  now: number = Date.now(),
): AlbumSection[] {
  const updated = albums.map((album, idx) => {
    if (album.id !== albumId) {
      return album;
    }
    const nextPhotos = [...album.photos, photo];
    const resolvedTitle =
      album.title.trim().length > 0 ? album.title : `Capítulo ${idx + 1}`;
    return {
      ...album,
      title: resolvedTitle,
      subtitle:
        album.isDraftSlot &&
        (album.subtitle === 'Un espacio tranquilo esperando su primera fotografía' ||
          album.subtitle === 'Un capítulo tranquilo esperando su primera fotografía' ||
          album.subtitle === 'A quiet chapter waiting for its first photograph')
          ? 'Añadido a tu colección privada'
          : album.subtitle,
      photos: nextPhotos,
      isDraftSlot: false,
    };
  });

  return ensureSingleTrailingEmptyAlbum(updated, now);
}

/**
 * Actualiza una fotografía existente por su `id` sin cambiar su capítulo ni posición.
 */
export function updatePhotoInAlbum(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
  patch: Partial<PhotoItem>,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) =>
        photo.id === photoId ? { ...photo, ...patch } : photo,
      ),
    };
  });
}

/**
 * Reemplaza completamente el contenido de una fotografía preservando su posición exacta.
 */
export function replacePhotoInAlbum(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
  replacement: PhotoItem,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) =>
        photo.id === photoId ? { ...replacement } : photo,
      ),
    };
  });
}

/**
 * Mueve una fotografía de un capítulo a otro, preservando todos sus datos
 * y manteniendo siempre un único capítulo vacío al final.
 */
export function movePhotoBetweenAlbums(
  albums: AlbumSection[],
  sourceAlbumId: string,
  photoId: string,
  targetAlbumId: string,
  now: number = Date.now(),
): AlbumSection[] {
  if (sourceAlbumId === targetAlbumId) {
    return albums;
  }

  let movedPhoto: PhotoItem | null = null;
  const withoutSource = albums.map((album) => {
    if (album.id !== sourceAlbumId) {
      return album;
    }
    const found = album.photos.find((photo) => photo.id === photoId);
    if (!found) {
      return album;
    }
    movedPhoto = found;
    return {
      ...album,
      photos: album.photos.filter((photo) => photo.id !== photoId),
    };
  });

  if (!movedPhoto) {
    return albums;
  }

  const targetExists = withoutSource.some((album) => album.id === targetAlbumId);
  if (!targetExists) {
    return albums;
  }

  const withTarget = withoutSource.map((album, idx) => {
    if (album.id !== targetAlbumId) {
      return album;
    }
    const resolvedTitle =
      album.title.trim().length > 0 ? album.title : `Capítulo ${idx + 1}`;
    return {
      ...album,
      title: resolvedTitle,
      subtitle:
        album.isDraftSlot &&
        (album.subtitle === 'Un espacio tranquilo esperando su primera fotografía' ||
          album.subtitle === 'Un capítulo tranquilo esperando su primera fotografía' ||
          album.subtitle === 'A quiet chapter waiting for its first photograph')
          ? 'Añadido a tu colección privada'
          : album.subtitle,
      photos: [...album.photos, movedPhoto as PhotoItem],
      isDraftSlot: false,
    };
  });

  return ensureSingleTrailingEmptyAlbum(withTarget, now);
}

export function removePhotoFromAlbum(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
  now: number = Date.now(),
): AlbumSection[] {
  const updated = albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.filter((photo) => photo.id !== photoId),
    };
  });

  return ensureSingleTrailingEmptyAlbum(updated, now);
}

export function reorderPhotosInAlbum(
  albums: AlbumSection[],
  albumId: string,
  fromIndex: number,
  toIndex: number,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= album.photos.length ||
      toIndex >= album.photos.length ||
      fromIndex === toIndex
    ) {
      return album;
    }
    const reordered = [...album.photos];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);
    return {
      ...album,
      photos: reordered,
    };
  });
}

export function updateAlbumTitle(
  albums: AlbumSection[],
  albumId: string,
  title: string,
): AlbumSection[] {
  return albums.map((album) =>
    album.id === albumId
      ? {
          ...album,
          title,
        }
      : album,
  );
}

export function parseAlbumPeriod(
  album: Pick<AlbumSection, 'season' | 'year' | 'yearLabel'>,
): { season: string; year: string } {
  if (album.season !== undefined || album.year !== undefined) {
    return {
      season: album.season ?? '',
      year: album.year ?? '',
    };
  }
  const raw = (album.yearLabel ?? '').trim();
  if (!raw) {
    return { season: '', year: '' };
  }
  const parts = raw.split('·').map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { season: parts[0], year: parts.slice(1).join(' · ') };
  }
  if (/^\d{4}(\s*[-–]\s*\d{4})?$/.test(parts[0])) {
    return { season: '', year: parts[0] };
  }
  return { season: parts[0], year: '' };
}

export function formatAlbumPeriodLabel(
  season?: string,
  year?: string,
  fallbackYearLabel?: string,
): string {
  const cleanSeason = (season ?? '').trim();
  const cleanYear = (year ?? '').trim();
  if (cleanSeason && cleanYear) {
    return `${cleanSeason} · ${cleanYear}`;
  }
  if (cleanSeason) {
    return cleanSeason;
  }
  if (cleanYear) {
    return cleanYear;
  }
  if (season === undefined && year === undefined) {
    return (fallbackYearLabel ?? '').trim();
  }
  return '';
}

export interface AlbumMetadataPatch {
  title?: string;
  location?: string;
  subtitle?: string;
}

const SPANISH_MONTHS: Record<string, number> = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
};

export function getSpanishSeasonFromMonth(monthIndex: number): string {
  const m = ((monthIndex % 12) + 12) % 12;
  if (m >= 2 && m <= 4) {
    return 'Primavera';
  }
  if (m >= 5 && m <= 7) {
    return 'Verano';
  }
  if (m >= 8 && m <= 10) {
    return 'Otoño';
  }
  return 'Invierno';
}

export function formatSpanishSeasonYear(timestamp: number): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  return `${getSpanishSeasonFromMonth(d.getMonth())} · ${d.getFullYear()}`;
}

export function parseSpanishDateLabelToTimestamp(
  dateLabel?: string,
): number | null {
  if (!dateLabel) {
    return null;
  }
  const normalized = dateLabel.trim().toLowerCase();
  const match = normalized.match(/^([a-záéíóúñ]+)(?:\s+de)?\s+(\d{4})$/);
  if (!match) {
    return null;
  }
  const monthIndex = SPANISH_MONTHS[match[1]];
  const year = Number(match[2]);
  if (monthIndex === undefined || year < 1850 || year > 2150) {
    return null;
  }
  return new Date(year, monthIndex, 15, 12, 0, 0).getTime();
}

export function resolvePhotoEffectiveTimestamp(
  photo: Pick<PhotoItem, 'capturedAt' | 'dateLabel' | 'addedAt'>,
): number | null {
  if (typeof photo.capturedAt === 'number' && Number.isFinite(photo.capturedAt) && photo.capturedAt > 0) {
    return photo.capturedAt;
  }
  const fromLabel = parseSpanishDateLabelToTimestamp(photo.dateLabel);
  if (fromLabel !== null) {
    return fromLabel;
  }
  if (typeof photo.addedAt === 'number' && Number.isFinite(photo.addedAt) && photo.addedAt > 0) {
    return photo.addedAt;
  }
  return null;
}

/**
 * Calcula automáticamente la estación y el año del álbum a partir de la fecha
 * más reciente entre sus fotografías (priorizando EXIF `capturedAt`, luego
 * `dateLabel` en español y finalmente `addedAt`).
 */
export function deriveAlbumPeriodLabel(
  album: Pick<AlbumSection, 'photos' | 'yearLabel'>,
): string {
  let latestTimestamp: number | null = null;
  for (const photo of album.photos) {
    const candidate = resolvePhotoEffectiveTimestamp(photo);
    if (candidate !== null && (latestTimestamp === null || candidate > latestTimestamp)) {
      latestTimestamp = candidate;
    }
  }
  if (latestTimestamp !== null) {
    return formatSpanishSeasonYear(latestTimestamp);
  }
  return (album.yearLabel ?? '').trim();
}

/**
 * Actualiza los metadatos editables de un álbum (título, ubicación y descripción)
 * sin alterar fechas, temporadas ni fotografías existentes.
 */
export function updateAlbumMetadata(
  albums: AlbumSection[],
  albumId: string,
  patch: AlbumMetadataPatch,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      title: patch.title !== undefined ? patch.title.trim() : album.title,
      location: patch.location !== undefined ? patch.location.trim() : album.location,
      subtitle: patch.subtitle !== undefined ? patch.subtitle.trim() : album.subtitle,
    };
  });
}

/**
 * Reordena álbumes con contenido manteniendo siempre el álbum vacío al final.
 */
export function reorderAlbums(
  albums: AlbumSection[],
  fromIndex: number,
  toIndex: number,
): AlbumSection[] {
  const hasTrailingDraft =
    albums.length > 0 &&
    albums[albums.length - 1].photos.length === 0 &&
    Boolean(albums[albums.length - 1].isDraftSlot);
  const movableCount = hasTrailingDraft ? albums.length - 1 : albums.length;

  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= movableCount ||
    toIndex >= movableCount ||
    fromIndex === toIndex
  ) {
    return albums;
  }

  const next = [...albums];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);

  return next.map((album, idx) => ({
    ...album,
    order: idx,
  }));
}

/**
 * Resuelve el índice exacto de la última fotografía vista en el visor,
 * priorizando su identidad estable (`photoId`) y recurriendo al índice guardado.
 */
export function resolveLastViewedPhotoIndex(
  photos: Pick<PhotoItem, 'id'>[],
  lastViewedPhotoId: string | null | undefined,
  fallbackIndex: number,
): number {
  if (photos.length === 0) {
    return 0;
  }
  if (lastViewedPhotoId) {
    const foundIndex = photos.findIndex((photo) => photo.id === lastViewedPhotoId);
    if (foundIndex >= 0) {
      return foundIndex;
    }
  }
  return Math.min(Math.max(0, Math.floor(fallbackIndex)), photos.length - 1);
}

/**
 * Calcula el `scrollLeft` horizontal óptimo para restaurar la última fotografía vista
 * sin saltos innecesarios ni parpadeos cuando ya está visible en el carrusel.
 */
export function computeScrollLeftToRevealItem(
  currentScrollLeft: number,
  viewportWidth: number,
  contentScrollWidth: number,
  itemLeft: number,
  itemWidth: number,
  padding: number = 20,
): number {
  const maxScroll = Math.max(0, contentScrollWidth - viewportWidth);
  if (maxScroll <= 0) {
    return 0;
  }
  const safeLeft = Math.max(0, currentScrollLeft);
  const visibleLeft = safeLeft + padding;
  const visibleRight = safeLeft + viewportWidth - padding;
  const itemRight = itemLeft + itemWidth;

  let target = safeLeft;
  if (itemWidth >= viewportWidth - padding * 2) {
    target = itemLeft - padding;
  } else if (itemLeft < visibleLeft) {
    target = itemLeft - padding;
  } else if (itemRight > visibleRight) {
    target = itemRight - viewportWidth + padding;
  }

  return Math.round(Math.min(maxScroll, Math.max(0, target)));
}

/**
 * Calcula el `scrollLeft` horizontal que centra la fotografía o vídeo seleccionado
 * en pantalla al cerrar el visor, acotando con seguridad a los límites del carrusel.
 */
export function computeScrollLeftToCenterItem(
  currentScrollLeft: number,
  viewportWidth: number,
  contentScrollWidth: number,
  itemLeft: number,
  itemWidth: number,
): number {
  const maxScroll = Math.max(0, contentScrollWidth - viewportWidth);
  if (maxScroll <= 0 || viewportWidth <= 0) {
    return 0;
  }
  const safeItemWidth = Math.max(0, itemWidth);
  const rawTarget = itemLeft + safeItemWidth / 2 - viewportWidth / 2;
  const clamped = Math.round(Math.min(maxScroll, Math.max(0, rawTarget)));
  const safeCurrent = Math.max(0, currentScrollLeft);
  if (Math.abs(clamped - safeCurrent) <= 2) {
    return Math.round(safeCurrent);
  }
  return clamped;
}

export interface CarouselItemMetric {
  left: number;
  width: number;
}

/**
 * Calcula el relleno horizontal inicial y final para que tanto el primer como el
 * último elemento del carrusel queden centrados en pantalla sin vacío excesivo.
 */
export function computeCarouselEdgePadding(
  viewportWidth: number,
  firstItemWidth: number,
  lastItemWidth: number,
  minPadding: number = 20,
): { start: number; end: number } {
  const safeMin = Math.max(0, Math.round(minPadding));
  if (viewportWidth <= 0) {
    return { start: safeMin, end: safeMin };
  }
  const safeFirst = Math.max(0, firstItemWidth);
  const safeLast = Math.max(0, lastItemWidth);
  return {
    start: Math.round(Math.max(safeMin, (viewportWidth - safeFirst) / 2)),
    end: Math.round(Math.max(safeMin, (viewportWidth - safeLast) / 2)),
  };
}

/**
 * Calcula el `scrollLeft` horizontal centrado del elemento adyacente (anterior o
 * siguiente) a partir de la geometría real de cada tarjeta, evitando saltos fijos.
 */
export function computeAdjacentCenteredScrollLeft(
  currentScrollLeft: number,
  viewportWidth: number,
  contentScrollWidth: number,
  items: readonly CarouselItemMetric[],
  direction: 'prev' | 'next',
): number {
  const safeCurrent = Math.max(0, currentScrollLeft);
  const maxScroll = Math.max(0, contentScrollWidth - viewportWidth);
  if (items.length === 0 || viewportWidth <= 0 || maxScroll <= 0) {
    return Math.round(Math.min(maxScroll, safeCurrent));
  }

  const viewportCenter = safeCurrent + viewportWidth / 2;
  let closestIdx = 0;
  let closestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const center = item.left + Math.max(0, item.width) / 2;
    const distance = Math.abs(center - viewportCenter);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIdx = i;
    }
  }

  const targetIdx =
    direction === 'next'
      ? Math.min(items.length - 1, closestIdx + 1)
      : Math.max(0, closestIdx - 1);
  const target = items[targetIdx];
  const rawTarget = target.left + Math.max(0, target.width) / 2 - viewportWidth / 2;
  return Math.round(Math.min(maxScroll, Math.max(0, rawTarget)));
}

/**
 * Elimina URLs temporales `blob:` y banderas en vuelo antes de guardar metadatos
 * en IndexedDB, conservando las claves `storageKey` y las rutas semilla.
 */
export function sanitizeAlbumsForStorage(albums: AlbumSection[]): AlbumSection[] {
  return ensureSingleTrailingEmptyAlbum(albums).map((album, idx) => ({
    ...album,
    order: idx,
    photos: album.photos
      .filter((photo) => !photo.isSaving)
      .map((photo) => {
        const persistedSrc =
          photo.storageKey && photo.src.startsWith('blob:') ? '' : photo.src;
        const clean: PhotoItem = {
          id: photo.id,
          src: persistedSrc,
          alt: photo.alt,
          caption: photo.caption,
          addedAt: photo.addedAt,
        };
        if (photo.dateLabel) clean.dateLabel = photo.dateLabel;
        if (photo.location) clean.location = photo.location;
        if (photo.exifCoords) {
          clean.exifCoords = {
            latitude: photo.exifCoords.latitude,
            longitude: photo.exifCoords.longitude,
            capturedAt: photo.exifCoords.capturedAt,
            ...(typeof photo.exifCoords.accuracy === 'number'
              ? { accuracy: photo.exifCoords.accuracy }
              : {}),
          };
        }
        if (photo.locationCoords) {
          clean.locationCoords = {
            latitude: photo.locationCoords.latitude,
            longitude: photo.locationCoords.longitude,
            capturedAt: photo.locationCoords.capturedAt,
            ...(typeof photo.locationCoords.accuracy === 'number'
              ? { accuracy: photo.locationCoords.accuracy }
              : {}),
          };
        }
        if (photo.locationSource) {
          clean.locationSource = photo.locationSource;
        }
        if (photo.isFavorite) {
          clean.isFavorite = true;
          if (typeof photo.favoritedAt === 'number') {
            clean.favoritedAt = photo.favoritedAt;
          }
        }
        if (photo.storageKey) clean.storageKey = photo.storageKey;
        if (photo.mediaType === 'video' || photo.mediaType === 'image') {
          clean.mediaType = photo.mediaType;
        }
        if (typeof photo.durationSeconds === 'number' && Number.isFinite(photo.durationSeconds)) {
          clean.durationSeconds = photo.durationSeconds;
        }
        if (photo.mimeType) clean.mimeType = photo.mimeType;
        if (photo.originalName) clean.originalName = photo.originalName;
        if (typeof photo.byteSize === 'number') clean.byteSize = photo.byteSize;
        if (typeof photo.width === 'number') clean.width = photo.width;
        if (typeof photo.height === 'number') clean.height = photo.height;
        if (typeof photo.capturedAt === 'number' && Number.isFinite(photo.capturedAt)) {
          clean.capturedAt = photo.capturedAt;
        }
        return clean;
      }),
  }));
}

export function computeThumbnailDimensions(
  width: number,
  height: number,
  maxEdge: number = 760,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxEdge) {
    return { width: safeW, height: safeH };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

export function checkStorageHeadroom(
  estimate: StorageEstimateInfo,
  incomingBytes: number,
  safetyMarginBytes: number = 512 * 1024,
): { ok: boolean; requiredBytes: number; reason?: string } {
  const requiredBytes = Math.ceil(incomingBytes * 1.15) + safetyMarginBytes;
  if (!estimate.supported || estimate.availableBytes === null) {
    return { ok: true, requiredBytes };
  }
  if (estimate.availableBytes < requiredBytes) {
    return {
      ok: false,
      requiredBytes,
      reason:
        'No queda suficiente espacio en el dispositivo para guardar esta fotografía con seguridad. Tus fotos existentes no se han modificado.',
    };
  }
  return { ok: true, requiredBytes };
}

export interface ClassifiedStorageError {
  kind:
    | 'quota'
    | 'decode'
    | 'heic_decode'
    | 'corrupt'
    | 'memory'
    | 'unsupported'
    | 'unavailable'
    | 'unknown';
  message: string;
}

export function classifyStorageError(error: unknown): ClassifiedStorageError {
  const err = error as { name?: string; message?: string; code?: number } | null;
  const name = err?.name ?? '';
  const msg = (err?.message ?? '').toLowerCase();

  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err?.code === 22 ||
    msg.includes('quota')
  ) {
    return {
      kind: 'quota',
      message:
        'El almacenamiento del dispositivo está lleno. Libera espacio en tu navegador o dispositivo e inténtalo de nuevo. Tus fotografías existentes siguen seguras.',
    };
  }

  if (
    msg.includes('memory-limit') ||
    name === 'RangeError' ||
    msg.includes('out of memory') ||
    msg.includes('memoria insuficiente') ||
    msg.includes('cannot allocate')
  ) {
    return {
      kind: 'memory',
      message:
        'Esta fotografía es demasiado grande para procesarla con la memoria disponible del dispositivo. Cierra otras pestañas e inténtalo de nuevo.',
    };
  }

  if (msg.includes('heic-decode')) {
    return {
      kind: 'heic_decode',
      message:
        'No se pudo decodificar esta fotografía HEIC/HEIF en este dispositivo. Inténtalo de nuevo o compártela desde el iPhone en formato «Más compatible» (JPG).',
    };
  }

  if (msg.includes('corrupt-image') || msg.includes('está vacío')) {
    return {
      kind: 'corrupt',
      message:
        'El archivo seleccionado está vacío o dañado y no se pudo leer. Elige otra copia de la fotografía e inténtalo de nuevo.',
    };
  }

  if (
    msg.includes('unsupported') ||
    msg.includes('not an image') ||
    msg.includes('no compatible')
  ) {
    return {
      kind: 'unsupported',
      message:
        'Este formato de archivo no es compatible con el álbum. Usa fotografías JPG, PNG, WebP o HEIC/HEIF (o vídeos MP4/MOV).',
    };
  }

  if (
    msg.includes('decode') ||
    msg.includes('corrupt') ||
    msg.includes('decodificar') ||
    name === 'EncodingError' ||
    name === 'InvalidStateError'
  ) {
    return {
      kind: 'decode',
      message:
        'No se pudo abrir esta imagen con seguridad. Puede estar dañada o en un formato no compatible.',
    };
  }

  if (msg.includes('indexeddb') || name === 'SecurityError' || name === 'VersionError') {
    return {
      kind: 'unavailable',
      message:
        'El almacenamiento local no está disponible en este contexto del navegador. Tus fotografías existentes no fueron sobrescritas.',
    };
  }

  return {
    kind: 'unknown',
    message:
      'No se pudo guardar esta fotografía localmente. Inténtalo de nuevo; tus fotografías existentes siguen seguras.',
  };
}

export function getPhotoAccessibleCaption(
  photo: Pick<PhotoItem, 'caption' | 'dateLabel'>,
  albumTitle: string,
  indexLabel: string,
): string {
  const trimmed = photo.caption.trim();
  if (trimmed.length > 0) {
    return `Abrir fotografía ${indexLabel}: ${trimmed}`;
  }
  const datePart = photo.dateLabel ? ` de ${photo.dateLabel}` : '';
  return `Abrir fotografía ${indexLabel} en ${albumTitle}${datePart}`;
}

export function getNextViewerIndex(
  currentIndex: number,
  total: number,
  direction: 'next' | 'prev',
): number {
  if (total <= 0) {
    return 0;
  }
  const delta = direction === 'next' ? 1 : -1;
  return (currentIndex + delta + total) % total;
}

export function clampZoomScale(
  scale: number,
  minScale: number = 1,
  maxScale: number = 4,
): number {
  if (!Number.isFinite(scale)) {
    return minScale;
  }
  return Math.min(maxScale, Math.max(minScale, scale));
}

export function clampPanOffset(
  offsetX: number,
  offsetY: number,
  scale: number,
  viewportW: number,
  viewportH: number,
): { x: number; y: number } {
  if (scale <= 1.001) {
    return { x: 0, y: 0 };
  }
  const maxX = Math.max(0, (viewportW * (scale - 1)) / 2);
  const maxY = Math.max(0, (viewportH * (scale - 1)) / 2);
  return {
    x: Math.min(maxX, Math.max(-maxX, offsetX)),
    y: Math.min(maxY, Math.max(-maxY, offsetY)),
  };
}

/**
 * Calcula el nuevo desplazamiento para mantener el punto focal (dedos o doble toque)
 * estable en pantalla al cambiar el nivel de zoom.
 */
export function computeFocalZoomPan(
  currentScale: number,
  targetScale: number,
  currentPanX: number,
  currentPanY: number,
  focalX: number,
  focalY: number,
  centerX: number,
  centerY: number,
  viewportW: number,
  viewportH: number,
): { x: number; y: number } {
  const safeCurrent = Math.max(1, currentScale);
  const safeTarget = clampZoomScale(targetScale);
  if (safeTarget <= 1.001) {
    return { x: 0, y: 0 };
  }
  const ratio = safeTarget / safeCurrent;
  const relX = focalX - centerX;
  const relY = focalY - centerY;
  const nextX = relX - (relX - currentPanX) * ratio;
  const nextY = relY - (relY - currentPanY) * ratio;
  return clampPanOffset(nextX, nextY, safeTarget, viewportW, viewportH);
}

export function shouldAllowCarouselSwipe(scale: number): boolean {
  return scale <= 1.01;
}

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function selectQuotations(
  pool: QuotationEntry[],
  count: number,
  seed: number,
): QuotationEntry[] {
  if (pool.length === 0 || count <= 0) {
    return [];
  }

  let state = seed >>> 0;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const results: QuotationEntry[] = [];
  for (let i = 0; i < count; i++) {
    results.push(shuffled[i % shuffled.length]);
  }
  return results;
}

export function pickQuotationForSlot(
  pool: QuotationEntry[],
  albumId: string,
  slotKey: number,
  shuffleOffset: number,
  excludeIds: Set<string> = new Set(),
): QuotationEntry {
  const seed = hashString(`${albumId}:slot:${slotKey}:rev:${shuffleOffset}`);
  const candidates = selectQuotations(pool, pool.length, seed);
  return candidates.find((entry) => !excludeIds.has(entry.id)) ?? candidates[0];
}

export function pickUniqueQuotation(
  pool: QuotationEntry[],
  seedKey: string,
  globalExcludeIds: Set<string>,
  localExcludeIds: Set<string> = new Set(),
): QuotationEntry {
  const candidates = selectQuotations(pool, pool.length, hashString(seedKey));
  return (
    candidates.find(
      (entry) => !globalExcludeIds.has(entry.id) && !localExcludeIds.has(entry.id),
    ) ??
    candidates.find((entry) => !localExcludeIds.has(entry.id)) ??
    candidates[0]
  );
}

export type SwipeOutcome = 'next' | 'prev' | 'close' | 'none';

export function computeSwipeOutcome(
  deltaX: number,
  deltaY: number,
  elapsedMs: number,
  scale: number = 1,
): SwipeOutcome {
  if (!shouldAllowCarouselSwipe(scale)) {
    return 'none';
  }

  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);
  const isFast = elapsedMs > 0 && elapsedMs < 260;

  if (absY > absX * 1.35 && deltaY > (isFast ? 52 : 95)) {
    return 'close';
  }

  const threshold = isFast ? 32 : 58;
  if (absX > absY * 1.15 && absX >= threshold) {
    return deltaX < 0 ? 'next' : 'prev';
  }

  return 'none';
}

export function toRomanNumeral(num: number): string {
  if (num <= 0) {
    return '';
  }
  const map: Array<[number, string]> = [
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = Math.floor(num);
  let out = '';
  for (const [val, symbol] of map) {
    while (n >= val) {
      out += symbol;
      n -= val;
    }
  }
  return out;
}

export function computeQuotationSlotCount(
  photoCount: number,
  isTrailingEmpty: boolean,
): number {
  if (isTrailingEmpty || photoCount === 0) {
    return 3;
  }
  if (photoCount === 1) {
    return 2;
  }
  return 1;
}

export interface FavoritePhotoEntry {
  albumId: string;
  albumTitle: string;
  photo: PhotoItem;
}

export function togglePhotoFavorite(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
  now: number = Date.now(),
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) => {
        if (photo.id !== photoId) {
          return photo;
        }
        const nextFav = !photo.isFavorite;
        return {
          ...photo,
          isFavorite: nextFav,
          favoritedAt: nextFav ? now : undefined,
        };
      }),
    };
  });
}

export function extractFavoritePhotos(albums: AlbumSection[]): FavoritePhotoEntry[] {
  const entries: FavoritePhotoEntry[] = [];
  for (const album of albums) {
    const title = album.title.trim() || 'Capítulo sin título';
    for (const photo of album.photos) {
      if (photo.isFavorite) {
        entries.push({ albumId: album.id, albumTitle: title, photo });
      }
    }
  }
  return entries.sort((a, b) => {
    const fa = a.photo.favoritedAt ?? 0;
    const fb = b.photo.favoritedAt ?? 0;
    if (fb !== fa) {
      return fb - fa;
    }
    return b.photo.addedAt - a.photo.addedAt;
  });
}

export function resolvePhotoLocationSource(
  photo: Pick<PhotoItem, 'exifCoords' | 'locationCoords' | 'location' | 'locationSource'>,
): 'exif' | 'device' | 'manual' | null {
  if (photo.exifCoords) {
    return 'exif';
  }
  if (photo.locationCoords) {
    return photo.locationSource === 'exif' ? 'exif' : 'device';
  }
  if (photo.location && photo.location.trim().length > 0) {
    return 'manual';
  }
  return null;
}

export function resolvePreferredPhotoCoords(
  photo: Pick<PhotoItem, 'exifCoords' | 'locationCoords'>,
): PhotoItem['locationCoords'] | undefined {
  return photo.exifCoords ?? photo.locationCoords;
}

function withDerivedLocationSource(photo: PhotoItem): PhotoItem {
  const source = resolvePhotoLocationSource(photo);
  if (source) {
    return { ...photo, locationSource: source };
  }
  const { locationSource: _removed, ...rest } = photo;
  return rest;
}

export function setPhotoExifCoords(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
  coords: NonNullable<PhotoItem['exifCoords']>,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) =>
        photo.id === photoId
          ? withDerivedLocationSource({ ...photo, exifCoords: coords })
          : photo,
      ),
    };
  });
}

export function clearPhotoExifCoords(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) => {
        if (photo.id !== photoId) {
          return photo;
        }
        const { exifCoords: _removed, locationSource: _prevSource, ...rest } = photo;
        return withDerivedLocationSource(rest);
      }),
    };
  });
}

export function setPhotoLocationCoords(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
  coords: NonNullable<PhotoItem['locationCoords']>,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) =>
        photo.id === photoId
          ? withDerivedLocationSource({
              ...photo,
              locationCoords: coords,
              locationSource: photo.exifCoords ? 'exif' : 'device',
            })
          : photo,
      ),
    };
  });
}

export function clearPhotoLocationCoords(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
): AlbumSection[] {
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) => {
        if (photo.id !== photoId) {
          return photo;
        }
        const { locationCoords: _removed, ...rest } = photo;
        return withDerivedLocationSource(rest);
      }),
    };
  });
}

export function setPhotoManualLocation(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
  location: string,
): AlbumSection[] {
  const cleaned = location.trim();
  return albums.map((album) => {
    if (album.id !== albumId) {
      return album;
    }
    return {
      ...album,
      photos: album.photos.map((photo) => {
        if (photo.id !== photoId) {
          return photo;
        }
        if (!cleaned) {
          const { location: _removed, ...rest } = photo;
          return withDerivedLocationSource(rest);
        }
        return withDerivedLocationSource({ ...photo, location: cleaned });
      }),
    };
  });
}

export function clearPhotoManualLocation(
  albums: AlbumSection[],
  albumId: string,
  photoId: string,
): AlbumSection[] {
  return setPhotoManualLocation(albums, albumId, photoId, '');
}

