import { useEffect, useRef, useState } from 'react';
import { Heart, ImageIcon, MapPin, MoreHorizontal, Play } from 'lucide-react';
import type { PhotoItem } from '../types/album';
import { getPhotoAccessibleCaption } from '../utils/albumLogic';
import { resolvePhotoMapsUrl } from '../utils/locationHelpers';
import { formatVideoDuration, isVideoItem } from '../utils/mediaHelpers';
import {
  PORTRAIT_CARD_CLASSES,
  detectPhotoOrientation,
  getPhotoCardWidthExpression,
} from '../utils/photoOrientation';

interface PhotoFrameProps {
  photo: PhotoItem;
  albumTitle: string;
  onOpen: () => void;
  onOpenActions: () => void;
  onToggleFavorite?: () => void;
  onDimensionsDetected?: (width: number, height: number) => void;
  indexLabel: string;
  showChapterLabel?: boolean;
  draggable?: boolean;
  isDragging?: boolean;
  dropIndicator?: 'before' | 'after' | null;
  onDragStart?: (e: React.DragEvent<HTMLElement>) => void;
  onDragOver?: (e: React.DragEvent<HTMLElement>) => void;
  onDragLeave?: (e: React.DragEvent<HTMLElement>) => void;
  onDrop?: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnd?: (e: React.DragEvent<HTMLElement>) => void;
}

const LONG_PRESS_MS = 480;
const LONG_PRESS_MOVE_THRESHOLD = 8;

export function PhotoFrame({
  photo,
  albumTitle,
  onOpen,
  onOpenActions,
  onToggleFavorite,
  onDimensionsDetected,
  indexLabel,
  showChapterLabel = false,
  draggable = false,
  isDragging = false,
  dropIndicator = null,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: PhotoFrameProps) {
  const assetKey = photo.storageKey ? `${photo.id}:${photo.storageKey}` : photo.id;
  const isVideo = isVideoItem(photo);
  const videoDurationLabel = isVideo ? formatVideoDuration(photo.durationSeconds) : '';
  const displaySrc = photo.thumbnailUrl || (isVideo ? '' : photo.src);
  const failureSignature = `${assetKey}|${displaySrc}`;

  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [detectedDims, setDetectedDims] = useState<{
    assetKey: string;
    w: number;
    h: number;
  } | null>(() =>
    photo.width && photo.height
      ? { assetKey, w: photo.width, h: photo.height }
      : null,
  );
  const longPressTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);

  useEffect(() => {
    if (photo.width && photo.height) {
      setDetectedDims({ assetKey, w: photo.width, h: photo.height });
    } else {
      setDetectedDims((current) => (current?.assetKey === assetKey ? current : null));
    }
  }, [assetKey, photo.width, photo.height]);

  const effectiveWidth =
    photo.width && photo.height
      ? photo.width
      : detectedDims?.assetKey === assetKey
        ? detectedDims.w
        : undefined;
  const effectiveHeight =
    photo.width && photo.height
      ? photo.height
      : detectedDims?.assetKey === assetKey
        ? detectedDims.h
        : undefined;
  const orientation = detectPhotoOrientation(effectiveWidth, effectiveHeight);
  const proportionalWidthExpr = getPhotoCardWidthExpression(effectiveWidth, effectiveHeight);
  const usesSharedFrameHeight = proportionalWidthExpr !== null;
  const isLandscape = orientation === 'landscape';

  const showFallback = failedKey === failureSignature || Boolean(photo.loadError) || !displaySrc;
  const hasCaption = photo.caption.trim().length > 0;
  const accessibleLabel = isVideo
    ? `Reproducir vídeo${hasCaption ? `: ${photo.caption}` : ` ${indexLabel} de ${albumTitle}`}`
    : getPhotoAccessibleCaption(photo, albumTitle, indexLabel);
  const mapsUrl = resolvePhotoMapsUrl(photo.locationCoords, photo.location, photo.exifCoords);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartRef.current = null;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'touch') {
      return;
    }
    longPressTriggeredRef.current = false;
    touchStartRef.current = { x: event.clientX, y: event.clientY };
    clearLongPress();
    touchStartRef.current = { x: event.clientX, y: event.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      longPressTimerRef.current = null;
      touchStartRef.current = null;
      onOpenActions();
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!touchStartRef.current) {
      return;
    }
    const dx = Math.abs(event.clientX - touchStartRef.current.x);
    const dy = Math.abs(event.clientY - touchStartRef.current.y);
    if (dx > LONG_PRESS_MOVE_THRESHOLD || dy > LONG_PRESS_MOVE_THRESHOLD) {
      clearLongPress();
    }
  };

  const handlePointerEnd = () => {
    clearLongPress();
  };

  const handleClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    onOpen();
  };

  const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (nw > 0 && nh > 0) {
      if (
        !detectedDims ||
        detectedDims.assetKey !== assetKey ||
        detectedDims.w !== nw ||
        detectedDims.h !== nh
      ) {
        setDetectedDims({ assetKey, w: nw, h: nh });
        onDimensionsDetected?.(nw, nh);
      }
    }
  };

  return (
    <article
      className={`relative shrink-0 transition-all duration-200 ${
        usesSharedFrameHeight ? '' : PORTRAIT_CARD_CLASSES
      } ${isDragging ? 'scale-[0.97] opacity-45' : 'opacity-100'}`}
      style={
        proportionalWidthExpr
          ? isLandscape
            ? { width: proportionalWidthExpr }
            : { width: proportionalWidthExpr, maxWidth: 'calc(100vw - 40px)' }
          : undefined
      }
      data-testid="photo-frame"
      data-orientation={orientation}
      data-photo-id={photo.id}
      data-storage-key={photo.storageKey ?? ''}
      data-asset-key={assetKey}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      {/* Indicador editorial de inserción al arrastrar */}
      {dropIndicator === 'before' && (
        <span
          className="pointer-events-none absolute top-0 -left-2.5 z-20 w-[2px] bg-accent shadow-[0_0_10px_rgba(var(--theme-accent-rgb),0.65)] sm:-left-3"
          style={{ height: 'var(--card-frame-h)' }}
          aria-hidden="true"
        />
      )}
      {dropIndicator === 'after' && (
        <span
          className="pointer-events-none absolute top-0 -right-2.5 z-20 w-[2px] bg-accent shadow-[0_0_10px_rgba(var(--theme-accent-rgb),0.65)] sm:-right-3"
          style={{ height: 'var(--card-frame-h)' }}
          aria-hidden="true"
        />
      )}

      <div className="group/frame relative">
        <button
          type="button"
          data-photo-trigger="true"
          onClick={handleClick}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onContextMenu={(e) => {
            if (longPressTriggeredRef.current) {
              e.preventDefault();
            }
          }}
          aria-label={accessibleLabel}
          className="group press-feedback block w-full text-left focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-accent"
        >
          <div
            data-photo-frame-box="true"
            className={`relative w-full overflow-hidden border border-ink/12 bg-surface-card p-2 transition-colors duration-200 group-hover:border-accent/42 ${
              usesSharedFrameHeight ? '' : 'aspect-[3/4]'
            }`}
            style={
              usesSharedFrameHeight && isLandscape
                ? { height: 'var(--card-frame-h)' }
                : undefined
            }
          >
            <div
              className="relative flex h-full w-full items-center justify-center overflow-hidden bg-surface-well"
              style={
                usesSharedFrameHeight && !isLandscape && effectiveWidth && effectiveHeight
                  ? {
                      aspectRatio: `${effectiveWidth} / ${effectiveHeight}`,
                      maxHeight: 'calc(var(--card-frame-h) - 18px)',
                    }
                  : undefined
              }
            >
              {!showFallback ? (
                <img
                  key={assetKey}
                  src={displaySrc}
                  alt={photo.alt}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onLoad={handleImageLoad}
                  onError={() => setFailedKey(failureSignature)}
                  className={`h-full w-full object-contain object-center transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.018] ${
                    photo.isSaving ? 'opacity-80' : 'opacity-100'
                  }`}
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center text-ink-muted">
                  <ImageIcon
                    className="h-6 w-6 stroke-[1.25] text-accent/65"
                    aria-hidden="true"
                  />
                  <p className="font-editorial text-[15px] italic leading-relaxed text-ink-body">
                    {photo.loadError
                      ? isVideo
                        ? 'Vídeo local no disponible'
                        : 'Imagen local no disponible'
                      : isVideo
                        ? hasCaption
                          ? photo.caption
                          : 'Vídeo guardado localmente'
                        : hasCaption
                          ? photo.caption
                          : 'Fotografía no disponible'}
                  </p>
                </div>
              )}
              {isVideo && (
                <>
                  <span
                    aria-hidden="true"
                    data-testid="video-play-emblem"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  >
                    <span className="media-badge inline-flex h-12 w-12 items-center justify-center rounded-full border border-accent/70 backdrop-blur-[2px] transition-transform duration-200 group-hover:scale-105">
                      <Play className="h-5 w-5 translate-x-[1px] stroke-[1.6]" aria-hidden="true" />
                    </span>
                  </span>
                  {videoDurationLabel && (
                    <span
                      data-testid="video-duration-badge"
                      className="media-badge pointer-events-none absolute right-2 bottom-2 px-1.5 py-0.5 font-editorial text-[12px] tracking-[0.04em] tabular-lining"
                    >
                      {videoDurationLabel}
                    </span>
                  )}
                </>
              )}
              <div
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas/25 via-transparent to-transparent opacity-70 transition-opacity duration-300 group-hover:opacity-35"
                aria-hidden="true"
              />

              {photo.isSaving && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-accent/85 animate-pulse"
                  aria-label="Guardando fotografía localmente"
                />
              )}
            </div>
          </div>
        </button>

        {/* Pie editorial debajo de la fotografía: metadatos limpios + corazón + pin GPS opcional */}
        <div className="mt-1.5 flex items-start justify-between gap-2 px-0.5">
          <div className="min-w-0 flex-1 pt-2">
            {showChapterLabel && (
              <p className="font-editorial text-[12.5px] tracking-[0.08em] text-accent/85">
                {albumTitle}
              </p>
            )}
            {hasCaption && (
              <p
                className={`${
                  showChapterLabel ? 'mt-0.5' : ''
                } font-editorial line-clamp-2 text-[17px] leading-[1.35] tracking-[0.01em] text-ink-soft`}
              >
                {photo.caption}
              </p>
            )}
            {(photo.dateLabel || photo.location || photo.isSaving) && (
              <p
                className={`${
                  hasCaption || showChapterLabel ? 'mt-1' : ''
                } font-editorial text-[13.5px] tracking-[0.03em] text-ink-muted tabular-lining`}
              >
                {photo.dateLabel}
                {photo.dateLabel && photo.location && (
                  <span className="mx-2 text-accent/55" aria-hidden="true">
                    ·
                  </span>
                )}
                {photo.location}
                {photo.isSaving && (
                  <>
                    {(photo.dateLabel || photo.location) && (
                      <span className="mx-2 text-accent/55" aria-hidden="true">
                        ·
                      </span>
                    )}
                    <span className="italic text-accent">Guardando…</span>
                  </>
                )}
              </p>
            )}
          </div>

          {(mapsUrl || onToggleFavorite) && (
            <div className="-mr-2.5 flex shrink-0 items-center">
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Abrir ubicación en Google Maps"
                  title="Ver ubicación en Google Maps"
                  data-testid="photo-map-link"
                  onClick={(e) => e.stopPropagation()}
                  className="press-feedback inline-flex min-h-[44px] min-w-[40px] items-center justify-center text-accent/88 transition-transform duration-150 hover:scale-105 hover:text-accent-bright focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <MapPin className="h-[15px] w-[15px] stroke-[1.6]" aria-hidden="true" />
                </a>
              )}
              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite();
                  }}
                  aria-label={
                    photo.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'
                  }
                  aria-pressed={Boolean(photo.isFavorite)}
                  title={photo.isFavorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
                  data-testid="favorite-toggle-btn"
                  className="press-feedback inline-flex min-h-[44px] min-w-[44px] items-center justify-center transition-transform duration-150 active:scale-90 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <Heart
                    className={`h-[16px] w-[16px] stroke-[1.6] transition-colors duration-200 ${
                      photo.isFavorite
                        ? 'fill-accent text-accent'
                        : 'text-ink-subtle hover:text-accent'
                    }`}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Botón discreto en esquina para gestionar la fotografía (área táctil 44×44) */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenActions();
          }}
          aria-label="Opciones de la fotografía"
          data-testid="photo-options-trigger"
          className="press-feedback group/opt absolute top-2 right-2 z-10 inline-flex min-h-[44px] min-w-[44px] items-center justify-center opacity-90 transition-opacity duration-200 focus-visible:opacity-100 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent sm:opacity-55 sm:group-hover/frame:opacity-100"
        >
          <span className="media-pill-btn inline-flex h-7 w-7 items-center justify-center rounded-full backdrop-blur-[2px] transition-colors duration-200">
            <MoreHorizontal className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
          </span>
        </button>
      </div>
    </article>
  );
}
