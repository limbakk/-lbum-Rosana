import { useCallback, useEffect, useRef, useState } from 'react';
import { SEED_ALBUMS } from '../data/seedAlbums';
import { albumRepository } from '../storage/albumRepository';
import { generateThumbnail } from '../storage/thumbnailGenerator';
import type {
  AlbumSection,
  PhotoCoordinates,
  PhotoItem,
  UploadFeedbackMessage,
} from '../types/album';
import {
  addPhotoToAlbum,
  checkStorageHeadroom,
  classifyStorageError,
  clearPhotoLocationCoords,
  ensureSingleTrailingEmptyAlbum,
  movePhotoBetweenAlbums,
  removePhotoFromAlbum,
  reorderPhotosInAlbum,
  replacePhotoInAlbum,
  setPhotoLocationCoords,
  togglePhotoFavorite,
  updateAlbumTitle,
  updatePhotoInAlbum,
} from '../utils/albumLogic';
import {
  base64ToBlob,
  blobToBase64,
  createEncryptedBackupEnvelope,
  filterAlbumsForBackupScope,
  formatBackupFilename,
  prepareRestorePlan,
  serializeBackupEnvelope,
  type BackupBlobEntry,
  type BackupInnerPayload,
  type BackupScope,
  type RestoreMode,
} from '../security/backupCrypto';

function formatSpanishDateLabel(date: Date = new Date()): string {
  const formatted = date.toLocaleDateString('es-ES', {
    month: 'long',
    year: 'numeric',
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function makeToast(
  tone: UploadFeedbackMessage['tone'],
  text: string,
  detail?: string,
): UploadFeedbackMessage {
  return {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tone,
    text,
    detail,
    dismissible: tone !== 'progress',
  };
}

export function useAlbumStore() {
  const [albums, setAlbums] = useState<AlbumSection[]>(() =>
    ensureSingleTrailingEmptyAlbum(SEED_ALBUMS),
  );
  const albumsRef = useRef<AlbumSection[]>(albums);
  const [isHydrated, setIsHydrated] = useState(false);
  const [toast, setToast] = useState<UploadFeedbackMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve());

  const syncAlbums = useCallback(
    (updater: (prev: AlbumSection[]) => AlbumSection[]): AlbumSection[] => {
      const next = updater(albumsRef.current);
      albumsRef.current = next;
      setAlbums(next);
      return next;
    },
    [],
  );

  const showToast = useCallback(
    (next: UploadFeedbackMessage, autoDismissMs?: number) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      setToast(next);
      if (autoDismissMs && autoDismissMs > 0) {
        toastTimerRef.current = window.setTimeout(() => {
          setToast((current) => (current?.id === next.id ? null : current));
          toastTimerRef.current = null;
        }, autoDismissMs);
      }
    },
    [],
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  useEffect(() => {
    let active = true;

    const hydrate = async () => {
      try {
        await albumRepository.requestPersistentStorage();
        const loaded = await albumRepository.loadAlbums();
        if (!active) {
          return;
        }
        const normalized = ensureSingleTrailingEmptyAlbum(loaded);
        albumsRef.current = normalized;
        setAlbums(normalized);
        setIsHydrated(true);
      } catch (error) {
        if (!active) {
          return;
        }
        const classified = classifyStorageError(error);
        setIsHydrated(true);
        showToast(
          makeToast(
            'error',
            'No se pudo abrir el almacenamiento local',
            classified.message,
          ),
        );
      }
    };

    void hydrate();

    return () => {
      active = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [showToast]);

  const addPhotosFromFiles = useCallback(
    (albumId: string, files: File[]) => {
      if (files.length === 0) {
        return;
      }

      uploadQueueRef.current = uploadQueueRef.current.then(async () => {
        const total = files.length;
        let savedCount = 0;
        let failedCount = 0;
        let lastErrorMessage = '';

        for (let i = 0; i < total; i++) {
          const file = files[i];
          const label =
            total === 1
              ? 'Guardando fotografía localmente…'
              : `Guardando fotografía ${i + 1} de ${total}…`;

          showToast(makeToast('progress', label));

          if (!file.type || !file.type.startsWith('image/')) {
            failedCount += 1;
            lastErrorMessage = `«${file.name}» no es un formato de imagen compatible.`;
            continue;
          }

          try {
            const estimate = await albumRepository.getStorageEstimate();
            const headroom = checkStorageHeadroom(estimate, file.size);
            if (!headroom.ok) {
              failedCount += 1;
              lastErrorMessage =
                headroom.reason ??
                'No queda suficiente espacio en el dispositivo para guardar esta fotografía.';
              continue;
            }
          } catch {
            // IndexedDB comprobará la cuota real al confirmar.
          }

          const uniqueSuffix = `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`;
          const storageKey = `local-${uniqueSuffix}`;
          const photoId = `photo-${uniqueSuffix}`;
          const optimisticPreviewUrl = URL.createObjectURL(file);
          const dateLabel = formatSpanishDateLabel();

          const optimisticPhoto: PhotoItem = {
            id: photoId,
            src: optimisticPreviewUrl,
            thumbnailUrl: optimisticPreviewUrl,
            alt: `Fotografía de ${dateLabel}`,
            caption: '',
            dateLabel,
            storageKey,
            mimeType: file.type,
            originalName: file.name,
            byteSize: file.size,
            addedAt: Date.now(),
            isSaving: true,
          };

          syncAlbums((prev) => addPhotoToAlbum(prev, albumId, optimisticPhoto));

          try {
            const generated = await generateThumbnail(file);
            const committedPhoto: PhotoItem = {
              ...optimisticPhoto,
              width: generated.originalWidth,
              height: generated.originalHeight,
              isSaving: false,
            };

            const nextAlbumsToPersist = updatePhotoInAlbum(
              albumsRef.current,
              albumId,
              photoId,
              committedPhoto,
            );

            await albumRepository.commitPhotoAndAlbums(
              file,
              storageKey,
              generated.thumbnailBlob,
              {
                width: generated.originalWidth,
                height: generated.originalHeight,
                thumbWidth: generated.thumbnailWidth,
                thumbHeight: generated.thumbnailHeight,
              },
              nextAlbumsToPersist,
            );

            const cachedThumbUrl = await albumRepository.getThumbnailPhotoUrl(storageKey);
            const cachedOrigUrl = await albumRepository.getOriginalPhotoUrl(storageKey);

            syncAlbums((prev) =>
              updatePhotoInAlbum(prev, albumId, photoId, {
                ...committedPhoto,
                thumbnailUrl: cachedThumbUrl ?? optimisticPreviewUrl,
                src: cachedOrigUrl ?? optimisticPreviewUrl,
                isSaving: false,
                loadError: false,
              }),
            );

            if (cachedOrigUrl && cachedOrigUrl !== optimisticPreviewUrl) {
              albumRepository.revokeTemporaryUrl(optimisticPreviewUrl);
            }

            savedCount += 1;
          } catch (error) {
            syncAlbums((prev) => removePhotoFromAlbum(prev, albumId, photoId));
            albumRepository.revokeTemporaryUrl(optimisticPreviewUrl);

            const classified = classifyStorageError(error);
            failedCount += 1;
            lastErrorMessage = classified.message;
          }
        }

        if (savedCount > 0 && failedCount === 0) {
          showToast(
            makeToast(
              'success',
              savedCount === 1
                ? 'Fotografía guardada localmente'
                : `${savedCount} fotografías guardadas localmente`,
              'Conservadas de forma privada en este dispositivo.',
            ),
            3400,
          );
        } else if (savedCount > 0 && failedCount > 0) {
          showToast(
            makeToast(
              'warning',
              `${savedCount} guardadas · ${failedCount} no pudieron guardarse`,
              lastErrorMessage,
            ),
          );
        } else if (failedCount > 0) {
          showToast(
            makeToast(
              'error',
              failedCount === 1
                ? 'No se pudo guardar la fotografía'
                : `No se pudieron guardar ${failedCount} fotografías`,
              lastErrorMessage,
            ),
          );
        }
      });
    },
    [showToast, syncAlbums],
  );

  const replacePhotoFromFile = useCallback(
    (albumId: string, existingPhoto: PhotoItem, file: File) => {
      uploadQueueRef.current = uploadQueueRef.current.then(async () => {
        if (!file.type || !file.type.startsWith('image/')) {
          showToast(
            makeToast(
              'error',
              'No se pudo reemplazar la fotografía',
              `«${file.name}» no es un formato de imagen compatible.`,
            ),
          );
          return;
        }

        showToast(makeToast('progress', 'Reemplazando fotografía localmente…'));

        try {
          const estimate = await albumRepository.getStorageEstimate();
          const headroom = checkStorageHeadroom(estimate, file.size);
          if (!headroom.ok) {
            showToast(
              makeToast(
                'error',
                'Espacio insuficiente para reemplazar',
                headroom.reason,
              ),
            );
            return;
          }
        } catch {
          // Continuar; IndexedDB validará la cuota real.
        }

        const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const newStorageKey = `local-${uniqueSuffix}`;
        const dateLabel = formatSpanishDateLabel();
        const previousStorageKey = existingPhoto.storageKey;

        try {
          const generated = await generateThumbnail(file);
          const tempOrigUrl = URL.createObjectURL(file);

          const replacement: PhotoItem = {
            id: existingPhoto.id,
            src: tempOrigUrl,
            thumbnailUrl: tempOrigUrl,
            alt: `Fotografía de ${dateLabel}`,
            caption: '',
            dateLabel,
            storageKey: newStorageKey,
            mimeType: file.type,
            originalName: file.name,
            byteSize: file.size,
            width: generated.originalWidth,
            height: generated.originalHeight,
            addedAt: Date.now(),
            isSaving: false,
            loadError: false,
          };

          const nextAlbums = replacePhotoInAlbum(
            albumsRef.current,
            albumId,
            existingPhoto.id,
            replacement,
          );

          await albumRepository.replacePhotoAndAlbums(
            file,
            newStorageKey,
            generated.thumbnailBlob,
            {
              width: generated.originalWidth,
              height: generated.originalHeight,
              thumbWidth: generated.thumbnailWidth,
              thumbHeight: generated.thumbnailHeight,
            },
            nextAlbums,
            previousStorageKey,
          );

          const cachedThumbUrl = await albumRepository.getThumbnailPhotoUrl(newStorageKey);
          const cachedOrigUrl = await albumRepository.getOriginalPhotoUrl(newStorageKey);

          syncAlbums(() =>
            replacePhotoInAlbum(albumsRef.current, albumId, existingPhoto.id, {
              ...replacement,
              thumbnailUrl: cachedThumbUrl ?? tempOrigUrl,
              src: cachedOrigUrl ?? tempOrigUrl,
            }),
          );

          if (cachedOrigUrl && cachedOrigUrl !== tempOrigUrl) {
            albumRepository.revokeTemporaryUrl(tempOrigUrl);
          }

          showToast(
            makeToast(
              'success',
              'Fotografía reemplazada',
              'Se ha conservado su posición en el álbum.',
            ),
            3200,
          );
        } catch (error) {
          const classified = classifyStorageError(error);
          showToast(
            makeToast(
              'error',
              'No se pudo reemplazar la fotografía',
              classified.message,
            ),
          );
        }
      });
    },
    [showToast, syncAlbums],
  );

  const movePhotoToAlbum = useCallback(
    async (sourceAlbumId: string, photoId: string, targetAlbumId: string) => {
      if (sourceAlbumId === targetAlbumId) {
        return;
      }
      const previous = albumsRef.current;
      const next = syncAlbums((prev) =>
        movePhotoBetweenAlbums(prev, sourceAlbumId, photoId, targetAlbumId),
      );
      try {
        await albumRepository.saveAlbums(next);
        const dest = next.find((a) => a.id === targetAlbumId);
        const destName = dest?.title?.trim() || 'el capítulo elegido';
        showToast(
          makeToast('success', 'Fotografía movida', `Ahora está en «${destName}».`),
          3000,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo mover la fotografía', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const renameAlbum = useCallback(
    (albumId: string, title: string) => {
      const next = syncAlbums((prev) => updateAlbumTitle(prev, albumId, title));
      albumRepository.saveAlbums(next).catch((error) => {
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo guardar el título', classified.message),
        );
      });
    },
    [showToast, syncAlbums],
  );

  const deletePhoto = useCallback(
    async (albumId: string, photo: PhotoItem) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) => removePhotoFromAlbum(prev, albumId, photo.id));
      try {
        await albumRepository.saveAlbums(next);
        if (photo.storageKey) {
          await albumRepository.removePhotoBlob(photo.storageKey);
        }
        showToast(
          makeToast('success', 'Fotografía eliminada del álbum'),
          3000,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo eliminar la fotografía', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const reorderPhotos = useCallback(
    (albumId: string, fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) {
        return;
      }
      const next = syncAlbums((prev) =>
        reorderPhotosInAlbum(prev, albumId, fromIndex, toIndex),
      );
      albumRepository.saveAlbums(next).catch((error) => {
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo guardar el nuevo orden', classified.message),
        );
      });
    },
    [showToast, syncAlbums],
  );

  const resolveOriginalPhotoUrl = useCallback(async (photo: PhotoItem): Promise<string> => {
    if (!photo.storageKey) {
      return photo.src;
    }
    const url = await albumRepository.getOriginalPhotoUrl(photo.storageKey);
    return url ?? photo.src;
  }, []);

  const resolveOriginalPhotoBlob = useCallback(async (photo: PhotoItem): Promise<Blob | null> => {
    if (photo.storageKey) {
      const rec = await albumRepository.getOriginalPhotoRecord(photo.storageKey);
      if (rec?.blob) {
        return rec.blob;
      }
    }
    const fallbackSrc = photo.src || photo.thumbnailUrl;
    if (!fallbackSrc) {
      return null;
    }
    try {
      const res = await fetch(fallbackSrc);
      if (!res.ok) {
        return null;
      }
      return await res.blob();
    } catch {
      return null;
    }
  }, []);

  const toggleFavorite = useCallback(
    async (albumId: string, photoId: string) => {
      const previous = albumsRef.current;
      const targetPhoto = previous
        .find((a) => a.id === albumId)
        ?.photos.find((p) => p.id === photoId);
      const willBeFavorite = !targetPhoto?.isFavorite;

      const next = syncAlbums((prev) => togglePhotoFavorite(prev, albumId, photoId));
      try {
        await albumRepository.saveAlbums(next);
        showToast(
          makeToast(
            'success',
            willBeFavorite ? 'Añadida a favoritos' : 'Quitada de favoritos',
            willBeFavorite
              ? 'Puedes verla cuando quieras desde el corazón dorado.'
              : 'La fotografía original sigue guardada en su capítulo.',
          ),
          2600,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo actualizar favoritos', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const savePhotoLocation = useCallback(
    async (albumId: string, photoId: string, coords: PhotoCoordinates) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) =>
        setPhotoLocationCoords(prev, albumId, photoId, coords),
      );
      try {
        await albumRepository.saveAlbums(next);
        showToast(
          makeToast(
            'success',
            'Ubicación guardada localmente',
            'Toca el marcador dorado debajo de la fotografía para abrirla en Google Maps.',
          ),
          3200,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo guardar la ubicación', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const removePhotoLocation = useCallback(
    async (albumId: string, photoId: string) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) => clearPhotoLocationCoords(prev, albumId, photoId));
      try {
        await albumRepository.saveAlbums(next);
        showToast(
          makeToast('success', 'Ubicación eliminada de esta fotografía'),
          2600,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo quitar la ubicación', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const exportEncryptedBackup = useCallback(
    async (
      scope: BackupScope,
      password: string,
      selectedPhotoIds?: Set<string>,
      options?: { chapterId?: string; includeLocations?: boolean },
    ): Promise<{ blob: Blob; filename: string; photoCount: number }> => {
      const scopedAlbums = filterAlbumsForBackupScope(
        albumsRef.current,
        scope,
        selectedPhotoIds,
        options,
      );
      const photoCount = scopedAlbums.reduce((sum, a) => sum + a.photos.length, 0);
      if (photoCount === 0) {
        throw new Error('No hay fotografías seleccionadas para exportar.');
      }

      const blobs: Record<string, BackupBlobEntry> = {};
      for (const album of scopedAlbums) {
        for (const photo of album.photos) {
          if (!photo.storageKey || blobs[photo.storageKey]) {
            continue;
          }
          const rec = await albumRepository.getOriginalPhotoRecord(photo.storageKey);
          if (!rec) {
            throw new Error(
              'No se encontraron los bytes originales de una fotografía local. La exportación se canceló para no crear una copia incompleta.',
            );
          }
          blobs[photo.storageKey] = {
            mimeType: rec.mimeType,
            originalName: rec.originalName ?? photo.originalName,
            byteSize: rec.byteSize,
            width: rec.width || photo.width,
            height: rec.height || photo.height,
            base64: await blobToBase64(rec.blob),
          };
        }
      }

      const envelope = await createEncryptedBackupEnvelope({
        albums: scopedAlbums,
        blobs,
        password,
        scope,
      });
      const json = serializeBackupEnvelope(envelope);
      const filename = formatBackupFilename(scope);
      const blob = new Blob([json], { type: 'application/octet-stream' });

      return { blob, filename, photoCount };
    },
    [],
  );

  const restoreEncryptedBackup = useCallback(
    async (payload: BackupInnerPayload, mode: RestoreMode): Promise<{ photoCount: number }> => {
      const plan = prepareRestorePlan(albumsRef.current, payload, mode);
      const newBlobs: Array<{
        storageKey: string;
        blob: Blob;
        thumbnailBlob: Blob;
        mimeType: string;
        originalName?: string;
        width: number;
        height: number;
        thumbWidth: number;
        thumbHeight: number;
      }> = [];

      for (const item of plan.blobsToImport) {
        const mimeType = item.entry.mimeType || 'image/jpeg';
        const restoredBlob = base64ToBlob(item.entry.base64, mimeType);
        const restoredFile = new File(
          [restoredBlob],
          item.entry.originalName || `${item.newStorageKey}.jpg`,
          { type: mimeType },
        );

        let thumbnailBlob: Blob = restoredBlob;
        let width = item.entry.width ?? 0;
        let height = item.entry.height ?? 0;
        let thumbWidth = width;
        let thumbHeight = height;

        try {
          const generated = await generateThumbnail(restoredFile);
          thumbnailBlob = generated.thumbnailBlob;
          width = generated.originalWidth || width;
          height = generated.originalHeight || height;
          thumbWidth = generated.thumbnailWidth || width;
          thumbHeight = generated.thumbnailHeight || height;
        } catch {
          // Si un formato no admite recorte en canvas, conservamos el original como miniatura.
        }

        newBlobs.push({
          storageKey: item.newStorageKey,
          blob: restoredBlob,
          thumbnailBlob,
          mimeType,
          originalName: item.entry.originalName,
          width,
          height,
          thumbWidth,
          thumbHeight,
        });
      }

      const hydrated = await albumRepository.applyRestoredAlbumsAtomic(
        plan.nextAlbums,
        newBlobs,
        mode,
        plan.storageKeysToRemoveAfter,
      );

      syncAlbums(() => ensureSingleTrailingEmptyAlbum(hydrated));
      const restoredPhotoCount = payload.albums.reduce(
        (sum, a) => sum + a.photos.length,
        0,
      );
      showToast(
        makeToast(
          'success',
          mode === 'merge' ? 'Copia combinada correctamente' : 'Álbum restaurado correctamente',
          `Se han recuperado ${restoredPhotoCount} ${
            restoredPhotoCount === 1 ? 'fotografía' : 'fotografías'
          } con sus favoritos y ubicaciones.`,
        ),
        3800,
      );
      return { photoCount: restoredPhotoCount };
    },
    [showToast, syncAlbums],
  );

  return {
    albums,
    isHydrated,
    toast,
    dismissToast,
    addPhotosFromFiles,
    replacePhotoFromFile,
    movePhotoToAlbum,
    renameAlbum,
    deletePhoto,
    reorderPhotos,
    toggleFavorite,
    savePhotoLocation,
    removePhotoLocation,
    exportEncryptedBackup,
    restoreEncryptedBackup,
    resolveOriginalPhotoUrl,
    resolveOriginalPhotoBlob,
  };
}
