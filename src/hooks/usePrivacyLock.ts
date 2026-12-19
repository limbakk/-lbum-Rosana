import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_AUTO_LOCK_MINUTES,
  PIN_PREFERENCE_KEY,
  computeLockoutDurationMs,
  createPinConfig,
  formatRemainingWaitSpanish,
  getLockoutRemainingSeconds,
  isValidPinFormat,
  isWebCryptoSupported,
  verifyPinAgainstConfig,
  type StoredPinConfig,
} from '../security/pinCrypto';
import { albumRepository } from '../storage/albumRepository';

export interface PinActionResult {
  ok: boolean;
  error?: string;
}

export function usePrivacyLock() {
  const [pinConfig, setPinConfig] = useState<StoredPinConfig | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  // El estado de desbloqueo vive SOLO en memoria: cerrar o recargar siempre vuelve a bloquear.
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const inactivityTimerRef = useRef<number | null>(null);
  const hiddenAtRef = useRef<number | null>(null);

  const hasPin = pinConfig !== null;
  const isLocked = isLoaded && hasPin && !isUnlocked;

  const refreshLockoutTick = useCallback((config: StoredPinConfig | null) => {
    if (!config) {
      setLockoutSeconds(0);
      return;
    }
    setLockoutSeconds(getLockoutRemainingSeconds(config.lockoutUntil));
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const saved = await albumRepository.getPreference<StoredPinConfig>(
        PIN_PREFERENCE_KEY,
      );
      if (!active) {
        return;
      }
      if (saved && saved.algorithm === 'PBKDF2-SHA256' && saved.hashBase64) {
        setPinConfig(saved);
        setIsUnlocked(false);
        refreshLockoutTick(saved);
      } else {
        setPinConfig(null);
        setIsUnlocked(true);
      }
      setIsLoaded(true);
    };
    void load();
    return () => {
      active = false;
    };
  }, [refreshLockoutTick]);

  // Contador en vivo para periodos de espera tras intentos incorrectos.
  useEffect(() => {
    if (!pinConfig || lockoutSeconds <= 0) {
      return;
    }
    const interval = window.setInterval(() => {
      const remaining = getLockoutRemainingSeconds(pinConfig.lockoutUntil);
      setLockoutSeconds(remaining);
      if (remaining <= 0) {
        window.clearInterval(interval);
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [pinConfig, lockoutSeconds]);

  const lockNow = useCallback(() => {
    if (!pinConfig) {
      return;
    }
    setIsUnlocked(false);
    if (inactivityTimerRef.current !== null) {
      window.clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
  }, [pinConfig]);

  // Bloqueo automático por inactividad y al ocultar/reabrir la pestaña.
  useEffect(() => {
    if (!pinConfig || !isUnlocked) {
      if (inactivityTimerRef.current !== null) {
        window.clearTimeout(inactivityTimerRef.current);
        inactivityTimerRef.current = null;
      }
      return;
    }

    const timeoutMs = Math.max(1, pinConfig.autoLockMinutes || DEFAULT_AUTO_LOCK_MINUTES) * 60_000;

    const resetTimer = () => {
      if (inactivityTimerRef.current !== null) {
        window.clearTimeout(inactivityTimerRef.current);
      }
      inactivityTimerRef.current = window.setTimeout(() => {
        setIsUnlocked(false);
      }, timeoutMs);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        if (pinConfig.lockOnHidden !== false) {
          setIsUnlocked(false);
        }
      } else if (document.visibilityState === 'visible') {
        if (hiddenAtRef.current !== null && Date.now() - hiddenAtRef.current >= timeoutMs) {
          setIsUnlocked(false);
        }
        hiddenAtRef.current = null;
        resetTimer();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibility);
    resetTimer();

    return () => {
      if (inactivityTimerRef.current !== null) {
        window.clearTimeout(inactivityTimerRef.current);
        inactivityTimerRef.current = null;
      }
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [pinConfig, isUnlocked]);

  const persistConfig = useCallback(async (next: StoredPinConfig) => {
    await albumRepository.setPreference(PIN_PREFERENCE_KEY, next);
    setPinConfig(next);
    refreshLockoutTick(next);
  }, [refreshLockoutTick]);

  const setupPin = useCallback(
    async (
      pin: string,
      confirmPin: string,
      autoLockMinutes: number = DEFAULT_AUTO_LOCK_MINUTES,
    ): Promise<PinActionResult> => {
      if (!isWebCryptoSupported()) {
        return {
          ok: false,
          error: 'Tu navegador no permite crear un PIN cifrado localmente.',
        };
      }
      if (!isValidPinFormat(pin)) {
        return {
          ok: false,
          error: 'El PIN debe contener entre 4 y 8 dígitos numéricos.',
        };
      }
      if (pin !== confirmPin) {
        return {
          ok: false,
          error: 'Los dos PIN introducidos no coinciden.',
        };
      }
      const next = await createPinConfig(pin, autoLockMinutes);
      await persistConfig(next);
      setIsUnlocked(true);
      return { ok: true };
    },
    [persistConfig],
  );

  const verifyPin = useCallback(
    async (pin: string): Promise<PinActionResult> => {
      if (!pinConfig) {
        return { ok: true };
      }
      const remaining = getLockoutRemainingSeconds(pinConfig.lockoutUntil);
      if (remaining > 0) {
        setLockoutSeconds(remaining);
        return {
          ok: false,
          error: `Demasiados intentos. Espera ${formatRemainingWaitSpanish(remaining)}.`,
        };
      }
      if (!isValidPinFormat(pin)) {
        return {
          ok: false,
          error: 'Introduce un PIN numérico de 4 a 8 dígitos.',
        };
      }

      const valid = await verifyPinAgainstConfig(pin, pinConfig);
      if (valid) {
        const cleared: StoredPinConfig = {
          ...pinConfig,
          failedAttempts: 0,
          lockoutUntil: 0,
          updatedAt: Date.now(),
        };
        await persistConfig(cleared);
        setIsUnlocked(true);
        return { ok: true };
      }

      const nextAttempts = (pinConfig.failedAttempts || 0) + 1;
      const waitMs = computeLockoutDurationMs(nextAttempts);
      const lockoutUntil = waitMs > 0 ? Date.now() + waitMs : 0;
      const updated: StoredPinConfig = {
        ...pinConfig,
        failedAttempts: nextAttempts,
        lockoutUntil,
        updatedAt: Date.now(),
      };
      await persistConfig(updated);

      if (waitMs > 0) {
        const waitText = formatRemainingWaitSpanish(waitMs / 1000);
        return {
          ok: false,
          error: `PIN incorrecto. Espera ${waitText} antes de volver a intentarlo.`,
        };
      }
      const leftBeforeWait = Math.max(0, 3 - nextAttempts);
      return {
        ok: false,
        error:
          leftBeforeWait > 0
            ? `PIN incorrecto. ${leftBeforeWait === 1 ? 'Queda 1 intento' : `Quedan ${leftBeforeWait} intentos`} antes de activar la espera.`
            : 'PIN incorrecto. El siguiente fallo activará un tiempo de espera.',
      };
    },
    [pinConfig, persistConfig],
  );

  const changePin = useCallback(
    async (
      currentPin: string,
      newPin: string,
      confirmNewPin: string,
    ): Promise<PinActionResult> => {
      if (!pinConfig) {
        return setupPin(newPin, confirmNewPin);
      }
      const check = await verifyPin(currentPin);
      if (!check.ok) {
        return check;
      }
      if (!isValidPinFormat(newPin)) {
        return {
          ok: false,
          error: 'El nuevo PIN debe contener entre 4 y 8 dígitos numéricos.',
        };
      }
      if (newPin !== confirmNewPin) {
        return {
          ok: false,
          error: 'El nuevo PIN y su confirmación no coinciden.',
        };
      }
      const next = await createPinConfig(newPin, pinConfig.autoLockMinutes);
      next.lockOnHidden = pinConfig.lockOnHidden;
      await persistConfig(next);
      setIsUnlocked(true);
      return { ok: true };
    },
    [pinConfig, setupPin, verifyPin, persistConfig],
  );

  const disablePin = useCallback(
    async (currentPin: string): Promise<PinActionResult> => {
      if (!pinConfig) {
        return { ok: true };
      }
      const check = await verifyPin(currentPin);
      if (!check.ok) {
        return check;
      }
      await albumRepository.deletePreference(PIN_PREFERENCE_KEY);
      setPinConfig(null);
      setLockoutSeconds(0);
      setIsUnlocked(true);
      return { ok: true };
    },
    [pinConfig, verifyPin],
  );

  const updateLockPreferences = useCallback(
    async (patch: { autoLockMinutes?: number; lockOnHidden?: boolean }) => {
      if (!pinConfig) {
        return;
      }
      const next: StoredPinConfig = {
        ...pinConfig,
        ...(typeof patch.autoLockMinutes === 'number'
          ? { autoLockMinutes: patch.autoLockMinutes }
          : {}),
        ...(typeof patch.lockOnHidden === 'boolean'
          ? { lockOnHidden: patch.lockOnHidden }
          : {}),
        updatedAt: Date.now(),
      };
      await persistConfig(next);
    },
    [pinConfig, persistConfig],
  );

  return {
    isLoaded,
    hasPin,
    isLocked,
    isUnlocked,
    pinConfig,
    lockoutSeconds,
    setupPin,
    verifyPin,
    changePin,
    disablePin,
    lockNow,
    updateLockPreferences,
  };
}
