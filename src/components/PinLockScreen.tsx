import { useState } from 'react';
import { Lock } from 'lucide-react';
import { formatRemainingWaitSpanish } from '../security/pinCrypto';
import type { PinActionResult } from '../hooks/usePrivacyLock';

interface PinLockScreenProps {
  lockoutSeconds: number;
  viaNfc?: boolean;
  onUnlock: (pin: string) => Promise<PinActionResult>;
}

export function PinLockScreen({
  lockoutSeconds,
  viaNfc = false,
  onUnlock,
}: PinLockScreenProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const isWaiting = lockoutSeconds > 0;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isWaiting || isVerifying || !pin.trim()) {
      return;
    }
    setIsVerifying(true);
    setError(null);
    const result = await onUnlock(pin.trim());
    setIsVerifying(false);
    if (!result.ok) {
      setError(result.error ?? 'No se pudo verificar el PIN.');
      setPin('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex min-h-svh flex-col items-center justify-between bg-[#060605] archival-grain px-6 py-10 text-[#f2ebdc] animate-intro-enter"
      role="dialog"
      aria-modal="true"
      aria-label="Desbloqueo privado del álbum"
      data-testid="pin-lock-screen"
    >
      <div className="flex flex-col items-center gap-2.5">
        <span className="h-px w-12 bg-[#c2a266]/45" aria-hidden="true" />
        <p className="font-editorial text-[12.5px] tracking-[0.22em] text-[#a19784]">
          {viaNfc ? 'Acceso directo NFC' : 'Álbum protegido'}
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex w-full max-w-[340px] flex-col items-center text-center"
        noValidate
      >
        <div className="mb-6 inline-flex h-14 w-14 items-center justify-center border border-[#c2a266]/35 bg-[#0c0b09]">
          <Lock className="h-5 w-5 stroke-[1.4] text-[#c2a266]" aria-hidden="true" />
        </div>

        <h1 className="font-editorial text-[clamp(1.85rem,5vw,2.35rem)] font-medium leading-tight tracking-[0.02em] text-[#f2ebdc]">
          Rosana Díaz López
        </h1>
        <p className="mt-2 font-editorial text-[15.5px] leading-relaxed text-[#a99f8c]">
          Introduce tu PIN personal para abrir el álbum en este dispositivo.
        </p>

        <label htmlFor="unlock-pin-input" className="sr-only">
          PIN de acceso personal
        </label>
        <input
          id="unlock-pin-input"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          autoFocus
          maxLength={8}
          disabled={isWaiting || isVerifying}
          value={pin}
          onChange={(e) => {
            const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 8);
            setPin(digitsOnly);
            if (error) setError(null);
          }}
          placeholder="••••"
          aria-label="PIN de acceso personal"
          data-testid="pin-unlock-input"
          className="mt-8 w-full max-w-[220px] border-b border-[#c2a266]/45 bg-transparent pb-2.5 text-center font-editorial text-[28px] tracking-[0.45em] text-[#f2ebdc] placeholder:text-[#5c5446] focus:border-[#c2a266] focus:outline-none disabled:opacity-45"
        />

        <div className="mt-4 min-h-[42px] px-2">
          {isWaiting ? (
            <p
              role="alert"
              data-testid="pin-lockout-message"
              className="font-editorial text-[14.5px] leading-snug text-[#d6a37c]"
            >
              Demasiados intentos. Espera {formatRemainingWaitSpanish(lockoutSeconds)}.
            </p>
          ) : error ? (
            <p
              role="alert"
              data-testid="pin-error-message"
              className="font-editorial text-[14.5px] leading-snug text-[#d68c7c]"
            >
              {error}
            </p>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={isWaiting || isVerifying || pin.length < 4}
          data-testid="pin-unlock-submit"
          className="press-feedback mt-3 min-h-[46px] w-full max-w-[220px] border border-[#c2a266]/55 bg-[#14120e] px-5 font-editorial text-[15.5px] tracking-[0.06em] text-[#f2ebdc] hover:border-[#c2a266] hover:text-[#c2a266] disabled:cursor-default disabled:opacity-35 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
        >
          {isVerifying ? 'Verificando…' : 'Abrir álbum'}
        </button>
      </form>

      <p className="max-w-[320px] text-center font-editorial text-[12.5px] italic leading-relaxed text-[#7f7665]">
        Bloqueo local en este dispositivo. No sustituye la autenticación de un servidor remoto.
      </p>
    </div>
  );
}
