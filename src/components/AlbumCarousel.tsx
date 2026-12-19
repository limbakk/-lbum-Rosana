import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Share2 } from 'lucide-react';
import { LOCAL_QUOTATIONS } from '../data/quotations';
import { useAutoCarouselScroll } from '../hooks/useAutoCarouselScroll';
import type {
  AlbumSection,
  CarouselReturnPosition,
  PhotoItem,
  QuotationEntry,
} from '../types/album';
import {
  computeQuotationSlotCount,
  pickQuotationForSlot,
  toRomanNumeral,
} from '../utils/albumLogic';
import { PhotoFrame } from './PhotoFrame';
import { QuotationSlot } from './QuotationSlot';

interface AlbumCarouselProps {
  album: AlbumSection;
  chapterIndex: number;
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
  onRenameAlbum: (albumId: string, title: string) => void;
  onToggleFavorite: (albumId: string, photoId: string) => void;
  onShareChapter?: (albumId: string) => void;
  isAutoScrollPaused?: boolean;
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
    photoIndex: number,
    el: HTMLButtonElement | null,
  ) => void;
}

interface ActiveQuoteSlot {
  slotKey: number;
  entry: QuotationEntry;
}

export function AlbumCarousel({
  album,
  chapterIndex,
  isTrailingEmpty,
  onOpenPhoto,
  onOpenPhotoActions,
  onReorderPhotos,
  onAddPhotoFiles,
  onRenameAlbum,
  onToggleFavorite,
  onShareChapter,
  isAutoScrollPaused = false,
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
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(album.title);
  const [shuffleRevisions, setShuffleRevisions] = useState<Record<number, number>>({});

  // Estado de reordenamiento por arrastrar y soltar dentro del capítulo
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [dropSide, setDropSide] = useState<'before' | 'after' | null>(null);

  const targetQuotationCount = computeQuotationSlotCount(
    album.photos.length,
    isTrailingEmpty,
  );

  // Mantiene estables las citas por espacio para que no cambien al desplazarse
  // ni se repitan entre espacios adyacentes o capítulos vecinos.
  const [quoteSlots, setQuoteSlots] = useState<ActiveQuoteSlot[]>(() => {
    const initial: ActiveQuoteSlot[] = [];
    const usedIds = new Set<string>();
    for (let i = 0; i < targetQuotationCount; i++) {
      const slotKey = nextSlotKeyRef.current++;
      const entry = pickQuotation
        ? pickQuotation(album.id, slotKey + chapterIndex * 11, 0, usedIds)
        : pickQuotationForSlot(
            LOCAL_QUOTATIONS,
            album.id,
            slotKey + chapterIndex * 7,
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

      // Al eliminar o mover fotos fuera del capítulo, solo se añaden huecos faltantes al final.
      const usedIds = new Set(next.map((s) => s.entry.id));
      while (next.length < targetQuotationCount) {
        const slotKey = nextSlotKeyRef.current++;
        const entry = pickQuotation
          ? pickQuotation(album.id, slotKey + chapterIndex * 11, 0, usedIds)
          : pickQuotationForSlot(
              LOCAL_QUOTATIONS,
              album.id,
              slotKey + chapterIndex * 7,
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
    chapterIndex,
    isTrailingEmpty,
    targetQuotationCount,
    quoteSlots.length,
    pickQuotation,
    releaseQuotation,
  ]);

  useEffect(() => {
    setDraftTitle(album.title);
  }, [album.title]);

  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      registerScroller(album.id, el);
    },
    [album.id, registerScroller],
  );

  const totalSlides = album.photos.length + quoteSlots.length;
  const displayTitle =
    album.title.trim().length > 0 ? album.title : 'Capítulo sin título';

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

  useEffect(() => {
    updateScrollState();
    window.addEventListener('resize', updateScrollState);
    return () => window.removeEventListener('resize', updateScrollState);
  }, [updateScrollState, totalSlides]);

  const autoScroll = useAutoCarouselScroll({
    carouselId: album.id,
    scrollerRef,
    hasOverflow,
    isTemporarilyPaused: isAutoScrollPaused || isEditingTitle || draggedIndex !== null,
    onScrollTick: updateScrollState,
  });

  const handleShift = (direction: 'prev' | 'next') => {
    autoScroll.switchToManual();
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const amount = Math.max(280, Math.round(el.clientWidth * 0.78));
    el.scrollBy({
      left: direction === 'next' ? amount : -amount,
      behavior: 'smooth',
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
              slotKey + chapterIndex * 11,
              nextRev,
              siblingIds,
              slot.entry.id,
            )
          : pickQuotationForSlot(
              LOCAL_QUOTATIONS,
              album.id,
              slotKey + chapterIndex * 7,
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

  const commitTitle = () => {
    setIsEditingTitle(false);
    onRenameAlbum(album.id, draftTitle.trim());
  };

  const handleOpen = (photoIndex: number) => {
    onOpenPhoto({
      albumId: album.id,
      scrollLeft: scrollerRef.current?.scrollLeft ?? 0,
      windowScrollY: window.scrollY,
      photoIndex,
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
    autoScroll.switchToManual();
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
      style={{ animationDelay: `${Math.min(chapterIndex * 70, 280)}ms` }}
      aria-labelledby={`heading-${album.id}`}
      data-testid={isTrailingEmpty ? 'trailing-empty-album' : 'populated-album'}
      data-album-id={album.id}
    >
      {/* Selector oculto de archivos locales conectado a las ranuras de cita */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFileChange}
        aria-label={`Subir fotografías a ${displayTitle}`}
      />

      {/* Cabecera del capítulo */}
      <div className="mb-5 flex items-end justify-between gap-4 px-5 sm:mb-6 sm:px-8">
        <div className="min-w-0 flex-1">
          <p className="font-editorial text-[13px] tracking-[0.14em] text-[#c2a266]/90 tabular-lining">
            <span>Capítulo {toRomanNumeral(chapterIndex + 1)}</span>
            {album.yearLabel && (
              <>
                <span className="mx-2 text-[#c2a266]/45" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#a19784] tracking-[0.06em]">
                  {album.yearLabel}
                </span>
              </>
            )}
          </p>

          {isEditingTitle ? (
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitTitle();
                } else if (e.key === 'Escape') {
                  setDraftTitle(album.title);
                  setIsEditingTitle(false);
                }
              }}
              placeholder="Ponle nombre a este capítulo"
              autoFocus
              aria-label="Título del capítulo"
              className="mt-1 w-full max-w-sm border-b border-[#c2a266]/60 bg-transparent pb-0.5 font-editorial text-[clamp(1.6rem,4.5vw,2.1rem)] font-medium leading-[1.15] text-[#f2ebdc] placeholder:text-[#6f6758] focus:outline-none"
            />
          ) : (
            <h2 id={`heading-${album.id}`} className="mt-1">
              <button
                type="button"
                onClick={() => setIsEditingTitle(true)}
                className="group inline-flex max-w-full items-baseline gap-2 text-left font-editorial text-[clamp(1.65rem,4.5vw,2.15rem)] font-medium leading-[1.15] tracking-[0.015em] text-[#f2ebdc] transition-colors hover:text-[#e5d2ab] focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#c2a266]"
                title="Renombrar capítulo"
              >
                <span
                  className={`truncate ${
                    isTrailingEmpty && !album.title
                      ? 'italic text-[#b9ae98]'
                      : ''
                  }`}
                >
                  {isTrailingEmpty && !album.title
                    ? 'Nuevo capítulo'
                    : displayTitle}
                </span>
              </button>
            </h2>
          )}

          <p className="mt-1 font-editorial text-[14.5px] leading-snug text-[#a19784] tabular-lining">
            {isTrailingEmpty ? (
              album.subtitle || 'Un capítulo tranquilo esperando su primera fotografía'
            ) : (
              <>
                {album.subtitle && <span>{album.subtitle}</span>}
                {album.subtitle && (
                  <span className="mx-2 text-[#c2a266]/50" aria-hidden="true">
                    ·
                  </span>
                )}
                <span>
                  {album.photos.length}{' '}
                  {album.photos.length === 1 ? 'fotografía' : 'fotografías'}
                </span>
              </>
            )}
          </p>
        </div>

        {/* Controles discretos: compartir capítulo cifrado y navegación horizontal en escritorio */}
        <div className="flex shrink-0 items-center gap-1.5">
          {!isTrailingEmpty && album.photos.length > 0 && onShareChapter && (
            <button
              type="button"
              onClick={() => onShareChapter(album.id)}
              aria-label={`Compartir capítulo «${displayTitle}» cifrado`}
              title="Compartir este capítulo cifrado"
              data-testid="share-chapter-btn"
              className="press-feedback inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#a19784] transition-colors hover:text-[#c2a266] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
            >
              <Share2 className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
            </button>
          )}
          {hasOverflow && (
            <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => handleShift('prev')}
                disabled={!canScrollPrev}
                aria-label={`Desplazar ${displayTitle} a la izquierda`}
                className="press-feedback inline-flex h-10 w-10 items-center justify-center border border-[#f2ebdc]/12 text-[#d9d0be] hover:border-[#c2a266]/50 hover:text-[#f2ebdc] disabled:cursor-default disabled:opacity-25 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
              >
                <ChevronLeft className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleShift('next')}
                disabled={!canScrollNext}
                aria-label={`Desplazar ${displayTitle} a la derecha`}
                className="press-feedback inline-flex h-10 w-10 items-center justify-center border border-[#f2ebdc]/12 text-[#d9d0be] hover:border-[#c2a266]/50 hover:text-[#f2ebdc] disabled:cursor-default disabled:opacity-25 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
              >
                <ChevronRight className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Carrusel horizontal independiente */}
      <div
        ref={setRefs}
        onScroll={updateScrollState}
        onTouchStart={autoScroll.switchToManual}
        onPointerDown={(event) => {
          if (
            event.button === 0 ||
            event.pointerType === 'touch' ||
            event.pointerType === 'pen'
          ) {
            autoScroll.switchToManual();
          }
        }}
        onWheel={(event) => {
          if (Math.abs(event.deltaX) > 2 || event.shiftKey) {
            autoScroll.switchToManual();
          }
        }}
        onKeyDown={(event) => {
          if (
            event.key === 'ArrowLeft' ||
            event.key === 'ArrowRight' ||
            event.key === 'Home' ||
            event.key === 'End'
          ) {
            autoScroll.switchToManual();
          }
        }}
        className={`no-scrollbar flex items-start gap-4 overflow-x-auto px-5 pb-3 sm:gap-6 sm:px-8 ${
          autoScroll.isManual
            ? 'snap-x snap-mandatory scroll-smooth'
            : 'snap-none scroll-auto'
        }`}
        role="region"
        aria-label={`Carrusel fotográfico de ${displayTitle}`}
        data-testid={`carousel-${album.id}`}
        data-carousel-mode={
          autoScroll.isManual
            ? 'manual'
            : autoScroll.isAutoActive
              ? 'auto'
              : 'paused'
        }
      >
        {album.photos.map((photo, idx) => (
          <div
            key={photo.id}
            className="shrink-0 snap-center sm:snap-start"
            ref={(wrapper) => {
              const btn = wrapper?.querySelector<HTMLButtonElement>(
                'button[data-photo-trigger="true"]',
              ) ?? null;
              registerPhotoButton(album.id, idx, btn);
            }}
          >
            <PhotoFrame
              photo={photo}
              albumTitle={displayTitle}
              indexLabel={`${idx + 1} de ${album.photos.length}`}
              onOpen={() => handleOpen(idx)}
              onOpenActions={() => onOpenPhotoActions(album.id, photo, idx)}
              onToggleFavorite={() => onToggleFavorite(album.id, photo.id)}
              onDimensionsDetected={() => {
                window.requestAnimationFrame(updateScrollState);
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

      {/* Delicada línea dorada de progreso horizontal */}
      <div className="mt-4 px-5 sm:px-8">
        <div className="relative h-px w-full bg-[#f2ebdc]/10">
          <div
            className="h-px origin-left bg-[#c2a266]/55 transition-transform duration-150 ease-out"
            style={{
              transform: `scaleX(${Math.max(0.14, Math.min(1, scrollProgress))})`,
            }}
            aria-hidden="true"
          />
        </div>
      </div>
    </section>
  );
}
