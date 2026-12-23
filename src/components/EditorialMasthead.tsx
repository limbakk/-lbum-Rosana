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
    <header className="relative mx-auto w-full max-w-[1200px] px-5 pt-4 pb-3 sm:px-8 sm:pt-5 sm:pb-4">
      {/* Icono discreto (solo icono, sin texto) para abrir Favoritos */}
      <button
        type="button"
        onClick={onToggleFavorites}
        aria-label={isFavoritesOpen ? 'Volver al álbum completo' : 'Ver fotografías favoritas'}
        aria-pressed={isFavoritesOpen}
        data-testid="favorites-view-trigger"
        title={isFavoritesOpen ? 'Volver al álbum' : 'Favoritos'}
        className="press-feedback absolute top-1/2 left-3 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center text-accent transition-transform duration-150 hover:scale-105 hover:text-accent-bright focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent sm:left-6"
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
        className="press-feedback absolute top-1/2 right-3 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center text-ink-subtle transition-colors hover:text-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent sm:right-6"
      >
        <Settings className="h-[18px] w-[18px] stroke-[1.45]" aria-hidden="true" />
      </button>

      <div className="flex flex-col items-center text-center">
        <button
          type="button"
          onClick={onReturnToIntro}
          data-testid="masthead-intro-trigger"
          aria-label="Mostrar retrato y dedicatoria de Rosana Díaz López"
          className="press-feedback group flex max-w-full cursor-pointer items-center justify-center px-10 py-1 text-center focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-accent sm:px-14"
        >
          <h1 className="font-handwritten whitespace-nowrap text-[clamp(1.45rem,6.2vw,2.8rem)] leading-[1.2] text-ink transition-colors duration-200 group-hover:text-accent-bright">
            Rosana Díaz López
          </h1>
        </button>
        <div
          className="mt-2.5 h-px w-full bg-gradient-to-r from-transparent via-accent/28 to-transparent sm:mt-3.5"
          aria-hidden="true"
        />
      </div>
    </header>
  );
}
