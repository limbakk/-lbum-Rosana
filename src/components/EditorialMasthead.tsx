import { Heart, Settings } from 'lucide-react';

interface EditorialMastheadProps {
  isFavoritesOpen?: boolean;
  onToggleFavorites: () => void;
  onReturnToIntro: () => void;
  onOpenPrivacy: () => void;
}

export function EditorialMasthead({
  isFavoritesOpen = false,
  onToggleFavorites,
  onReturnToIntro,
  onOpenPrivacy,
}: EditorialMastheadProps) {
  return (
    <header className="relative mx-auto w-full max-w-[1200px] px-5 pt-8 pb-5 sm:px-8 sm:pt-9 sm:pb-6">
      {/* Icono discreto (solo icono, sin texto) para abrir Favoritos */}
      <button
        type="button"
        onClick={onToggleFavorites}
        aria-label={isFavoritesOpen ? 'Volver al álbum completo' : 'Ver fotografías favoritas'}
        aria-pressed={isFavoritesOpen}
        data-testid="favorites-view-trigger"
        title={isFavoritesOpen ? 'Volver al álbum' : 'Favoritos'}
        className="press-feedback absolute top-4 left-4 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-accent transition-transform duration-150 hover:scale-105 hover:text-accent-bright focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent sm:top-6 sm:left-6"
      >
        <Heart
          className={`h-4.5 w-4.5 stroke-[1.5] transition-colors duration-200 ${
            isFavoritesOpen ? 'fill-accent text-accent' : 'text-accent/85'
          }`}
          aria-hidden="true"
        />
      </button>

      {/* Control discreto en esquina para abrir Ajustes, acceso privado, NFC y copias */}
      <button
        type="button"
        onClick={onOpenPrivacy}
        aria-label="Abrir ajustes, acceso privado y copias"
        data-testid="privacy-access-trigger"
        title="Ajustes y privacidad"
        className="press-feedback absolute top-4 right-4 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-ink-subtle transition-colors hover:text-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent sm:top-6 sm:right-6"
      >
        <Settings className="h-[18px] w-[18px] stroke-[1.45]" aria-hidden="true" />
      </button>

      <div className="flex flex-col items-center text-center">
        <span className="mb-4 h-px w-10 bg-accent/45" aria-hidden="true" />
        <button
          type="button"
          onClick={onReturnToIntro}
          data-testid="masthead-intro-trigger"
          aria-label="Mostrar retrato y dedicatoria de Rosana Díaz López"
          className="press-feedback group flex cursor-pointer flex-col items-center text-center focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-accent"
        >
          <h1 className="font-editorial text-[clamp(2.1rem,5.5vw,3.35rem)] font-medium leading-[1.08] tracking-[0.02em] text-ink transition-colors duration-200 group-hover:text-accent-bright [text-wrap:balance]">
            Rosana Díaz López
          </h1>
          <p className="font-handwritten mt-2.5 text-[21.5px] sm:text-[23.5px] leading-[1.4] text-ink-body transition-colors duration-200 group-hover:text-ink">
            Un cuaderno privado de luz serena
          </p>
        </button>
        <div
          className="mt-6 h-px w-full bg-gradient-to-r from-transparent via-accent/28 to-transparent sm:mt-8"
          aria-hidden="true"
        />
      </div>
    </header>
  );
}
