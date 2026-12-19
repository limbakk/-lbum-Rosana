import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Share2,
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
  RECOMMENDED_ARCHIVE_SHARE_MAX_BYTES,
  formatByteSizeSpanish,
} from '../utils/shareHelpers';

interface BackupShareTabProps {
  albums: AlbumSection[];
  initialChapterId?: string | null;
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

function canShareFile(blob: Blob, filename: string): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  try {
    const file = new File([blob], filename, { type: 'application/octet-stream' });
    return typeof navigator.canShare === 'function'
      ? navigator.canShare({ files: [file] })
      : false;
  } catch {
    return false;
  }
}

export function BackupShareTab({
  albums,
  initialChapterId = null,
  onExportBackup,
  onRestoreBackup,
  onNotify,
}: BackupShareTabProps) {
  const populatedChapters = useMemo(
    () => albums.filter((album) => album.photos.length > 0),
    [albums],
  );
  const [section, setSection] = useState<'export' | 'restore'>('export');

  // Estado de exportación y compartición privada
  const [scope, setScope] = useState<BackupScope>(() =>
    initialChapterId ? 'chapter' : 'full',
  );
  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    () => initialChapterId ?? populatedChapters[0]?.id ?? '',
  );
  const [includeLocations, setIncludeLocations] = useState(false);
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
    shareSupported: boolean;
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
        rows.push({
          id: photo.id,
          albumTitle: title,
          label: photo.caption.trim() || `Fotografía ${idx + 1}`,
          thumb: photo.thumbnailUrl || photo.src,
          isFavorite: Boolean(photo.isFavorite),
        });
      });
    }
    return rows;
  }, [albums]);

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
    if (scope === 'chapter' && !selectedChapterId) {
      setExportError('Selecciona un capítulo con fotografías para compartir.');
      return;
    }

    setExportBusy(true);
    try {
      const result = await onExportBackup(scope, exportPassA, selectedIds, {
        chapterId: scope === 'chapter' ? selectedChapterId : undefined,
        includeLocations,
      });
      const shareSupported = canShareFile(result.blob, result.filename);
      setLastExport({
        blob: result.blob,
        filename: result.filename,
        byteSize: result.blob.size,
        shareSupported,
      });
      triggerBlobDownload(result.blob, result.filename);
      setExportPassA('');
      setExportPassB('');
      const sizeText = formatByteSizeSpanish(result.blob.size);
      const gpsNote = includeLocations
        ? ' Incluye coordenadas GPS confirmadas.'
        : ' Ubicaciones GPS excluidas.';
      setExportSuccess(
        `Copia cifrada descargada (${result.photoCount} ${
          result.photoCount === 1 ? 'fotografía' : 'fotografías'
        } · ${sizeText}).${gpsNote} Guarda la contraseña: no puede recuperarse si se olvida.`,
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

  const handleNativeShare = async () => {
    if (!lastExport) {
      return;
    }
    try {
      const file = new File([lastExport.blob], lastExport.filename, {
        type: 'application/octet-stream',
      });
      await navigator.share({
        title: 'Copia privada — Rosana Díaz López',
        text: 'Archivo fotográfico cifrado con contraseña. Envía la contraseña por un canal distinto.',
        files: [file],
      });
      onNotify('Archivo compartido mediante el menú del dispositivo.');
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return;
      }
      setExportError(
        'No se pudo abrir el menú de compartir o la aplicación elegida no admite este archivo o tamaño. Puedes enviarlo manualmente tras descargarlo.',
      );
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
      {/* Selector interno entre Exportar/Compartir y Restaurar */}
      <div className="flex gap-2 border-b border-[#f2ebdc]/10 pb-3">
        <button
          type="button"
          onClick={() => {
            setSection('export');
            setRestoreError(null);
          }}
          data-testid="backup-mode-export"
          className={`press-feedback min-h-[42px] flex-1 border font-editorial text-[15px] transition-colors ${
            section === 'export'
              ? 'border-[#c2a266]/70 bg-[#17140f] text-[#f2ebdc]'
              : 'border-[#f2ebdc]/12 text-[#a19784] hover:text-[#f2ebdc]'
          }`}
        >
          Exportar y compartir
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
              ? 'border-[#c2a266]/70 bg-[#17140f] text-[#f2ebdc]'
              : 'border-[#f2ebdc]/12 text-[#a19784] hover:text-[#f2ebdc]'
          }`}
        >
          Restaurar copia
        </button>
      </div>

      {/* ── Exportar copia cifrada / compartir ── */}
      {section === 'export' && (
        <form onSubmit={handleGenerateExport} className="space-y-4" noValidate>
          <p className="font-editorial text-[15px] leading-relaxed text-[#cfc6b3]">
            Crea un archivo <span className="text-[#e5d2ab]">{BACKUP_FILE_EXTENSION}</span> cifrado con contraseña (AES-256-GCM) que conserva fotos originales, capítulos, pies, favoritos y ubicaciones.
          </p>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => setScope('full')}
              data-testid="export-scope-full"
              className={`press-feedback min-h-[42px] whitespace-nowrap border px-2 font-editorial text-[13.5px] sm:text-[14px] ${
                scope === 'full'
                  ? 'border-[#c2a266]/65 bg-[#17140f] text-[#f2ebdc]'
                  : 'border-[#f2ebdc]/12 text-[#a19784]'
              }`}
            >
              Álbum
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('chapter');
                if (!selectedChapterId && populatedChapters[0]) {
                  setSelectedChapterId(populatedChapters[0].id);
                }
              }}
              data-testid="export-scope-chapter"
              className={`press-feedback min-h-[42px] whitespace-nowrap border px-2 font-editorial text-[13.5px] sm:text-[14px] ${
                scope === 'chapter'
                  ? 'border-[#c2a266]/65 bg-[#17140f] text-[#f2ebdc]'
                  : 'border-[#f2ebdc]/12 text-[#a19784]'
              }`}
            >
              Capítulo
            </button>
            <button
              type="button"
              onClick={() => setScope('selected')}
              data-testid="export-scope-selected"
              className={`press-feedback min-h-[42px] whitespace-nowrap border px-2 font-editorial text-[13.5px] sm:text-[14px] ${
                scope === 'selected'
                  ? 'border-[#c2a266]/65 bg-[#17140f] text-[#f2ebdc]'
                  : 'border-[#f2ebdc]/12 text-[#a19784]'
              }`}
            >
              Selección
            </button>
          </div>

          {scope === 'chapter' && (
            <div>
              <label
                htmlFor="backup-chapter-select"
                className="mb-1.5 block font-editorial text-[14px] text-[#a19784]"
              >
                Capítulo para cifrar y compartir
              </label>
              {populatedChapters.length === 0 ? (
                <p className="border border-[#f2ebdc]/12 bg-[#0b0a08] p-3 text-center font-editorial text-[14px] italic text-[#9c927f]">
                  Todavía no hay capítulos con fotografías.
                </p>
              ) : (
                <select
                  id="backup-chapter-select"
                  value={selectedChapterId}
                  onChange={(e) => setSelectedChapterId(e.target.value)}
                  data-testid="backup-chapter-select"
                  className="w-full border border-[#c2a266]/35 bg-[#0b0a08] px-3 py-2.5 font-editorial text-[15.5px] text-[#f2ebdc] focus:border-[#c2a266] focus:outline-none"
                >
                  {populatedChapters.map((chapter) => (
                    <option key={chapter.id} value={chapter.id} className="bg-[#0b0a08]">
                      {(chapter.title.trim() || 'Capítulo sin título')} ({chapter.photos.length}{' '}
                      {chapter.photos.length === 1 ? 'foto' : 'fotos'})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {scope === 'selected' && (
            <div className="max-h-44 space-y-1.5 overflow-y-auto border border-[#f2ebdc]/12 bg-[#0b0a08] p-2.5">
              {selectablePhotos.length === 0 ? (
                <p className="py-3 text-center font-editorial text-[14px] italic text-[#9c927f]">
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
                          ? 'border-[#c2a266]/60 bg-[#17140f]'
                          : 'border-transparent hover:border-[#f2ebdc]/15'
                      }`}
                    >
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center border ${
                          checked
                            ? 'border-[#c2a266] bg-[#c2a266] text-[#060605]'
                            : 'border-[#8a806e]'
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
                        <span className="block truncate font-editorial text-[14.5px] text-[#f2ebdc]">
                          {row.label}
                        </span>
                        <span className="block truncate font-editorial text-[12.5px] text-[#9c927f]">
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
            <label className="mb-1.5 block font-editorial text-[14px] text-[#a19784]">
              Contraseña de la copia (mín. {MIN_BACKUP_PASSWORD_LENGTH} caracteres)
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={exportPassA}
              onChange={(e) => setExportPassA(e.target.value)}
              placeholder="Elige una contraseña segura"
              data-testid="backup-export-password"
              className="w-full border-b border-[#c2a266]/45 bg-transparent py-2 font-editorial text-[16px] text-[#f2ebdc] placeholder:text-[#6f6758] focus:border-[#c2a266] focus:outline-none"
            />
          </div>

          <label className="flex cursor-pointer items-start gap-3 border border-[#c2a266]/20 bg-[#12100d] p-3">
            <span className="relative mt-0.5 inline-flex h-4.5 w-4.5 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                checked={includeLocations}
                onChange={(e) => setIncludeLocations(e.target.checked)}
                data-testid="backup-include-locations-checkbox"
                className="peer sr-only"
              />
              <span
                className={`inline-flex h-4.5 w-4.5 items-center justify-center border transition-colors peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#c2a266] ${
                  includeLocations
                    ? 'border-[#c2a266] bg-[#c2a266] text-[#060605]'
                    : 'border-[#c2a266]/45 bg-[#090806]'
                }`}
                aria-hidden="true"
              >
                {includeLocations && <Check className="h-3 w-3 stroke-[2.4]" />}
              </span>
            </span>
            <span className="font-editorial text-[14px] leading-snug text-[#d9d0be]">
              <span className="block text-[#f2ebdc]">
                Incluir ubicaciones GPS guardadas
              </span>
              <span className="mt-0.5 block text-[12.5px] text-[#9e937f]">
                Excluido por defecto para proteger tu privacidad al compartir.
              </span>
            </span>
          </label>

          {includeLocations && (
            <p
              role="note"
              data-testid="backup-location-confirm-warning"
              className="font-editorial text-[13.5px] leading-snug text-[#e5d2ab]"
            >
              Confirmación: la copia cifrada incluirá las coordenadas GPS asignadas a las fotografías exportadas.
            </p>
          )}

          <div>
            <label className="mb-1.5 block font-editorial text-[14px] text-[#a19784]">
              Confirmar contraseña
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={exportPassB}
              onChange={(e) => setExportPassB(e.target.value)}
              placeholder="Repite la contraseña"
              data-testid="backup-export-password-confirm"
              className="w-full border-b border-[#c2a266]/45 bg-transparent py-2 font-editorial text-[16px] text-[#f2ebdc] placeholder:text-[#6f6758] focus:border-[#c2a266] focus:outline-none"
            />
          </div>

          {exportError && (
            <p
              role="alert"
              data-testid="backup-export-error"
              className="font-editorial text-[14.5px] text-[#e29f8f]"
            >
              {exportError}
            </p>
          )}
          {exportSuccess && (
            <p
              data-testid="backup-export-success"
              className="font-editorial text-[14.5px] text-[#d5c39c]"
            >
              {exportSuccess}
            </p>
          )}

          <button
            type="submit"
            disabled={exportBusy}
            data-testid="backup-export-submit"
            className="press-feedback inline-flex min-h-[48px] w-full items-center justify-center gap-2 border border-[#c2a266]/65 bg-[#17140f] px-4 font-editorial text-[16px] text-[#f2ebdc] hover:border-[#c2a266] disabled:opacity-55"
          >
            {exportBusy ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-[#c2a266]" aria-hidden="true" />
                <span>Cifrando copia…</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4 stroke-[1.5] text-[#c2a266]" aria-hidden="true" />
                <span>
                  {scope === 'full'
                    ? 'Descargar copia cifrada'
                    : scope === 'chapter'
                      ? 'Cifrar y compartir capítulo'
                      : 'Exportar selección cifrada'}
                </span>
              </>
            )}
          </button>

          {lastExport && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(lastExport.blob, lastExport.filename)}
                  className="press-feedback inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 border border-[#f2ebdc]/15 px-3 font-editorial text-[14.5px] text-[#e5dcc9] hover:border-[#c2a266]/50"
                >
                  <Download className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
                  <span>Volver a descargar</span>
                </button>
                {lastExport.shareSupported && (
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    data-testid="backup-native-share-btn"
                    className="press-feedback inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 border border-[#c2a266]/50 px-3 font-editorial text-[14.5px] text-[#c2a266] hover:text-[#f2ebdc]"
                  >
                    <Share2 className="h-3.5 w-3.5 stroke-[1.5]" aria-hidden="true" />
                    <span>Compartir archivo</span>
                  </button>
                )}
              </div>
              {lastExport.byteSize > RECOMMENDED_ARCHIVE_SHARE_MAX_BYTES && (
                <p className="font-editorial text-[13.5px] leading-snug text-[#e5d2ab] tabular-lining">
                  Aviso de tamaño ({formatByteSizeSpanish(lastExport.byteSize)}): algunas apps de correo o mensajería limitan archivos grandes; si falla el envío, guárdalo en archivos o compártelo por capítulos.
                </p>
              )}
            </div>
          )}

          <p className="border-t border-[#f2ebdc]/10 pt-3 font-editorial text-[13.5px] leading-relaxed italic text-[#9e937f]">
            Las fotografías locales no aparecen automáticamente en otros dispositivos. Algunas apps pueden no reconocer la extensión <span className="not-italic text-[#cfc6b3]">{BACKUP_FILE_EXTENSION}</span> o limitar su tamaño; en ese caso puedes enviarla como documento y entregar la contraseña por un canal distinto.
          </p>
        </form>
      )}

      {/* ── Restaurar copia cifrada ── */}
      {section === 'restore' && (
        <div className="space-y-4">
          <p className="font-editorial text-[15px] leading-relaxed text-[#cfc6b3]">
            Instrucciones: elige tu archivo <span className="text-[#e5d2ab]">{BACKUP_FILE_EXTENSION}</span>, introduce su contraseña para validar la integridad y después decide si prefieres combinarlo o reemplazar tu álbum actual.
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
            className="press-feedback flex min-h-[50px] w-full items-center justify-center gap-2.5 border border-dashed border-[#c2a266]/45 bg-[#12100d] px-4 font-editorial text-[15.5px] text-[#e5d2ab] hover:border-[#c2a266]"
          >
            <Upload className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
            <span className="truncate">
              {restoreFile ? restoreFile.name : 'Elegir archivo de copia (.rdlbackup)'}
            </span>
          </button>

          {!pendingPreview && (
            <form onSubmit={handleValidateRestore} className="space-y-3" noValidate>
              <div>
                <label className="mb-1.5 block font-editorial text-[14px] text-[#a19784]">
                  Contraseña de la copia
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                  placeholder="Introduce la contraseña"
                  data-testid="backup-restore-password"
                  className="w-full border-b border-[#c2a266]/45 bg-transparent py-2 font-editorial text-[16px] text-[#f2ebdc] placeholder:text-[#6f6758] focus:border-[#c2a266] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={restoreBusy}
                data-testid="backup-validate-btn"
                className="press-feedback inline-flex min-h-[46px] w-full items-center justify-center gap-2 border border-[#c2a266]/65 bg-[#17140f] px-4 font-editorial text-[15.5px] text-[#f2ebdc] hover:border-[#c2a266] disabled:opacity-55"
              >
                {restoreBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-[#c2a266]" aria-hidden="true" />
                    <span>Descifrando y validando…</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4 stroke-[1.5] text-[#c2a266]" aria-hidden="true" />
                    <span>Validar copia cifrada</span>
                  </>
                )}
              </button>
            </form>
          )}

          {pendingPreview && (
            <div
              className="space-y-3.5 border border-[#c2a266]/35 bg-[#13110d] p-4"
              data-testid="backup-restore-preview"
            >
              <div>
                <p className="font-editorial text-[13px] tracking-[0.08em] text-[#c2a266]">
                  Integridad verificada
                </p>
                <p className="mt-1 font-editorial text-[15.5px] text-[#f2ebdc] tabular-lining">
                  {pendingPreview.summary.chapterCount}{' '}
                  {pendingPreview.summary.chapterCount === 1 ? 'capítulo' : 'capítulos'} ·{' '}
                  {pendingPreview.summary.photoCount}{' '}
                  {pendingPreview.summary.photoCount === 1 ? 'fotografía' : 'fotografías'} ·{' '}
                  {pendingPreview.summary.favoriteCount}{' '}
                  {pendingPreview.summary.favoriteCount === 1 ? 'favorita' : 'favoritas'} ·{' '}
                  {pendingPreview.summary.locatedCount} con ubicación
                </p>
                <p className="mt-1 font-editorial text-[13.5px] text-[#a19784]">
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
                    className="press-feedback inline-flex min-h-[46px] w-full items-center justify-center gap-2 border border-[#c2a266]/65 bg-[#1b1812] px-4 font-editorial text-[15.5px] text-[#f2ebdc] hover:border-[#c2a266] disabled:opacity-55"
                  >
                    {restoreBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-[#c2a266]" aria-hidden="true" />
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
                    className="press-feedback min-h-[44px] w-full border border-[#b96858]/50 px-4 font-editorial text-[15px] text-[#e09d8e] hover:border-[#d68c7c]"
                  >
                    Reemplazar álbum actual…
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 border-t border-[#b96858]/30 pt-3">
                  <p className="font-editorial text-[14.5px] leading-snug text-[#f0b4a6]">
                    Confirmación final: reemplazar sustituirá tus capítulos actuales por los de esta copia. Si la operación falla, tu álbum previo se conservará intacto.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={restoreBusy}
                      onClick={() => setConfirmReplaceStep(false)}
                      className="press-feedback min-h-[44px] flex-1 border border-[#f2ebdc]/18 font-editorial text-[14.5px] text-[#d9d0be]"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={restoreBusy}
                      onClick={() => handleExecuteRestore('replace')}
                      data-testid="backup-restore-replace-confirm-btn"
                      className="press-feedback min-h-[44px] flex-1 border border-[#b96858]/70 bg-[#361b16]/85 font-editorial text-[14.5px] text-[#f6dfd9]"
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
              className="font-editorial text-[14.5px] leading-snug text-[#e29f8f]"
            >
              {restoreError}
            </p>
          )}
          {restoreSuccess && (
            <p
              data-testid="backup-restore-success"
              className="font-editorial text-[14.5px] text-[#d5c39c]"
            >
              {restoreSuccess}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
