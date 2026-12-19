import { useEffect, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Download,
  Lock,
  Nfc,
  ShieldAlert,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { PinActionResult } from '../hooks/usePrivacyLock';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type {
  BackupInnerPayload,
  BackupScope,
  RestoreMode,
} from '../security/backupCrypto';
import {
  AUTO_LOCK_OPTIONS,
  DEFAULT_AUTO_LOCK_MINUTES,
  type StoredPinConfig,
} from '../security/pinCrypto';
import type { AlbumSection } from '../types/album';
import { buildPermanentNfcUrl } from '../utils/nfcRouting';
import { BackupShareTab } from './BackupShareTab';

interface PrivacyAccessSheetProps {
  isOpen: boolean;
  initialTab?: AccessTab;
  initialChapterId?: string | null;
  onClose: () => void;
  hasPin: boolean;
  pinConfig: StoredPinConfig | null;
  albums: AlbumSection[];
  onExportBackup: (
    scope: BackupScope,
    password: string,
    selectedPhotoIds?: Set<string>,
    options?: { chapterId?: string; includeLocations?: boolean },
  ) => Promise<{ blob: Blob; filename: string; photoCount: number }>;
  onRestoreBackup: (
    payload: BackupInnerPayload,
    mode: RestoreMode,
  ) => Promise<{ photoCount: number }>;
  onSetupPin: (
    pin: string,
    confirmPin: string,
    autoLockMinutes: number,
  ) => Promise<PinActionResult>;
  onChangePin: (
    currentPin: string,
    newPin: string,
    confirmNewPin: string,
  ) => Promise<PinActionResult>;
  onDisablePin: (currentPin: string) => Promise<PinActionResult>;
  onLockNow: () => void;
  onUpdateLockPreferences: (patch: {
    autoLockMinutes?: number;
    lockOnHidden?: boolean;
  }) => Promise<void>;
  onNotify: (message: string) => void;
}

type AccessTab = 'pin' | 'nfc' | 'backups' | 'privacy';

export function PrivacyAccessSheet({
  isOpen,
  initialTab = 'pin',
  initialChapterId = null,
  onClose,
  hasPin,
  pinConfig,
  albums,
  onExportBackup,
  onRestoreBackup,
  onSetupPin,
  onChangePin,
  onDisablePin,
  onLockNow,
  onUpdateLockPreferences,
  onNotify,
}: PrivacyAccessSheetProps) {
  const [tab, setTab] = useState<AccessTab>(initialTab);
  const [pinA, setPinA] = useState('');
  const [pinB, setPinB] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [selectedMinutes, setSelectedMinutes] = useState(
    pinConfig?.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [pinSubMode, setPinSubMode] = useState<'main' | 'change' | 'disable'>('main');
  const [isBusy, setIsBusy] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const nfcUrl = buildPermanentNfcUrl();

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setFormError(null);
    setFormSuccess(null);
    setTab(initialTab);
    setPinA('');
    setPinB('');
    setCurrentPin('');
    setPinSubMode('main');
    setSelectedMinutes(pinConfig?.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, initialTab, onClose, pinConfig?.autoLockMinutes]);

  if (!isOpen) {
    return null;
  }

  const handleCopyNfcUrl = async () => {
    try {
      await navigator.clipboard.writeText(nfcUrl);
      setCopiedUrl(true);
      onNotify('Enlace NFC copiado al portapapeles.');
      window.setTimeout(() => setCopiedUrl(false), 2400);
    } catch {
      onNotify('No se pudo copiar automáticamente. Selecciona el enlace manualmente.');
    }
  };

  const handleCreatePin = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setFormError(null);
    setFormSuccess(null);
    const res = await onSetupPin(pinA, pinB, selectedMinutes);
    setIsBusy(false);
    if (!res.ok) {
      setFormError(res.error ?? 'No se pudo activar el PIN.');
      return;
    }
    setPinA('');
    setPinB('');
    setFormSuccess('PIN privado activado en este dispositivo.');
    onNotify('PIN privado activado correctamente.');
  };

  const handleChangePin = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setFormError(null);
    setFormSuccess(null);
    const res = await onChangePin(currentPin, pinA, pinB);
    setIsBusy(false);
    if (!res.ok) {
      setFormError(res.error ?? 'No se pudo cambiar el PIN.');
      return;
    }
    setCurrentPin('');
    setPinA('');
    setPinB('');
    setPinSubMode('main');
    setFormSuccess('PIN actualizado correctamente.');
    onNotify('PIN actualizado correctamente.');
  };

  const handleDisablePin = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    setFormError(null);
    setFormSuccess(null);
    const res = await onDisablePin(currentPin);
    setIsBusy(false);
    if (!res.ok) {
      setFormError(res.error ?? 'No se pudo desactivar el PIN.');
      return;
    }
    setCurrentPin('');
    setPinSubMode('main');
    setFormSuccess('Protección por PIN desactivada.');
    onNotify('Protección por PIN desactivada.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#040403]/78 backdrop-blur-[2px] sm:items-center sm:p-6 animate-viewer-backdrop"
      onClick={onClose}
      data-testid="privacy-access-sheet"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Acceso privado, NFC y privacidad"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88svh] w-full max-w-[460px] flex-col border-t border-[#c2a266]/28 bg-[#0e0d0b] px-5 pt-4 pb-6 text-[#f2ebdc] shadow-[0_-18px_48px_rgba(0,0,0,0.8)] sm:border sm:p-6 animate-sheet-in pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        {/* Cabecera */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#f2ebdc]/10 pb-3">
          <div>
            <p className="font-editorial text-[12.5px] tracking-[0.16em] text-[#c2a266]/90">
              Rosana Díaz López
            </p>
            <h2 className="mt-0.5 font-editorial text-[22px] font-medium leading-tight text-[#f2ebdc]">
              Acceso y privacidad
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de acceso y privacidad"
            className="press-feedback inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-[#a19784] hover:text-[#f2ebdc] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
          >
            <X className="h-4.5 w-4.5 stroke-[1.5]" aria-hidden="true" />
          </button>
        </div>

        {/* Pestañas editoriales sin pastillas, de una sola línea */}
        <div className="no-scrollbar flex shrink-0 gap-3.5 overflow-x-auto border-b border-[#f2ebdc]/10 pt-2 sm:gap-5">
          {(
            [
              { id: 'pin', label: 'PIN', icon: Lock },
              { id: 'nfc', label: 'NFC y QR', icon: Nfc },
              { id: 'backups', label: 'Copias', icon: Archive },
              { id: 'privacy', label: 'Límites', icon: ShieldAlert },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setFormError(null);
                  setFormSuccess(null);
                }}
                data-testid={`privacy-tab-${id}`}
                className={`press-feedback inline-flex min-h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 pb-1.5 font-editorial text-[14.5px] tracking-[0.025em] transition-colors sm:text-[15.5px] ${
                  active
                    ? 'border-[#c2a266] text-[#f2ebdc]'
                    : 'border-transparent text-[#9c927f] hover:text-[#e5dcc9]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 stroke-[1.5]" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Contenido con scroll */}
        <div className="no-scrollbar mt-4 flex-1 overflow-y-auto pr-0.5">
          {/* ── Pestaña Copias cifradas y compartir ── */}
          {tab === 'backups' && (
            <BackupShareTab
              key={initialChapterId ?? 'default'}
              albums={albums}
              initialChapterId={initialChapterId}
              onExportBackup={onExportBackup}
              onRestoreBackup={onRestoreBackup}
              onNotify={onNotify}
            />
          )}

          {/* ── Pestaña PIN ── */}
          {tab === 'pin' && (
            <div className="space-y-4">
              {!hasPin ? (
                <form onSubmit={handleCreatePin} className="space-y-4" noValidate>
                  <p className="font-editorial text-[15.5px] leading-relaxed text-[#cfc6b3]">
                    Crea un PIN numérico (4 a 8 dígitos) para proteger el acceso en
                    este dispositivo. Nunca se almacena en texto plano.
                  </p>

                  <div>
                    <label
                      htmlFor="create-pin"
                      className="block font-editorial text-[13.5px] tracking-[0.04em] text-[#a19784]"
                    >
                      Nuevo PIN
                    </label>
                    <input
                      id="create-pin"
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      maxLength={8}
                      value={pinA}
                      onChange={(e) => setPinA(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      placeholder="••••"
                      data-testid="pin-create-input"
                      className="mt-1 w-full border-b border-[#f2ebdc]/22 bg-transparent pb-2 font-editorial text-[22px] tracking-[0.35em] text-[#f2ebdc] placeholder:text-[#5c5446] focus:border-[#c2a266] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="confirm-pin"
                      className="block font-editorial text-[13.5px] tracking-[0.04em] text-[#a19784]"
                    >
                      Confirmar PIN
                    </label>
                    <input
                      id="confirm-pin"
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      maxLength={8}
                      value={pinB}
                      onChange={(e) => setPinB(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      placeholder="••••"
                      data-testid="pin-confirm-input"
                      className="mt-1 w-full border-b border-[#f2ebdc]/22 bg-transparent pb-2 font-editorial text-[22px] tracking-[0.35em] text-[#f2ebdc] placeholder:text-[#5c5446] focus:border-[#c2a266] focus:outline-none"
                    />
                  </div>

                  <div>
                    <span className="block font-editorial text-[13.5px] tracking-[0.04em] text-[#a19784]">
                      Bloqueo automático por inactividad
                    </span>
                    <div className="mt-2 grid grid-cols-4 gap-2">
                      {AUTO_LOCK_OPTIONS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setSelectedMinutes(mins)}
                          className={`press-feedback min-h-[40px] border font-editorial text-[14px] tabular-lining ${
                            selectedMinutes === mins
                              ? 'border-[#c2a266] bg-[#1a1712] text-[#f2ebdc]'
                              : 'border-[#f2ebdc]/14 text-[#a19784] hover:border-[#c2a266]/45'
                          }`}
                        >
                          {mins} min
                        </button>
                      ))}
                    </div>
                  </div>

                  {formError && (
                    <p role="alert" className="font-editorial text-[14.5px] text-[#d68c7c]">
                      {formError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isBusy}
                    data-testid="pin-save-btn"
                    className="press-feedback min-h-[46px] w-full border border-[#c2a266]/60 bg-[#17140f] font-editorial text-[16px] tracking-[0.04em] text-[#f2ebdc] hover:border-[#c2a266] hover:text-[#c2a266] disabled:opacity-45"
                  >
                    {isBusy ? 'Guardando…' : 'Activar PIN privado'}
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="border-b border-[#f2ebdc]/10 pb-3">
                    <p className="font-editorial text-[16px] text-[#f2ebdc]">
                      Protección por PIN activa
                    </p>
                    <p className="mt-0.5 font-editorial text-[13.5px] text-[#a19784]">
                      Verificado localmente con PBKDF2-SHA256 · se bloquea al cerrar o recargar.
                    </p>
                  </div>

                  {pinSubMode === 'main' && (
                    <>
                      <div>
                        <span className="block font-editorial text-[13.5px] tracking-[0.04em] text-[#a19784]">
                          Tiempo de bloqueo automático
                        </span>
                        <div className="mt-2 grid grid-cols-4 gap-2">
                          {AUTO_LOCK_OPTIONS.map((mins) => {
                            const active = pinConfig?.autoLockMinutes === mins;
                            return (
                              <button
                                key={mins}
                                type="button"
                                onClick={() => onUpdateLockPreferences({ autoLockMinutes: mins })}
                                className={`press-feedback min-h-[40px] border font-editorial text-[14px] tabular-lining ${
                                  active
                                    ? 'border-[#c2a266] bg-[#1a1712] text-[#f2ebdc]'
                                    : 'border-[#f2ebdc]/14 text-[#a19784] hover:border-[#c2a266]/45'
                                }`}
                              >
                                {mins} min
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <label className="flex cursor-pointer items-center justify-between gap-3 border-b border-[#f2ebdc]/8 py-2.5 font-editorial text-[15.5px] text-[#e5dcc9]">
                        <span>Bloquear al ocultar la pestaña</span>
                        <input
                          type="checkbox"
                          checked={pinConfig?.lockOnHidden !== false}
                          onChange={(e) =>
                            onUpdateLockPreferences({ lockOnHidden: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#c2a266]"
                        />
                      </label>

                      {formSuccess && (
                        <p className="font-editorial text-[14.5px] text-[#c2a266]">
                          {formSuccess}
                        </p>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          onLockNow();
                          onClose();
                        }}
                        data-testid="lock-now-btn"
                        className="press-feedback min-h-[46px] w-full border border-[#c2a266]/60 bg-[#17140f] font-editorial text-[16px] tracking-[0.04em] text-[#f2ebdc] hover:border-[#c2a266] hover:text-[#c2a266]"
                      >
                        Bloquear ahora
                      </button>

                      <div className="flex gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setFormError(null);
                            setFormSuccess(null);
                            setCurrentPin('');
                            setPinA('');
                            setPinB('');
                            setPinSubMode('change');
                          }}
                          className="press-feedback min-h-[44px] flex-1 border border-[#f2ebdc]/16 font-editorial text-[15px] text-[#d9d0be] hover:border-[#c2a266]/50"
                        >
                          Cambiar PIN
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFormError(null);
                            setFormSuccess(null);
                            setCurrentPin('');
                            setPinSubMode('disable');
                          }}
                          className="press-feedback min-h-[44px] flex-1 border border-[#b96858]/40 font-editorial text-[15px] text-[#d68c7c] hover:border-[#d68c7c]"
                        >
                          Desactivar PIN
                        </button>
                      </div>
                    </>
                  )}

                  {pinSubMode === 'change' && (
                    <form onSubmit={handleChangePin} className="space-y-3.5" noValidate>
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={8}
                        value={currentPin}
                        onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                        placeholder="PIN actual"
                        aria-label="PIN actual"
                        className="w-full border-b border-[#f2ebdc]/22 bg-transparent pb-2 font-editorial text-[17px] text-[#f2ebdc] placeholder:text-[#7f7665] focus:border-[#c2a266] focus:outline-none"
                      />
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={8}
                        value={pinA}
                        onChange={(e) => setPinA(e.target.value.replace(/\D/g, '').slice(0, 8))}
                        placeholder="Nuevo PIN (4 a 8 dígitos)"
                        aria-label="Nuevo PIN"
                        className="w-full border-b border-[#f2ebdc]/22 bg-transparent pb-2 font-editorial text-[17px] text-[#f2ebdc] placeholder:text-[#7f7665] focus:border-[#c2a266] focus:outline-none"
                      />
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={8}
                        value={pinB}
                        onChange={(e) => setPinB(e.target.value.replace(/\D/g, '').slice(0, 8))}
                        placeholder="Confirmar nuevo PIN"
                        aria-label="Confirmar nuevo PIN"
                        className="w-full border-b border-[#f2ebdc]/22 bg-transparent pb-2 font-editorial text-[17px] text-[#f2ebdc] placeholder:text-[#7f7665] focus:border-[#c2a266] focus:outline-none"
                      />
                      {formError && (
                        <p role="alert" className="font-editorial text-[14px] text-[#d68c7c]">
                          {formError}
                        </p>
                      )}
                      <div className="flex gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setPinSubMode('main')}
                          className="press-feedback min-h-[44px] flex-1 border border-[#f2ebdc]/16 font-editorial text-[15px] text-[#d9d0be]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="press-feedback min-h-[44px] flex-1 border border-[#c2a266]/65 bg-[#17140f] font-editorial text-[15px] text-[#f2ebdc]"
                        >
                          Guardar
                        </button>
                      </div>
                    </form>
                  )}

                  {pinSubMode === 'disable' && (
                    <form onSubmit={handleDisablePin} className="space-y-3.5" noValidate>
                      <p className="font-editorial text-[15px] leading-relaxed text-[#cfc6b3]">
                        Introduce tu PIN actual para desactivar el bloqueo en este dispositivo.
                        Tus fotografías permanecerán intactas.
                      </p>
                      <input
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={8}
                        value={currentPin}
                        onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                        placeholder="PIN actual"
                        aria-label="PIN actual para desactivar"
                        className="w-full border-b border-[#f2ebdc]/22 bg-transparent pb-2 font-editorial text-[17px] text-[#f2ebdc] placeholder:text-[#7f7665] focus:border-[#c2a266] focus:outline-none"
                      />
                      {formError && (
                        <p role="alert" className="font-editorial text-[14px] text-[#d68c7c]">
                          {formError}
                        </p>
                      )}
                      <div className="flex gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setPinSubMode('main')}
                          className="press-feedback min-h-[44px] flex-1 border border-[#f2ebdc]/16 font-editorial text-[15px] text-[#d9d0be]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="press-feedback min-h-[44px] flex-1 border border-[#b96858]/65 bg-[#361b16]/85 font-editorial text-[15px] text-[#f6dfd9]"
                        >
                          Desactivar
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Pestaña NFC y QR ── */}
          {tab === 'nfc' && (
            <div className="space-y-4">
              <p className="font-editorial text-[15.5px] leading-relaxed text-[#cfc6b3]">
                Graba esta dirección permanente en una etiqueta NFC o comparte su código QR
                para abrir el álbum directamente en el móvil.
              </p>

              <div className="flex items-center justify-between gap-2 border border-[#c2a266]/25 bg-[#0a0907] px-3 py-2.5">
                <code
                  className="min-w-0 truncate font-editorial text-[14px] text-[#ebe2d0]"
                  data-testid="nfc-permanent-url"
                >
                  {nfcUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyNfcUrl}
                  aria-label="Copiar enlace permanente NFC"
                  className="press-feedback inline-flex min-h-[38px] shrink-0 items-center gap-1.5 border border-[#c2a266]/45 px-2.5 font-editorial text-[13.5px] text-[#c2a266] hover:text-[#f2ebdc]"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-col items-center justify-center border border-[#f2ebdc]/10 bg-[#0b0a08] py-5">
                <div className="bg-[#f2ebdc] p-3">
                  <QRCodeSVG
                    value={nfcUrl}
                    size={148}
                    bgColor="#f2ebdc"
                    fgColor="#060605"
                    level="M"
                    aria-label="Código QR de acceso directo al álbum"
                  />
                </div>
                <p className="mt-3 font-editorial text-[13px] italic text-[#a19784]">
                  Escanea o escribe el enlace en un registro URL/URI (NTAG213 / 215).
                </p>
              </div>

              <p className="border-l-2 border-[#c2a266]/55 pl-3 font-editorial text-[14px] leading-relaxed text-[#cfc6b3]">
                Las fotografías permanecen guardadas únicamente en cada dispositivo. Si
                alguien abre este enlace NFC en otro teléfono, verá la portada y las citas
                locales, pero no tus fotos privadas de este dispositivo.
              </p>

              {/* Botón integrado de instalación PWA */}
              {!isInstalled && (isInstallable || isIOS) && (
                <div className="border-t border-[#f2ebdc]/10 pt-3">
                  {isInstallable ? (
                    <button
                      type="button"
                      onClick={() => void install()}
                      data-testid="pwa-install-btn"
                      className="press-feedback flex min-h-[46px] w-full items-center justify-center gap-2 border border-[#c2a266]/60 bg-[#17140f] font-editorial text-[15.5px] text-[#f2ebdc] hover:text-[#c2a266]"
                    >
                      <Download className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
                      <span>Instalar álbum en este dispositivo</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowIOSGuide((prev) => !prev)}
                        className="press-feedback flex min-h-[44px] w-full items-center justify-center gap-2 border border-[#f2ebdc]/20 font-editorial text-[15px] text-[#e5dcc9]"
                      >
                        <Download className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
                        <span>Cómo instalar en iPhone o iPad</span>
                      </button>
                      {showIOSGuide && (
                        <p className="mt-2 font-editorial text-[14px] leading-relaxed text-[#a99f8c]">
                          1. Pulsa el botón <strong>Compartir</strong> en Safari.{' '}
                          2. Elige <strong>Añadir a pantalla de inicio</strong>.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Pestaña Privacidad y límites honestos ── */}
          {tab === 'privacy' && (
            <div className="space-y-4 font-editorial text-[15px] leading-relaxed text-[#cfc6b3]">
              <div>
                <h3 className="text-[16.5px] font-medium text-[#f2ebdc]">
                  Qué protege este dispositivo
                </h3>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[#c5bcab]">
                  <li>
                    El PIN se protege mediante <strong>PBKDF2-SHA256</strong> (210.000
                    iteraciones y sal aleatoria) y jamás se guarda ni muestra en texto plano.
                  </li>
                  <li>
                    El desbloqueo existe solo en memoria: al cerrar o recargar se vuelve a
                    solicitar el PIN.
                  </li>
                  <li>
                    Los fallos consecutivos activan tiempos de espera crecientes (de 15
                    segundos hasta 5 minutos) persistidos localmente.
                  </li>
                  <li>
                    Las fotografías nunca salen de este navegador ni se suben a servidores
                    externos.
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="text-[16.5px] font-medium text-[#f2ebdc]">
                  Cifrado local, copias y ubicación
                </h3>
                <p className="mt-1 text-[#c5bcab]">
                  Las copias y exportaciones creadas desde <strong>Copias</strong> se cifran
                  con <strong>PBKDF2-SHA256 + AES-256-GCM</strong> y tu contraseña elegida;
                  si la olvidas, no hay servidor que pueda recuperarla. Las fotografías ya
                  guardadas dentro del navegador se mantienen sin cifrado automático para
                  evitar pérdidas irreversibles. La ubicación GPS solo se consulta cuando tú
                  lo pides y nunca se envía a servidores externos.
                </p>
              </div>

              <div className="border-t border-[#c2a266]/25 pt-3">
                <h3 className="text-[16.5px] font-medium text-[#e5d2ab]">
                  Limitaciones de seguridad
                </h3>
                <p className="mt-1 text-[#c5bcab]">
                  Un enlace NFC poco conocido o un PIN local dificultan el acceso casual,
                  pero <strong>no ofrecen autenticación de servidor</strong> ni bloquean a
                  alguien con acceso técnico al navegador o al almacenamiento local en un sitio
                  estático público. Si en el futuro necesitas acceso privado compartido entre
                  varios dispositivos, se requerirá autenticación en servidor y sincronización
                  cifrada de extremo a extremo.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
