import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { PhotoItem } from '../types/album';
import { formatVideoDuration, isVideoItem } from '../utils/mediaHelpers';
import {
  getViewerAssetKey,
  resolveNextPointerStart,
  resolveViewerDisplaySrc,
  resolveViewerPointerAction,
  shouldAllowViewerClickClose,
  shouldRenderTurningPage,
  suppressFollowingGhostClick,
  type ViewerPointerStart,
} from '../utils/viewerGestures';

interface PhotoViewerProps {
  isOpen: boolean;
  photos: PhotoItem[];
  currentIndex: number;
  turnDirection?: 'next' | 'prev' | null;
  turnToken?: number;
  onClose: () => void;
  onNavigate: (direction: 'prev' | 'next') => void;
  resolveOriginalPhotoUrl: (photo: PhotoItem) => Promise<string>;
}

interface TurningPageState {
  photoId: string;
  assetKey: string;
  src: string;
  direction: 'next' | 'prev';
  token: number;
}

interface DisplayedSnapshot {
  photoId: string;
  assetKey: string;
  isVideo: boolean;
  src: string;
}

const PAGE_TURN_SAFETY_MS = 380;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function PhotoViewer({
  isOpen,
  photos,
  currentIndex,
  turnDirection = null,
  turnToken = 0,
  onClose,
  onNavigate,
  resolveOriginalPhotoUrl,
}: PhotoViewerProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const swipeStartRef = useRef<ViewerPointerStart | null>(null);
  const cleanupGestureListenersRef = useRef<(() => void) | null>(null);

  // Guardamos fallos y URLs resueltas por clave estable de recurso (`id:storageKey`)
  // para evitar arrastrar errores o URLs revocadas tras reemplazar una fotografía.
  const [failedSignature, setFailedSignature] = useState<string | null>(null);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [turningPage, setTurningPage] = useState<TurningPageState | null>(null);

  // Estado del reproductor editorial de vídeo integrado.
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoVolume, setVideoVolume] = useState(0.85);
  const [isVideoMuted, setIsVideoMuted] = useState(false);
  const [videoErrorSignature, setVideoErrorSignature] = useState<string | null>(null);

  const prevDisplayedRef = useRef<DisplayedSnapshot | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const localTurnTokenRef = useRef(0);
  const activeTurnTokenRef = useRef<number | null>(null);
  const openedAtRef = useRef<number>(0);
  const lastSwipeHandledAtRef = useRef<number>(0);

  const photo = photos[currentIndex];
  const photoAssetKey = photo ? getViewerAssetKey(photo) : '';
  const isCurrentVideo = Boolean(photo && isVideoItem(photo));
  const hasMultiple = photos.length > 1;

  const cancelTurnTransition = useCallback((targetToken?: number) => {
    if (targetToken !== undefined && activeTurnTokenRef.current !== targetToken) {
      return;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    activeTurnTokenRef.current = null;
    setTurningPage(null);
  }, []);

  const pauseAndResetVideo = useCallback(() => {
    const el = videoRef.current;
    if (el) {
      try {
        el.pause();
      } catch {
        // Ignorar si el navegador bloqueó la operación durante el desmontaje.
      }
    }
    setIsVideoPlaying(false);
  }, []);

  const clearActiveGesture = useCallback(() => {
    if (cleanupGestureListenersRef.current) {
      cleanupGestureListenersRef.current();
      cleanupGestureListenersRef.current = null;
    }
    swipeStartRef.current = null;
  }, []);

  // Restablece el estado al cambiar de fotografía y ejecuta la vuelta de hoja en capas aisladas.
  useEffect(() => {
    clearActiveGesture();
    setVideoTime(0);
    setVideoDuration(photo?.durationSeconds ?? 0);
    setIsVideoPlaying(false);

    if (!isOpen || !photo) {
      pauseAndResetVideo();
      cancelTurnTransition();
      prevDisplayedRef.current = null;
      return;
    }

    const prev = prevDisplayedRef.current;
    const currentIsVideo = isVideoItem(photo);
    const currentSrc = resolveViewerDisplaySrc(photo, resolvedUrls);
    const currentAssetKey = getViewerAssetKey(photo);

    const shouldAnimateTurn =
      Boolean(prev) &&
      prev!.photoId !== photo.id &&
      prev!.assetKey !== currentAssetKey &&
      !prev!.isVideo &&
      !currentIsVideo &&
      Boolean(prev!.src) &&
      !prefersReducedMotion();

    if (shouldAnimateTurn && prev) {
      const nextToken =
        turnToken > 0
          ? Math.max(turnToken, localTurnTokenRef.current + 1)
          : localTurnTokenRef.current + 1;
      localTurnTokenRef.current = nextToken;

      const direction: 'next' | 'prev' = turnDirection === 'prev' ? 'prev' : 'next';
      if (fadeTimerRef.current !== null) {
        window.clearTimeout(fadeTimerRef.current);
      }
      activeTurnTokenRef.current = nextToken;
      setTurningPage({
        photoId: prev.photoId,
        assetKey: prev.assetKey,
        src: prev.src,
        direction,
        token: nextToken,
      });
      // Temporizador de seguridad: garantiza que ninguna hoja quede bloqueada ni superpuesta.
      fadeTimerRef.current = window.setTimeout(() => {
        cancelTurnTransition(nextToken);
      }, PAGE_TURN_SAFETY_MS);
    } else {
      cancelTurnTransition();
    }

    if (currentSrc) {
      prevDisplayedRef.current = {
        photoId: photo.id,
        assetKey: currentAssetKey,
        isVideo: currentIsVideo,
        src: currentSrc,
      };
    } else {
      prevDisplayedRef.current = null;
    }
  }, [
    photo?.id,
    photoAssetKey,
    isOpen,
    turnDirection,
    turnToken,
    pauseAndResetVideo,
    cancelTurnTransition,
    clearActiveGesture,
  ]);

  // Mantiene sincronizada la última URL resuelta del elemento actual para el giro de página.
  useEffect(() => {
    if (!isOpen || !photo) {
      return;
    }
    const currentSrc = resolveViewerDisplaySrc(photo, resolvedUrls);
    if (currentSrc) {
      prevDisplayedRef.current = {
        photoId: photo.id,
        assetKey: getViewerAssetKey(photo),
        isVideo: isVideoItem(photo),
        src: currentSrc,
      };
    }
  }, [isOpen, photo, resolvedUrls]);

  // Recuperación garantizada ante pérdida de foco, cambio de pestaña o desmontaje.
  useEffect(() => {
    if (!isOpen) {
      openedAtRef.current = 0;
      lastSwipeHandledAtRef.current = 0;
      return;
    }
    openedAtRef.current = performance.now();
    lastSwipeHandledAtRef.current = 0;

    const handleRecover = () => {
      clearActiveGesture();
      cancelTurnTransition();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        pauseAndResetVideo();
        handleRecover();
      }
    };

    window.addEventListener('blur', handleRecover);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('blur', handleRecover);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      handleRecover();
      pauseAndResetVideo();
    };
  }, [isOpen, cancelTurnTransition, clearActiveGesture, pauseAndResetVideo]);

  // Sincroniza volumen y silencio con el elemento <video>.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) {
      return;
    }
    el.volume = videoVolume;
    el.muted = isVideoMuted;
  }, [videoVolume, isVideoMuted, photoAssetKey, isOpen]);

  // Hidratación diferida del original y precarga silenciosa de las fotos vecinas por `assetKey`.
  useEffect(() => {
    if (!isOpen || photos.length === 0) {
      return;
    }
    let active = true;
    const candidateIndices = [currentIndex];
    if (photos.length > 1) {
      candidateIndices.push((currentIndex + 1) % photos.length);
      candidateIndices.push((currentIndex - 1 + photos.length) % photos.length);
    }

    for (const idx of new Set(candidateIndices)) {
      const candidate = photos[idx];
      if (!candidate?.storageKey) {
        continue;
      }
      const key = getViewerAssetKey(candidate);
      resolveOriginalPhotoUrl(candidate).then((url) => {
        if (active && url) {
          setResolvedUrls((prev) =>
            prev[key] === url ? prev : { ...prev, [key]: url },
          );
        }
      });
    }

    return () => {
      active = false;
    };
  }, [isOpen, currentIndex, photos, resolveOriginalPhotoUrl]);

  const handleCloseViewerSafe = useCallback(
    (ghostClickOrigin?: { clientX: number; clientY: number }) => {
      clearActiveGesture();
      cancelTurnTransition();
      pauseAndResetVideo();
      if (ghostClickOrigin) {
        suppressFollowingGhostClick(ghostClickOrigin.clientX, ghostClickOrigin.clientY);
      }
      onClose();
    },
    [cancelTurnTransition, clearActiveGesture, pauseAndResetVideo, onClose],
  );

  // Bloqueo del scroll del documento y atajos de teclado (Escape, flechas, espacio en vídeo).
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleCloseViewerSafe();
      } else if (event.key === 'ArrowRight' && hasMultiple) {
        event.preventDefault();
        cancelTurnTransition();
        pauseAndResetVideo();
        onNavigate('next');
      } else if (event.key === 'ArrowLeft' && hasMultiple) {
        event.preventDefault();
        cancelTurnTransition();
        pauseAndResetVideo();
        onNavigate('prev');
      } else if (event.key === ' ' && isCurrentVideo && videoRef.current) {
        event.preventDefault();
        const el = videoRef.current;
        if (el.paused) {
          void el.play().catch(() => {});
        } else {
          el.pause();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    stageRef.current?.focus({ preventScroll: true });

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    isOpen,
    hasMultiple,
    isCurrentVideo,
    handleCloseViewerSafe,
    onNavigate,
    cancelTurnTransition,
    pauseAndResetVideo,
  ]);

  const finishPointerGesture = useCallback(
    (event: PointerEvent) => {
      const start = swipeStartRef.current;
      const { action, matched } = resolveViewerPointerAction(
        start,
        {
          pointerId: event.pointerId,
          clientX: event.clientX,
          clientY: event.clientY,
          now: performance.now(),
        },
        {
          isVideo: isCurrentVideo,
          hasMultiple,
        },
      );
      if (!matched) {
        return;
      }
      clearActiveGesture();

      if (action === 'toggle-video') {
        const el = videoRef.current;
        if (el) {
          if (el.paused) {
            void el.play().catch(() => {});
          } else {
            el.pause();
          }
        }
      } else if (action === 'close') {
        handleCloseViewerSafe({
          clientX: event.clientX,
          clientY: event.clientY,
        });
      } else if (action === 'next' && hasMultiple) {
        lastSwipeHandledAtRef.current = performance.now();
        cancelTurnTransition();
        pauseAndResetVideo();
        onNavigate('next');
      } else if (action === 'prev' && hasMultiple) {
        lastSwipeHandledAtRef.current = performance.now();
        cancelTurnTransition();
        pauseAndResetVideo();
        onNavigate('prev');
      }
    },
    [
      cancelTurnTransition,
      clearActiveGesture,
      handleCloseViewerSafe,
      hasMultiple,
      isCurrentVideo,
      onNavigate,
      pauseAndResetVideo,
    ],
  );

  const cancelPointerGesture = useCallback(
    (event: PointerEvent) => {
      if (swipeStartRef.current?.pointerId === event.pointerId) {
        clearActiveGesture();
      }
      cancelTurnTransition();
    },
    [cancelTurnTransition, clearActiveGesture],
  );

  // Gestos sin desplazamiento ni zoom mediante listeners en fase de captura en window.
  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest('[data-testid="viewer-video-controls"]') ||
        target?.closest('[data-testid="viewer-video-topbar"]')
      ) {
        return;
      }
      const next = resolveNextPointerStart(swipeStartRef.current, {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        isPrimary: event.isPrimary,
        pointerType: event.pointerType,
        button: event.button,
        now: performance.now(),
      });
      if (!next || next === swipeStartRef.current) {
        return;
      }
      clearActiveGesture();
      swipeStartRef.current = next;

      const onWindowPointerUp = (ev: PointerEvent) => finishPointerGesture(ev);
      const onWindowPointerCancel = (ev: PointerEvent) => cancelPointerGesture(ev);
      window.addEventListener('pointerup', onWindowPointerUp, true);
      window.addEventListener('pointercancel', onWindowPointerCancel, true);
      cleanupGestureListenersRef.current = () => {
        window.removeEventListener('pointerup', onWindowPointerUp, true);
        window.removeEventListener('pointercancel', onWindowPointerCancel, true);
      };
    },
    [cancelPointerGesture, clearActiveGesture, finishPointerGesture],
  );

  // Respaldo para toques estacionarios si Android Chrome cancela el puntero antes de `pointerup`.
  const handleStageClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      const canClose = shouldAllowViewerClickClose({
        isVideo: isCurrentVideo,
        isVideoControlsTarget: Boolean(
          target?.closest('[data-testid="viewer-video-controls"]') ||
            target?.closest('[data-testid="viewer-video-topbar"]'),
        ),
        openedAt: openedAtRef.current,
        lastSwipeHandledAt: lastSwipeHandledAtRef.current,
        now: performance.now(),
      });
      if (!canClose) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      handleCloseViewerSafe({
        clientX: event.clientX,
        clientY: event.clientY,
      });
    },
    [handleCloseViewerSafe, isCurrentVideo],
  );

  if (!isOpen || !photo) {
    return null;
  }

  const displaySrc = resolveViewerDisplaySrc(photo, resolvedUrls);
  const currentFailureSignature = `${photoAssetKey}|${displaySrc}`;
  const mediaFailed = isCurrentVideo
    ? videoErrorSignature === currentFailureSignature || Boolean(photo.loadError) || !displaySrc
    : failedSignature === currentFailureSignature || Boolean(photo.loadError) || !displaySrc;

  // Garantía estricta: jamás renderizar una hoja saliente que coincida con la foto activa.
  const activeTurningPage = shouldRenderTurningPage(turningPage, photo)
    ? turningPage
    : null;

  const activeTransitionAttr = activeTurningPage
    ? activeTurningPage.direction === 'next'
      ? 'page-turn-next'
      : 'page-turn-prev'
    : 'steady';

  const effectiveVideoDuration =
    videoDuration > 0 ? videoDuration : photo.durationSeconds ?? 0;

  return (
    <div
      ref={stageRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={isCurrentVideo ? 'Reproductor de vídeo a pantalla completa' : 'Visor de fotografías a pantalla completa'}
      data-testid="photo-viewer"
      data-media-type={isCurrentVideo ? 'video' : 'image'}
      data-fixed-viewer="true"
      data-photo-id={photo.id}
      data-asset-key={photoAssetKey}
      data-photo-index={currentIndex}
      data-active-src={displaySrc}
      data-turning-photo-id={activeTurningPage?.photoId ?? ''}
      data-transition={activeTransitionAttr}
      data-turn-direction={activeTurningPage?.direction ?? ''}
      className="fixed inset-0 z-50 flex h-dvh w-screen touch-none select-none items-center justify-center overflow-hidden bg-viewer outline-none animate-viewer-backdrop"
      onPointerDown={handlePointerDown}
      onClick={handleStageClick}
    >
      {/* Escenario fijo y centrado: capas aisladas para impedir solapamientos 3D */}
      <div className="viewer-page-stage relative flex h-full w-full touch-none items-center justify-center overflow-hidden bg-viewer">
        {isCurrentVideo ? (
          <div
            className="flex h-full w-full touch-none flex-col bg-viewer"
            data-testid="viewer-video-stage"
          >
            {/* Barra superior discreta exclusiva del reproductor de vídeo */}
            <div
              data-testid="viewer-video-topbar"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerMove={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className="flex w-full shrink-0 items-center justify-start bg-viewer px-3 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2 sm:px-5"
            >
              <button
                type="button"
                data-testid="video-viewer-back-btn"
                aria-label="Volver al álbum"
                title="Volver al álbum"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleCloseViewerSafe({
                    clientX: e.clientX,
                    clientY: e.clientY,
                  });
                }}
                className="press-feedback inline-flex h-11 w-11 items-center justify-center text-ink-body/85 transition-colors hover:text-accent focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <ArrowLeft className="h-5 w-5 stroke-[1.6]" aria-hidden="true" />
              </button>
            </div>

            {!mediaFailed ? (
              <>
                {/* Área central flexible: vídeo siempre completo, centrado y sin recortes ni controles encima */}
                <div
                  data-testid="viewer-video-frame"
                  className="flex min-h-0 w-full flex-1 touch-none items-center justify-center overflow-hidden bg-viewer sm:px-5"
                >
                  <video
                    key={photoAssetKey}
                    ref={videoRef}
                    src={displaySrc}
                    poster={photo.thumbnailUrl || undefined}
                    playsInline
                    preload="metadata"
                    data-testid="viewer-video-element"
                    onPlay={() => setIsVideoPlaying(true)}
                    onPause={() => setIsVideoPlaying(false)}
                    onEnded={() => setIsVideoPlaying(false)}
                    onTimeUpdate={(e) => setVideoTime(e.currentTarget.currentTime)}
                    onLoadedMetadata={(e) => {
                      const dur = e.currentTarget.duration;
                      if (Number.isFinite(dur) && dur > 0) {
                        setVideoDuration(dur);
                      }
                    }}
                    onError={() => setVideoErrorSignature(currentFailureSignature)}
                    className="h-full w-full max-h-full max-w-full touch-none object-contain"
                  />
                </div>

                {/* Zona de controles dedicada debajo del vídeo, fuera del encuadre */}
                <div
                  data-testid="viewer-video-controls"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerMove={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full shrink-0 bg-viewer px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5"
                >
                  <div className="mx-auto flex w-full max-w-[640px] flex-nowrap items-center gap-2 border border-accent/28 bg-surface px-2.5 py-2 sm:gap-3 sm:px-3.5 sm:py-2.5">
                    <button
                      type="button"
                      data-testid="video-play-toggle"
                      onClick={() => {
                        const el = videoRef.current;
                        if (!el) return;
                        if (el.paused) {
                          void el.play().catch(() => {});
                        } else {
                          el.pause();
                        }
                      }}
                      aria-label={isVideoPlaying ? 'Pausar vídeo' : 'Reproducir vídeo'}
                      className="press-feedback inline-flex h-10 w-10 shrink-0 items-center justify-center border border-accent/45 text-accent hover:border-accent hover:text-ink"
                    >
                      {isVideoPlaying ? (
                        <Pause className="h-4 w-4 stroke-[1.7]" aria-hidden="true" />
                      ) : (
                        <Play className="h-4 w-4 translate-x-[1px] stroke-[1.7]" aria-hidden="true" />
                      )}
                    </button>

                    <span
                      className="font-editorial w-10 shrink-0 text-right text-[13.5px] text-ink-body tabular-lining"
                      data-testid="video-time-current"
                    >
                      {formatVideoDuration(videoTime)}
                    </span>

                    <input
                      type="range"
                      min={0}
                      max={effectiveVideoDuration > 0 ? effectiveVideoDuration : 1}
                      step={0.1}
                      value={Math.min(videoTime, effectiveVideoDuration > 0 ? effectiveVideoDuration : 1)}
                      onChange={(e) => {
                        const nextTime = Number(e.target.value);
                        setVideoTime(nextTime);
                        if (videoRef.current) {
                          videoRef.current.currentTime = nextTime;
                        }
                      }}
                      aria-label="Posición de reproducción del vídeo"
                      data-testid="video-seek-bar"
                      className="h-1 min-w-[72px] flex-1 cursor-pointer appearance-none bg-slider-track accent-accent"
                    />

                    <span
                      className="font-editorial w-10 shrink-0 text-[13.5px] text-ink-muted tabular-lining"
                      data-testid="video-time-duration"
                    >
                      {formatVideoDuration(effectiveVideoDuration)}
                    </span>

                    <button
                      type="button"
                      data-testid="video-mute-toggle"
                      onClick={() => setIsVideoMuted((prev) => !prev)}
                      aria-label={isVideoMuted ? 'Activar sonido' : 'Silenciar vídeo'}
                      className="press-feedback inline-flex h-9 w-9 shrink-0 items-center justify-center text-accent/90 hover:text-ink"
                    >
                      {isVideoMuted || videoVolume === 0 ? (
                        <VolumeX className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-4 w-4 stroke-[1.6]" aria-hidden="true" />
                      )}
                    </button>

                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isVideoMuted ? 0 : videoVolume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setVideoVolume(v);
                        if (v > 0 && isVideoMuted) {
                          setIsVideoMuted(false);
                        }
                      }}
                      aria-label="Volumen del vídeo"
                      data-testid="video-volume-slider"
                      className="hidden h-1 w-16 cursor-pointer appearance-none bg-slider-track accent-accent sm:block"
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="flex min-h-0 w-full flex-1 items-center justify-center px-6">
                <div
                  data-testid="video-playback-error"
                  className="max-w-sm border border-accent/28 bg-surface px-6 py-5 text-center"
                >
                  <p className="font-editorial text-[18px] text-ink">
                    No se puede reproducir este vídeo aquí
                  </p>
                  <p className="mt-2 font-editorial text-[14.5px] leading-relaxed text-ink-muted">
                    El archivo sigue guardado de forma privada en tu dispositivo, pero este navegador no admite su códec.
                  </p>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Hoja saliente al retroceder: capa plana z-10 completamente aislada */}
            {activeTurningPage && activeTurningPage.direction === 'prev' && (
              <div
                key={`under-prev-${activeTurningPage.token}`}
                aria-hidden="true"
                data-testid="viewer-underlay-prev"
                className="viewer-page-underlay pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-viewer"
              >
                <img
                  src={activeTurningPage.src}
                  alt=""
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="h-full w-full max-h-full max-w-full object-contain opacity-95"
                />
              </div>
            )}

            {/* Capa activa aislada: siempre por encima (z-20) al retroceder y estable al terminar */}
            <div
              data-testid="viewer-active-layer"
              className={`viewer-layer-isolated relative flex h-full w-full touch-none items-center justify-center ${
                activeTurningPage?.direction === 'prev' ? 'z-20' : 'z-10'
              }`}
            >
              <div
                key={photoAssetKey}
                onAnimationEnd={(e) => {
                  if (e.target !== e.currentTarget || !activeTurningPage) {
                    return;
                  }
                  if (activeTurningPage.direction === 'prev') {
                    cancelTurnTransition(activeTurningPage.token);
                  }
                }}
                className={`relative flex h-full w-full touch-none items-center justify-center bg-viewer ${
                  activeTurningPage
                    ? activeTurningPage.direction === 'prev'
                      ? 'animate-viewer-page-in-prev shadow-[18px_0_46px_var(--theme-shadow)]'
                      : 'animate-viewer-page-under-reveal'
                    : 'opacity-100'
                }`}
              >
                {!mediaFailed ? (
                  <img
                    key={photoAssetKey}
                    src={displaySrc}
                    alt={photo.alt}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedSignature(currentFailureSignature)}
                    className="h-full w-full max-h-full max-w-full touch-none object-contain"
                  />
                ) : (
                  <span className="font-editorial text-[17px] italic text-ink-muted">
                    Fotografía local no disponible
                  </span>
                )}
                {activeTurningPage && activeTurningPage.direction === 'prev' && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-viewer/55 via-transparent to-viewer/25 animate-viewer-shadow-sweep"
                  />
                )}
              </div>
            </div>

            {/* Hoja saliente al avanzar: capa aislada z-20 girando suavemente sobre el lomo izquierdo */}
            {activeTurningPage && activeTurningPage.direction === 'next' && (
              <div
                key={`out-next-${activeTurningPage.token}`}
                aria-hidden="true"
                data-testid="viewer-overlay-next"
                onAnimationEnd={(e) => {
                  if (e.target === e.currentTarget) {
                    cancelTurnTransition(activeTurningPage.token);
                  }
                }}
                className="viewer-layer-isolated pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-viewer shadow-[20px_0_50px_var(--theme-shadow)] animate-viewer-page-out-next"
              >
                <img
                  src={activeTurningPage.src}
                  alt=""
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="h-full w-full max-h-full max-w-full object-contain"
                />
                <div className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-viewer/52 via-transparent to-viewer/62 animate-viewer-shadow-cast" />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
