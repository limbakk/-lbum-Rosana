import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  ExternalLink,
  FolderInput,
  ImagePlus,
  Loader2,
  MapPin,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { AlbumSection, PhotoCoordinates, PhotoItem } from '../types/album';
import { toRomanNumeral } from '../utils/albumLogic';
import {
  buildGoogleMapsUrl,
  formatShortCoordinates,
  requestCurrentDeviceLocation,
} from '../utils/locationHelpers';
import {
  buildLocationShareText,
  formatByteSizeSpanish,
  invokeNativeFileShare,
  preparePhotoFileForSharing,
  triggerFileDownload,
} from '../utils/shareHelpers';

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
  onSaveLocation: (albumId: string, photoId: string, coords: PhotoCoordinates) => Promise<void>;
  onRemoveLocation: (albumId: string, photoId: string) => Promise<void>;
  onResolvePhotoBlob?: (photo: PhotoItem) => Promise<Blob | null>;
  onNotify?: (message: string) => void;
}

type SheetMode = 'menu' | 'move' | 'location' | 'share' | 'confirm-delete';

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
  onSaveLocation,
  onRemoveLocation,
  onResolvePhotoBlob,
  onNotify,
}: PhotoActionSheetProps) {
  const [mode, setMode] = useState<SheetMode>('menu');
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [includeLocationInShare, setIncludeLocationInShare] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [preparedShare, setPreparedShare] = useState<{
    file: File;
    byteSize: number;
    strippedMetadata: boolean;
    sizeWarning: string | null;
  } | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setMode('menu');
    setIsLocating(false);
    setLocationError(null);
    setIncludeLocationInShare(false);
    setIsSharing(false);
    setShareError(null);
    setShareNotice(null);
    setPreparedShare(null);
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
  }, [isOpen, onClose]);

  if (!isOpen || !photo || !sourceAlbum) {
    return null;
  }

  const canMoveLeft = photoIndex > 0;
  const canMoveRight = photoIndex < sourceAlbum.photos.length - 1;
  const hasOtherChapters = albums.some((a) => a.id !== sourceAlbum.id);

  const handleReplaceChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onReplaceFile(sourceAlbum.id, photo, file);
      onClose();
    }
    event.target.value = '';
  };

  const handleCaptureLocation = async () => {
    setIsLocating(true);
    setLocationError(null);
    const result = await requestCurrentDeviceLocation();
    setIsLocating(false);
    if (!result.ok || !result.coords) {
      setLocationError(result.error ?? 'No se pudo obtener la ubicación actual.');
      return;
    }
    await onSaveLocation(sourceAlbum.id, photo.id, result.coords);
  };

  const handleSharePhoto = async () => {
    if (!onResolvePhotoBlob) {
      setShareError('No es posible leer los datos de esta fotografía en este momento.');
      return;
    }
    setIsSharing(true);
    setShareError(null);
    setShareNotice(null);
    try {
      const sourceBlob = await onResolvePhotoBlob(photo);
      if (!sourceBlob) {
        setShareError(
          'No se encontró el archivo original de esta fotografía en el dispositivo.',
        );
        return;
      }
      const prepared = await preparePhotoFileForSharing(
        sourceBlob,
        photo,
        includeLocationInShare,
      );
      setPreparedShare(prepared);

      const locationText =
        includeLocationInShare && photo.locationCoords
          ? buildLocationShareText(photo.locationCoords)
          : '';
      const shareTextParts = [photo.caption.trim(), locationText].filter(Boolean);

      const outcome = await invokeNativeFileShare({
        file: prepared.file,
        title: photo.caption.trim() || 'Fotografía — Rosana Díaz López',
        text: shareTextParts.length > 0 ? shareTextParts.join('\n') : undefined,
      });

      if (outcome.status === 'shared') {
        setShareNotice('Fotografía enviada mediante el menú de compartir del dispositivo.');
        onNotify?.('Fotografía compartida sin modificar tu archivo local.');
      } else if (outcome.status === 'cancelled') {
        setShareNotice('Compartición cancelada. Tu fotografía permanece intacta.');
      } else {
        setShareError(outcome.reason);
      }
    } catch {
      setShareError(
        'No se pudo preparar la imagen para compartir. Puedes intentarlo de nuevo.',
      );
    } finally {
      setIsSharing(false);
    }
  };

  const handleDownloadCleanPhoto = async () => {
    if (preparedShare) {
      triggerFileDownload(preparedShare.file, preparedShare.file.name);
      onNotify?.('Imagen descargada en tu dispositivo.');
      return;
    }
    if (!onResolvePhotoBlob) {
      return;
    }
    setIsSharing(true);
    setShareError(null);
    try {
      const sourceBlob = await onResolvePhotoBlob(photo);
      if (!sourceBlob) {
        setShareError('No se encontró el archivo de esta fotografía en el dispositivo.');
        return;
      }
      const prepared = await preparePhotoFileForSharing(
        sourceBlob,
        photo,
        includeLocationInShare,
      );
      setPreparedShare(prepared);
      triggerFileDownload(prepared.file, prepared.file.name);
      onNotify?.('Imagen descargada en tu dispositivo.');
    } catch {
      setShareError('No se pudo descargar la imagen.');
    } finally {
      setIsSharing(false);
    }
  };

  const mapsUrl = buildGoogleMapsUrl(photo.locationCoords);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#040403]/75 backdrop-blur-[2px] sm:items-center sm:p-6 animate-viewer-backdrop"
      onClick={onClose}
      data-testid="photo-action-sheet"
    >
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleReplaceChange}
        aria-label="Seleccionar fotografía de reemplazo"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Opciones de la fotografía"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] border-t border-[#c2a266]/28 bg-[#0e0d0b] px-5 pt-4 pb-6 text-[#f2ebdc] shadow-[0_-18px_48px_rgba(0,0,0,0.75)] sm:border sm:p-6 animate-sheet-in pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-4 border-b border-[#f2ebdc]/10 pb-3.5">
          <div className="min-w-0">
            <p className="font-editorial text-[13px] tracking-[0.12em] text-[#c2a266]/90">
              {sourceAlbum.title.trim() || 'Capítulo sin título'}
            </p>
            <h3 className="mt-0.5 truncate font-editorial text-[21px] font-medium leading-tight text-[#f2ebdc]">
              {mode === 'menu' && 'Gestionar fotografía'}
              {mode === 'move' && 'Mover a otro capítulo'}
              {mode === 'location' && 'Ubicación de la fotografía'}
              {mode === 'share' && 'Compartir fotografía'}
              {mode === 'confirm-delete' && '¿Eliminar esta fotografía?'}
            </h3>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Cerrar opciones"
            className="press-feedback inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center text-[#a19784] hover:text-[#f2ebdc] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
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
              className="press-feedback flex min-h-[52px] w-full items-center gap-3.5 border-b border-[#f2ebdc]/8 px-1 text-left font-editorial text-[17px] text-[#f2ebdc] hover:text-[#c2a266] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
            >
              <ImagePlus className="h-4.5 w-4.5 stroke-[1.4] text-[#c2a266]" aria-hidden="true" />
              <span>Reemplazar fotografía</span>
            </button>

            <button
              type="button"
              onClick={() => setMode('move')}
              disabled={!hasOtherChapters}
              className="press-feedback flex min-h-[52px] w-full items-center gap-3.5 border-b border-[#f2ebdc]/8 px-1 text-left font-editorial text-[17px] text-[#f2ebdc] hover:text-[#c2a266] disabled:opacity-35 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
            >
              <FolderInput className="h-4.5 w-4.5 stroke-[1.4] text-[#c2a266]" aria-hidden="true" />
              <span>Mover a otro capítulo</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setLocationError(null);
                setMode('location');
              }}
              data-testid="photo-location-menu-btn"
              className="press-feedback flex min-h-[52px] w-full items-center justify-between gap-3 border-b border-[#f2ebdc]/8 px-1 text-left font-editorial text-[17px] text-[#f2ebdc] hover:text-[#c2a266] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
            >
              <span className="flex items-center gap-3.5">
                <MapPin className="h-4.5 w-4.5 stroke-[1.4] text-[#c2a266]" aria-hidden="true" />
                <span>{mapsUrl ? 'Gestionar ubicación GPS' : 'Asignar ubicación actual'}</span>
              </span>
              {mapsUrl && (
                <span className="text-[13px] italic text-[#a19784]">Guardada</span>
              )}
            </button>

            {onResolvePhotoBlob && (
              <button
                type="button"
                onClick={() => {
                  setIncludeLocationInShare(false);
                  setShareError(null);
                  setShareNotice(null);
                  setPreparedShare(null);
                  setMode('share');
                }}
                data-testid="photo-share-menu-btn"
                className="press-feedback flex min-h-[52px] w-full items-center gap-3.5 border-b border-[#f2ebdc]/8 px-1 text-left font-editorial text-[17px] text-[#f2ebdc] hover:text-[#c2a266] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
              >
                <Share2 className="h-4.5 w-4.5 stroke-[1.4] text-[#c2a266]" aria-hidden="true" />
                <span>Compartir fotografía</span>
              </button>
            )}

            {sourceAlbum.photos.length > 1 && (
              <div className="flex items-center justify-between gap-2 border-b border-[#f2ebdc]/8 py-2">
                <button
                  type="button"
                  disabled={!canMoveLeft}
                  onClick={() => {
                    onReorder(sourceAlbum.id, photoIndex, photoIndex - 1);
                    onClose();
                  }}
                  aria-label="Mover antes en el carrusel"
                  className="press-feedback inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 border border-[#f2ebdc]/12 px-3 font-editorial text-[15.5px] text-[#e5dcc9] hover:border-[#c2a266]/50 hover:text-[#f2ebdc] disabled:opacity-30 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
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
                  className="press-feedback inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 border border-[#f2ebdc]/12 px-3 font-editorial text-[15.5px] text-[#e5dcc9] hover:border-[#c2a266]/50 hover:text-[#f2ebdc] disabled:opacity-30 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
                >
                  <span>Mover después</span>
                  <ArrowRight className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMode('confirm-delete')}
              className="press-feedback mt-1 flex min-h-[52px] w-full items-center gap-3.5 px-1 text-left font-editorial text-[17px] text-[#d68c7c] hover:text-[#f0a898] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
            >
              <Trash2 className="h-4.5 w-4.5 stroke-[1.4]" aria-hidden="true" />
              <span>Eliminar fotografía</span>
            </button>
          </div>
        )}

        {/* Selector de capítulo destino */}
        {mode === 'move' && (
          <div className="mt-3 flex flex-col">
            <div className="max-h-[44vh] overflow-y-auto no-scrollbar">
              {albums.map((target, idx) => {
                const isCurrent = target.id === sourceAlbum.id;
                const isEmptyDraft =
                  idx === albums.length - 1 && target.photos.length === 0;
                const targetTitle =
                  isEmptyDraft && !target.title.trim()
                    ? 'Nuevo capítulo'
                    : target.title.trim() || `Capítulo ${idx + 1}`;

                return (
                  <button
                    key={target.id}
                    type="button"
                    disabled={isCurrent}
                    onClick={() => {
                      onMoveToAlbum(sourceAlbum.id, photo.id, target.id);
                      onClose();
                    }}
                    className="press-feedback flex min-h-[50px] w-full items-center justify-between gap-3 border-b border-[#f2ebdc]/8 px-1 text-left font-editorial text-[16.5px] text-[#f2ebdc] hover:text-[#c2a266] disabled:cursor-default disabled:opacity-38 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
                  >
                    <span className="truncate">
                      <span className="mr-2 text-[13px] tracking-[0.08em] text-[#c2a266]/85 tabular-lining">
                        {toRomanNumeral(idx + 1)}.
                      </span>
                      <span className={isEmptyDraft && !target.title ? 'italic' : ''}>
                        {targetTitle}
                      </span>
                    </span>
                    <span className="shrink-0 text-[13px] italic text-[#a19784]">
                      {isCurrent
                        ? 'Capítulo actual'
                        : target.photos.length === 0
                          ? 'Vacío'
                          : `${target.photos.length} ${
                              target.photos.length === 1 ? 'foto' : 'fotos'
                            }`}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setMode('menu')}
              className="press-feedback mt-4 min-h-[44px] w-full border border-[#f2ebdc]/15 font-editorial text-[15px] tracking-[0.04em] text-[#d9d0be] hover:border-[#c2a266]/50 hover:text-[#f2ebdc]"
            >
              Volver
            </button>
          </div>
        )}

        {/* Gestión explícita de ubicación GPS local */}
        {mode === 'location' && (
          <div className="mt-4 space-y-4">
            <p className="font-editorial text-[15.5px] leading-relaxed text-[#cfc6b3]">
              Solo se solicita la ubicación de tu dispositivo cuando pulsas el botón inferior. Las coordenadas se guardan únicamente en este teléfono y nunca se envían a servidores externos.
            </p>

            {photo.locationCoords && mapsUrl && (
              <div className="border border-[#c2a266]/24 bg-[#14120e] p-3.5">
                <p className="font-editorial text-[13.5px] tracking-[0.04em] text-[#a19784]">
                  Ubicación asignada
                </p>
                <p
                  className="mt-1 font-editorial text-[16px] text-[#f2ebdc] tabular-lining"
                  data-testid="saved-location-coords"
                >
                  {formatShortCoordinates(photo.locationCoords)}
                </p>
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="sheet-open-maps-link"
                  className="press-feedback mt-2.5 inline-flex min-h-[40px] items-center gap-2 font-editorial text-[14.5px] text-[#c2a266] hover:text-[#e5d2ab]"
                >
                  <ExternalLink className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
                  <span>Abrir en Google Maps</span>
                </a>
              </div>
            )}

            {locationError && (
              <p
                role="alert"
                data-testid="location-error-message"
                className="font-editorial text-[15px] leading-snug text-[#e29f8f]"
              >
                {locationError}
              </p>
            )}

            <button
              type="button"
              disabled={isLocating}
              onClick={handleCaptureLocation}
              data-testid="capture-location-btn"
              className="press-feedback inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 border border-[#c2a266]/65 bg-[#17140f] px-4 font-editorial text-[16px] tracking-[0.03em] text-[#f2ebdc] hover:border-[#c2a266] disabled:opacity-60"
            >
              {isLocating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#c2a266]" aria-hidden="true" />
                  <span>Obteniendo ubicación…</span>
                </>
              ) : (
                <>
                  <MapPin className="h-4 w-4 stroke-[1.5] text-[#c2a266]" aria-hidden="true" />
                  <span>
                    {mapsUrl ? 'Actualizar con ubicación actual' : 'Guardar ubicación actual'}
                  </span>
                </>
              )}
            </button>

            {mapsUrl && (
              <button
                type="button"
                disabled={isLocating}
                onClick={async () => {
                  await onRemoveLocation(sourceAlbum.id, photo.id);
                  setMode('menu');
                }}
                data-testid="remove-location-btn"
                className="press-feedback min-h-[44px] w-full border border-[#b96858]/45 px-4 font-editorial text-[15px] text-[#e09d8e] hover:border-[#d68c7c] hover:text-[#f6dfd9]"
              >
                Quitar ubicación
              </button>
            )}

            <button
              type="button"
              onClick={() => setMode('menu')}
              className="press-feedback min-h-[44px] w-full border border-[#f2ebdc]/15 font-editorial text-[15px] tracking-[0.04em] text-[#d9d0be] hover:border-[#c2a266]/50 hover:text-[#f2ebdc]"
            >
              Volver
            </button>
          </div>
        )}

        {/* Confirmación y compartición directa de la fotografía real */}
        {mode === 'share' && (
          <div className="mt-4 space-y-4" data-testid="photo-share-panel">
            <p className="font-editorial text-[15.5px] leading-relaxed text-[#cfc6b3]">
              Se enviará el archivo de imagen real mediante el menú nativo de tu dispositivo (WhatsApp, Mensajes, correo u otras apps compatibles). No se crea ningún enlace público ni se modifica tu foto local ni tu PIN.
            </p>

            <p className="border-t border-[#f2ebdc]/10 pt-3 font-editorial text-[13.5px] leading-relaxed italic text-[#a99f8c]">
              Por privacidad, si no marcas la ubicación se prepara una copia limpia sin metadatos EXIF/GPS incrustados.
            </p>

            {photo.locationCoords && mapsUrl && (
              <label className="flex cursor-pointer items-start gap-3 border border-[#c2a266]/24 bg-[#14120e] p-3.5">
                <span className="relative mt-0.5 inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center">
                  <input
                    type="checkbox"
                    checked={includeLocationInShare}
                    onChange={(e) => {
                      setIncludeLocationInShare(e.target.checked);
                      setPreparedShare(null);
                    }}
                    data-testid="share-include-location-checkbox"
                    className="peer sr-only"
                  />
                  <span
                    className={`inline-flex h-4.5 w-4.5 items-center justify-center border transition-colors peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#c2a266] ${
                      includeLocationInShare
                        ? 'border-[#c2a266] bg-[#c2a266] text-[#060605]'
                        : 'border-[#c2a266]/45 bg-[#090806]'
                    }`}
                    aria-hidden="true"
                  >
                    {includeLocationInShare && <Check className="h-3 w-3 stroke-[2.4]" />}
                  </span>
                </span>
                <span className="font-editorial text-[14.5px] leading-snug text-[#e5dcc9]">
                  <span className="block text-[#f2ebdc]">
                    Incluir ubicación GPS guardada
                  </span>
                  <span className="mt-0.5 block text-[13px] text-[#a19784] tabular-lining">
                    {formatShortCoordinates(photo.locationCoords)} (desactivado por defecto)
                  </span>
                </span>
              </label>
            )}

            {includeLocationInShare && photo.locationCoords && (
              <p
                role="note"
                data-testid="share-location-warning"
                className="font-editorial text-[14px] leading-snug text-[#e5d2ab]"
              >
                Confirmación de privacidad: al compartir ahora se enviarán las coordenadas y el enlace de Google Maps junto con la fotografía.
              </p>
            )}

            {preparedShare && (
              <div className="space-y-1 border-t border-[#f2ebdc]/10 pt-2.5 font-editorial text-[13.5px] text-[#a99f8c] tabular-lining">
                <p>
                  Archivo listo: {preparedShare.file.name} ·{' '}
                  {formatByteSizeSpanish(preparedShare.byteSize)}
                  {preparedShare.strippedMetadata && ' · sin metadatos EXIF'}
                </p>
                {preparedShare.sizeWarning && (
                  <p className="text-[#e5d2ab]">{preparedShare.sizeWarning}</p>
                )}
              </div>
            )}

            {shareError && (
              <p
                role="alert"
                data-testid="share-photo-error"
                className="font-editorial text-[14.5px] leading-snug text-[#e29f8f]"
              >
                {shareError}
              </p>
            )}
            {shareNotice && (
              <p
                data-testid="share-photo-notice"
                className="font-editorial text-[14.5px] leading-snug text-[#d5c39c]"
              >
                {shareNotice}
              </p>
            )}

            <button
              type="button"
              disabled={isSharing}
              onClick={handleSharePhoto}
              data-testid="share-photo-confirm-btn"
              className="press-feedback inline-flex min-h-[48px] w-full items-center justify-center gap-2 border border-[#c2a266]/65 bg-[#17140f] px-4 font-editorial text-[16px] tracking-[0.03em] text-[#f2ebdc] hover:border-[#c2a266] disabled:opacity-55"
            >
              {isSharing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#c2a266]" aria-hidden="true" />
                  <span>Preparando fotografía…</span>
                </>
              ) : (
                <>
                  <Share2 className="h-4 w-4 stroke-[1.5] text-[#c2a266]" aria-hidden="true" />
                  <span>Compartir ahora</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isSharing}
              onClick={handleDownloadCleanPhoto}
              data-testid="share-photo-download-btn"
              className="press-feedback inline-flex min-h-[44px] w-full items-center justify-center gap-2 border border-[#f2ebdc]/15 px-4 font-editorial text-[15px] text-[#e5dcc9] hover:border-[#c2a266]/50 disabled:opacity-55"
            >
              <Download className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
              <span>Descargar copia para enviar</span>
            </button>

            <button
              type="button"
              onClick={() => setMode('menu')}
              className="press-feedback min-h-[44px] w-full border border-[#f2ebdc]/15 font-editorial text-[15px] tracking-[0.04em] text-[#d9d0be] hover:border-[#c2a266]/50 hover:text-[#f2ebdc]"
            >
              Volver
            </button>
          </div>
        )}

        {/* Confirmación explícita de eliminación */}
        {mode === 'confirm-delete' && (
          <div className="mt-4">
            <p className="font-editorial text-[16px] leading-relaxed text-[#cfc6b3]">
              Se retirará de «{sourceAlbum.title.trim() || 'este capítulo'}» y sus
              datos locales se eliminarán de este dispositivo. Esta acción no se
              puede deshacer.
            </p>

            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMode('menu')}
                className="press-feedback min-h-[46px] flex-1 border border-[#f2ebdc]/18 px-4 font-editorial text-[15.5px] tracking-[0.03em] text-[#f2ebdc] hover:border-[#c2a266]/50 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onDelete(sourceAlbum.id, photo);
                  onClose();
                }}
                className="press-feedback min-h-[46px] flex-1 border border-[#b96858]/65 bg-[#361b16]/85 px-4 font-editorial text-[15.5px] tracking-[0.03em] text-[#f6dfd9] hover:bg-[#49241d] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#d68c7c]"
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
