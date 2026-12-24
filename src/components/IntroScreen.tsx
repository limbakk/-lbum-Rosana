import { useEffect, useRef, useState } from 'react';

interface IntroScreenProps {
  portraitSrc: string;
  isClosing: boolean;
  onRequestClose: () => void;
  onCloseComplete: () => void;
}

const INTRO_EXIT_SAFETY_MS = 420;

export function IntroScreen({
  portraitSrc,
  isClosing,
  onRequestClose,
  onCloseComplete,
}: IntroScreenProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const completedRef = useRef(false);

  const imgFailed = failedSrc === portraitSrc || !portraitSrc;

  useEffect(() => {
    if (!isClosing) {
      completedRef.current = false;
    }
  }, [isClosing]);

  // Bloquea el scroll del álbum solo mientras la portada está abierta.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onRequestClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onRequestClose]);

  // Respaldo de seguridad para desmontar la portada únicamente tras la salida iniciada por el usuario.
  useEffect(() => {
    if (!isClosing) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onCloseComplete();
      }
    }, INTRO_EXIT_SAFETY_MS);

    return () => window.clearTimeout(timer);
  }, [isClosing, onCloseComplete]);

  const handleAnimationEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !isClosing) {
      return;
    }
    if (!completedRef.current) {
      completedRef.current = true;
      onCloseComplete();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Retrato y dedicatoria de Rosana Díaz López"
      data-testid="intro-screen"
      data-state={isClosing ? 'closing' : 'open'}
      onClick={isClosing ? undefined : onRequestClose}
      onAnimationEnd={handleAnimationEnd}
      className={`fixed inset-0 z-50 flex min-h-svh w-full flex-col items-center justify-center overflow-y-auto bg-canvas archival-grain px-5 py-5 text-ink select-none ${
        isClosing
          ? 'pointer-events-none animate-intro-exit'
          : 'cursor-pointer animate-intro-enter'
      }`}
    >
      {/* Cabecera editorial superior */}
      <div className="mb-3.5 flex w-full max-w-md shrink-0 flex-col items-center gap-2 text-center animate-gentle-rise">
        <span className="h-px w-14 bg-accent/45" aria-hidden="true" />
        <p className="font-editorial text-[17px] sm:text-[18.5px] tracking-[0.06em] text-ink-muted [text-wrap:balance]">
          Para Rosana, mi hermana más cercana.
        </p>
      </div>

      {/* Centro: marco ampliado para retrato personal editable y dedicatoria literaria */}
      <div className="flex w-full max-w-lg flex-col items-center gap-4">
        <div
          className="relative w-full max-w-[292px] sm:max-w-[330px] md:max-w-[356px] animate-portrait-emerge"
          data-testid="intro-portrait-frame"
        >
          {/* Doble marco editorial con sutiles esquinas */}
          <div className="relative border border-accent/40 bg-surface-soft p-2.5 shadow-[0_24px_64px_var(--theme-shadow)] sm:p-3">
            <span
              className="pointer-events-none absolute -top-1.5 -left-1.5 h-3.5 w-3.5 border-t border-l border-accent/65"
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute -top-1.5 -right-1.5 h-3.5 w-3.5 border-t border-r border-accent/65"
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute -bottom-1.5 -left-1.5 h-3.5 w-3.5 border-b border-l border-accent/65"
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 border-b border-r border-accent/65"
              aria-hidden="true"
            />

            <div className="relative aspect-[4/5] max-h-[48svh] w-full overflow-hidden border border-ink/12 bg-surface-well sm:max-h-[54svh]">
              {!imgFailed ? (
                <img
                  key={portraitSrc}
                  src={portraitSrc}
                  alt="Retrato de bienvenida de Rosana Díaz López"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => setFailedSrc(portraitSrc)}
                  className="h-full w-full object-contain object-center opacity-95 brightness-[0.95] contrast-[1.04]"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <span className="h-px w-8 bg-accent/35" aria-hidden="true" />
                  <span className="font-editorial text-lg italic text-ink-body">
                    Espacio para retrato
                  </span>
                  <span className="h-px w-8 bg-accent/35" aria-hidden="true" />
                </div>
              )}
              <div
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas/38 via-transparent to-canvas/10"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>

        {/* Dedicatoria central y frase final manuscrita */}
        <div
          className="flex w-full flex-col items-center text-center animate-gentle-rise"
          style={{ animationDelay: '90ms' }}
        >
          <div
            className="relative flex w-full max-w-[344px] flex-col items-center px-2 py-1 sm:max-w-[460px] sm:px-5"
            data-testid="intro-dedication"
            aria-label="Dedicatoria personal"
          >
            <span
              className="mb-2 h-px w-16 bg-gradient-to-r from-transparent via-accent/55 to-transparent"
              aria-hidden="true"
            />
            <p className="font-handwritten text-[clamp(1.6rem,5.4vw,2rem)] leading-[1.38] text-ink-soft [text-wrap:balance]">
              Para los que estuvieron, para los que están y para los que estarán.
            </p>
            <span
              className="my-2 h-px w-12 bg-gradient-to-r from-transparent via-accent/40 to-transparent"
              aria-hidden="true"
            />
            <p
              data-testid="intro-bottom-dedication"
              className="font-handwritten text-[clamp(1.45rem,4.9vw,1.8rem)] leading-[1.32] text-accent-bright [text-wrap:balance]"
            >
              ¡Te quiero Rosanita de mi corazón!
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
