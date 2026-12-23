import { Plus, RefreshCw } from 'lucide-react';
import type { QuotationEntry } from '../types/album';
import { PORTRAIT_CARD_CLASSES } from '../utils/photoOrientation';

interface QuotationSlotProps {
  quotation: QuotationEntry;
  onAddPhotoClick: () => void;
  onShuffleQuote: () => void;
  isPrimaryEmptySlot?: boolean;
  albumDisplayTitle: string;
}

function getResponsiveQuoteTypography(text: string): string {
  const length = text.trim().length;
  if (length <= 42) {
    return 'text-[30px] sm:text-[33px] leading-[1.35]';
  }
  if (length <= 78) {
    return 'text-[26px] sm:text-[29px] leading-[1.38]';
  }
  return 'text-[23px] sm:text-[25px] leading-[1.4]';
}

export function QuotationSlot({
  quotation,
  onAddPhotoClick,
  onShuffleQuote,
  isPrimaryEmptySlot = false,
  albumDisplayTitle,
}: QuotationSlotProps) {
  const quoteTypography = getResponsiveQuoteTypography(quotation.text);

  return (
    <article
      className={`${PORTRAIT_CARD_CLASSES} shrink-0 snap-center`}
      data-carousel-item="true"
      data-testid="quotation-slot"
      data-quote-id={quotation.id}
    >
      <div className="relative flex aspect-[3/4] w-full flex-col justify-between overflow-hidden border border-accent/24 bg-surface-soft p-5 sm:p-6">
        {/* Delicadas esquinas editoriales */}
        <span
          className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 border-t border-l border-accent/42"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute top-2.5 right-2.5 h-3.5 w-3.5 border-t border-r border-accent/42"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute bottom-2.5 left-2.5 h-3.5 w-3.5 border-b border-l border-accent/42"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute bottom-2.5 right-2.5 h-3.5 w-3.5 border-b border-r border-accent/42"
          aria-hidden="true"
        />

        {/* Sutil ornamento superior */}
        <div className="flex shrink-0 items-center justify-center pt-1">
          <span className="h-px w-8 bg-accent/34" aria-hidden="true" />
        </div>

        {/* Cita manuscrita centrada con tamaño adaptable para evitar cortes o desbordes */}
        <div
          key={quotation.id}
          className="flex min-h-0 flex-1 flex-col items-center justify-center px-2 py-3 text-center animate-quote-fade"
        >
          <blockquote
            className={`font-handwritten break-words text-ink-soft [text-wrap:balance] ${quoteTypography}`}
          >
            {quotation.text}
          </blockquote>
          {quotation.attribution && (
            <cite className="mt-3.5 block max-w-full break-words font-editorial text-[13.5px] italic tracking-[0.04em] text-ink-muted sm:text-[14px]">
              — {quotation.attribution}
            </cite>
          )}
        </div>

        {/* Controles inferiores discretos e integrados */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-ink/10 pt-1.5">
          <button
            type="button"
            onClick={onAddPhotoClick}
            aria-label={`Añadir fotografía a ${albumDisplayTitle}`}
            className="press-feedback inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap shrink-0 pr-2 font-editorial text-[14px] tracking-[0.04em] text-accent hover:text-ink focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Plus className="h-3.5 w-3.5 stroke-[1.6]" aria-hidden="true" />
            <span>{isPrimaryEmptySlot ? 'Añadir fotografía' : 'Añadir foto'}</span>
          </button>

          <button
            type="button"
            onClick={onShuffleQuote}
            aria-label={`Mostrar otra reflexión en ${albumDisplayTitle}`}
            className="press-feedback inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-ink-subtle hover:text-ink focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            title="Mostrar otra reflexión"
          >
            <RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Ritmo de pie alineado con PhotoFrame */}
      <div className="mt-3.5 px-0.5">
        <p className="font-editorial text-[15px] italic text-ink-muted">
          {isPrimaryEmptySlot ? 'Marco vacío del álbum' : 'Guardado en reflexión'}
        </p>
      </div>
    </article>
  );
}
