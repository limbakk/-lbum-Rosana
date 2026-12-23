import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  GalleryHorizontal,
  Image as ImageIcon,
  LayoutGrid,
  Pencil,
  Play,
} from 'lucide-react';
import { isVideoItem, SUPPORTED_VIDEO_ACCEPT } from '../utils/mediaHelpers';
import { LOCAL_QUOTATIONS } from '../data/quotations';
import type {
  AlbumSection,
  CarouselReturnPosition,
  PhotoItem,
  QuotationEntry,
} from '../types/album';
import {
  computeAdjacentCenteredScrollLeft,
  computeCarouselEdgePadding,
  computeQuotationSlotCount,
  deriveAlbumPeriodLabel,
  pickQuotationForSlot,
  type AlbumMetadataPatch,
} from '../utils/albumLogic';
import { PhotoFrame } from './PhotoFrame';
import { QuotationSlot } from './QuotationSlot';

interface AlbumCarouselProps {
  album: AlbumSection;
  albumIndex: number;
  populatedAlbumCount: number;
  isTrailingEmpty: boolean;
  onOpenPhoto: (position: CarouselReturnPosition) => void;
  onOpenPhotoActions: (
    albumId: string,
    photo: PhotoItem,
    photoIndex: number,
  ) => void;
  onReorderPhotos: (
    albumId: string,
    fromIndex: number,
    toIndex: number,
  ) => void;
  onAddPhotoFiles: (albumId: string, files: File[]) => void;
  onUpdateAlbum: (albumId: string, patch: AlbumMetadataPatch) => void;
  onMoveAlbum: (fromIndex: number, toIndex: number) => void;
  onToggleFavorite: (albumId: string, photoId: string) => void;
  pickQuotation?: (
    albumId: string,
    slotKey: number,
    shuffleOffset: number,
    siblingExcludeIds: Set<string>,
    releaseId?: string,
  ) => QuotationEntry;
  releaseQuotation?: (quoteId: string) => void;
  registerScroller: (albumId: string, el: HTMLDivElement | null) => void;
  registerPhotoButton: (
    albumId: string,
    photoId: string,
    el: HTMLButtonElement | null,
  ) => void;
}

interface ActiveQuoteSlot {
  slotKey: number;
  entry: QuotationEntry;
}

export function AlbumCarousel({
  album,
  albumIndex,
  populatedAlbumCount,
  isTrailingEmpty,
  onOpenPhoto,
  onOpenPhotoActions,
  onReorderPhotos,
  onAddPhotoFiles,
  onUpdateAlbum,
  onMoveAlbum,
  onToggleFavorite,
  pickQuotation,
  releaseQuotation,
  registerScroller,
  registerPhotoButton,
}: AlbumCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nextSlotKeyRef = useRef(0);
  const targetSlotKeyRef = useRef<number | null>(null);
  const prevPhotoCountRef = useRef(album.photos.length);

  const [scrollProgress, setScrollProgress] = useState(0);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [edgePadding, setEdgePadding] = useState<{ start: number; end: number }>({
    start: 20,
    end: 20,
  });
  const [isCompactView, setIsCompactView] = useState(false);
  const [isEditingAlbum, setIsEditingAlbum] = useState(false);
  const [shuffleRevisions, setShuffleRevisions] = useState<Record<number, number>>({});

  const [draftTitle, setDraftTitle] = useState(album.title);
  const [draftLocation, setDraftLocation] = useState(album.location ?? '');
  const [draftSubtitle, setDraftSubtitle] = useState(album.subtitle ?? '');

  // Estado de reordenamiento por arrastrar y soltar dentro del álbum
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [dropSide, setDropSide] = useState<'before' | 'after' | null>(null);

  const targetQuotationCount = computeQuotationSlotCount(
    album.photos.length,
    isTrailingEmpty,
  );

  // Mantiene estables las citas por espacio para que no cambien al desplazarse
  // ni se repitan entre espacios adyacentes o álbumes vecinos.
  const [quoteSlots, setQuoteSlots] = useState<ActiveQuoteSlot[]>(() => {
    const initial: ActiveQuoteSlot[] = [];
    const usedIds = new Set<string>();
    for (let i = 0; i < targetQuotationCount; i++) {
      const slotKey = nextSlotKeyRef.current++;
      const entry = pickQuotation
        ? pickQuotation(album.id, slotKey + albumIndex * 11, 0, usedIds)
        : pickQuotationForSlot(
            LOCAL_QUOTATIONS,
            album.id,
            slotKey + albumIndex * 7,
            0,
            usedIds,
          );
      usedIds.add(entry.id);
      initial.push({ slotKey, entry });
    }
    return initial;
  });

  useEffect(() => {
    const prevCount = prevPhotoCountRef.current;
    prevPhotoCountRef.current = album.photos.length;

    if (album.photos.length === prevCount && quoteSlots.length >= targetQuotationCount) {
      return;
    }

    setQuoteSlots((current) => {
      let next = [...current];
      const addedPhotos = album.photos.length - prevCount;

      if (addedPhotos > 0) {
        if (targetSlotKeyRef.current !== null) {
          const targetIdx = next.findIndex(
            (slot) => slot.slotKey === targetSlotKeyRef.current,
          );
          if (targetIdx !== -1) {
            const [removed] = next.splice(targetIdx, 1);
            releaseQuotation?.(removed.entry.id);
          } else {
            const removed = next.shift();
            if (removed) releaseQuotation?.(removed.entry.id);
          }
          targetSlotKeyRef.current = null;
          for (let extra = 1; extra < addedPhotos && next.length > 0; extra++) {
            const removed = next.shift();
            if (removed) releaseQuotation?.(removed.entry.id);
          }
        } else {
          const removedList = next.slice(0, Math.min(addedPhotos, next.length));
          removedList.forEach((slot) => releaseQuotation?.(slot.entry.id));
          next = next.slice(Math.min(addedPhotos, next.length));
        }
      }

      // Al eliminar o mover fotos fuera del álbum, solo se añaden huecos faltantes al final.
      const usedIds = new Set(next.map((s) => s.entry.id));
      while (next.length < targetQuotationCount) {
        const slotKey = nextSlotKeyRef.current++;
        const entry = pickQuotation
          ? pickQuotation(album.id, slotKey + albumIndex * 11, 0, usedIds)
          : pickQuotationForSlot(
              LOCAL_QUOTATIONS,
              album.id,
              slotKey + albumIndex * 7,
              0,
              usedIds,
            );
        usedIds.add(entry.id);
        next.push({ slotKey, entry });
      }

      return next;
    });
  }, [
    album.id,
    album.photos.length,
    albumIndex,
    isTrailingEmpty,
    targetQuotationCount,
    quoteSlots.length,
    pickQuotation,
    releaseQuotation,
  ]);

  useEffect(() => {
    if (!isEditingAlbum) {
      setDraftTitle(album.title);
      setDraftLocation(album.location ?? '');
      setDraftSubtitle(album.subtitle ?? '');
    }
  }, [album, isEditingAlbum]);

  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      registerScroller(album.id, el);
    },
    [album.id, registerScroller],
  );

  const totalSlides = album.photos.length + quoteSlots.length;
  const displayTitle =
    album.title.trim().length > 0
      ? album.title
      : isTrailingEmpty
        ? 'Nuevo álbum'
        : 'Álbum sin título';
  const periodLabel = deriveAlbumPeriodLabel(album);
  const locationLabel = (album.location ?? '').trim();
  const hasMetadataLine = !isTrailingEmpty && (periodLabel.length > 0 || locationLabel.length > 0);
  const canMoveUp = !isTrailingEmpty && albumIndex > 0;
  const canMoveDown = !isTrailingEmpty && albumIndex < populatedAlbumCount - 1;

  const updateScrollState = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll <= 1) {
      setScrollProgress(1);
      setCanScrollPrev(false);
      setCanScrollNext(false);
      setHasOverflow(false);
      return;
    }
    const ratio = Math.min(1, Math.max(0, el.scrollLeft / maxScroll));
    setHasOverflow(true);
    setScrollProgress(ratio);
    setCanScrollPrev(el.scrollLeft > 8);
    setCanScrollNext(el.scrollLeft < maxScroll - 8);
  }, []);

  const updateLayoutMetrics = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const items = el.querySelectorAll<HTMLElement>('[data-carousel-item="true"]');
    const containerWidth = el.parentElement?.clientWidth || el.clientWidth;
    const minPad = containerWidth >= 640 ? 32 : 20;
    if (items.length > 0) {
      const firstWidth = items[0].getBoundingClientRect().width;
      const lastWidth = items[items.length - 1].getBoundingClientRect().width;
      const nextPad = computeCarouselEdgePadding(
        containerWidth,
        firstWidth,
        lastWidth,
        minPad,
      );
      setEdgePadding((prev) =>
        prev.start === nextPad.start && prev.end === nextPad.end ? prev : nextPad,
      );
    } else {
      setEdgePadding((prev) =>
        prev.start === minPad && prev.end === minPad
          ? prev
          : { start: minPad, end: minPad },
      );
    }
    updateScrollState();
  }, [updateScrollState]);

  useEffect(() => {
    if (isCompactView) {
      return;
    }
    const el = scrollerRef.current;
    const rafId = window.requestAnimationFrame(updateLayoutMetrics);
    let observer: ResizeObserver | null = null;
    const observeTarget = el?.parentElement ?? el;
    if (observeTarget && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateLayoutMetrics();
      });
      observer.observe(observeTarget);
    }
    window.addEventListener('resize', updateLayoutMetrics);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener('resize', updateLayoutMetrics);
    };
  }, [updateLayoutMetrics, totalSlides, isCompactView]);

  const handleShift = (direction: 'prev' | 'next') => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const scrollerRect = el.getBoundingClientRect();
    const itemEls = Array.from(
      el.querySelectorAll<HTMLElement>('[data-carousel-item="true"]'),
    );
    const metrics = itemEls.map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        left: rect.left - scrollerRect.left + el.scrollLeft,
        width: rect.width,
      };
    });
    const targetScrollLeft = computeAdjacentCenteredScrollLeft(
      el.scrollLeft,
      el.clientWidth,
      el.scrollWidth,
      metrics,
      direction,
    );
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({
      left: targetScrollLeft,
      behavior: reduced ? 'instant' : 'smooth',
    });
  };

  const handleTriggerUploadForSlot = (slotKey: number) => {
    targetSlotKeyRef.current = slotKey;
    fileInputRef.current?.click();
  };

  const handleShuffleSlot = (slotKey: number) => {
    const nextRev = (shuffleRevisions[slotKey] ?? 0) + 1;
    setShuffleRevisions((prev) => ({ ...prev, [slotKey]: nextRev }));
    setQuoteSlots((current) => {
      const siblingIds = new Set(
        current.filter((s) => s.slotKey !== slotKey).map((s) => s.entry.id),
      );
      return current.map((slot) => {
        if (slot.slotKey !== slotKey) {
          return slot;
        }
        siblingIds.add(slot.entry.id);
        const replacement = pickQuotation
          ? pickQuotation(
              album.id,
              slotKey + albumIndex * 11,
              nextRev,
              siblingIds,
              slot.entry.id,
            )
          : pickQuotationForSlot(
              LOCAL_QUOTATIONS,
              album.id,
              slotKey + albumIndex * 7,
              nextRev,
              siblingIds,
            );
        return { ...slot, entry: replacement };
      });
    });
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    if (selected.length > 0) {
      onAddPhotoFiles(album.id, selected);
    }
    event.target.value = '';
  };

  const handleOpenEditor = () => {
    setDraftTitle(album.title);
    setDraftLocation(album.location ?? '');
    setDraftSubtitle(album.subtitle ?? '');
    setIsEditingAlbum(true);
  };

  const handleCancelEditor = () => {
    setDraftTitle(album.title);
    setDraftLocation(album.location ?? '');
    setDraftSubtitle(album.subtitle ?? '');
    setIsEditingAlbum(false);
  };

  const handleSaveEditor = (event: React.FormEvent) => {
    event.preventDefault();
    onUpdateAlbum(album.id, {
      title: draftTitle,
      location: draftLocation,
      subtitle: draftSubtitle,
    });
    setIsEditingAlbum(false);
  };

  const handleOpen = (photoIndex: number, photoId: string) => {
    onOpenPhoto({
      albumId: album.id,
      scrollLeft: scrollerRef.current?.scrollLeft ?? 0,
      windowScrollY: window.scrollY,
      photoIndex,
      photoId,
    });
  };

  const resetDragState = () => {
    setDraggedIndex(null);
    setDropTargetIndex(null);
    setDropSide(null);
  };

  const handlePhotoDragStart = (
    event: React.DragEvent<HTMLElement>,
    idx: number,
  ) => {
    setDraggedIndex(idx);
    event.dataTransfer.effectAllowed = 'move';
    try {
      event.dataTransfer.setData('text/plain', `${album.id}:${idx}`);
    } catch {
      // Algunos navegadores restringen setData en contextos concretos.
    }
  };

  const handlePhotoDragOver = (
    event: React.DragEvent<HTMLElement>,
    idx: number,
  ) => {
    if (draggedIndex === null) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    const nextSide: 'before' | 'after' = event.clientX < midX ? 'before' : 'after';
    setDropTargetIndex(idx);
    setDropSide(nextSide);
  };

  const handlePhotoDrop = (
    event: React.DragEvent<HTMLElement>,
    targetIdx: number,
  ) => {
    event.preventDefault();
    if (draggedIndex === null) {
      resetDragState();
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    const side: 'before' | 'after' =
      dropSide && dropTargetIndex === targetIdx
        ? dropSide
        : event.clientX < midX
          ? 'before'
          : 'after';

    const rawInsertIndex = side === 'after' ? targetIdx + 1 : targetIdx;
    const toIndex =
      draggedIndex < rawInsertIndex ? rawInsertIndex - 1 : rawInsertIndex;

    if (toIndex !== draggedIndex) {
      onReorderPhotos(album.id, draggedIndex, toIndex);
    }
    resetDragState();
  };

  return (
    <section
      className="mx-auto w-full max-w-[1200px] py-6 sm:py-8 animate-album-reveal"
      style={{ animationDelay: `${Math.min(albumIndex * 70, 280)}ms` }}
      aria-labelledby={`heading-${album.id}`}
      data-testid={isTrailingEmpty ? 'trailing-empty-album' : 'populated-album'}
      data-album-id={album.id}
    >
      {/* Selector oculto de archivos locales conectado a las ranuras de cita */}
      <input
        ref={fileInputRef}
        type="file"
        accept={SUPPORTED_VIDEO_ACCEPT}
        multiple
        className="hidden"
        onChange={handleFileChange}
        aria-label={`Subir fotografías o vídeos a ${displayTitle}`}
      />

      {/* Cabecera limpia del álbum: periodo/año, título, subtítulo y controles discretos */}
      <div className="mb-5 flex items-end justify-between gap-3 px-5 sm:mb-6 sm:px-8">
        <div className="min-w-0 flex-1">
          {hasMetadataLine && (
            <p
              className="font-editorial text-[13px] tracking-[0.08em] text-accent/90 tabular-lining"
              data-testid="album-period-line"
            >
              {periodLabel && <span>{periodLabel}</span>}
              {periodLabel && locationLabel && (
                <span className="mx-2 text-accent/45" aria-hidden="true">
                  ·
                </span>
              )}
              {locationLabel && (
                <span className="text-ink-muted tracking-[0.03em]">
                  {locationLabel}
                </span>
              )}
            </p>
          )}

          <h2 id={`heading-${album.id}`} className={hasMetadataLine ? 'mt-1' : ''}>
            <button
              type="button"
              onClick={handleOpenEditor}
              className="group inline-flex max-w-full items-baseline gap-2 text-left font-editorial text-[clamp(1.65rem,4.5vw,2.15rem)] font-medium leading-[1.15] tracking-[0.015em] text-ink transition-colors hover:text-accent-bright focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-accent"
              title="Editar álbum"
            >
              <span
                className={`truncate ${
                  isTrailingEmpty && !album.title
                    ? 'italic text-ink-muted'
                    : ''
                }`}
              >
                {displayTitle}
              </span>
            </button>
          </h2>

          {(isTrailingEmpty || (album.subtitle && album.subtitle.trim().length > 0)) && (
            <p className="mt-1 font-editorial text-[14.5px] leading-snug text-ink-muted">
              {isTrailingEmpty
                ? album.subtitle || 'Un álbum tranquilo esperando su primera fotografía'
                : album.subtitle}
            </p>
          )}
        </div>

        {/* Controles discretos: vista compacta, edición y flechas de escritorio */}
        <div className="flex shrink-0 items-center gap-1">
          {!isTrailingEmpty && album.photos.length > 0 && (
            <button
              type="button"
              onClick={() => setIsCompactView((prev) => !prev)}
              aria-label={
                isCompactView
                  ? `Ver ${displayTitle} en carrusel`
                  : `Ver ${displayTitle} en vista compacta`
              }
              aria-pressed={isCompactView}
              title={isCompactView ? 'Vista carrusel' : 'Vista compacta'}
              data-testid="album-compact-toggle"
              className={`press-feedback inline-flex h-10 w-10 items-center justify-center transition-colors focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                isCompactView
                  ? 'text-accent'
                  : 'text-ink-subtle hover:text-accent'
              }`}
            >
              {isCompactView ? (
                <GalleryHorizontal className="h-[18px] w-[18px] stroke-[1.45]" aria-hidden="true" />
              ) : (
                <LayoutGrid className="h-[17px] w-[17px] stroke-[1.4]" aria-hidden="true" />
              )}
            </button>
          )}

          {!isTrailingEmpty && (
            <button
              type="button"
              onClick={() => (isEditingAlbum ? handleCancelEditor() : handleOpenEditor())}
              aria-label={`Editar datos de ${displayTitle}`}
              aria-expanded={isEditingAlbum}
              title="Editar álbum"
              data-testid="album-edit-toggle"
              className={`press-feedback inline-flex h-10 w-10 items-center justify-center transition-colors focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                isEditingAlbum
                  ? 'text-accent'
                  : 'text-ink-subtle hover:text-accent'
              }`}
            >
              <Pencil className="h-[15px] w-[15px] stroke-[1.45]" aria-hidden="true" />
            </button>
          )}

          {!isCompactView && hasOverflow && (
            <div className="ml-1 hidden shrink-0 items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => handleShift('prev')}
                disabled={!canScrollPrev}
                aria-label={`Desplazar ${displayTitle} a la izquierda`}
                className="press-feedback inline-flex h-10 w-10 items-center justify-center border border-ink/14 text-ink-body hover:border-accent/50 hover:text-ink disabled:cursor-default disabled:opacity-25 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <ChevronLeft className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleShift('next')}
                disabled={!canScrollNext}
                aria-label={`Desplazar ${displayTitle} a la derecha`}
                className="press-feedback inline-flex h-10 w-10 items-center justify-center border border-ink/14 text-ink-body hover:border-accent/50 hover:text-ink disabled:cursor-default disabled:opacity-25 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <ChevronRight className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Editor inline compacto y sencillo del álbum (100% en español) */}
      {isEditingAlbum && (
        <form
          onSubmit={handleSaveEditor}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              handleCancelEditor();
            }
          }}
          data-testid="album-edit-panel"
          className="mx-5 mb-6 border border-accent/28 bg-surface p-4 sm:mx-8 sm:p-5"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-editorial text-[12.5px] tracking-[0.08em] text-ink-muted">
                Título
              </span>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Nombre del álbum"
                autoFocus
                data-testid="album-edit-title"
                className="mt-1 w-full border-b border-ink/20 bg-transparent py-1.5 font-editorial text-[16px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="font-editorial text-[12.5px] tracking-[0.08em] text-ink-muted">
                Ubicación
              </span>
              <input
                type="text"
                value={draftLocation}
                onChange={(e) => setDraftLocation(e.target.value)}
                placeholder="Lugar o ciudad"
                data-testid="album-edit-location"
                className="mt-1 w-full border-b border-ink/20 bg-transparent py-1.5 font-editorial text-[16px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
              />
            </label>

            <label className="block sm:col-span-2">
              <span className="font-editorial text-[12.5px] tracking-[0.08em] text-ink-muted">
                Descripción o subtítulo
              </span>
              <input
                type="text"
                value={draftSubtitle}
                onChange={(e) => setDraftSubtitle(e.target.value)}
                placeholder="Una breve nota sobre este álbum"
                data-testid="album-edit-subtitle"
                className="mt-1 w-full border-b border-ink/20 bg-transparent py-1.5 font-editorial text-[15.5px] text-ink-soft placeholder:text-ink-faint focus:border-accent focus:outline-none"
              />
            </label>
          </div>

          {!isTrailingEmpty && periodLabel && (
            <p
              className="mt-3.5 font-editorial text-[13.5px] italic text-ink-muted"
              data-testid="album-auto-date-note"
            >
              Fecha automática: <span className="not-italic text-accent/90">{periodLabel}</span> (según la fotografía más reciente)
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-3.5">
            {!isTrailingEmpty && populatedAlbumCount > 1 ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onMoveAlbum(albumIndex, albumIndex - 1)}
                  disabled={!canMoveUp}
                  aria-label="Subir álbum"
                  data-testid="album-move-up"
                  className="press-feedback inline-flex min-h-[38px] items-center gap-1.5 border border-ink/16 px-3 font-editorial text-[14px] text-ink-body hover:border-accent/55 hover:text-ink disabled:cursor-default disabled:opacity-30 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <ArrowUp className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
                  <span>Subir</span>
                </button>
                <button
                  type="button"
                  onClick={() => onMoveAlbum(albumIndex, albumIndex + 1)}
                  disabled={!canMoveDown}
                  aria-label="Bajar álbum"
                  data-testid="album-move-down"
                  className="press-feedback inline-flex min-h-[38px] items-center gap-1.5 border border-ink/16 px-3 font-editorial text-[14px] text-ink-body hover:border-accent/55 hover:text-ink disabled:cursor-default disabled:opacity-30 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <ArrowDown className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
                  <span>Bajar</span>
                </button>
              </div>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancelEditor}
                data-testid="album-edit-cancel"
                className="press-feedback min-h-[38px] px-3.5 font-editorial text-[14.5px] text-ink-muted hover:text-ink focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Cancelar
              </button>
              <button
                type="submit"
                data-testid="album-edit-save"
                className="press-feedback min-h-[38px] border border-accent/60 bg-accent/14 px-4 font-editorial text-[14.5px] tracking-[0.03em] text-ink hover:bg-accent/24 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Guardar
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Vista compacta de miniaturas independiente por álbum */}
      {isCompactView && album.photos.length > 0 ? (
        <div
          className="px-5 sm:px-8"
          role="region"
          aria-label={`Miniaturas de ${displayTitle}`}
          data-testid={`compact-grid-${album.id}`}
        >
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-3 md:grid-cols-5 lg:grid-cols-6">
            {album.photos.map((photo, idx) => {
              const isVideo = isVideoItem(photo);
              const displaySrc = photo.thumbnailUrl || (isVideo ? '' : photo.src);
              return (
                <button
                  key={photo.id}
                  type="button"
                  data-photo-trigger="true"
                  data-photo-id={photo.id}
                  data-testid="compact-thumbnail"
                  ref={(btn) => registerPhotoButton(album.id, photo.id, btn)}
                  onClick={() => handleOpen(idx, photo.id)}
                  aria-label={
                    isVideo
                      ? `Reproducir vídeo ${idx + 1} de ${displayTitle}`
                      : photo.caption.trim().length > 0
                        ? `Abrir fotografía: ${photo.caption}`
                        : `Abrir fotografía ${idx + 1} de ${displayTitle}`
                  }
                  className="group press-feedback relative aspect-square overflow-hidden border border-ink/12 bg-surface-card p-1.5 transition-colors hover:border-accent/55 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {displaySrc && !photo.loadError ? (
                    <img
                      key={photo.storageKey ? `${photo.id}:${photo.storageKey}` : photo.id}
                      src={displaySrc}
                      alt={photo.alt}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-contain object-center transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-ink-subtle">
                      <ImageIcon className="h-5 w-5 stroke-[1.3]" aria-hidden="true" />
                    </span>
                  )}
                  {isVideo && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                    >
                      <span className="media-badge inline-flex h-8 w-8 items-center justify-center rounded-full border border-accent/70">
                        <Play className="h-3.5 w-3.5 translate-x-[0.5px] stroke-[1.7]" aria-hidden="true" />
                      </span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          {/* Carrusel horizontal independiente de desplazamiento exclusivamente manual */}
          <div
            ref={setRefs}
            onScroll={updateScrollState}
            className="no-scrollbar carousel-momentum flex snap-x snap-mandatory items-start gap-4 overflow-x-auto pb-3 sm:gap-6"
            style={{
              paddingLeft: `${edgePadding.start}px`,
              paddingRight: `${edgePadding.end}px`,
            }}
            role="region"
            aria-label={`Carrusel fotográfico de ${displayTitle}`}
            data-testid={`carousel-${album.id}`}
          >
            {album.photos.map((photo, idx) => (
              <div
                key={photo.id}
                className="shrink-0 snap-center"
                data-carousel-item="true"
                ref={(wrapper) => {
                  const btn =
                    wrapper?.querySelector<HTMLButtonElement>(
                      'button[data-photo-trigger="true"]',
                    ) ?? null;
                  registerPhotoButton(album.id, photo.id, btn);
                }}
              >
                <PhotoFrame
                  photo={photo}
                  albumTitle={displayTitle}
                  indexLabel={`${idx + 1} de ${album.photos.length}`}
                  onOpen={() => handleOpen(idx, photo.id)}
                  onOpenActions={() => onOpenPhotoActions(album.id, photo, idx)}
                  onToggleFavorite={() => onToggleFavorite(album.id, photo.id)}
                  onDimensionsDetected={() => {
                    window.requestAnimationFrame(updateLayoutMetrics);
                  }}
                  draggable={album.photos.length > 1}
                  isDragging={draggedIndex === idx}
                  dropIndicator={
                    dropTargetIndex === idx && draggedIndex !== idx ? dropSide : null
                  }
                  onDragStart={(e) => handlePhotoDragStart(e, idx)}
                  onDragOver={(e) => handlePhotoDragOver(e, idx)}
                  onDragLeave={() => {
                    if (dropTargetIndex === idx) {
                      setDropTargetIndex(null);
                      setDropSide(null);
                    }
                  }}
                  onDrop={(e) => handlePhotoDrop(e, idx)}
                  onDragEnd={resetDragState}
                />
              </div>
            ))}

            {quoteSlots.map((slot, qIdx) => (
              <QuotationSlot
                key={`${album.id}-slot-${slot.slotKey}`}
                quotation={slot.entry}
                isPrimaryEmptySlot={isTrailingEmpty && qIdx === 0}
                albumDisplayTitle={displayTitle}
                onAddPhotoClick={() => handleTriggerUploadForSlot(slot.slotKey)}
                onShuffleQuote={() => handleShuffleSlot(slot.slotKey)}
              />
            ))}
          </div>

          {/* Delicada línea de progreso horizontal */}
          <div className="mt-4 px-5 sm:px-8">
            <div className="relative h-px w-full bg-ink/10">
              <div
                className="h-px origin-left bg-accent/55 transition-transform duration-150 ease-out"
                style={{
                  transform: `scaleX(${Math.max(0.14, Math.min(1, scrollProgress))})`,
                }}
                aria-hidden="true"
              />
            </div>
          </div>
        </>
      )}
    </section>
  );
}
