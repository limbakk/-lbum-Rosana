import { useEffect, useRef, useState } from 'react';
import { INTRO_PORTRAIT_SRC } from '../data/seedAlbums';

interface IntroScreenProps {
  onComplete: () => void;
}

const INTRO_HOLD_MS = 4600;
const INTRO_EXIT_MS = 950;
const MANUAL_EXIT_MS = 680;

export function IntroScreen({ onComplete }: IntroScreenProps) {
  const [isExiting, setIsExiting] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const manualExitRef = useRef<number | null>(null);
  const hasExitedRef = useRef(false);

  useEffect(() => {
    const exitTimer = window.setTimeout(() => {
      if (!hasExitedRef.current) {
        hasExitedRef.current = true;
        setIsExiting(true);
      }
    }, INTRO_HOLD_MS);

    const completeTimer = window.setTimeout(() => {
      onComplete();
    }, INTRO_HOLD_MS + INTRO_EXIT_MS);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(completeTimer);
      if (manualExitRef.current !== null) {
        window.clearTimeout(manualExitRef.current);
      }
    };
  }, [onComplete]);

  const handleEnterNow = () => {
    if (isExiting || hasExitedRef.current) {
      return;
    }
    hasExitedRef.current = true;
    setIsExiting(true);
    manualExitRef.current = window.setTimeout(onComplete, MANUAL_EXIT_MS);
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex min-h-svh flex-col items-center justify-between overflow-y-auto bg-[#060605] archival-grain px-6 py-6 sm:py-7 animate-intro-enter ${
        isExiting ? 'intro-exit' : ''
      }`}
      data-testid="intro-screen"
      role="region"
      aria-label="Introducción al álbum"
    >
      {/* Cabecera editorial superior */}
      <div className="flex w-full max-w-md shrink-0 flex-col items-center gap-2 animate-gentle-rise">
        <span className="h-px w-14 bg-[#c2a266]/45" aria-hidden="true" />
        <p className="font-editorial text-[12.5px] tracking-[0.22em] text-[#b2a690]">
          Álbum fotográfico privado
        </p>
      </div>

      {/* Centro: gran marco para retrato personal y dedicatoria manuscrita */}
      <div className="my-2 flex w-full max-w-lg flex-col items-center gap-4 sm:my-3 sm:gap-5">
        <div
          className="relative w-full max-w-[264px] sm:max-w-[296px] md:max-w-[308px] animate-portrait-emerge"
          data-testid="intro-portrait-frame"
        >
          {/* Doble marco editorial en oro envejecido con sutiles esquinas */}
          <div className="relative border border-[#c2a266]/36 bg-[#0b0a08] p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.68)] sm:p-3">
            <span
              className="pointer-events-none absolute -top-1.5 -left-1.5 h-3.5 w-3.5 border-t border-l border-[#c2a266]/60"
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute -top-1.5 -right-1.5 h-3.5 w-3.5 border-t border-r border-[#c2a266]/60"
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute -bottom-1.5 -left-1.5 h-3.5 w-3.5 border-b border-l border-[#c2a266]/60"
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 border-b border-r border-[#c2a266]/60"
              aria-hidden="true"
            />

            <div className="relative aspect-[3/4] max-h-[42svh] w-full overflow-hidden border border-[#f2ebdc]/10 bg-[#12100d] sm:max-h-[44svh]">
              {!imgFailed ? (
                <img
                  src={INTRO_PORTRAIT_SRC}
                  alt="Espacio para retrato personal de Rosana Díaz López"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover object-center opacity-95 brightness-[0.95] contrast-[1.04]"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <span className="h-px w-8 bg-[#c2a266]/35" aria-hidden="true" />
                  <span className="font-editorial text-lg italic text-[#d9d0be]">
                    Espacio para retrato
                  </span>
                  <span className="h-px w-8 bg-[#c2a266]/35" aria-hidden="true" />
                </div>
              )}
              <div
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060605]/42 via-transparent to-[#060605]/12"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>

        {/* Título editorial y área reservada para la dedicatoria manuscrita */}
        <div
          className="flex w-full flex-col items-center gap-2 text-center animate-gentle-rise"
          style={{ animationDelay: '220ms' }}
        >
          <h1 className="font-editorial text-[clamp(2rem,5.8vw,2.75rem)] font-medium leading-[1.08] tracking-[0.02em] text-[#f2ebdc] [text-wrap:balance]">
            Rosana Díaz López
          </h1>

          <div
            className="relative flex w-full max-w-[330px] flex-col items-center px-3 py-2 sm:max-w-[440px] sm:px-5"
            data-testid="intro-dedication"
            aria-label="Dedicatoria personal"
          >
            <span
              className="mb-2.5 h-px w-16 bg-gradient-to-r from-transparent via-[#c2a266]/55 to-transparent"
              aria-hidden="true"
            />
            <p className="font-handwritten text-[clamp(1.2rem,4.2vw,1.45rem)] leading-[1.58] text-[#ebe2d0] [text-wrap:balance]">
              Para Rosana — que cada hora tranquila encuentre aquí su luz, y cada recuerdo conserve su ternura.
            </p>
            <span
              className="mt-2.5 h-px w-16 bg-gradient-to-r from-transparent via-[#c2a266]/45 to-transparent"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      {/* Línea sutil de carga simulada y acceso inmediato al álbum */}
      <div
        className="flex w-full max-w-[232px] shrink-0 flex-col items-center gap-2.5 animate-gentle-rise"
        style={{ animationDelay: '360ms' }}
      >
        <div
          className="h-px w-full overflow-hidden bg-[#f2ebdc]/14"
          role="progressbar"
          aria-label="Abriendo álbum fotográfico"
        >
          <div className="h-full w-full bg-[#c2a266]/90 animate-hairline-draw" />
        </div>
        <button
          type="button"
          onClick={handleEnterNow}
          className="press-feedback min-h-[44px] whitespace-nowrap shrink-0 px-4 py-2 font-editorial text-[15px] tracking-[0.08em] text-[#c2a266] hover:text-[#f2ebdc] focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#c2a266]"
        >
          Entrar al álbum
        </button>
      </div>
    </div>
  );
}
