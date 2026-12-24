export type QuotationCategory =
  | 'proverb'
  | 'reflection'
  | 'advice'
  | 'quotation'
  | 'inspiration'
  | 'positivity'
  | 'life'
  | 'family'
  | 'growth'
  | 'gratitude';

export interface QuotationEntry {
  id: string;
  text: string;
  attribution?: string;
  category: QuotationCategory;
}

export interface PhotoCoordinates {
  latitude: number;
  longitude: number;
  accuracy?: number;
  capturedAt: number;
}

export interface PhotoItem {
  id: string;
  /**
   * Runtime display URL for full-resolution image (root-relative seed asset path,
   * or an in-memory Object URL hydrated from IndexedDB `photo_blobs`).
   * Transient `blob:` URLs are stripped before saving metadata to IndexedDB.
   */
  src: string;
  /**
   * Runtime optimized thumbnail URL for carousel cards (in-memory Object URL
   * hydrated from IndexedDB `photo_thumbnails`, or seed asset path).
   */
  thumbnailUrl?: string;
  alt: string;
  /** Starts empty ("") for newly uploaded photographs until edited later */
  caption: string;
  dateLabel?: string;
  location?: string;
  /** Coordenadas GPS originales incrustadas en metadatos EXIF de la fotografía */
  exifCoords?: PhotoCoordinates;
  /** Coordenadas guardadas previamente (solo compatibilidad con registros y copias anteriores) */
  locationCoords?: PhotoCoordinates;
  /** Origen principal registrado de la ubicación para distinguir EXIF, dispositivo y manual */
  locationSource?: 'exif' | 'device' | 'manual';
  /** Estado de favorito persistido localmente en IndexedDB */
  isFavorite?: boolean;
  favoritedAt?: number;
  /** Stable key linking this media reference to `photo_blobs` & `photo_thumbnails` */
  storageKey?: string;
  /** Tipo de archivo multimedia (por defecto 'image' para registros existentes) */
  mediaType?: 'image' | 'video';
  /** Duración en segundos para vídeos locales */
  durationSeconds?: number;
  mimeType?: string;
  originalName?: string;
  byteSize?: number;
  width?: number;
  height?: number;
  /** Fecha original de captura (EXIF DateTimeOriginal) en milisegundos si está disponible */
  capturedAt?: number;
  addedAt: number;
  /** Runtime-only flag while an optimistic upload is committing to IndexedDB */
  isSaving?: boolean;
  /** Runtime-only flag if stored local image/video bytes could not be read */
  loadError?: boolean;
}

export interface AlbumSection {
  id: string;
  title: string;
  subtitle?: string;
  location?: string;
  season?: string;
  year?: string;
  yearLabel?: string;
  photos: PhotoItem[];
  /** Persistent ordering index inside IndexedDB `albums` store */
  order?: number;
  /** Number of visual slots to keep ready when empty or sparse */
  minQuotationSlots?: number;
  createdAt: number;
  /** Optional flag marking an intentionally empty trailing section */
  isDraftSlot?: boolean;
}

export interface CarouselReturnPosition {
  albumId: string;
  scrollLeft: number;
  windowScrollY: number;
  photoIndex: number;
  photoId?: string;
}

export interface ViewerState {
  isOpen: boolean;
  albumId: string | null;
  photoIndex: number;
  lastViewedPhotoId: string | null;
  returnPosition: CarouselReturnPosition | null;
  turnDirection: 'next' | 'prev' | null;
  turnToken: number;
}

export interface StorageEstimateInfo {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number | null;
  persisted: boolean | null;
}

export interface StoredPhotoAssetResult {
  storageKey: string;
  previewUrl: string;
  thumbnailUrl: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
}

export type UploadFeedbackTone = 'progress' | 'success' | 'warning' | 'error';

export interface UploadFeedbackMessage {
  id: string;
  tone: UploadFeedbackTone;
  text: string;
  detail?: string;
  dismissible: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

export interface AlbumRepository {
  loadAlbums(): Promise<AlbumSection[]>;
  saveAlbums(albums: AlbumSection[]): Promise<void>;
  storePhotoBlob?(
    file: File,
  ): Promise<{ storageKey: string; previewUrl: string; mimeType: string }>;
  storePhotoWithThumbnail?(file: File, storageKey?: string): Promise<StoredPhotoAssetResult>;
  getOriginalPhotoUrl?(storageKey: string): Promise<string | null>;
  getThumbnailPhotoUrl?(storageKey: string): Promise<string | null>;
  removePhotoBlob?(storageKey: string): Promise<void>;
  requestPersistentStorage?(): Promise<boolean | null>;
  getStorageEstimate?(): Promise<StorageEstimateInfo>;
  commitPhotoAndAlbums?(
    file: File,
    storageKey: string,
    thumbnailBlob: Blob,
    dimensions: { width: number; height: number; thumbWidth: number; thumbHeight: number },
    nextAlbums: AlbumSection[],
  ): Promise<void>;
  cleanupUncommittedStaging?(): Promise<number>;
}

export interface NfcAccessDescriptor {
  tagUid?: string;
  entryAlbumId?: string;
  skipIntroduction?: boolean;
}

export interface LocalPrivacyPreferences {
  /** Local UI convenience screen lock — never advertised as server-level security */
  localVeilEnabled: boolean;
  autoLockMinutes: number;
}
