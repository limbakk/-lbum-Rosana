import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Lock,
  Music,
  Nfc,
  Palette,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Volume2,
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
import { SUPPORTED_IMAGE_ACCEPT } from '../utils/mediaHelpers';
import { buildPermanentNfcUrl } from '../utils/nfcRouting';
import {
  AMBIENT_TRACKS,
  APP_THEMES,
  type AppPreferences,
  type AppThemeId,
} from '../utils/userPreferences';
import { validateWelcomeImageFile } from '../utils/welcomePortrait';
import { BackupShareTab } from './BackupShareTab';

interface PrivacyAccessSheetProps {
  isOpen: boolean;
  initialTab?: AccessTab;
  onClose: () => void;
  hasPin: boolean;
  pinConfig: StoredPinConfig | null;
  albums: AlbumSection[];
  appPreferences: AppPreferences;
  onUpdateAppPreferences: (patch: {
    theme?: AppThemeId;
    music?: Partial<AppPreferences['music']>;
  }) => void;
  isMusicPlaying: boolean;
  previewingTrackId: string | null;
  onPreviewTrack: (trackId: string) => void;
  onStopMusicPreview: () => void;
  welcomePortraitSrc: string;
  hasCustomWelcomePortrait: boolean;
  onSaveWelcomePortrait: (file: File) => Promise<void>;
  onResetWelcomePortrait: () => Promise<void>;
  onExportBackup: (
    scope: BackupScope,
    password: string,
    selectedPhotoIds?: Set<string>,
    options?: { includeLocations?: boolean; includeVideos?: boolean },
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

type AccessTab = 'pin' | 'settings' | 'nfc' | 'backups' | 'privacy';

export function PrivacyAccessSheet({
  isOpen,
  initialTab = 'pin',
  onClose,
  hasPin,
  pinConfig,
  albums,
  appPreferences,
  onUpdateAppPreferences,
  isMusicPlaying,
  previewingTrackId,
  onPreviewTrack,
  onStopMusicPreview,
  welcomePortraitSrc,
  hasCustomWelcomePortrait,
  onSaveWelcomePortrait,
  onResetWelcomePortrait,
  onExportBackup,
  onRestoreBackup,
  onSetupPin,
  onChangePin,
  onDisablePin,
  onLockNow,
  onUpdateLockPreferences,
  onNotify,
}: PrivacyAccessSheetProps) {
  const [tab, setTab] = useState<AccessTab>('pin');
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

  // Estado local temporal para vista previa antes de confirmar o cancelar la imagen de bienvenida.
  const welcomeInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingWelcomeFile, setPendingWelcomeFile] = useState<File | null>(null);
  const [pendingWelcomePreviewUrl, setPendingWelcomePreviewUrl] = useState<string | null>(null);
  const [welcomeError, setWelcomeError] = useState<string | null>(null);
  const [isSavingWelcome, setIsSavingWelcome] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const nfcUrl = buildPermanentNfcUrl();

  const stopPreviewRef = useRef(onStopMusicPreview);
  stopPreviewRef.current = onStopMusicPreview;

  useEffect(() => {
    return () => {
      if (pendingWelcomePreviewUrl) {
        URL.revokeObjectURL(pendingWelcomePreviewUrl);
      }
    };
  }, [pendingWelcomePreviewUrl]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setTab(initialTab);
    setFormError(null);
    setFormSuccess(null);
    setPinA('');
    setPinB('');
    setCurrentPin('');
    setPinSubMode('main');
    setSelectedMinutes(pinConfig?.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES);
    setWelcomeError(null);
    setPendingWelcomeFile(null);
    setPendingWelcomePreviewUrl((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev);
      }
      return null;
    });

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
      stopPreviewRef.current();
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-canvas-deep/78 backdrop-blur-[2px] sm:items-center sm:p-6 animate-viewer-backdrop"
      onClick={onClose}
      data-testid="privacy-access-sheet"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Acceso privado, NFC y privacidad"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88svh] w-full max-w-[460px] flex-col border-t border-accent/28 bg-surface px-5 pt-4 pb-6 text-ink shadow-[0_-18px_48px_var(--theme-shadow-deep)] sm:border sm:p-6 animate-sheet-in pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        {/* Cabecera */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-ink/10 pb-3">
          <div>
            <p className="font-editorial text-[12.5px] tracking-[0.16em] text-accent/90">
              Rosana Díaz López
            </p>
            <h2 className="mt-0.5 font-editorial text-[22px] font-medium leading-tight text-ink">
              Acceso y privacidad
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de acceso y privacidad"
            className="press-feedback inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-ink-muted hover:text-ink focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <X className="h-4.5 w-4.5 stroke-[1.5]" aria-hidden="true" />
          </button>
        </div>

        {/* Pestañas editoriales sin pastillas, de una sola línea */}
        <div className="no-scrollbar flex shrink-0 items-center justify-between gap-1 overflow-x-auto border-b border-ink/10 pt-2 sm:justify-start sm:gap-5">
          {(
            [
              { id: 'pin', label: 'PIN', icon: Lock },
              { id: 'settings', label: 'Ajustes', icon: SlidersHorizontal },
              { id: 'nfc', label: 'NFC', icon: Nfc },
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
                className={`press-feedback inline-flex min-h-[42px] shrink-0 items-center gap-1 whitespace-nowrap border-b-2 px-1 pb-1.5 font-editorial text-[13.5px] tracking-[0.02em] transition-colors sm:gap-1.5 sm:px-0 sm:text-[15.5px] ${
                  active
                    ? 'border-accent text-ink'
                    : 'border-transparent text-ink-subtle hover:text-ink'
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
          {/* ── Pestaña Copias privadas cifradas ── */}
          {tab === 'backups' && (
            <BackupShareTab
              albums={albums}
              onExportBackup={onExportBackup}
              onRestoreBackup={onRestoreBackup}
              onNotify={onNotify}
            />
          )}

          {/* ── Pestaña Ajustes: Tema/apariencia y Música de ambiente ── */}
          {tab === 'settings' && (
            <div className="space-y-6" data-testid="settings-panel">
              {/* Tema / Apariencia global */}
              <section className="space-y-3" data-testid="theme-settings-section">
                <div>
                  <h3 className="flex items-center gap-2 font-editorial text-[17.5px] font-medium text-ink">
                    <Palette className="h-4 w-4 stroke-[1.5] text-accent" aria-hidden="true" />
                    <span>Tema y apariencia</span>
                  </h3>
                  <p className="mt-1 font-editorial text-[14px] leading-relaxed text-ink-muted">
                    Elige la paleta de color para todo el álbum. El cambio se guarda solo en este dispositivo y nunca altera tus fotografías.
                  </p>
                </div>

                <div
                  className="divide-y divide-ink/10 border border-ink/12 bg-surface-soft"
                  role="radiogroup"
                  aria-label="Seleccionar tema visual del álbum"
                >
                  {APP_THEMES.map((theme) => {
                    const isSelected = appPreferences.theme === theme.id;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        data-testid={`theme-option-${theme.id}`}
                        onClick={() => onUpdateAppPreferences({ theme: theme.id })}
                        className={`press-feedback flex min-h-[56px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-accent ${
                          isSelected
                            ? 'bg-surface-selected text-ink'
                            : 'text-ink-body hover:bg-surface-raised/60 hover:text-ink'
                        }`}
                      >
                        <span
                          className="flex shrink-0 items-center overflow-hidden border border-ink/20"
                          aria-hidden="true"
                        >
                          {theme.swatches.map((hex, i) => (
                            <span
                              key={`${theme.id}-swatch-${i}`}
                              className="h-6 w-3"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-editorial text-[15.5px] font-medium text-ink">
                            {theme.label}
                          </span>
                          <span className="block font-editorial text-[12.5px] leading-snug text-ink-muted">
                            {theme.description}
                          </span>
                        </span>
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          {isSelected && (
                            <Check
                              className="h-4 w-4 stroke-[1.9] text-accent"
                              aria-hidden="true"
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Imagen de bienvenida editable (solo en este dispositivo) */}
              <section
                className="space-y-3 border-t border-ink/10 pt-5"
                data-testid="welcome-image-settings-section"
              >
                <div>
                  <h3 className="flex items-center gap-2 font-editorial text-[17.5px] font-medium text-ink">
                    <ImageIcon className="h-4 w-4 stroke-[1.5] text-accent" aria-hidden="true" />
                    <span>Imagen de bienvenida</span>
                  </h3>
                  <p className="mt-1 font-editorial text-[14px] leading-relaxed text-ink-muted">
                    Es el retrato que aparece al tocar el título principal. Se guarda solo en este dispositivo y no se incluye en las copias cifradas ni se sube a ningún servidor.
                  </p>
                </div>

                <input
                  ref={welcomeInputRef}
                  type="file"
                  accept={SUPPORTED_IMAGE_ACCEPT}
                  data-testid="welcome-image-input"
                  className="hidden"
                  aria-label="Seleccionar imagen de bienvenida desde el dispositivo"
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    event.target.value = '';
                    if (!file) {
                      return;
                    }
                    const validation = validateWelcomeImageFile(file);
                    if (!validation.ok) {
                      setWelcomeError(validation.error ?? 'Archivo de imagen no válido.');
                      return;
                    }
                    setWelcomeError(null);
                    setPendingWelcomeFile(file);
                    setPendingWelcomePreviewUrl((prev) => {
                      if (prev) {
                        URL.revokeObjectURL(prev);
                      }
                      return URL.createObjectURL(file);
                    });
                  }}
                />

                <div className="flex items-start gap-3.5 border border-ink/12 bg-surface-soft p-3">
                  <div className="relative h-28 w-[84px] shrink-0 overflow-hidden border border-accent/35 bg-surface-well p-1">
                    <img
                      src={pendingWelcomePreviewUrl ?? welcomePortraitSrc}
                      alt={
                        pendingWelcomePreviewUrl
                          ? 'Vista previa de la nueva imagen de bienvenida'
                          : 'Imagen de bienvenida actual'
                      }
                      data-testid="welcome-image-preview"
                      referrerPolicy="no-referrer"
                      draggable={false}
                      className="h-full w-full object-cover object-center"
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div>
                      <p
                        className="font-editorial text-[14.5px] font-medium text-ink"
                        data-testid="welcome-image-status"
                      >
                        {pendingWelcomePreviewUrl
                          ? 'Vista previa pendiente de confirmar'
                          : hasCustomWelcomePortrait
                            ? 'Imagen personalizada local'
                            : 'Imagen original del álbum'}
                      </p>
                      <p className="mt-0.5 font-editorial text-[12.5px] leading-snug text-ink-muted">
                        {pendingWelcomeFile
                          ? pendingWelcomeFile.name
                          : 'Recomendada en formato vertical (3:4).'}
                      </p>
                    </div>

                    {pendingWelcomePreviewUrl && pendingWelcomeFile ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isSavingWelcome}
                          data-testid="welcome-image-confirm"
                          onClick={async () => {
                            setIsSavingWelcome(true);
                            setWelcomeError(null);
                            try {
                              await onSaveWelcomePortrait(pendingWelcomeFile);
                              setPendingWelcomeFile(null);
                              setPendingWelcomePreviewUrl((prev) => {
                                if (prev) {
                                  URL.revokeObjectURL(prev);
                                }
                                return null;
                              });
                            } catch (err) {
                              setWelcomeError(
                                err instanceof Error
                                  ? err.message
                                  : 'No se pudo guardar la imagen de bienvenida.',
                              );
                            } finally {
                              setIsSavingWelcome(false);
                            }
                          }}
                          className="press-feedback inline-flex min-h-[38px] items-center gap-1.5 border border-accent/65 bg-surface-selected px-3 font-editorial text-[14px] text-ink hover:border-accent disabled:opacity-45"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[1.8] text-accent" aria-hidden="true" />
                          <span>{isSavingWelcome ? 'Guardando…' : 'Confirmar'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isSavingWelcome}
                          data-testid="welcome-image-cancel"
                          onClick={() => {
                            setWelcomeError(null);
                            setPendingWelcomeFile(null);
                            setPendingWelcomePreviewUrl((prev) => {
                              if (prev) {
                                URL.revokeObjectURL(prev);
                              }
                              return null;
                            });
                          }}
                          className="press-feedback inline-flex min-h-[38px] items-center border border-ink/16 px-3 font-editorial text-[14px] text-ink-muted hover:text-ink disabled:opacity-45"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isSavingWelcome}
                          data-testid="welcome-image-select-btn"
                          onClick={() => welcomeInputRef.current?.click()}
                          className="press-feedback inline-flex min-h-[38px] items-center gap-1.5 border border-accent/55 bg-surface-raised px-3 font-editorial text-[14px] text-ink hover:border-accent hover:text-accent-bright disabled:opacity-45"
                        >
                          <ImageIcon className="h-3.5 w-3.5 stroke-[1.6] text-accent" aria-hidden="true" />
                          <span>Elegir imagen</span>
                        </button>

                        {hasCustomWelcomePortrait && (
                          <button
                            type="button"
                            disabled={isSavingWelcome}
                            data-testid="welcome-image-restore-btn"
                            onClick={async () => {
                              setIsSavingWelcome(true);
                              setWelcomeError(null);
                              try {
                                await onResetWelcomePortrait();
                              } catch (err) {
                                setWelcomeError(
                                  err instanceof Error
                                    ? err.message
                                    : 'No se pudo restaurar la imagen original.',
                                );
                              } finally {
                                setIsSavingWelcome(false);
                              }
                            }}
                            className="press-feedback inline-flex min-h-[38px] items-center gap-1.5 border border-ink/16 px-3 font-editorial text-[14px] text-ink-muted hover:border-accent/45 hover:text-ink disabled:opacity-45"
                          >
                            <RotateCcw className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
                            <span>Restaurar original</span>
                          </button>
                        )}
                      </div>
                    )}

                    {welcomeError && (
                      <p
                        role="alert"
                        data-testid="welcome-image-error"
                        className="font-editorial text-[13.5px] text-danger-text"
                      >
                        {welcomeError}
                      </p>
                    )}
                  </div>
                </div>
              </section>

              {/* Música de ambiente local sin conexión */}
              <section
                className="space-y-3.5 border-t border-ink/10 pt-5"
                data-testid="ambient-music-section"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-2 font-editorial text-[17.5px] font-medium text-ink">
                      <Music className="h-4 w-4 stroke-[1.5] text-accent" aria-hidden="true" />
                      <span>Música de ambiente</span>
                    </h3>
                    <p className="mt-1 font-editorial text-[14px] leading-relaxed text-ink-muted">
                      Melodías instrumentales originales guardadas en local para acompañar la lectura sin conexión. Se pausa automáticamente al bloquear el álbum.
                    </p>
                  </div>
                </div>

                {/* Selector de pista u OFF */}
                <div className="divide-y divide-ink/10 border border-ink/12 bg-surface-soft">
                  <button
                    type="button"
                    data-testid="music-track-off"
                    aria-pressed={!appPreferences.music.enabled}
                    onClick={() => {
                      onStopMusicPreview();
                      onUpdateAppPreferences({ music: { enabled: false } });
                    }}
                    className={`press-feedback flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 text-left transition-colors ${
                      !appPreferences.music.enabled
                        ? 'bg-surface-selected text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <span className="font-editorial text-[15.5px]">Desactivada (OFF)</span>
                    {!appPreferences.music.enabled && (
                      <Check className="h-4 w-4 stroke-[1.8] text-accent" aria-hidden="true" />
                    )}
                  </button>

                  {AMBIENT_TRACKS.map((track) => {
                    const isSelected =
                      appPreferences.music.enabled &&
                      appPreferences.music.trackId === track.id;
                    const isPreviewing = previewingTrackId === track.id;

                    return (
                      <div
                        key={track.id}
                        className={`flex items-center gap-2 px-3.5 py-2 transition-colors ${
                          isSelected ? 'bg-surface-selected' : ''
                        }`}
                      >
                        <button
                          type="button"
                          data-testid={`music-track-${track.id}`}
                          aria-pressed={isSelected}
                          onClick={() => {
                            onStopMusicPreview();
                            onUpdateAppPreferences({
                              music: { enabled: true, trackId: track.id },
                            });
                          }}
                          className="press-feedback min-w-0 flex-1 py-1 text-left focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          <span className="flex items-center gap-2 font-editorial text-[15.5px] text-ink">
                            <span className="truncate">{track.title}</span>
                            {isSelected && (
                              <Check className="h-3.5 w-3.5 shrink-0 stroke-[1.8] text-accent" aria-hidden="true" />
                            )}
                          </span>
                          <span className="block font-editorial text-[12.5px] text-ink-muted">
                            {track.description}
                          </span>
                        </button>

                        <button
                          type="button"
                          data-testid={`music-preview-${track.id}`}
                          aria-label={
                            isPreviewing
                              ? `Detener vista previa de ${track.title}`
                              : `Escuchar vista previa de ${track.title}`
                          }
                          onClick={() => onPreviewTrack(track.id)}
                          className="press-feedback inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center border border-accent/40 text-accent hover:border-accent hover:text-ink focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          {isPreviewing ? (
                            <Pause className="h-3.5 w-3.5 stroke-[1.7]" aria-hidden="true" />
                          ) : (
                            <Play className="h-3.5 w-3.5 translate-x-[0.5px] stroke-[1.7]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Volumen */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between font-editorial text-[14px] text-ink-body">
                    <span className="flex items-center gap-2">
                      <Volume2 className="h-4 w-4 stroke-[1.5] text-accent" aria-hidden="true" />
                      <span>Volumen</span>
                    </span>
                    <span className="tabular-lining text-ink-muted" data-testid="music-volume-value">
                      {Math.round(appPreferences.music.volume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(appPreferences.music.volume * 100)}
                    onChange={(e) =>
                      onUpdateAppPreferences({
                        music: { volume: Number(e.target.value) / 100 },
                      })
                    }
                    aria-label="Volumen de la música de ambiente"
                    data-testid="music-volume-slider"
                    className="h-1.5 w-full cursor-pointer appearance-none bg-slider-track accent-accent"
                  />
                  {appPreferences.music.enabled && (
                    <p className="font-editorial text-[12.5px] italic text-ink-muted">
                      {isMusicPlaying
                        ? 'Reproducción suave activa en bucle local.'
                        : 'Lista para sonar suavemente tras tu primera interacción.'}
                    </p>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* ── Pestaña PIN ── */}
          {tab === 'pin' && (
            <div className="space-y-4">
              {!hasPin ? (
                <form onSubmit={handleCreatePin} className="space-y-4" noValidate>
                  <p className="font-editorial text-[15.5px] leading-relaxed text-ink-body">
                    Crea un PIN numérico (4 a 8 dígitos) para proteger el acceso en
                    este dispositivo. Nunca se almacena en texto plano.
                  </p>

                  <div>
                    <label
                      htmlFor="create-pin"
                      className="block font-editorial text-[13.5px] tracking-[0.04em] text-ink-muted"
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
                      className="mt-1 w-full border-b border-ink/22 bg-transparent pb-2 font-editorial text-[22px] tracking-[0.35em] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="confirm-pin"
                      className="block font-editorial text-[13.5px] tracking-[0.04em] text-ink-muted"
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
                      className="mt-1 w-full border-b border-ink/22 bg-transparent pb-2 font-editorial text-[22px] tracking-[0.35em] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div>
                    <span className="block font-editorial text-[13.5px] tracking-[0.04em] text-ink-muted">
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
                              ? 'border-accent bg-surface-selected text-ink'
                              : 'border-ink/16 text-ink-muted hover:border-accent/45'
                          }`}
                        >
                          {mins} min
                        </button>
                      ))}
                    </div>
                  </div>

                  {formError && (
                    <p role="alert" className="font-editorial text-[14.5px] text-danger-text">
                      {formError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isBusy}
                    data-testid="pin-save-btn"
                    className="press-feedback min-h-[46px] w-full border border-accent/60 bg-surface-raised font-editorial text-[16px] tracking-[0.04em] text-ink hover:border-accent hover:text-accent-bright disabled:opacity-45"
                  >
                    {isBusy ? 'Guardando…' : 'Activar PIN privado'}
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="border-b border-ink/10 pb-3">
                    <p className="font-editorial text-[16px] text-ink">
                      Protección por PIN activa
                    </p>
                    <p className="mt-0.5 font-editorial text-[13.5px] text-ink-muted">
                      Verificado localmente con PBKDF2-SHA256 · se bloquea al cerrar o recargar.
                    </p>
                  </div>

                  {pinSubMode === 'main' && (
                    <>
                      <div>
                        <span className="block font-editorial text-[13.5px] tracking-[0.04em] text-ink-muted">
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
                                    ? 'border-accent bg-surface-selected text-ink'
                                    : 'border-ink/16 text-ink-muted hover:border-accent/45'
                                }`}
                              >
                                {mins} min
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <label className="flex cursor-pointer items-center justify-between gap-3 border-b border-ink/10 py-2.5 font-editorial text-[15.5px] text-ink-soft">
                        <span>Bloquear al ocultar la pestaña</span>
                        <input
                          type="checkbox"
                          checked={pinConfig?.lockOnHidden !== false}
                          onChange={(e) =>
                            onUpdateLockPreferences({ lockOnHidden: e.target.checked })
                          }
                          className="h-4 w-4 accent-accent"
                        />
                      </label>

                      {formSuccess && (
                        <p className="font-editorial text-[14.5px] text-accent">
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
                        className="press-feedback min-h-[46px] w-full border border-accent/60 bg-surface-raised font-editorial text-[16px] tracking-[0.04em] text-ink hover:border-accent hover:text-accent-bright"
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
                          className="press-feedback min-h-[44px] flex-1 border border-ink/18 font-editorial text-[15px] text-ink-body hover:border-accent/50"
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
                          className="press-feedback min-h-[44px] flex-1 border border-danger-border/45 font-editorial text-[15px] text-danger-text hover:border-danger-text"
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
                        className="w-full border-b border-ink/22 bg-transparent pb-2 font-editorial text-[17px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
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
                        className="w-full border-b border-ink/22 bg-transparent pb-2 font-editorial text-[17px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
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
                        className="w-full border-b border-ink/22 bg-transparent pb-2 font-editorial text-[17px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                      />
                      {formError && (
                        <p role="alert" className="font-editorial text-[14px] text-danger-text">
                          {formError}
                        </p>
                      )}
                      <div className="flex gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setPinSubMode('main')}
                          className="press-feedback min-h-[44px] flex-1 border border-ink/18 font-editorial text-[15px] text-ink-body"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="press-feedback min-h-[44px] flex-1 border border-accent/65 bg-surface-raised font-editorial text-[15px] text-ink"
                        >
                          Guardar
                        </button>
                      </div>
                    </form>
                  )}

                  {pinSubMode === 'disable' && (
                    <form onSubmit={handleDisablePin} className="space-y-3.5" noValidate>
                      <p className="font-editorial text-[15px] leading-relaxed text-ink-body">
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
                        className="w-full border-b border-ink/22 bg-transparent pb-2 font-editorial text-[17px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                      />
                      {formError && (
                        <p role="alert" className="font-editorial text-[14px] text-danger-text">
                          {formError}
                        </p>
                      )}
                      <div className="flex gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setPinSubMode('main')}
                          className="press-feedback min-h-[44px] flex-1 border border-ink/18 font-editorial text-[15px] text-ink-body"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="press-feedback min-h-[44px] flex-1 border border-danger-border/65 bg-danger-bg/85 font-editorial text-[15px] text-danger-bright"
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
              <p className="font-editorial text-[15.5px] leading-relaxed text-ink-body">
                Graba esta dirección permanente en una etiqueta NFC o comparte su código QR
                para abrir el álbum directamente en el móvil.
              </p>

              <div className="flex items-center justify-between gap-2 border border-accent/25 bg-surface-soft px-3 py-2.5">
                <code
                  className="min-w-0 truncate font-editorial text-[14px] text-ink-soft"
                  data-testid="nfc-permanent-url"
                >
                  {nfcUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyNfcUrl}
                  aria-label="Copiar enlace permanente NFC"
                  className="press-feedback inline-flex min-h-[38px] shrink-0 items-center gap-1.5 border border-accent/45 px-2.5 font-editorial text-[13.5px] text-accent hover:text-ink"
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

              <div className="flex flex-col items-center justify-center border border-ink/12 bg-surface-soft py-5">
                <div className="border border-ink/10 bg-[#faf5ec] p-3">
                  <QRCodeSVG
                    value={nfcUrl}
                    size={148}
                    bgColor="#faf5ec"
                    fgColor="#1f1812"
                    level="M"
                    aria-label="Código QR de acceso directo al álbum"
                  />
                </div>
                <p className="mt-3 font-editorial text-[13px] italic text-ink-muted">
                  Escanea o escribe el enlace en un registro URL/URI (NTAG213 / 215).
                </p>
              </div>

              <p className="border-l-2 border-accent/55 pl-3 font-editorial text-[14px] leading-relaxed text-ink-body">
                Las fotografías permanecen guardadas únicamente en cada dispositivo. Si
                alguien abre este enlace NFC en otro teléfono, verá la portada y las citas
                locales, pero no tus fotos privadas de este dispositivo.
              </p>

              {/* Botón integrado de instalación PWA */}
              {!isInstalled && (isInstallable || isIOS) && (
                <div className="border-t border-ink/10 pt-3">
                  {isInstallable ? (
                    <button
                      type="button"
                      onClick={() => void install()}
                      data-testid="pwa-install-btn"
                      className="press-feedback flex min-h-[46px] w-full items-center justify-center gap-2 border border-accent/60 bg-surface-raised font-editorial text-[15.5px] text-ink hover:text-accent-bright"
                    >
                      <Download className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
                      <span>Instalar álbum en este dispositivo</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowIOSGuide((prev) => !prev)}
                        className="press-feedback flex min-h-[44px] w-full items-center justify-center gap-2 border border-ink/20 font-editorial text-[15px] text-ink-soft"
                      >
                        <Download className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
                        <span>Cómo instalar en iPhone o iPad</span>
                      </button>
                      {showIOSGuide && (
                        <p className="mt-2 font-editorial text-[14px] leading-relaxed text-ink-muted">
                          1. Abre esta misma dirección en Safari.{' '}
                          2. Pulsa <strong>Compartir</strong> y elige{' '}
                          <strong>Añadir a pantalla de inicio</strong>.{' '}
                          3. Ábrelo desde su icono para usarlo a pantalla completa y sin conexión.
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
            <div className="space-y-4 font-editorial text-[15px] leading-relaxed text-ink-body">
              <div>
                <h3 className="text-[16.5px] font-medium text-ink">
                  Qué protege este dispositivo
                </h3>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink-body">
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
                <h3 className="text-[16.5px] font-medium text-ink">
                  Cifrado local, copias y ubicación
                </h3>
                <p className="mt-1 text-ink-body">
                  Las copias y exportaciones creadas desde <strong>Copias</strong> se cifran
                  con <strong>PBKDF2-SHA256 + AES-256-GCM</strong> y tu contraseña elegida;
                  si la olvidas, no hay servidor que pueda recuperarla. Las fotografías ya
                  guardadas dentro del navegador se mantienen sin cifrado automático para
                  evitar pérdidas irreversibles. El álbum nunca solicita la ubicación del
                  dispositivo; solo conserva las coordenadas EXIF de la fotografía original
                  o el lugar que escribas manualmente, sin enviarlos a servidores externos. En
                  iPhone, Safari puede liberar datos locales si el dispositivo se queda sin
                  espacio o al cambiar de teléfono, por lo que conviene guardar periódicamente
                  una copia cifrada <strong>.rdlbackup</strong> en Archivos o AirDrop.
                </p>
              </div>

              <div className="border-t border-accent/25 pt-3">
                <h3 className="text-[16.5px] font-medium text-accent-bright">
                  Limitaciones de seguridad
                </h3>
                <p className="mt-1 text-ink-body">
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
