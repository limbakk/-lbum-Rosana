import { useCallback, useEffect, useRef, useState } from 'react';
import { SEED_ALBUMS } from '../data/seedAlbums';
import { albumRepository } from '../storage/albumRepository';
import { generateThumbnail, prepareImageForImport } from '../storage/thumbnailGenerator';
import type {
  AlbumSection,
  PhotoItem,
  UploadFeedbackMessage,
} from '../types/album';
import {
  addPhotoToAlbum,
  checkStorageHeadroom,
  classifyStorageError,
  clearPhotoExifCoords,
  clearPhotoLocationCoords,
  clearPhotoManualLocation,
  ensureSingleTrailingEmptyAlbum,
  movePhotoBetweenAlbums,
  removePhotoFromAlbum,
  reorderAlbums,
  reorderPhotosInAlbum,
  replacePhotoInAlbum,
  setPhotoManualLocation,
  togglePhotoFavorite,
  updateAlbumMetadata,
  updateAlbumTitle,
  updatePhotoInAlbum,
  type AlbumMetadataPatch,
} from '../utils/albumLogic';
import {
  extractVideoMetadataAndPoster,
  isSupportedMediaFile,
  isSupportedVideoMimeOrName,
  isVideoFile,
  normalizeVideoMimeType,
} from '../utils/mediaHelpers';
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
  action?: { label: string; onAction: () => void },
): UploadFeedbackMessage {
  return {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tone,
    text,
    detail,
    dismissible: tone !== 'progress',
    ...(action ? { actionLabel: action.label, onAction: action.onAction } : {}),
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
  const failedAddRetryRef = useRef<{ albumId: string; files: File[] } | null>(null);
  const failedReplaceRetryRef = useRef<{
    albumId: string;
    photo: PhotoItem;
    file: File;
  } | null>(null);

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
    failedAddRetryRef.current = null;
    failedReplaceRetryRef.current = null;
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
        let convertedHeicCount = 0;
        let lastErrorMessage = '';
        let lastCodecWarning = '';
        const failedFiles: File[] = [];

        for (let i = 0; i < total; i++) {
          const file = files[i];
          const isVideo = isVideoFile(file);
          const itemWord = isVideo ? 'vídeo' : 'fotografía';
          const label =
            total === 1
              ? `Guardando ${itemWord} localmente…`
              : `Guardando archivo ${i + 1} de ${total}…`;

          showToast(makeToast('progress', label));

          if (!isSupportedMediaFile(file)) {
            failedCount += 1;
            failedFiles.push(file);
            lastErrorMessage = `«${file.name}» no es un formato de imagen (JPG, PNG, WebP, HEIC/HEIF) ni vídeo MP4/MOV compatible.`;
            continue;
          }

          if (file.size <= 0) {
            failedCount += 1;
            failedFiles.push(file);
            lastErrorMessage = `«${file.name}» está vacío o dañado y no se pudo leer.`;
            continue;
          }

          try {
            const estimate = await albumRepository.getStorageEstimate();
            const headroom = checkStorageHeadroom(estimate, file.size);
            if (!headroom.ok) {
              failedCount += 1;
              failedFiles.push(file);
              lastErrorMessage =
                headroom.reason ??
                `No queda suficiente espacio en el dispositivo para guardar este ${itemWord}.`;
              continue;
            }
          } catch {
            // IndexedDB comprobará la cuota real al confirmar.
          }

          const uniqueSuffix = `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`;
          const storageKey = `local-${uniqueSuffix}`;
          const photoId = `photo-${uniqueSuffix}`;
          const effectiveMime = isVideo ? normalizeVideoMimeType(file) : file.type || 'image/jpeg';
          const optimisticPreviewUrl = isVideo ? '' : URL.createObjectURL(file);
          const dateLabel = formatSpanishDateLabel();

          const optimisticPhoto: PhotoItem = {
            id: photoId,
            src: optimisticPreviewUrl,
            thumbnailUrl: optimisticPreviewUrl,
            alt: `${isVideo ? 'Vídeo' : 'Fotografía'} de ${dateLabel}`,
            caption: '',
            dateLabel,
            storageKey,
            mimeType: effectiveMime,
            originalName: file.name,
            byteSize: file.size,
            mediaType: isVideo ? 'video' : 'image',
            addedAt: Date.now(),
            isSaving: true,
          };

          syncAlbums((prev) => addPhotoToAlbum(prev, albumId, optimisticPhoto));

          try {
            if (isVideo) {
              const videoMeta = await extractVideoMetadataAndPoster(file, effectiveMime);
              if (videoMeta.codecWarning) {
                lastCodecWarning = videoMeta.codecWarning;
              }
              const posterBlob = videoMeta.thumbnailBlob ?? new Blob([], { type: 'image/jpeg' });
              const committedVideo: PhotoItem = {
                ...optimisticPhoto,
                width: videoMeta.width || undefined,
                height: videoMeta.height || undefined,
                durationSeconds: videoMeta.durationSeconds,
                mediaType: 'video',
                mimeType: effectiveMime,
                isSaving: false,
              };

              const nextAlbumsToPersist = updatePhotoInAlbum(
                albumsRef.current,
                albumId,
                photoId,
                committedVideo,
              );

              await albumRepository.commitPhotoAndAlbums(
                file,
                storageKey,
                posterBlob,
                {
                  width: videoMeta.width,
                  height: videoMeta.height,
                  thumbWidth: videoMeta.thumbnailWidth,
                  thumbHeight: videoMeta.thumbnailHeight,
                },
                nextAlbumsToPersist,
              );

              const cachedThumbUrl = videoMeta.thumbnailBlob
                ? await albumRepository.getThumbnailPhotoUrl(storageKey)
                : '';
              const cachedOrigUrl = await albumRepository.getOriginalPhotoUrl(storageKey);

              syncAlbums((prev) =>
                updatePhotoInAlbum(prev, albumId, photoId, {
                  ...committedVideo,
                  thumbnailUrl: cachedThumbUrl ?? '',
                  src: cachedOrigUrl ?? '',
                  isSaving: false,
                  loadError: false,
                }),
              );
              savedCount += 1;
            } else {
              const prepared = await prepareImageForImport(file);
              if (prepared.convertedFromHeic) {
                convertedHeicCount += 1;
              }
              const effectiveDateLabel = prepared.exifMeta.capturedAt
                ? formatSpanishDateLabel(new Date(prepared.exifMeta.capturedAt))
                : dateLabel;
              const committedPhoto: PhotoItem = {
                ...optimisticPhoto,
                dateLabel: effectiveDateLabel,
                alt: `Fotografía de ${effectiveDateLabel}`,
                mimeType: prepared.mimeType,
                originalName: prepared.fileToStore.name,
                byteSize: prepared.fileToStore.size,
                ...(prepared.exifMeta.capturedAt ? { capturedAt: prepared.exifMeta.capturedAt } : {}),
                ...(prepared.exifMeta.gpsCoords
                  ? { exifCoords: prepared.exifMeta.gpsCoords, locationSource: 'exif' as const }
                  : {}),
                width: prepared.originalWidth,
                height: prepared.originalHeight,
                mediaType: 'image',
                isSaving: false,
              };

              const nextAlbumsToPersist = updatePhotoInAlbum(
                albumsRef.current,
                albumId,
                photoId,
                committedPhoto,
              );

              await albumRepository.commitPhotoAndAlbums(
                prepared.fileToStore,
                storageKey,
                prepared.thumbnailBlob,
                {
                  width: prepared.originalWidth,
                  height: prepared.originalHeight,
                  thumbWidth: prepared.thumbnailWidth,
                  thumbHeight: prepared.thumbnailHeight,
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
            }
          } catch (error) {
            syncAlbums((prev) => removePhotoFromAlbum(prev, albumId, photoId));
            if (optimisticPreviewUrl) {
              albumRepository.revokeTemporaryUrl(optimisticPreviewUrl);
            }

            const classified = classifyStorageError(error);
            failedCount += 1;
            failedFiles.push(file);
            lastErrorMessage = classified.message;
          }
        }

        if (failedFiles.length > 0) {
          failedAddRetryRef.current = { albumId, files: failedFiles };
          failedReplaceRetryRef.current = null;
        } else {
          failedAddRetryRef.current = null;
        }

        const retryAction =
          failedFiles.length > 0
            ? {
                label: 'Reintentar',
                onAction: () => {
                  const pending = failedAddRetryRef.current;
                  if (!pending) {
                    return;
                  }
                  failedAddRetryRef.current = null;
                  addPhotosFromFiles(pending.albumId, pending.files);
                },
              }
            : undefined;

        const conversionNote =
          convertedHeicCount > 0
            ? convertedHeicCount === 1
              ? 'HEIC convertido localmente a JPG para máxima compatibilidad, conservando fecha y GPS.'
              : `${convertedHeicCount} fotos HEIC convertidas localmente a JPG, conservando fecha y GPS.`
            : '';

        if (savedCount > 0 && failedCount === 0) {
          showToast(
            makeToast(
              lastCodecWarning ? 'warning' : 'success',
              savedCount === 1
                ? 'Elemento guardado localmente'
                : `${savedCount} elementos guardados localmente`,
              lastCodecWarning || conversionNote || 'Conservados de forma privada en este dispositivo.',
            ),
            lastCodecWarning || conversionNote ? 5200 : 3400,
          );
        } else if (savedCount > 0 && failedCount > 0) {
          showToast(
            makeToast(
              'warning',
              `${savedCount} guardados · ${failedCount} no pudieron guardarse`,
              lastErrorMessage,
              retryAction,
            ),
          );
        } else if (failedCount > 0) {
          showToast(
            makeToast(
              'error',
              failedCount === 1
                ? 'No se pudo guardar el archivo'
                : `No se pudieron guardar ${failedCount} archivos`,
              lastErrorMessage,
              retryAction,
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
        if (!isSupportedMediaFile(file)) {
          showToast(
            makeToast(
              'error',
              'No se pudo reemplazar el archivo',
              `«${file.name}» no es un formato de imagen ni vídeo MP4/MOV compatible.`,
            ),
          );
          return;
        }

        const isVideo = isVideoFile(file);
        showToast(
          makeToast(
            'progress',
            isVideo ? 'Reemplazando vídeo localmente…' : 'Reemplazando fotografía localmente…',
          ),
        );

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
        const effectiveMime = isVideo ? normalizeVideoMimeType(file) : file.type || 'image/jpeg';

        try {
          if (isVideo) {
            const videoMeta = await extractVideoMetadataAndPoster(file, effectiveMime);
            const posterBlob = videoMeta.thumbnailBlob ?? new Blob([], { type: 'image/jpeg' });
            const replacement: PhotoItem = {
              id: existingPhoto.id,
              src: '',
              thumbnailUrl: '',
              alt: `Vídeo de ${dateLabel}`,
              caption: '',
              dateLabel,
              ...(existingPhoto.location ? { location: existingPhoto.location } : {}),
              ...(existingPhoto.exifCoords ? { exifCoords: existingPhoto.exifCoords } : {}),
              ...(existingPhoto.locationCoords
                ? { locationCoords: existingPhoto.locationCoords }
                : {}),
              ...(existingPhoto.locationSource
                ? { locationSource: existingPhoto.locationSource }
                : {}),
              storageKey: newStorageKey,
              mimeType: effectiveMime,
              originalName: file.name,
              byteSize: file.size,
              mediaType: 'video',
              durationSeconds: videoMeta.durationSeconds,
              width: videoMeta.width || undefined,
              height: videoMeta.height || undefined,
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
              posterBlob,
              {
                width: videoMeta.width,
                height: videoMeta.height,
                thumbWidth: videoMeta.thumbnailWidth,
                thumbHeight: videoMeta.thumbnailHeight,
              },
              nextAlbums,
              previousStorageKey,
            );

            const cachedThumbUrl = videoMeta.thumbnailBlob
              ? await albumRepository.getThumbnailPhotoUrl(newStorageKey)
              : '';
            const cachedOrigUrl = await albumRepository.getOriginalPhotoUrl(newStorageKey);

            syncAlbums(() =>
              replacePhotoInAlbum(albumsRef.current, albumId, existingPhoto.id, {
                ...replacement,
                thumbnailUrl: cachedThumbUrl ?? '',
                src: cachedOrigUrl ?? '',
              }),
            );

            showToast(
              makeToast(
                videoMeta.codecWarning ? 'warning' : 'success',
                'Vídeo reemplazado',
                videoMeta.codecWarning || 'Se ha conservado su posición en el álbum.',
              ),
              videoMeta.codecWarning ? 5200 : 3200,
            );
          } else {
            const prepared = await prepareImageForImport(file);
            const effectiveDateLabel = prepared.exifMeta.capturedAt
              ? formatSpanishDateLabel(new Date(prepared.exifMeta.capturedAt))
              : dateLabel;
            const tempOrigUrl = URL.createObjectURL(prepared.fileToStore);

            const replacement: PhotoItem = {
              id: existingPhoto.id,
              src: tempOrigUrl,
              thumbnailUrl: tempOrigUrl,
              alt: `Fotografía de ${effectiveDateLabel}`,
              caption: '',
              dateLabel: effectiveDateLabel,
              ...(prepared.exifMeta.capturedAt ? { capturedAt: prepared.exifMeta.capturedAt } : {}),
              ...(existingPhoto.location ? { location: existingPhoto.location } : {}),
              ...(existingPhoto.locationCoords
                ? { locationCoords: existingPhoto.locationCoords }
                : {}),
              ...(prepared.exifMeta.gpsCoords
                ? { exifCoords: prepared.exifMeta.gpsCoords, locationSource: 'exif' as const }
                : existingPhoto.exifCoords
                  ? { exifCoords: existingPhoto.exifCoords, locationSource: 'exif' as const }
                  : existingPhoto.locationSource
                    ? { locationSource: existingPhoto.locationSource }
                    : {}),
              storageKey: newStorageKey,
              mimeType: prepared.mimeType,
              originalName: prepared.fileToStore.name,
              byteSize: prepared.fileToStore.size,
              mediaType: 'image',
              width: prepared.originalWidth,
              height: prepared.originalHeight,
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
              prepared.fileToStore,
              newStorageKey,
              prepared.thumbnailBlob,
              {
                width: prepared.originalWidth,
                height: prepared.originalHeight,
                thumbWidth: prepared.thumbnailWidth,
                thumbHeight: prepared.thumbnailHeight,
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

            failedReplaceRetryRef.current = null;
            showToast(
              makeToast(
                'success',
                'Fotografía reemplazada',
                prepared.convertedFromHeic
                  ? 'HEIC convertido localmente a JPG conservando su posición, fecha y GPS.'
                  : 'Se ha conservado su posición en el álbum.',
              ),
              prepared.convertedFromHeic ? 4600 : 3200,
            );
          }
        } catch (error) {
          failedReplaceRetryRef.current = { albumId, photo: existingPhoto, file };
          failedAddRetryRef.current = null;
          const classified = classifyStorageError(error);
          showToast(
            makeToast(
              'error',
              'No se pudo reemplazar el archivo',
              classified.message,
              {
                label: 'Reintentar',
                onAction: () => {
                  const pending = failedReplaceRetryRef.current;
                  if (!pending) {
                    return;
                  }
                  failedReplaceRetryRef.current = null;
                  replacePhotoFromFile(pending.albumId, pending.photo, pending.file);
                },
              },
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

  const updateAlbumDetails = useCallback(
    async (albumId: string, patch: AlbumMetadataPatch) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) => updateAlbumMetadata(prev, albumId, patch));
      try {
        await albumRepository.saveAlbums(next);
        showToast(makeToast('success', 'Álbum actualizado'), 2200);
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudieron guardar los cambios', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const moveAlbum = useCallback(
    async (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) {
        return;
      }
      const previous = albumsRef.current;
      const next = syncAlbums((prev) => reorderAlbums(prev, fromIndex, toIndex));
      if (next === previous) {
        return;
      }
      try {
        await albumRepository.saveAlbums(next);
        showToast(makeToast('success', 'Orden de álbumes guardado'), 2200);
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo guardar el nuevo orden', classified.message),
        );
      }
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

  const removePhotoLocation = useCallback(
    async (albumId: string, photoId: string) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) => clearPhotoLocationCoords(prev, albumId, photoId));
      try {
        await albumRepository.saveAlbums(next);
        showToast(
          makeToast('success', 'Coordenadas anteriores eliminadas de este elemento'),
          2600,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudieron quitar las coordenadas', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const removePhotoExifLocation = useCallback(
    async (albumId: string, photoId: string) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) => clearPhotoExifCoords(prev, albumId, photoId));
      try {
        await albumRepository.saveAlbums(next);
        showToast(
          makeToast('success', 'Ubicación original (EXIF) eliminada de esta fotografía'),
          2600,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo quitar la ubicación EXIF', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const savePhotoManualLocation = useCallback(
    async (albumId: string, photoId: string, location: string) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) =>
        setPhotoManualLocation(prev, albumId, photoId, location),
      );
      try {
        await albumRepository.saveAlbums(next);
        showToast(
          makeToast(
            'success',
            location.trim() ? 'Lugar guardado localmente' : 'Lugar eliminado de esta fotografía',
          ),
          2600,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo guardar el lugar', classified.message),
        );
      }
    },
    [showToast, syncAlbums],
  );

  const removePhotoManualLocation = useCallback(
    async (albumId: string, photoId: string) => {
      const previous = albumsRef.current;
      const next = syncAlbums((prev) =>
        clearPhotoManualLocation(prev, albumId, photoId),
      );
      try {
        await albumRepository.saveAlbums(next);
        showToast(
          makeToast('success', 'Lugar eliminado de esta fotografía'),
          2600,
        );
      } catch (error) {
        albumsRef.current = previous;
        setAlbums(previous);
        const classified = classifyStorageError(error);
        showToast(
          makeToast('error', 'No se pudo quitar el lugar', classified.message),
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
      options?: { includeLocations?: boolean; includeVideos?: boolean },
    ): Promise<{ blob: Blob; filename: string; photoCount: number }> => {
      const scopedAlbums = filterAlbumsForBackupScope(
        albumsRef.current,
        scope,
        selectedPhotoIds,
        options,
      );
      const photoCount = scopedAlbums.reduce((sum, a) => sum + a.photos.length, 0);
      if (photoCount === 0) {
        throw new Error('No hay fotografías ni vídeos seleccionados para exportar.');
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
        const isVideo = isSupportedVideoMimeOrName(mimeType, item.entry.originalName);
        const restoredBlob = base64ToBlob(item.entry.base64, mimeType);
        const restoredFile = new File(
          [restoredBlob],
          item.entry.originalName || `${item.newStorageKey}.${isVideo ? 'mp4' : 'jpg'}`,
          { type: mimeType },
        );

        let thumbnailBlob: Blob = isVideo
          ? new Blob([], { type: 'image/jpeg' })
          : restoredBlob;
        let width = item.entry.width ?? 0;
        let height = item.entry.height ?? 0;
        let thumbWidth = width;
        let thumbHeight = height;

        try {
          if (isVideo) {
            const meta = await extractVideoMetadataAndPoster(restoredBlob, mimeType);
            if (meta.thumbnailBlob) {
              thumbnailBlob = meta.thumbnailBlob;
            }
            width = meta.width || width;
            height = meta.height || height;
            thumbWidth = meta.thumbnailWidth || 0;
            thumbHeight = meta.thumbnailHeight || 0;
          } else {
            const generated = await generateThumbnail(restoredFile);
            thumbnailBlob = generated.thumbnailBlob;
            width = generated.originalWidth || width;
            height = generated.originalHeight || height;
            thumbWidth = generated.thumbnailWidth || width;
            thumbHeight = generated.thumbnailHeight || height;
          }
        } catch {
          // Si un formato no admite extracción en canvas, conservamos el archivo original intacto.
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
    updateAlbumDetails,
    moveAlbum,
    deletePhoto,
    reorderPhotos,
    toggleFavorite,
    removePhotoLocation,
    removePhotoExifLocation,
    savePhotoManualLocation,
    removePhotoManualLocation,
    exportEncryptedBackup,
    restoreEncryptedBackup,
    resolveOriginalPhotoUrl,
  };
}
