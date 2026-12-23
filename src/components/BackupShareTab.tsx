import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { AlbumSection } from '../types/album';
import {
  BACKUP_FILE_EXTENSION,
  MAX_BACKUP_FILE_BYTES,
  MIN_BACKUP_PASSWORD_LENGTH,
  decryptAndValidateBackup,
  validateBackupPassword,
  type BackupInnerPayload,
  type BackupScope,
  type BackupSummary,
  type RestoreMode,
} from '../security/backupCrypto';
import {
  computeBackupMediaStats,
  formatMediaBytes,
  isVideoItem,
} from '../utils/mediaHelpers';

interface BackupShareTabProps {
  albums: AlbumSection[];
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
  onNotify: (message: string) => void;
}

interface PendingRestorePreview {
  filename: string;
  payload: BackupInnerPayload;
  summary: BackupSummary;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function formatBackupByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 KB';
  }
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(mb >= 10 ? 0 : 1).replace('.', ',')} MB`;
}

export function BackupShareTab({
  albums,
  onExportBackup,
  onRestoreBackup,
  onNotify,
}: BackupShareTabProps) {
  const [section, setSection] = useState<'export' | 'restore'>('export');

  // Estado de exportación de copias privadas cifradas
  const [scope, setScope] = useState<BackupScope>('full');
  const [includeLocations, setIncludeLocations] = useState(false);
  const [includeVideos, setIncludeVideos] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [exportPassA, setExportPassA] = useState('');
  const [exportPassB, setExportPassB] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [lastExport, setLastExport] = useState<{
    blob: Blob;
    filename: string;
    byteSize: number;
  } | null>(null);

  // Estado de restauración segura
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePassword, setRestorePassword] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = useState<PendingRestorePreview | null>(
    null,
  );
  const [confirmReplaceStep, setConfirmReplaceStep] = useState(false);

  const selectablePhotos = useMemo(() => {
    const rows: Array<{
      id: string;
      albumTitle: string;
      label: string;
      thumb: string;
      isFavorite: boolean;
    }> = [];
    for (const album of albums) {
      const title = album.title.trim() || 'Capítulo sin título';
      album.photos.forEach((photo, idx) => {
        const isVideo = isVideoItem(photo);
        rows.push({
          id: photo.id,
          albumTitle: title,
          label:
            photo.caption.trim() ||
            (isVideo ? `Vídeo ${idx + 1}` : `Fotografía ${idx + 1}`),
          thumb: photo.thumbnailUrl || photo.src,
          isFavorite: Boolean(photo.isFavorite),
        });
      });
    }
    return rows;
  }, [albums]);

  const mediaStats = useMemo(
    () => computeBackupMediaStats(albums, scope, selectedIds),
    [albums, scope, selectedIds],
  );

  const toggleSelectedPhoto = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleGenerateExport = async (event: React.FormEvent) => {
    event.preventDefault();
    setExportError(null);
    setExportSuccess(null);

    const pwErr = validateBackupPassword(exportPassA);
    if (pwErr) {
      setExportError(pwErr);
      return;
    }
    if (exportPassA !== exportPassB) {
      setExportError('Las dos contraseñas no coinciden.');
      return;
    }
    if (scope === 'selected' && selectedIds.size === 0) {
      setExportError('Selecciona al menos una fotografía para exportar.');
      return;
    }
    setExportBusy(true);
    try {
      const result = await onExportBackup(scope, exportPassA, selectedIds, {
        includeLocations,
        includeVideos,
      });
      setLastExport({
        blob: result.blob,
        filename: result.filename,
        byteSize: result.blob.size,
      });
      triggerBlobDownload(result.blob, result.filename);
      setExportPassA('');
      setExportPassB('');
      const sizeText = formatBackupByteSize(result.blob.size);
      const gpsNote = includeLocations
        ? ' Incluye coordenadas GPS confirmadas.'
        : ' Ubicaciones GPS excluidas.';
      const videoNote =
        mediaStats.videoCount > 0
          ? includeVideos
            ? ' Incluye vídeos locales.'
            : ' Vídeos excluidos.'
          : '';
      setExportSuccess(
        `Copia cifrada descargada (${result.photoCount} ${
          result.photoCount === 1 ? 'elemento' : 'elementos'
        } · ${sizeText}).${gpsNote}${videoNote} Guarda la contraseña: no puede recuperarse si se olvida.`,
      );
      onNotify('Copia cifrada creada y descargada.');
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'No se pudo generar la copia cifrada.',
      );
    } finally {
      setExportBusy(false);
    }
  };

  const handlePickRestoreFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    setRestoreError(null);
    setRestoreSuccess(null);
    setPendingPreview(null);
    setConfirmReplaceStep(false);

    if (!file) {
      return;
    }
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setRestoreError(
        'El archivo supera el límite seguro permitido (250 MB) y no se ha abierto.',
      );
      setRestoreFile(null);
      return;
    }
    setRestoreFile(file);
  };

  const handleValidateRestore = async (event: React.FormEvent) => {
    event.preventDefault();
    setRestoreError(null);
    setRestoreSuccess(null);
    setPendingPreview(null);
    setConfirmReplaceStep(false);

    if (!restoreFile) {
      setRestoreError('Selecciona primero un archivo de copia (.rdlbackup).');
      return;
    }
    if (!restorePassword) {
      setRestoreError('Introduce la contraseña de la copia para validarla.');
      return;
    }

    setRestoreBusy(true);
    try {
      const text = await restoreFile.text();
      const decoded = await decryptAndValidateBackup(text, restorePassword);
      setPendingPreview({
        filename: restoreFile.name,
        payload: decoded.payload,
        summary: decoded.summary,
      });
      setRestorePassword('');
    } catch (error) {
      setRestoreError(
        error instanceof Error
          ? error.message
          : 'No se pudo descifrar ni validar la copia.',
      );
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleExecuteRestore = async (mode: RestoreMode) => {
    if (!pendingPreview) {
      return;
    }
    setRestoreBusy(true);
    setRestoreError(null);
    try {
      const res = await onRestoreBackup(pendingPreview.payload, mode);
      setPendingPreview(null);
      setRestoreFile(null);
      setConfirmReplaceStep(false);
      setRestoreSuccess(
        mode === 'merge'
          ? `Se combinaron ${res.photoCount} fotografías sin sobrescribir tu álbum actual.`
          : `Se restauró el álbum completo con ${res.photoCount} fotografías.`,
      );
    } catch (error) {
      setRestoreError(
        error instanceof Error
          ? `${error.message} Tus fotografías anteriores no se han modificado.`
          : 'No se pudo completar la restauración. Tus fotografías anteriores permanecen intactas.',
      );
    } finally {
      setRestoreBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Selector interno entre Exportar y Restaurar copias privadas */}
      <div className="flex gap-2 border-b border-ink/10 pb-3">
        <button
          type="button"
          onClick={() => {
            setSection('export');
            setRestoreError(null);
          }}
          data-testid="backup-mode-export"
          className={`press-feedback min-h-[42px] flex-1 border font-editorial text-[15px] transition-colors ${
            section === 'export'
              ? 'border-accent/70 bg-surface-raised text-ink'
              : 'border-ink/14 text-ink-muted hover:text-ink'
          }`}
        >
          Exportar copia
        </button>
        <button
          type="button"
          onClick={() => {
            setSection('restore');
            setExportError(null);
          }}
          data-testid="backup-mode-restore"
          className={`press-feedback min-h-[42px] flex-1 border font-editorial text-[15px] transition-colors ${
            section === 'restore'
              ? 'border-accent/70 bg-surface-raised text-ink'
              : 'border-ink/14 text-ink-muted hover:text-ink'
          }`}
        >
          Restaurar copia
        </button>
      </div>

      {/* ── Exportar copia privada cifrada ── */}
      {section === 'export' && (
        <form onSubmit={handleGenerateExport} className="space-y-4" noValidate>
          <p className="font-editorial text-[15px] leading-relaxed text-ink-body">
            Crea un archivo <span className="text-accent-bright">{BACKUP_FILE_EXTENSION}</span> cifrado con contraseña (AES-256-GCM) que conserva fotos originales, capítulos, pies, favoritos y ubicaciones.
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setScope('full')}
              data-testid="export-scope-full"
              className={`press-feedback min-h-[42px] whitespace-nowrap border px-3 font-editorial text-[14.5px] ${
                scope === 'full'
                  ? 'border-accent/65 bg-surface-raised text-ink'
                  : 'border-ink/14 text-ink-muted'
              }`}
            >
              Álbum completo
            </button>
            <button
              type="button"
              onClick={() => setScope('selected')}
              data-testid="export-scope-selected"
              className={`press-feedback min-h-[42px] whitespace-nowrap border px-3 font-editorial text-[14.5px] ${
                scope === 'selected'
                  ? 'border-accent/65 bg-surface-raised text-ink'
                  : 'border-ink/14 text-ink-muted'
              }`}
            >
              Fotos elegidas
            </button>
          </div>

          {scope === 'selected' && (
            <div className="max-h-44 space-y-1.5 overflow-y-auto border border-ink/14 bg-surface-soft p-2.5">
              {selectablePhotos.length === 0 ? (
                <p className="py-3 text-center font-editorial text-[14px] italic text-ink-muted">
                  Todavía no hay fotografías en el álbum.
                </p>
              ) : (
                selectablePhotos.map((row) => {
                  const checked = selectedIds.has(row.id);
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => toggleSelectedPhoto(row.id)}
                      className={`press-feedback flex w-full items-center gap-3 border px-2 py-1.5 text-left ${
                        checked
                          ? 'border-accent/60 bg-surface-selected'
                          : 'border-transparent hover:border-ink/18'
                      }`}
                    >
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center border ${
                          checked
                            ? 'border-accent bg-accent text-accent-contrast'
                            : 'border-ink-subtle'
                        }`}
                        aria-hidden="true"
                      >
                        {checked && <Check className="h-3.5 w-3.5 stroke-[2.2]" />}
                      </span>
                      {row.thumb && (
                        <img
                          src={row.thumb}
                          alt=""
                          className="h-9 w-7 shrink-0 object-cover"
                          aria-hidden="true"
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-editorial text-[14.5px] text-ink">
                          {row.label}
                        </span>
                        <span className="block truncate font-editorial text-[12.5px] text-ink-muted">
                          {row.albumTitle}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}

          <div>
            <label className="mb-1.5 block font-editorial text-[14px] text-ink-muted">
              Contraseña de la copia (mín. {MIN_BACKUP_PASSWORD_LENGTH} caracteres)
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={exportPassA}
              onChange={(e) => setExportPassA(e.target.value)}
              placeholder="Elige una contraseña segura"
              data-testid="backup-export-password"
              className="w-full border-b border-accent/45 bg-transparent py-2 font-editorial text-[16px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block font-editorial text-[14px] text-ink-muted">
              Confirmar contraseña
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={exportPassB}
              onChange={(e) => setExportPassB(e.target.value)}
              placeholder="Repite la contraseña"
              data-testid="backup-export-password-confirm"
              className="w-full border-b border-accent/45 bg-transparent py-2 font-editorial text-[16px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
            />
          </div>

          <label className="flex cursor-pointer items-start gap-3 border border-accent/22 bg-surface-soft p-3">
            <span className="relative mt-0.5 inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                checked={includeLocations}
                onChange={(e) => setIncludeLocations(e.target.checked)}
                data-testid="backup-include-locations-checkbox"
                className="peer sr-only"
              />
              <span
                className={`inline-flex h-4.5 w-4.5 items-center justify-center border transition-colors peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${
                  includeLocations
                    ? 'border-accent bg-accent text-accent-contrast'
                    : 'border-accent/45 bg-surface-well'
                }`}
                aria-hidden="true"
              >
                {includeLocations && <Check className="h-3 w-3 stroke-[2.4]" />}
              </span>
            </span>
            <span className="font-editorial text-[14px] leading-snug text-ink-body">
              <span className="block text-ink">
                Incluir ubicaciones GPS guardadas
              </span>
              <span className="mt-0.5 block text-[12.5px] text-ink-muted">
                Excluido por defecto para proteger tu privacidad.
              </span>
            </span>
          </label>

          {includeLocations && (
            <p
              role="note"
              data-testid="backup-location-confirm-warning"
              className="font-editorial text-[13.5px] leading-snug text-accent-bright"
            >
              Confirmación: la copia cifrada incluirá las coordenadas GPS asignadas a los elementos exportados.
            </p>
          )}

          {mediaStats.videoCount > 0 && (
            <div className="space-y-2">
              <label className="flex cursor-pointer items-start gap-3 border border-accent/22 bg-surface-soft p-3">
                <span className="relative mt-0.5 inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center">
                  <input
                    type="checkbox"
                    checked={includeVideos}
                    onChange={(e) => setIncludeVideos(e.target.checked)}
                    data-testid="backup-include-videos-checkbox"
                    className="peer sr-only"
                  />
                  <span
                    className={`inline-flex h-4.5 w-4.5 items-center justify-center border transition-colors peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent ${
                      includeVideos
                        ? 'border-accent bg-accent text-accent-contrast'
                        : 'border-accent/45 bg-surface-well'
                    }`}
                    aria-hidden="true"
                  >
                    {includeVideos && <Check className="h-3 w-3 stroke-[2.4]" />}
                  </span>
                </span>
                <span className="font-editorial text-[14px] leading-snug text-ink-body">
                  <span className="block text-ink">
                    Incluir vídeos ({mediaStats.videoCount} · {formatMediaBytes(mediaStats.totalVideoBytes)})
                  </span>
                  <span className="mt-0.5 block text-[12.5px] text-ink-muted">
                    Desactívalo si deseas crear una copia más ligera solo con fotografías.
                  </span>
                </span>
              </label>

              {includeVideos && mediaStats.exceedsLargeVideoThreshold && (
                <p
                  role="note"
                  data-testid="backup-large-video-warning"
                  className="font-editorial text-[13.5px] leading-snug text-warning-text"
                >
                  Aviso: los vídeos superan los 50 MB ({formatMediaBytes(mediaStats.totalVideoBytes)}). En móviles con poca memoria, cifrar o restaurar un archivo grande puede tardar más o fallar.
                </p>
              )}
            </div>
          )}

          {exportError && (
            <p
              role="alert"
              data-testid="backup-export-error"
              className="font-editorial text-[14.5px] text-danger-text"
            >
              {exportError}
            </p>
          )}
          {exportSuccess && (
            <p
              data-testid="backup-export-success"
              className="font-editorial text-[14.5px] text-accent-bright"
            >
              {exportSuccess}
            </p>
          )}

          <button
            type="submit"
            disabled={exportBusy}
            data-testid="backup-export-submit"
            className="press-feedback inline-flex min-h-[48px] w-full items-center justify-center gap-2 border border-accent/65 bg-surface-raised px-4 font-editorial text-[16px] text-ink hover:border-accent disabled:opacity-55"
          >
            {exportBusy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                <span>Cifrando copia…</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4 stroke-[1.5] text-accent" aria-hidden="true" />
                <span>
                  {scope === 'full'
                    ? 'Descargar copia cifrada'
                    : 'Exportar selección cifrada'}
                </span>
              </>
            )}
          </button>

          {lastExport && (
            <button
              type="button"
              onClick={() => triggerBlobDownload(lastExport.blob, lastExport.filename)}
              data-testid="backup-redownload-btn"
              className="press-feedback inline-flex min-h-[42px] w-full items-center justify-center gap-2 border border-ink/18 px-3 font-editorial text-[14.5px] text-ink-soft hover:border-accent/50"
            >
              <Download className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
              <span>Volver a descargar ({formatBackupByteSize(lastExport.byteSize)})</span>
            </button>
          )}

          <p className="border-t border-ink/10 pt-3 font-editorial text-[13.5px] leading-relaxed italic text-ink-muted">
            Las copias privadas <span className="not-italic text-ink-body">{BACKUP_FILE_EXTENSION}</span> permanecen cifradas localmente en tu dispositivo. Guarda la contraseña en un lugar seguro: no puede recuperarse si se olvida.
          </p>

          <div
            className="border border-accent/22 bg-surface-soft p-3 font-editorial text-[13.5px] leading-relaxed text-ink-body"
            data-testid="iphone-migration-guide"
          >
            <p className="font-medium text-ink">Cambiar de iPhone sin subir fotos a internet</p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-ink-muted">
              <li>Activa «Incluir ubicaciones GPS guardadas» si deseas migrar también los mapas.</li>
              <li>Descarga el archivo <span className="text-ink-body">{BACKUP_FILE_EXTENSION}</span> y pásalo al nuevo iPhone por AirDrop o la app Archivos.</li>
              <li>Instala este álbum en el nuevo iPhone, abre <strong>Copias → Restaurar copia</strong> y verifica la restauración antes de borrar nada en el antiguo.</li>
            </ol>
            <p className="mt-1.5 text-[12.5px] italic text-ink-muted">
              El retrato de bienvenida, el PIN y el tema se guardan solo en cada dispositivo. En iPhone, el almacenamiento de la app instalada en la pantalla de inicio puede estar separado del de Safari y la clonación normal del teléfono no garantiza transferir el álbum; usa siempre una copia <span className="not-italic text-ink-body">{BACKUP_FILE_EXTENSION}</span>.
            </p>
          </div>
        </form>
      )}

      {/* ── Restaurar copia cifrada ── */}
      {section === 'restore' && (
        <div className="space-y-4">
          <p className="font-editorial text-[15px] leading-relaxed text-ink-body">
            Instrucciones: elige tu archivo <span className="text-accent-bright">{BACKUP_FILE_EXTENSION}</span>, introduce su contraseña para validar la integridad y después decide si prefieres combinarlo o reemplazar tu álbum actual.
          </p>

          <input
            ref={restoreInputRef}
            type="file"
            accept=".rdlbackup,application/octet-stream,application/json"
            onChange={handlePickRestoreFile}
            className="hidden"
            aria-label="Seleccionar archivo de copia cifrada"
            data-testid="backup-restore-file-input"
          />

          <button
            type="button"
            onClick={() => restoreInputRef.current?.click()}
            className="press-feedback flex min-h-[50px] w-full items-center justify-center gap-2.5 border border-dashed border-accent/45 bg-surface-soft px-4 font-editorial text-[15.5px] text-accent-bright hover:border-accent"
          >
            <Upload className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
            <span className="truncate">
              {restoreFile ? restoreFile.name : 'Elegir archivo de copia (.rdlbackup)'}
            </span>
          </button>

          {!pendingPreview && (
            <form onSubmit={handleValidateRestore} className="space-y-3" noValidate>
              <div>
                <label className="mb-1.5 block font-editorial text-[14px] text-ink-muted">
                  Contraseña de la copia
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                  placeholder="Introduce la contraseña"
                  data-testid="backup-restore-password"
                  className="w-full border-b border-accent/45 bg-transparent py-2 font-editorial text-[16px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={restoreBusy}
                data-testid="backup-validate-btn"
                className="press-feedback inline-flex min-h-[46px] w-full items-center justify-center gap-2 border border-accent/65 bg-surface-raised px-4 font-editorial text-[15.5px] text-ink hover:border-accent disabled:opacity-55"
              >
                {restoreBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                    <span>Descifrando y validando…</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4 stroke-[1.5] text-accent" aria-hidden="true" />
                    <span>Validar copia cifrada</span>
                  </>
                )}
              </button>
            </form>
          )}

          {pendingPreview && (
            <div
              className="space-y-3.5 border border-accent/35 bg-surface-soft p-4"
              data-testid="backup-restore-preview"
            >
              <div>
                <p className="font-editorial text-[13px] tracking-[0.08em] text-accent">
                  Integridad verificada
                </p>
                <p className="mt-1 font-editorial text-[15.5px] text-ink tabular-lining">
                  {pendingPreview.summary.photoCount}{' '}
                  {pendingPreview.summary.photoCount === 1 ? 'elemento' : 'elementos'}
                  {pendingPreview.summary.videoCount > 0 && (
                    <>
                      {' '}· {pendingPreview.summary.videoCount}{' '}
                      {pendingPreview.summary.videoCount === 1 ? 'vídeo' : 'vídeos'}
                    </>
                  )}{' '}
                  · {pendingPreview.summary.favoriteCount}{' '}
                  {pendingPreview.summary.favoriteCount === 1 ? 'favorito' : 'favoritos'} ·{' '}
                  {pendingPreview.summary.locatedCount} con GPS
                </p>
                <p className="mt-1 font-editorial text-[13.5px] text-ink-muted">
                  Creada el{' '}
                  {new Date(pendingPreview.summary.exportedAt).toLocaleDateString('es-ES', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </p>
              </div>

              {!confirmReplaceStep ? (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    disabled={restoreBusy}
                    onClick={() => handleExecuteRestore('merge')}
                    data-testid="backup-restore-merge-btn"
                    className="press-feedback inline-flex min-h-[46px] w-full items-center justify-center gap-2 border border-accent/65 bg-surface-selected px-4 font-editorial text-[15.5px] text-ink hover:border-accent disabled:opacity-55"
                  >
                    {restoreBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                        <span>Combinando copia…</span>
                      </>
                    ) : (
                      <span>Combinar con mi álbum actual</span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={restoreBusy}
                    onClick={() => setConfirmReplaceStep(true)}
                    data-testid="backup-restore-replace-step-btn"
                    className="press-feedback min-h-[44px] w-full border border-danger-border/50 px-4 font-editorial text-[15px] text-danger-text hover:border-danger-text"
                  >
                    Reemplazar álbum actual…
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 border-t border-danger-border/35 pt-3">
                  <p className="font-editorial text-[14.5px] leading-snug text-danger-text">
                    Confirmación final: reemplazar sustituirá tus capítulos actuales por los de esta copia. Si la operación falla, tu álbum previo se conservará intacto.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={restoreBusy}
                      onClick={() => setConfirmReplaceStep(false)}
                      className="press-feedback min-h-[44px] flex-1 border border-ink/18 font-editorial text-[14.5px] text-ink-body"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={restoreBusy}
                      onClick={() => handleExecuteRestore('replace')}
                      data-testid="backup-restore-replace-confirm-btn"
                      className="press-feedback min-h-[44px] flex-1 border border-danger-border/70 bg-danger-bg/85 font-editorial text-[14.5px] text-danger-bright"
                    >
                      {restoreBusy ? 'Restaurando…' : 'Sí, reemplazar'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {restoreError && (
            <p
              role="alert"
              data-testid="backup-restore-error"
              className="font-editorial text-[14.5px] leading-snug text-danger-text"
            >
              {restoreError}
            </p>
          )}
          {restoreSuccess && (
            <p
              data-testid="backup-restore-success"
              className="font-editorial text-[14.5px] text-accent-bright"
            >
              {restoreSuccess}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
