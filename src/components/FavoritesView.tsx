import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Heart } from 'lucide-react';
import type { FavoritePhotoEntry } from '../utils/albumLogic';
import { PhotoFrame } from './PhotoFrame';

interface FavoritesViewProps {
  entries: FavoritePhotoEntry[];
  onBack: () => void;
  onOpenFavoritePhoto: (
    index: number,
    photoId: string,
    scrollLeft: number,
    windowScrollY: number,
  ) => void;
  onOpenPhotoActions: (albumId: string, photo: FavoritePhotoEntry['photo'], index: number) => void;
  onToggleFavorite: (albumId: string, photoId: string) => void;
  registerScroller: (el: HTMLDivElement | null) => void;
  registerPhotoButton: (photoId: string, el: HTMLButtonElement | null) => void;
}

export function FavoritesView({
  entries,
  onBack,
  onOpenFavoritePhoto,
  onOpenPhotoActions,
  onToggleFavorite,
  registerScroller,
  registerPhotoButton,
}: FavoritesViewProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [scrollProgress, setScrollProgress] = useState(1);
  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);

  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      registerScroller(el);
    },
    [registerScroller],
  );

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
  }, [updateScrollState, entries.length]);

  const handleShift = (direction: 'prev' | 'next') => {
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

  return (
    <section
      className="mx-auto w-full max-w-[1200px] py-6 sm:py-8 animate-album-reveal"
      aria-labelledby="favorites-view-heading"
      data-testid="favorites-view"
    >
      <div className="mb-6 flex items-end justify-between gap-4 px-5 sm:px-8">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="press-feedback mb-3 inline-flex min-h-[40px] items-center gap-2 font-editorial text-[14.5px] tracking-[0.04em] text-ink-muted transition-colors hover:text-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            data-testid="favorites-back-btn"
          >
            <ArrowLeft className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
            <span>Volver al álbum</span>
          </button>

          <h2
            id="favorites-view-heading"
            className="font-editorial text-[clamp(1.75rem,4.5vw,2.25rem)] font-medium leading-[1.15] tracking-[0.015em] text-ink"
          >
            Favoritos
          </h2>
          <p className="mt-1 font-editorial text-[14.5px] leading-snug text-ink-muted tabular-lining">
            {entries.length === 0
              ? 'Tus recuerdos señalados con el corazón aparecerán aquí'
              : `${entries.length} ${
                  entries.length === 1 ? 'fotografía guardada' : 'fotografías guardadas'
                } cerca de ti`}
          </p>
        </div>

        {hasOverflow && (
          <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
            <button
              type="button"
              onClick={() => handleShift('prev')}
              disabled={!canScrollPrev}
              aria-label="Desplazar favoritos a la izquierda"
              className="press-feedback inline-flex h-10 w-10 items-center justify-center border border-ink/14 text-ink-body hover:border-accent/50 hover:text-ink disabled:cursor-default disabled:opacity-25 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <ChevronLeft className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleShift('next')}
              disabled={!canScrollNext}
              aria-label="Desplazar favoritos a la derecha"
              className="press-feedback inline-flex h-10 w-10 items-center justify-center border border-ink/14 text-ink-body hover:border-accent/50 hover:text-ink disabled:cursor-default disabled:opacity-25 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <ChevronRight className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="mx-5 flex min-h-[300px] flex-col items-center justify-center border border-accent/22 bg-surface-soft px-6 py-12 text-center sm:mx-8">
          <Heart className="mb-4 h-7 w-7 stroke-[1.2] text-accent/65" aria-hidden="true" />
          <p className="font-handwritten max-w-md text-[22px] sm:text-[23.5px] leading-[1.5] text-ink-soft [text-wrap:balance]">
            Toca el pequeño corazón bajo cualquier fotografía para reunir aquí tus recuerdos más queridos.
          </p>
          <p className="mt-3 font-editorial text-[14px] italic text-ink-muted">
            Quitar una foto de favoritos nunca la borra de su capítulo.
          </p>
        </div>
      ) : (
        <>
          <div
            ref={setRefs}
            onScroll={updateScrollState}
            className="no-scrollbar carousel-momentum flex items-start gap-4 overflow-x-auto px-5 pb-3 sm:gap-6 sm:px-8"
            role="region"
            aria-label="Carrusel horizontal de fotografías favoritas"
            data-testid="favorites-carousel"
          >
            {entries.map((entry, idx) => (
              <div
                key={`${entry.albumId}:${entry.photo.id}`}
                className="shrink-0"
                ref={(wrapper) => {
                  const btn =
                    wrapper?.querySelector<HTMLButtonElement>(
                      'button[data-photo-trigger="true"]',
                    ) ?? null;
                  registerPhotoButton(entry.photo.id, btn);
                }}
              >
                <PhotoFrame
                  photo={entry.photo}
                  albumTitle={entry.albumTitle}
                  indexLabel={`${idx + 1} de ${entries.length}`}
                  showChapterLabel
                  onOpen={() =>
                    onOpenFavoritePhoto(
                      idx,
                      entry.photo.id,
                      scrollerRef.current?.scrollLeft ?? 0,
                      window.scrollY,
                    )
                  }
                  onOpenActions={() =>
                    onOpenPhotoActions(entry.albumId, entry.photo, idx)
                  }
                  onToggleFavorite={() =>
                    onToggleFavorite(entry.albumId, entry.photo.id)
                  }
                />
              </div>
            ))}
          </div>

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
