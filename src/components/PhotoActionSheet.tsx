import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  FolderInput,
  ImagePlus,
  MapPin,
  Trash2,
  X,
} from 'lucide-react';
import type { AlbumSection, PhotoItem } from '../types/album';
import {
  resolvePhotoMapsUrl,
  formatShortCoordinates,
} from '../utils/locationHelpers';
import { isVideoItem, SUPPORTED_VIDEO_ACCEPT } from '../utils/mediaHelpers';

interface PhotoActionSheetProps {
  isOpen: boolean;
  photo: PhotoItem | null;
  sourceAlbum: AlbumSection | null;
  photoIndex: number;
  albums: AlbumSection[];
  onClose: () => void;
  onReplaceFile: (albumId: string, photo: PhotoItem, file: File) => void;
  onMoveToAlbum: (
    sourceAlbumId: string,
    photoId: string,
    targetAlbumId: string,
  ) => void;
  onReorder: (albumId: string, fromIndex: number, toIndex: number) => void;
  onDelete: (albumId: string, photo: PhotoItem) => void;
  onRemoveLocation?: (albumId: string, photoId: string) => Promise<void>;
  onRemoveExifLocation?: (albumId: string, photoId: string) => Promise<void>;
  onSaveManualLocation: (albumId: string, photoId: string, location: string) => Promise<void>;
  onRemoveManualLocation: (albumId: string, photoId: string) => Promise<void>;
}

type SheetMode = 'menu' | 'move' | 'location' | 'confirm-delete';
type PendingManualOverwrite = {
  value: string;
  reason: 'replace-manual' | 'alongside-exif';
} | null;

export function PhotoActionSheet({
  isOpen,
  photo,
  sourceAlbum,
  photoIndex,
  albums,
  onClose,
  onReplaceFile,
  onMoveToAlbum,
  onReorder,
  onDelete,
  onRemoveLocation,
  onRemoveExifLocation,
  onSaveManualLocation,
  onRemoveManualLocation,
}: PhotoActionSheetProps) {
  const [mode, setMode] = useState<SheetMode>('menu');
  const [isSavingManual, setIsSavingManual] = useState(false);
  const [manualLocationDraft, setManualLocationDraft] = useState('');
  const [pendingOverwrite, setPendingOverwrite] = useState<PendingManualOverwrite>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setMode('menu');
    setIsSavingManual(false);
    setManualLocationDraft(photo?.location ?? '');
    setPendingOverwrite(null);
    setLocationError(null);
    closeBtnRef.current?.focus({ preventScroll: true });

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, onClose, photo?.id]);

  if (!isOpen || !photo || !sourceAlbum) {
    return null;
  }

  const isVideo = isVideoItem(photo);
  const itemLabel = isVideo ? 'vídeo' : 'fotografía';
  const itemArticle = isVideo ? 'este vídeo' : 'esta fotografía';
  const itemOfLabel = isVideo ? 'del vídeo' : 'de la fotografía';

  const canMoveLeft = photoIndex > 0;
  const canMoveRight = photoIndex < sourceAlbum.photos.length - 1;
  const hasOtherAlbums = albums.some((a) => a.id !== sourceAlbum.id);
  const existingManualLocation = photo.location?.trim() ?? '';
  const hasExifCoords = Boolean(photo.exifCoords);
  const hasLegacyCoords = Boolean(photo.locationCoords);
  const mapsUrl = resolvePhotoMapsUrl(
    photo.locationCoords,
    photo.location,
    photo.exifCoords,
  );
  const hasAnyLocation = Boolean(existingManualLocation || hasLegacyCoords || hasExifCoords);

  const handleReplaceChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onReplaceFile(sourceAlbum.id, photo, file);
      onClose();
    }
    event.target.value = '';
  };

  const performManualSave = async (trimmed: string) => {
    setPendingOverwrite(null);
    setIsSavingManual(true);
    setLocationError(null);
    try {
      await onSaveManualLocation(sourceAlbum.id, photo.id, trimmed);
      setManualLocationDraft(trimmed);
    } finally {
      setIsSavingManual(false);
    }
  };

  const handleRequestManualSave = () => {
    const trimmed = manualLocationDraft.trim();
    if (!trimmed) {
      setLocationError('Escribe un lugar, localidad o dirección para guardarlo.');
      return;
    }
    setLocationError(null);
    if (existingManualLocation && existingManualLocation !== trimmed) {
      setPendingOverwrite({ value: trimmed, reason: 'replace-manual' });
      return;
    }
    if (!existingManualLocation && (hasExifCoords || hasLegacyCoords)) {
      setPendingOverwrite({ value: trimmed, reason: 'alongside-exif' });
      return;
    }
    void performManualSave(trimmed);
  };

  const handleConfirmOverwrite = () => {
    if (!pendingOverwrite) {
      return;
    }
    void performManualSave(pendingOverwrite.value);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-canvas-deep/75 backdrop-blur-[2px] sm:items-center sm:p-6 animate-viewer-backdrop"
      onClick={onClose}
      data-testid="photo-action-sheet"
    >
      <input
        ref={replaceInputRef}
        type="file"
        accept={SUPPORTED_VIDEO_ACCEPT}
        className="hidden"
        onChange={handleReplaceChange}
        aria-label={`Seleccionar archivo de reemplazo para ${itemArticle}`}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Opciones ${itemOfLabel}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] border-t border-accent/28 bg-surface px-5 pt-4 pb-6 text-ink shadow-[0_-18px_48px_var(--theme-shadow-deep)] sm:border sm:p-6 animate-sheet-in pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-4 border-b border-ink/10 pb-3.5">
          <div className="min-w-0">
            <p className="font-editorial text-[13px] tracking-[0.12em] text-accent/90">
              {sourceAlbum.title.trim() || 'Álbum sin título'}
            </p>
            <h3 className="mt-0.5 truncate font-editorial text-[21px] font-medium leading-tight text-ink">
              {mode === 'menu' && `Gestionar ${itemLabel}`}
              {mode === 'move' && 'Mover a otro álbum'}
              {mode === 'location' && `Ubicación ${itemOfLabel}`}
              {mode === 'confirm-delete' && `¿Eliminar ${itemArticle}?`}
            </h3>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Cerrar opciones"
            className="press-feedback inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center text-ink-muted hover:text-ink focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <X className="h-4.5 w-4.5 stroke-[1.5]" aria-hidden="true" />
          </button>
        </div>

        {/* Vista principal de acciones */}
        {mode === 'menu' && (
          <div className="mt-3 flex flex-col">
            <button
              type="button"
              onClick={() => replaceInputRef.current?.click()}
              className="press-feedback flex min-h-[52px] w-full items-center gap-3.5 border-b border-ink/10 px-1 text-left font-editorial text-[17px] text-ink hover:text-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <ImagePlus className="h-4.5 w-4.5 stroke-[1.4] text-accent" aria-hidden="true" />
              <span>Reemplazar {itemLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setMode('move')}
              disabled={!hasOtherAlbums}
              className="press-feedback flex min-h-[52px] w-full items-center gap-3.5 border-b border-ink/10 px-1 text-left font-editorial text-[17px] text-ink hover:text-accent disabled:opacity-35 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <FolderInput className="h-4.5 w-4.5 stroke-[1.4] text-accent" aria-hidden="true" />
              <span>Mover a otro álbum</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setManualLocationDraft(photo.location ?? '');
                setPendingOverwrite(null);
                setLocationError(null);
                setMode('location');
              }}
              data-testid="photo-location-menu-btn"
              className="press-feedback flex min-h-[52px] w-full items-center justify-between gap-3 border-b border-ink/10 px-1 text-left font-editorial text-[17px] text-ink hover:text-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="flex items-center gap-3.5">
                <MapPin className="h-4.5 w-4.5 stroke-[1.4] text-accent" aria-hidden="true" />
                <span>{hasAnyLocation ? 'Gestionar ubicación' : 'Asignar ubicación'}</span>
              </span>
              {hasAnyLocation && (
                <span className="text-[13px] italic text-ink-muted">Guardada</span>
              )}
            </button>

            {sourceAlbum.photos.length > 1 && (
              <div className="flex items-center justify-between gap-2 border-b border-ink/10 py-2">
                <button
                  type="button"
                  disabled={!canMoveLeft}
                  onClick={() => {
                    onReorder(sourceAlbum.id, photoIndex, photoIndex - 1);
                    onClose();
                  }}
                  aria-label="Mover antes en el carrusel"
                  className="press-feedback inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 border border-ink/14 px-3 font-editorial text-[15.5px] text-ink-soft hover:border-accent/50 hover:text-ink disabled:opacity-30 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <ArrowLeft className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
                  <span>Mover antes</span>
                </button>
                <button
                  type="button"
                  disabled={!canMoveRight}
                  onClick={() => {
                    onReorder(sourceAlbum.id, photoIndex, photoIndex + 1);
                    onClose();
                  }}
                  aria-label="Mover después en el carrusel"
                  className="press-feedback inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 border border-ink/14 px-3 font-editorial text-[15.5px] text-ink-soft hover:border-accent/50 hover:text-ink disabled:opacity-30 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span>Mover después</span>
                  <ArrowRight className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMode('confirm-delete')}
              className="press-feedback mt-1 flex min-h-[52px] w-full items-center gap-3.5 px-1 text-left font-editorial text-[17px] text-danger-text hover:text-danger-bright focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Trash2 className="h-4.5 w-4.5 stroke-[1.4]" aria-hidden="true" />
              <span>Eliminar {itemLabel}</span>
            </button>
          </div>
        )}

        {/* Selector de álbum destino */}
        {mode === 'move' && (
          <div className="mt-3 flex flex-col">
            <div className="max-h-[44vh] overflow-y-auto no-scrollbar">
              {albums.map((target, idx) => {
                const isCurrent = target.id === sourceAlbum.id;
                const isEmptyDraft =
                  idx === albums.length - 1 && target.photos.length === 0;
                const targetTitle =
                  isEmptyDraft && !target.title.trim()
                    ? 'Nuevo álbum'
                    : target.title.trim() || 'Álbum sin título';

                return (
                  <button
                    key={target.id}
                    type="button"
                    disabled={isCurrent}
                    onClick={() => {
                      onMoveToAlbum(sourceAlbum.id, photo.id, target.id);
                      onClose();
                    }}
                    className="press-feedback flex min-h-[50px] w-full items-center justify-between gap-3 border-b border-ink/10 px-1 text-left font-editorial text-[16.5px] text-ink hover:text-accent disabled:cursor-default disabled:opacity-38 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <span className={`truncate ${isEmptyDraft && !target.title ? 'italic' : ''}`}>
                      {targetTitle}
                    </span>
                    {(isCurrent || target.photos.length === 0) && (
                      <span className="shrink-0 text-[13px] italic text-ink-muted">
                        {isCurrent ? 'Álbum actual' : 'Vacío'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setMode('menu')}
              className="press-feedback mt-4 min-h-[44px] w-full border border-ink/16 font-editorial text-[15px] tracking-[0.04em] text-ink-body hover:border-accent/50 hover:text-ink"
            >
              Volver
            </button>
          </div>
        )}

        {/* Gestión simplificada: ubicación EXIF original y lugar manual */}
        {mode === 'location' && (
          <div className="mt-4 max-h-[68vh] space-y-3.5 overflow-y-auto no-scrollbar">
            {hasAnyLocation && mapsUrl && (
              <div className="space-y-3 border border-accent/26 bg-surface-soft p-3.5">
                {photo.exifCoords && (
                  <div data-testid="saved-exif-location">
                    <p className="font-editorial text-[12.5px] tracking-[0.04em] text-accent">
                      Ubicación original de la fotografía (EXIF)
                    </p>
                    <p className="mt-0.5 font-editorial text-[15.5px] text-ink tabular-lining">
                      {formatShortCoordinates(photo.exifCoords)}
                    </p>
                  </div>
                )}

                {photo.locationCoords && (
                  <div
                    className={photo.exifCoords ? 'border-t border-ink/10 pt-2.5' : ''}
                    data-testid="saved-location-coords"
                  >
                    <p className="font-editorial text-[12.5px] tracking-[0.04em] text-ink-muted">
                      Coordenadas guardadas anteriormente
                    </p>
                    <p className="mt-0.5 font-editorial text-[15.5px] text-ink tabular-lining">
                      {formatShortCoordinates(photo.locationCoords)}
                    </p>
                  </div>
                )}

                {existingManualLocation && (
                  <div
                    className={
                      photo.exifCoords || photo.locationCoords
                        ? 'border-t border-ink/10 pt-2.5'
                        : ''
                    }
                    data-testid="saved-manual-location"
                  >
                    <p className="font-editorial text-[12.5px] tracking-[0.04em] text-ink-muted">
                      Lugar escrito manualmente
                    </p>
                    <p className="mt-0.5 font-editorial text-[16px] text-ink">
                      {existingManualLocation}
                    </p>
                  </div>
                )}

                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="sheet-open-maps-link"
                  className="press-feedback inline-flex min-h-[38px] items-center gap-2 font-editorial text-[14.5px] text-accent hover:text-accent-bright"
                >
                  <ExternalLink className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
                  <span>Abrir en Google Maps</span>
                </a>
              </div>
            )}

            {/* Lugar escrito manualmente (sin permisos ni coordenadas obligatorias) */}
            <div className="space-y-2 border-t border-ink/10 pt-3">
              <label
                htmlFor="manual-location-input"
                className="block font-editorial text-[14px] tracking-[0.03em] text-ink-body"
              >
                {hasExifCoords ? 'Añadir lugar o nombre manualmente' : 'Lugar escrito manualmente'}
              </label>
              <p className="font-editorial text-[13px] leading-relaxed text-ink-muted">
                {hasExifCoords
                  ? 'Las coordenadas originales de la fotografía se conservan intactas.'
                  : 'Escribe una ciudad, pueblo, lugar o dirección. Se guarda solo en este dispositivo.'}
              </p>
              <input
                id="manual-location-input"
                type="text"
                value={manualLocationDraft}
                onChange={(e) => {
                  setManualLocationDraft(e.target.value);
                  if (locationError) {
                    setLocationError(null);
                  }
                  if (pendingOverwrite) {
                    setPendingOverwrite(null);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleRequestManualSave();
                  }
                }}
                placeholder="Ej. Triana, Sevilla"
                data-testid="manual-location-input"
                className="min-h-[44px] w-full border border-ink/20 bg-surface-well px-3 font-editorial text-[16px] text-ink placeholder:text-ink-faint focus:border-accent/70 focus:outline-none"
              />
              <button
                type="button"
                disabled={isSavingManual}
                onClick={handleRequestManualSave}
                data-testid="save-manual-location-btn"
                className="press-feedback min-h-[44px] w-full border border-accent/65 bg-surface-raised px-4 font-editorial text-[15.5px] tracking-[0.03em] text-ink hover:border-accent disabled:opacity-60"
              >
                {existingManualLocation ? 'Actualizar lugar' : 'Guardar lugar'}
              </button>
            </div>

            {/* Confirmación explícita antes de sobrescribir cualquier ubicación existente */}
            {pendingOverwrite && (
              <div
                role="alertdialog"
                aria-label="Confirmar cambio de ubicación"
                data-testid="location-overwrite-confirm"
                className="space-y-3 border border-accent/45 bg-surface-selected p-3.5"
              >
                <p className="font-editorial text-[15px] leading-relaxed text-ink-soft">
                  {pendingOverwrite.reason === 'replace-manual'
                    ? `¿Reemplazar «${existingManualLocation}» por «${pendingOverwrite.value}»?`
                    : `Este elemento ya tiene coordenadas guardadas. ¿Deseas guardar también «${pendingOverwrite.value}» como lugar escrito?`}
                </p>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPendingOverwrite(null)}
                    data-testid="cancel-location-overwrite-btn"
                    className="press-feedback min-h-[40px] flex-1 border border-ink/20 px-3 font-editorial text-[14.5px] text-ink-soft hover:border-accent/50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmOverwrite}
                    data-testid="confirm-location-overwrite-btn"
                    className="press-feedback min-h-[40px] flex-1 border border-accent/75 bg-surface-confirm px-3 font-editorial text-[14.5px] text-ink hover:bg-surface-confirm-hover"
                  >
                    Confirmar
                  </button>
                </div>
              </div>
            )}

            {locationError && (
              <p
                role="alert"
                data-testid="location-error-message"
                className="font-editorial text-[15px] leading-snug text-danger-text"
              >
                {locationError}
              </p>
            )}

            {/* Acciones de borrado separadas por origen */}
            {(existingManualLocation || (hasLegacyCoords && onRemoveLocation) || (hasExifCoords && onRemoveExifLocation)) && (
              <div className="flex flex-col gap-2 pt-1">
                {existingManualLocation && (
                  <button
                    type="button"
                    disabled={isSavingManual}
                    onClick={async () => {
                      setPendingOverwrite(null);
                      await onRemoveManualLocation(sourceAlbum.id, photo.id);
                      setManualLocationDraft('');
                    }}
                    data-testid="remove-manual-location-btn"
                    className="press-feedback min-h-[42px] w-full border border-danger-border/45 px-4 font-editorial text-[14.5px] text-danger-text hover:border-danger-text hover:text-danger-bright"
                  >
                    Quitar lugar escrito
                  </button>
                )}

                {hasLegacyCoords && onRemoveLocation && (
                  <button
                    type="button"
                    disabled={isSavingManual}
                    onClick={async () => {
                      setPendingOverwrite(null);
                      await onRemoveLocation(sourceAlbum.id, photo.id);
                    }}
                    data-testid="remove-location-btn"
                    className="press-feedback min-h-[42px] w-full border border-danger-border/45 px-4 font-editorial text-[14.5px] text-danger-text hover:border-danger-text hover:text-danger-bright"
                  >
                    Quitar coordenadas anteriores
                  </button>
                )}

                {hasExifCoords && onRemoveExifLocation && (
                  <button
                    type="button"
                    disabled={isSavingManual}
                    onClick={async () => {
                      setPendingOverwrite(null);
                      await onRemoveExifLocation(sourceAlbum.id, photo.id);
                    }}
                    data-testid="remove-exif-location-btn"
                    className="press-feedback min-h-[42px] w-full border border-danger-border/45 px-4 font-editorial text-[14.5px] text-danger-text hover:border-danger-text hover:text-danger-bright"
                  >
                    Quitar ubicación original (EXIF)
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setMode('menu')}
              className="press-feedback min-h-[44px] w-full border border-ink/16 font-editorial text-[15px] tracking-[0.04em] text-ink-body hover:border-accent/50 hover:text-ink"
            >
              Volver
            </button>
          </div>
        )}

        {/* Confirmación explícita de eliminación */}
        {mode === 'confirm-delete' && (
          <div className="mt-4">
            <p className="font-editorial text-[16px] leading-relaxed text-ink-body">
              Se retirará de «{sourceAlbum.title.trim() || 'este álbum'}» y sus
              datos locales se eliminarán de este dispositivo. Esta acción no se
              puede deshacer.
            </p>

            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMode('menu')}
                className="press-feedback min-h-[46px] flex-1 border border-ink/18 px-4 font-editorial text-[15.5px] tracking-[0.03em] text-ink hover:border-accent/50 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDelete(sourceAlbum.id, photo);
                  onClose();
                }}
                className="press-feedback min-h-[46px] flex-1 border border-danger-border/65 bg-danger-bg/85 px-4 font-editorial text-[15.5px] tracking-[0.03em] text-danger-bright hover:bg-danger-bg-hover focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-danger-text"
              >
                Eliminar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
