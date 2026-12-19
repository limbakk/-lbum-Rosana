import { SEED_ALBUMS } from '../data/seedAlbums';
import type {
  AlbumRepository,
  AlbumSection,
  StorageEstimateInfo,
  StoredPhotoAssetResult,
} from '../types/album';
import {
  ensureSingleTrailingEmptyAlbum,
  localizeSeedAlbums,
  sanitizeAlbumsForStorage,
} from '../utils/albumLogic';
import { generateThumbnail } from './thumbnailGenerator';

const LEGACY_LOCAL_STORAGE_KEY = 'rosana_album_metadata_v1';

/**
 * Single local IndexedDB schema for Rosana Díaz López.
 * All photographs and metadata stay strictly on the user's device.
 */
export const INDEXED_DB_CONFIG = {
  dbName: 'rosana-diaz-lopez-album',
  dbVersion: 1,
  stores: {
    albums: 'albums',
    photoBlobs: 'photo_blobs',
    photoThumbnails: 'photo_thumbnails',
    preferences: 'preferences',
  },
} as const;

interface StoredPhotoBlobRecord {
  storageKey: string;
  blob: Blob;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  originalName?: string;
  savedAt: number;
  committed: boolean;
}

interface StoredThumbnailRecord {
  storageKey: string;
  blob: Blob;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  savedAt: number;
  committed: boolean;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
    tx.onerror = () =>
      reject(tx.error ?? new Error('IndexedDB transaction error.'));
  });
}

class IndexedDbAlbumRepository implements AlbumRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private originalUrlCache: Map<string, string> = new Map();
  private thumbnailUrlCache: Map<string, string> = new Map();
  private persistedFlag: boolean | null = null;

  private openDatabase(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      return Promise.reject(new Error('IndexedDB is not supported in this browser.'));
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = window.indexedDB.open(
        INDEXED_DB_CONFIG.dbName,
        INDEXED_DB_CONFIG.dbVersion,
      );

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(INDEXED_DB_CONFIG.stores.albums)) {
          db.createObjectStore(INDEXED_DB_CONFIG.stores.albums, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(INDEXED_DB_CONFIG.stores.photoBlobs)) {
          db.createObjectStore(INDEXED_DB_CONFIG.stores.photoBlobs, {
            keyPath: 'storageKey',
          });
        }
        if (!db.objectStoreNames.contains(INDEXED_DB_CONFIG.stores.photoThumbnails)) {
          db.createObjectStore(INDEXED_DB_CONFIG.stores.photoThumbnails, {
            keyPath: 'storageKey',
          });
        }
        if (!db.objectStoreNames.contains(INDEXED_DB_CONFIG.stores.preferences)) {
          db.createObjectStore(INDEXED_DB_CONFIG.stores.preferences, {
            keyPath: 'key',
          });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error ?? new Error('Unable to open local IndexedDB database.'));
      };
    });

    return this.dbPromise;
  }

  async requestPersistentStorage(): Promise<boolean | null> {
    try {
      if (typeof navigator === 'undefined' || !navigator.storage) {
        return null;
      }
      if (typeof navigator.storage.persisted === 'function') {
        const alreadyPersisted = await navigator.storage.persisted();
        if (alreadyPersisted) {
          this.persistedFlag = true;
          return true;
        }
      }
      if (typeof navigator.storage.persist === 'function') {
        const granted = await navigator.storage.persist();
        this.persistedFlag = granted;
        return granted;
      }
    } catch {
      // Non-fatal: browser declined or restricted persistence API.
    }
    return null;
  }

  async getStorageEstimate(): Promise<StorageEstimateInfo> {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.storage &&
        typeof navigator.storage.estimate === 'function'
      ) {
        const est = await navigator.storage.estimate();
        const usageBytes = est.usage ?? 0;
        const quotaBytes = est.quota ?? 0;
        const availableBytes =
          quotaBytes > 0 ? Math.max(0, quotaBytes - usageBytes) : null;
        return {
          supported: quotaBytes > 0,
          usageBytes,
          quotaBytes,
          availableBytes,
          persisted: this.persistedFlag,
        };
      }
    } catch {
      // Ignore estimation errors and fall back cleanly.
    }

    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      availableBytes: null,
      persisted: this.persistedFlag,
    };
  }

  /**
   * Removes ONLY uncommitted staging records (`committed === false`) left behind
   * if a previous upload was interrupted. Never touches committed photos.
   */
  async cleanupUncommittedStaging(): Promise<number> {
    try {
      const db = await this.openDatabase();
      const tx = db.transaction(
        [
          INDEXED_DB_CONFIG.stores.photoBlobs,
          INDEXED_DB_CONFIG.stores.photoThumbnails,
        ],
        'readwrite',
      );
      const blobStore = tx.objectStore(INDEXED_DB_CONFIG.stores.photoBlobs);
      const thumbStore = tx.objectStore(INDEXED_DB_CONFIG.stores.photoThumbnails);

      let removed = 0;

      const sweepStore = (store: IDBObjectStore) =>
        new Promise<void>((resolve, reject) => {
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) {
              resolve();
              return;
            }
            const record = cursor.value as { committed?: boolean };
            if (record && record.committed === false) {
              cursor.delete();
              removed += 1;
            }
            cursor.continue();
          };
          cursorReq.onerror = () => reject(cursorReq.error);
        });

      await Promise.all([sweepStore(blobStore), sweepStore(thumbStore)]);
      await transactionDone(tx);
      return removed;
    } catch {
      return 0;
    }
  }

  private async readLegacyLocalStorageSeed(): Promise<AlbumSection[] | null> {
    try {
      const raw = window.localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as AlbumSection[];
      if (!Array.isArray(parsed) || parsed.length === 0) {
        return null;
      }
      return sanitizeAlbumsForStorage(
        parsed.map((album) => ({
          ...album,
          photos: album.photos.filter(
            (photo) => typeof photo.src === 'string' && !photo.src.startsWith('blob:'),
          ),
        })),
      );
    } catch {
      return null;
    }
  }

  private async writeAlbumsSafe(
    db: IDBDatabase,
    albums: AlbumSection[],
    extraWrite?: (tx: IDBTransaction) => void,
  ): Promise<void> {
    const clean = sanitizeAlbumsForStorage(albums);
    const keepIds = new Set(clean.map((a) => a.id));

    const tx = db.transaction(
      extraWrite
        ? [
            INDEXED_DB_CONFIG.stores.albums,
            INDEXED_DB_CONFIG.stores.photoBlobs,
            INDEXED_DB_CONFIG.stores.photoThumbnails,
          ]
        : [INDEXED_DB_CONFIG.stores.albums],
      'readwrite',
    );

    const albumStore = tx.objectStore(INDEXED_DB_CONFIG.stores.albums);
    const existing = (await requestToPromise(albumStore.getAll())) as AlbumSection[];

    // Only delete redundant empty draft records that are no longer present.
    // Never silently delete a previously saved album that contains photographs.
    for (const record of existing) {
      if (
        !keepIds.has(record.id) &&
        (!record.photos || record.photos.length === 0)
      ) {
        albumStore.delete(record.id);
      }
    }

    for (const album of clean) {
      albumStore.put(album);
    }

    if (extraWrite) {
      extraWrite(tx);
    }

    await transactionDone(tx);
  }

  private async hydrateAlbumThumbnails(albums: AlbumSection[]): Promise<AlbumSection[]> {
    const hydrated: AlbumSection[] = [];
    for (const album of albums) {
      const nextPhotos = await Promise.all(
        album.photos.map(async (photo) => {
          if (!photo.storageKey) {
            return {
              ...photo,
              thumbnailUrl: photo.thumbnailUrl || photo.src,
            };
          }

          const thumbUrl = await this.getThumbnailPhotoUrl(photo.storageKey);
          if (thumbUrl) {
            return {
              ...photo,
              thumbnailUrl: thumbUrl,
              src: this.originalUrlCache.get(photo.storageKey) ?? thumbUrl,
              loadError: false,
            };
          }

          // Fallback to original blob if thumbnail is missing.
          const origUrl = await this.getOriginalPhotoUrl(photo.storageKey);
          if (origUrl) {
            return {
              ...photo,
              thumbnailUrl: origUrl,
              src: origUrl,
              loadError: false,
            };
          }

          return {
            ...photo,
            thumbnailUrl: '',
            src: '',
            loadError: true,
          };
        }),
      );

      hydrated.push({
        ...album,
        photos: nextPhotos,
      });
    }

    return ensureSingleTrailingEmptyAlbum(hydrated);
  }

  async loadAlbums(): Promise<AlbumSection[]> {
    const db = await this.openDatabase();

    // Recover cleanly from any previously interrupted staging writes.
    await this.cleanupUncommittedStaging();

    const readTx = db.transaction(INDEXED_DB_CONFIG.stores.albums, 'readonly');
    const store = readTx.objectStore(INDEXED_DB_CONFIG.stores.albums);
    const stored = (await requestToPromise(store.getAll())) as AlbumSection[];
    await transactionDone(readTx);

    let albums: AlbumSection[];
    if (stored.length > 0) {
      albums = [...stored].sort((a, b) => {
        const orderA = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
        const orderB = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) {
          return orderA - orderB;
        }
        return a.createdAt - b.createdAt;
      });
      const beforeJson = JSON.stringify(albums);
      albums = ensureSingleTrailingEmptyAlbum(localizeSeedAlbums(albums));
      if (JSON.stringify(albums) !== beforeJson) {
        await this.writeAlbumsSafe(db, albums);
      }
    } else {
      const migrated = await this.readLegacyLocalStorageSeed();
      albums = ensureSingleTrailingEmptyAlbum(
        localizeSeedAlbums(migrated ?? SEED_ALBUMS),
      );
      await this.writeAlbumsSafe(db, albums);
    }

    return this.hydrateAlbumThumbnails(albums);
  }

  async saveAlbums(albums: AlbumSection[]): Promise<void> {
    const db = await this.openDatabase();
    await this.writeAlbumsSafe(db, albums);
  }

  async getOriginalPhotoUrl(storageKey: string): Promise<string | null> {
    const cached = this.originalUrlCache.get(storageKey);
    if (cached) {
      return cached;
    }

    try {
      const db = await this.openDatabase();
      const tx = db.transaction(INDEXED_DB_CONFIG.stores.photoBlobs, 'readonly');
      const store = tx.objectStore(INDEXED_DB_CONFIG.stores.photoBlobs);
      const record = (await requestToPromise(
        store.get(storageKey),
      )) as StoredPhotoBlobRecord | undefined;
      await transactionDone(tx);

      if (!record?.blob || record.committed === false) {
        return null;
      }

      const url = URL.createObjectURL(record.blob);
      this.originalUrlCache.set(storageKey, url);
      return url;
    } catch {
      return null;
    }
  }

  async getThumbnailPhotoUrl(storageKey: string): Promise<string | null> {
    const cached = this.thumbnailUrlCache.get(storageKey);
    if (cached) {
      return cached;
    }

    try {
      const db = await this.openDatabase();
      const tx = db.transaction(INDEXED_DB_CONFIG.stores.photoThumbnails, 'readonly');
      const store = tx.objectStore(INDEXED_DB_CONFIG.stores.photoThumbnails);
      const record = (await requestToPromise(
        store.get(storageKey),
      )) as StoredThumbnailRecord | undefined;
      await transactionDone(tx);

      if (!record?.blob || record.committed === false) {
        return null;
      }

      const url = URL.createObjectURL(record.blob);
      this.thumbnailUrlCache.set(storageKey, url);
      return url;
    } catch {
      return null;
    }
  }

  /**
   * Stores the untouched original Blob and optimized thumbnail Blob atomically
   * via a two-phase commit (`committed: false` staging -> `committed: true` + metadata).
   * On any error, rolls back ONLY the uncommitted staging key and leaves existing
   * photographs and albums untouched.
   */
  async commitPhotoAndAlbums(
    file: File,
    storageKey: string,
    thumbnailBlob: Blob,
    dimensions: {
      width: number;
      height: number;
      thumbWidth: number;
      thumbHeight: number;
    },
    nextAlbums: AlbumSection[],
  ): Promise<void> {
    const db = await this.openDatabase();
    const now = Date.now();

    const originalRecord: StoredPhotoBlobRecord = {
      storageKey,
      blob: file,
      mimeType: file.type || 'application/octet-stream',
      byteSize: file.size,
      width: dimensions.width,
      height: dimensions.height,
      originalName: file.name,
      savedAt: now,
      committed: false,
    };

    const thumbnailRecord: StoredThumbnailRecord = {
      storageKey,
      blob: thumbnailBlob,
      mimeType: thumbnailBlob.type || 'image/jpeg',
      byteSize: thumbnailBlob.size,
      width: dimensions.thumbWidth,
      height: dimensions.thumbHeight,
      savedAt: now,
      committed: false,
    };

    try {
      // Phase 1: Stage binary blobs.
      const stageTx = db.transaction(
        [
          INDEXED_DB_CONFIG.stores.photoBlobs,
          INDEXED_DB_CONFIG.stores.photoThumbnails,
        ],
        'readwrite',
      );
      stageTx.objectStore(INDEXED_DB_CONFIG.stores.photoBlobs).put(originalRecord);
      stageTx
        .objectStore(INDEXED_DB_CONFIG.stores.photoThumbnails)
        .put(thumbnailRecord);
      await transactionDone(stageTx);

      // Phase 2: Atomically commit both blobs AND updated album metadata together.
      await this.writeAlbumsSafe(db, nextAlbums, (commitTx) => {
        commitTx
          .objectStore(INDEXED_DB_CONFIG.stores.photoBlobs)
          .put({ ...originalRecord, committed: true });
        commitTx
          .objectStore(INDEXED_DB_CONFIG.stores.photoThumbnails)
          .put({ ...thumbnailRecord, committed: true });
      });

      // Cache stable runtime Object URLs once committed.
      if (!this.originalUrlCache.has(storageKey)) {
        this.originalUrlCache.set(storageKey, URL.createObjectURL(file));
      }
      if (!this.thumbnailUrlCache.has(storageKey)) {
        this.thumbnailUrlCache.set(storageKey, URL.createObjectURL(thumbnailBlob));
      }
    } catch (error) {
      // Roll back ONLY the failed uncommitted staging key.
      try {
        const rollbackTx = db.transaction(
          [
            INDEXED_DB_CONFIG.stores.photoBlobs,
            INDEXED_DB_CONFIG.stores.photoThumbnails,
          ],
          'readwrite',
        );
        rollbackTx
          .objectStore(INDEXED_DB_CONFIG.stores.photoBlobs)
          .delete(storageKey);
        rollbackTx
          .objectStore(INDEXED_DB_CONFIG.stores.photoThumbnails)
          .delete(storageKey);
        await transactionDone(rollbackTx);
      } catch {
        // Uncommitted records will also be swept on next app startup.
      }
      throw error;
    }
  }

  async storePhotoWithThumbnail(
    file: File,
    existingKey?: string,
  ): Promise<StoredPhotoAssetResult> {
    const storageKey =
      existingKey ?? `photo-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const generated = await generateThumbnail(file);
    const previewUrl = URL.createObjectURL(file);
    const thumbnailUrl = URL.createObjectURL(generated.thumbnailBlob);

    this.originalUrlCache.set(storageKey, previewUrl);
    this.thumbnailUrlCache.set(storageKey, thumbnailUrl);

    return {
      storageKey,
      previewUrl,
      thumbnailUrl,
      mimeType: file.type || 'image/jpeg',
      byteSize: file.size,
      width: generated.originalWidth,
      height: generated.originalHeight,
    };
  }

  async storePhotoBlob(file: File): Promise<{
    storageKey: string;
    previewUrl: string;
    mimeType: string;
  }> {
    const stored = await this.storePhotoWithThumbnail(file);
    return {
      storageKey: stored.storageKey,
      previewUrl: stored.previewUrl,
      mimeType: stored.mimeType,
    };
  }

  /**
   * Reemplaza de forma segura una fotografía: primero confirma los nuevos blobs y metadatos,
   * y solo tras el éxito elimina la clave antigua de IndexedDB.
   */
  async replacePhotoAndAlbums(
    file: File,
    newStorageKey: string,
    thumbnailBlob: Blob,
    dimensions: {
      width: number;
      height: number;
      thumbWidth: number;
      thumbHeight: number;
    },
    nextAlbums: AlbumSection[],
    previousStorageKey?: string,
  ): Promise<void> {
    await this.commitPhotoAndAlbums(
      file,
      newStorageKey,
      thumbnailBlob,
      dimensions,
      nextAlbums,
    );
    if (previousStorageKey && previousStorageKey !== newStorageKey) {
      await this.removePhotoBlob(previousStorageKey);
    }
  }

  async removePhotoBlob(storageKey: string): Promise<void> {
    try {
      const db = await this.openDatabase();
      const tx = db.transaction(
        [
          INDEXED_DB_CONFIG.stores.photoBlobs,
          INDEXED_DB_CONFIG.stores.photoThumbnails,
        ],
        'readwrite',
      );
      tx.objectStore(INDEXED_DB_CONFIG.stores.photoBlobs).delete(storageKey);
      tx.objectStore(INDEXED_DB_CONFIG.stores.photoThumbnails).delete(storageKey);
      await transactionDone(tx);
    } finally {
      const origUrl = this.originalUrlCache.get(storageKey);
      if (origUrl) {
        URL.revokeObjectURL(origUrl);
        this.originalUrlCache.delete(storageKey);
      }
      const thumbUrl = this.thumbnailUrlCache.get(storageKey);
      if (thumbUrl) {
        URL.revokeObjectURL(thumbUrl);
        this.thumbnailUrlCache.delete(storageKey);
      }
    }
  }

  async getPreference<T>(key: string): Promise<T | null> {
    try {
      const db = await this.openDatabase();
      const tx = db.transaction(INDEXED_DB_CONFIG.stores.preferences, 'readonly');
      const store = tx.objectStore(INDEXED_DB_CONFIG.stores.preferences);
      const record = (await requestToPromise(store.get(key))) as
        | { key: string; value: T }
        | undefined;
      await transactionDone(tx);
      return record ? record.value : null;
    } catch {
      return null;
    }
  }

  async setPreference<T>(key: string, value: T): Promise<void> {
    const db = await this.openDatabase();
    const tx = db.transaction(INDEXED_DB_CONFIG.stores.preferences, 'readwrite');
    tx.objectStore(INDEXED_DB_CONFIG.stores.preferences).put({ key, value });
    await transactionDone(tx);
  }

  async deletePreference(key: string): Promise<void> {
    const db = await this.openDatabase();
    const tx = db.transaction(INDEXED_DB_CONFIG.stores.preferences, 'readwrite');
    tx.objectStore(INDEXED_DB_CONFIG.stores.preferences).delete(key);
    await transactionDone(tx);
  }

  async getOriginalPhotoRecord(storageKey: string): Promise<{
    blob: Blob;
    mimeType: string;
    originalName?: string;
    byteSize: number;
    width: number;
    height: number;
  } | null> {
    try {
      const db = await this.openDatabase();
      const tx = db.transaction(INDEXED_DB_CONFIG.stores.photoBlobs, 'readonly');
      const store = tx.objectStore(INDEXED_DB_CONFIG.stores.photoBlobs);
      const record = (await requestToPromise(
        store.get(storageKey),
      )) as StoredPhotoBlobRecord | undefined;
      await transactionDone(tx);

      if (!record?.blob || record.committed === false) {
        return null;
      }

      return {
        blob: record.blob,
        mimeType: record.mimeType || record.blob.type || 'application/octet-stream',
        originalName: record.originalName,
        byteSize: record.byteSize || record.blob.size,
        width: record.width || 0,
        height: record.height || 0,
      };
    } catch {
      return null;
    }
  }

  /**
   * Restaura álbumes y blobs de forma segura:
   * 1. Escribe primero todos los nuevos blobs y miniaturas como `committed: false`.
   * 2. Solo cuando todo está listo, reemplaza o combina los registros de álbumes y marca `committed: true`.
   * 3. Si algo falla, limpia únicamente las claves temporales y conserva el álbum anterior intacto.
   */
  async applyRestoredAlbumsAtomic(
    nextAlbums: AlbumSection[],
    newBlobs: Array<{
      storageKey: string;
      blob: Blob;
      thumbnailBlob: Blob;
      mimeType: string;
      originalName?: string;
      width: number;
      height: number;
      thumbWidth: number;
      thumbHeight: number;
    }>,
    mode: 'merge' | 'replace',
    storageKeysToRemoveAfter: string[],
  ): Promise<AlbumSection[]> {
    const db = await this.openDatabase();
    const now = Date.now();
    const stagedKeys = newBlobs.map((item) => item.storageKey);

    try {
      if (newBlobs.length > 0) {
        const stageTx = db.transaction(
          [
            INDEXED_DB_CONFIG.stores.photoBlobs,
            INDEXED_DB_CONFIG.stores.photoThumbnails,
          ],
          'readwrite',
        );
        const blobStore = stageTx.objectStore(INDEXED_DB_CONFIG.stores.photoBlobs);
        const thumbStore = stageTx.objectStore(
          INDEXED_DB_CONFIG.stores.photoThumbnails,
        );

        for (const item of newBlobs) {
          blobStore.put({
            storageKey: item.storageKey,
            blob: item.blob,
            mimeType: item.mimeType,
            byteSize: item.blob.size,
            width: item.width,
            height: item.height,
            originalName: item.originalName,
            savedAt: now,
            committed: false,
          } satisfies StoredPhotoBlobRecord);
          thumbStore.put({
            storageKey: item.storageKey,
            blob: item.thumbnailBlob,
            mimeType: item.thumbnailBlob.type || 'image/jpeg',
            byteSize: item.thumbnailBlob.size,
            width: item.thumbWidth,
            height: item.thumbHeight,
            savedAt: now,
            committed: false,
          } satisfies StoredThumbnailRecord);
        }
        await transactionDone(stageTx);
      }

      const clean = sanitizeAlbumsForStorage(nextAlbums);
      const keepAlbumIds = new Set(clean.map((a) => a.id));

      const commitTx = db.transaction(
        [
          INDEXED_DB_CONFIG.stores.albums,
          INDEXED_DB_CONFIG.stores.photoBlobs,
          INDEXED_DB_CONFIG.stores.photoThumbnails,
        ],
        'readwrite',
      );
      const albumStore = commitTx.objectStore(INDEXED_DB_CONFIG.stores.albums);
      const blobStore = commitTx.objectStore(INDEXED_DB_CONFIG.stores.photoBlobs);
      const thumbStore = commitTx.objectStore(
        INDEXED_DB_CONFIG.stores.photoThumbnails,
      );

      for (const item of newBlobs) {
        blobStore.put({
          storageKey: item.storageKey,
          blob: item.blob,
          mimeType: item.mimeType,
          byteSize: item.blob.size,
          width: item.width,
          height: item.height,
          originalName: item.originalName,
          savedAt: now,
          committed: true,
        } satisfies StoredPhotoBlobRecord);
        thumbStore.put({
          storageKey: item.storageKey,
          blob: item.thumbnailBlob,
          mimeType: item.thumbnailBlob.type || 'image/jpeg',
          byteSize: item.thumbnailBlob.size,
          width: item.thumbWidth,
          height: item.thumbHeight,
          savedAt: now,
          committed: true,
        } satisfies StoredThumbnailRecord);
      }

      if (mode === 'replace') {
        const existing = (await requestToPromise(albumStore.getAll())) as AlbumSection[];
        for (const rec of existing) {
          if (!keepAlbumIds.has(rec.id)) {
            albumStore.delete(rec.id);
          }
        }
      }

      for (const album of clean) {
        albumStore.put(album);
      }

      await transactionDone(commitTx);

      // Solo tras confirmar la restauración completa, limpiar claves obsoletas en modo reemplazo.
      if (mode === 'replace' && storageKeysToRemoveAfter.length > 0) {
        for (const oldKey of storageKeysToRemoveAfter) {
          await this.removePhotoBlob(oldKey);
        }
      }

      return this.hydrateAlbumThumbnails(clean);
    } catch (error) {
      if (stagedKeys.length > 0) {
        try {
          const rollbackTx = db.transaction(
            [
              INDEXED_DB_CONFIG.stores.photoBlobs,
              INDEXED_DB_CONFIG.stores.photoThumbnails,
            ],
            'readwrite',
          );
          const blobStore = rollbackTx.objectStore(
            INDEXED_DB_CONFIG.stores.photoBlobs,
          );
          const thumbStore = rollbackTx.objectStore(
            INDEXED_DB_CONFIG.stores.photoThumbnails,
          );
          for (const key of stagedKeys) {
            blobStore.delete(key);
            thumbStore.delete(key);
          }
          await transactionDone(rollbackTx);
        } catch {
          // También se limpiarán al próximo arranque.
        }
      }
      throw error;
    }
  }

  revokeTemporaryUrl(url: string): void {
    if (url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  }
}

export const albumRepository = new IndexedDbAlbumRepository();
