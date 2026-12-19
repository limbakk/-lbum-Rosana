import { Heart, Lock, LockOpen } from 'lucide-react';

interface EditorialMastheadProps {
  chapterCount: number;
  photoCount: number;
  hasPin?: boolean;
  isFavoritesOpen?: boolean;
  onToggleFavorites: () => void;
  onReturnToIntro: () => void;
  onOpenPrivacy: () => void;
}

export function EditorialMasthead({
  chapterCount,
  photoCount,
  hasPin = false,
  isFavoritesOpen = false,
  onToggleFavorites,
  onReturnToIntro,
  onOpenPrivacy,
}: EditorialMastheadProps) {
  return (
    <header className="relative mx-auto w-full max-w-[1200px] px-5 pt-8 pb-5 sm:px-8 sm:pt-9 sm:pb-6">
      {/* Icono dorado discreto (solo icono, sin texto) para abrir Favoritos */}
      <button
        type="button"
        onClick={onToggleFavorites}
        aria-label={isFavoritesOpen ? 'Volver al álbum completo' : 'Ver fotografías favoritas'}
        aria-pressed={isFavoritesOpen}
        data-testid="favorites-view-trigger"
        title={isFavoritesOpen ? 'Volver al álbum' : 'Favoritos'}
        className="press-feedback absolute top-4 left-4 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#c2a266] transition-transform duration-150 hover:scale-105 hover:text-[#e5d2ab] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266] sm:top-6 sm:left-6"
      >
        <Heart
          className={`h-4.5 w-4.5 stroke-[1.5] transition-colors duration-200 ${
            isFavoritesOpen ? 'fill-[#c2a266] text-[#c2a266]' : 'text-[#c2a266]/85'
          }`}
          aria-hidden="true"
        />
      </button>

      {/* Control discreto en esquina para acceso privado, PIN, NFC y copias */}
      <button
        type="button"
        onClick={onOpenPrivacy}
        aria-label="Abrir acceso privado y configuración NFC"
        data-testid="privacy-access-trigger"
        title="Acceso privado y NFC"
        className="press-feedback absolute top-4 right-4 inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#8a806e] transition-colors hover:text-[#c2a266] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266] sm:top-6 sm:right-6"
      >
        {hasPin ? (
          <Lock className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
        ) : (
          <LockOpen className="h-4 w-4 stroke-[1.4]" aria-hidden="true" />
        )}
      </button>

      <div className="flex flex-col items-center text-center">
        <span className="mb-4 h-px w-10 bg-[#c2a266]/45" aria-hidden="true" />
        <h1 className="font-editorial text-[clamp(2.1rem,5.5vw,3.35rem)] font-medium leading-[1.08] tracking-[0.02em] text-[#f2ebdc] [text-wrap:balance]">
          <button
            type="button"
            onClick={onReturnToIntro}
            aria-label="Volver a la pantalla de bienvenida"
            className="press-feedback cursor-pointer transition-colors duration-200 hover:text-[#e5d2ab] focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#c2a266]"
          >
            Rosana Díaz López
          </button>
        </h1>
        <p className="font-handwritten mt-2.5 text-[21px] sm:text-[23px] leading-[1.4] text-[#c9bfa9]">
          Un cuaderno privado de luz serena
        </p>
        <p className="mt-4 font-editorial text-[14px] tracking-[0.06em] text-[#a19784] tabular-lining">
          <span>
            {chapterCount} {chapterCount === 1 ? 'capítulo' : 'capítulos'}
          </span>
          <span className="mx-2.5 text-[#c2a266]/60" aria-hidden="true">
            ·
          </span>
          <span>
            {photoCount} {photoCount === 1 ? 'fotografía' : 'fotografías'}
          </span>
        </p>
        <div
          className="mt-6 h-px w-full bg-gradient-to-r from-transparent via-[#c2a266]/24 to-transparent sm:mt-8"
          aria-hidden="true"
        />
      </div>
    </header>
  );
}
