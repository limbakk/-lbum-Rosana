/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlbumCarousel } from './components/AlbumCarousel';
import { EditorialMasthead } from './components/EditorialMasthead';
import { FavoritesView } from './components/FavoritesView';
import { IntroScreen } from './components/IntroScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PhotoActionSheet } from './components/PhotoActionSheet';
import { PhotoViewer } from './components/PhotoViewer';
import { PinLockScreen } from './components/PinLockScreen';
import { PrivacyAccessSheet } from './components/PrivacyAccessSheet';
import { SaveFeedbackToast } from './components/SaveFeedbackToast';
import { LOCAL_QUOTATIONS } from './data/quotations';
import { INTRO_PORTRAIT_SRC } from './data/seedAlbums';
import { useAlbumStore } from './hooks/useAlbumStore';
import { useAmbientMusic } from './hooks/useAmbientMusic';
import { usePrivacyLock } from './hooks/usePrivacyLock';
import {
  applyAppTheme,
  loadAppPreferences,
  saveAppPreferences,
  type AppPreferences,
  type AppThemeId,
} from './utils/userPreferences';
import {
  clearCustomWelcomePortrait,
  loadCustomWelcomePortrait,
  saveCustomWelcomePortrait,
} from './utils/welcomePortrait';
import type {
  CarouselReturnPosition,
  PhotoItem,
  QuotationEntry,
  UploadFeedbackMessage,
  ViewerState,
} from './types/album';
import {
  computeScrollLeftToCenterItem,
  extractFavoritePhotos,
  getNextViewerIndex,
  pickUniqueQuotation,
  resolveLastViewedPhotoIndex,
} from './utils/albumLogic';
import {
  applyInstantHorizontalScroll,
  applyInstantVerticalScroll,
  computeScrollTopToCenterRect,
  getLiveViewportBounds,
  getSafeAreaInsets,
  runPreOpenAlignment,
} from './utils/carouselPositioning';
import { parseAlbumEntryRoute } from './utils/nfcRouting';

const FAVORITES_VIEWER_KEY = '__favorites__';

const CLOSED_VIEWER: ViewerState = {
  isOpen: false,
  albumId: null,
  photoIndex: 0,
  lastViewedPhotoId: null,
  turnDirection: null,
  turnToken: 0,
  returnPosition: null,
};

interface ActionTargetState {
  albumId: string;
  photoId: string;
  photoIndex: number;
}

let hasPlayedAppLaunchReveal = false;

export default function App() {
  const entryRoute = useMemo(() => {
    if (typeof window === 'undefined') {
      return { isDirectAlbumEntry: false, isCanonicalPath: false, viaNfcParam: false };
    }
    return parseAlbumEntryRoute(
      window.location.pathname,
      window.location.hash,
      window.location.search,
    );
  }, []);

  // La portada/retrato no se muestra automáticamente al iniciar: se abre solo bajo demanda desde la cabecera.
  const [introState, setIntroState] = useState<'closed' | 'open' | 'closing'>('closed');
  const [playLaunchReveal, setPlayLaunchReveal] = useState<boolean>(
    () => !hasPlayedAppLaunchReveal,
  );
  const [customWelcomePortraitUrl, setCustomWelcomePortraitUrl] = useState<string | null>(null);
  const customWelcomePortraitUrlRef = useRef<string | null>(null);
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [privacySheetOpen, setPrivacySheetOpen] = useState(false);
  const [privacySheetTab, setPrivacySheetTab] = useState<'pin' | 'settings'>('settings');
  const [appPreferences, setAppPreferences] = useState<AppPreferences>(() =>
    loadAppPreferences(),
  );
  const [localNotice, setLocalNotice] = useState<UploadFeedbackMessage | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const pendingAlignCleanupRef = useRef<(() => void) | null>(null);
  const pendingRestoreRafRef = useRef<number | null>(null);
  const pendingRestoreCleanupRef = useRef<(() => void) | null>(null);
  const pendingCloseRestoreRef = useRef<{
    albumId: string;
    photoId: string | null;
    photoIndex: number;
    windowScrollY: number;
    scrollLeft: number;
  } | null>(null);

  const privacy = usePrivacyLock();
  const ambientMusic = useAmbientMusic(appPreferences.music, privacy.isLocked);

  useEffect(() => {
    if (!playLaunchReveal || !privacy.isLoaded || privacy.isLocked) {
      return;
    }
    hasPlayedAppLaunchReveal = true;
    const timer = window.setTimeout(() => {
      setPlayLaunchReveal(false);
    }, 660);
    return () => window.clearTimeout(timer);
  }, [playLaunchReveal, privacy.isLoaded, privacy.isLocked]);
  const {
    albums,
    toast,
    dismissToast,
    addPhotosFromFiles,
    replacePhotoFromFile,
    movePhotoToAlbum,
    updateAlbumDetails,
    moveAlbum,
    deletePhoto,
    reorderPhotos,
    toggleFavorite,
    removePhotoLocation,
    removePhotoExifLocation,
    savePhotoManualLocation,
    removePhotoManualLocation,
    exportEncryptedBackup,
    restoreEncryptedBackup,
    resolveOriginalPhotoUrl,
  } = useAlbumStore();
  const [viewer, setViewer] = useState<ViewerState>(CLOSED_VIEWER);
  const [actionTarget, setActionTarget] = useState<ActionTargetState | null>(null);

  // Sincroniza el tema global seleccionado en todo el documento y la barra del navegador.
  useEffect(() => {
    applyAppTheme(appPreferences.theme);
  }, [appPreferences.theme]);

  // Carga el retrato de bienvenida personalizado guardado únicamente en este dispositivo.
  useEffect(() => {
    let active = true;
    loadCustomWelcomePortrait()
      .then((loaded) => {
        if (!active) {
          if (loaded?.url) {
            URL.revokeObjectURL(loaded.url);
          }
          return;
        }
        if (loaded?.url) {
          customWelcomePortraitUrlRef.current = loaded.url;
          setCustomWelcomePortraitUrl(loaded.url);
        }
      })
      .catch(() => {
        // Mantiene la imagen original si el almacenamiento local no está disponible.
      });

    return () => {
      active = false;
      if (customWelcomePortraitUrlRef.current) {
        URL.revokeObjectURL(customWelcomePortraitUrlRef.current);
        customWelcomePortraitUrlRef.current = null;
      }
    };
  }, []);

  const showLocalNotice = useCallback((text: string) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    const msg: UploadFeedbackMessage = {
      id: `notice-${Date.now()}`,
      tone: 'success',
      text,
      dismissible: true,
    };
    setLocalNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setLocalNotice((current) => (current?.id === msg.id ? null : current));
      noticeTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Cierra el visor y paneles abiertos si el álbum se bloquea por inactividad.
  useEffect(() => {
    if (privacy.isLocked) {
      pendingAlignCleanupRef.current?.();
      pendingAlignCleanupRef.current = null;
      pendingCloseRestoreRef.current = null;
      setIntroState('closed');
      setViewer(CLOSED_VIEWER);
      setActionTarget(null);
      setPrivacySheetOpen(false);
      setIsFavoritesOpen(false);
    }
  }, [privacy.isLocked]);

  const scrollerMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const photoButtonMapRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const sessionQuoteSeedRef = useRef<number>(Math.floor(Math.random() * 0xffffffff));
  const assignedQuoteIdsRef = useRef<Set<string>>(new Set());

  const pickQuotation = useCallback(
    (
      albumId: string,
      slotKey: number,
      shuffleOffset: number,
      siblingExcludeIds: Set<string>,
      releaseId?: string,
    ): QuotationEntry => {
      if (releaseId) {
        assignedQuoteIdsRef.current.delete(releaseId);
      }
      const chosen = pickUniqueQuotation(
        LOCAL_QUOTATIONS,
        `${sessionQuoteSeedRef.current}:${albumId}:${slotKey}:${shuffleOffset}`,
        assignedQuoteIdsRef.current,
        siblingExcludeIds,
      );
      assignedQuoteIdsRef.current.add(chosen.id);
      return chosen;
    },
    [],
  );

  const releaseQuotation = useCallback((quoteId: string) => {
    assignedQuoteIdsRef.current.delete(quoteId);
  }, []);

  const handleOpenIntroOverlay = useCallback(() => {
    setIntroState('open');
  }, []);

  const handleRequestCloseIntroOverlay = useCallback(() => {
    setIntroState((current) => (current === 'open' ? 'closing' : current));
  }, []);

  const handleIntroCloseComplete = useCallback(() => {
    setIntroState((current) => (current === 'closing' ? 'closed' : current));
  }, []);

  const handleSaveWelcomePortrait = useCallback(
    async (file: File) => {
      const saved = await saveCustomWelcomePortrait(file);
      const previous = customWelcomePortraitUrlRef.current;
      customWelcomePortraitUrlRef.current = saved.url;
      setCustomWelcomePortraitUrl(saved.url);
      if (previous && previous !== saved.url) {
        URL.revokeObjectURL(previous);
      }
      showLocalNotice('Imagen de bienvenida actualizada en este dispositivo.');
    },
    [showLocalNotice],
  );

  const handleResetWelcomePortrait = useCallback(async () => {
    await clearCustomWelcomePortrait();
    const previous = customWelcomePortraitUrlRef.current;
    customWelcomePortraitUrlRef.current = null;
    setCustomWelcomePortraitUrl(null);
    if (previous) {
      URL.revokeObjectURL(previous);
    }
    showLocalNotice('Imagen de bienvenida original restaurada.');
  }, [showLocalNotice]);

  const registerScroller = useCallback(
    (albumId: string, el: HTMLDivElement | null) => {
      if (el) {
        scrollerMapRef.current.set(albumId, el);
      } else {
        scrollerMapRef.current.delete(albumId);
      }
    },
    [],
  );

  const registerPhotoButton = useCallback(
    (albumId: string, photoId: string, el: HTMLButtonElement | null) => {
      const key = `${albumId}:${photoId}`;
      if (el) {
        photoButtonMapRef.current.set(key, el);
      } else {
        photoButtonMapRef.current.delete(key);
      }
    },
    [],
  );

  const cancelPendingAlign = useCallback(() => {
    if (pendingAlignCleanupRef.current) {
      pendingAlignCleanupRef.current();
      pendingAlignCleanupRef.current = null;
    }
  }, []);

  const cancelPendingRestore = useCallback(() => {
    if (pendingRestoreRafRef.current !== null) {
      window.cancelAnimationFrame(pendingRestoreRafRef.current);
      pendingRestoreRafRef.current = null;
    }
    if (pendingRestoreCleanupRef.current) {
      pendingRestoreCleanupRef.current();
      pendingRestoreCleanupRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingAlign();
      cancelPendingRestore();
    };
  }, [cancelPendingAlign, cancelPendingRestore]);

  const alignAndOpenViewer = useCallback(
    (position: CarouselReturnPosition) => {
      cancelPendingAlign();
      cancelPendingRestore();
      pendingCloseRestoreRef.current = null;

      const targetPhotoId = position.photoId ?? null;
      const triggerButton = targetPhotoId
        ? photoButtonMapRef.current.get(`${position.albumId}:${targetPhotoId}`) ?? null
        : null;
      const itemWrapper =
        triggerButton?.closest<HTMLElement>('[data-carousel-item="true"]') ?? null;
      const scroller = itemWrapper
        ? scrollerMapRef.current.get(position.albumId) ?? null
        : null;
      const frameEl =
        triggerButton?.querySelector<HTMLElement>('[data-photo-frame-box="true"]') ??
        triggerButton;

      const openNow = (finalY: number, finalLeft: number) => {
        pendingAlignCleanupRef.current = null;
        setViewer({
          isOpen: true,
          albumId: position.albumId,
          photoIndex: position.photoIndex,
          lastViewedPhotoId: targetPhotoId,
          turnDirection: null,
          turnToken: 0,
          returnPosition: {
            ...position,
            windowScrollY: finalY,
            scrollLeft: finalLeft,
          },
        });
      };

      if (!frameEl) {
        openNow(
          Number.isFinite(position.windowScrollY)
            ? position.windowScrollY
            : window.scrollY,
          scroller ? scroller.scrollLeft : position.scrollLeft,
        );
        return;
      }

      const frameRect = frameEl.getBoundingClientRect();
      const liveViewport = getLiveViewportBounds();
      const safeInsets = getSafeAreaInsets();
      const targetScrollY = computeScrollTopToCenterRect(
        window.scrollY,
        frameRect.top,
        frameRect.height,
        liveViewport.top,
        liveViewport.height,
        document.documentElement.scrollHeight,
        window.innerHeight,
        safeInsets.top,
        safeInsets.bottom,
      );

      let targetScrollLeft: number | null = null;
      if (scroller && itemWrapper) {
        const scrollerRect = scroller.getBoundingClientRect();
        const itemRect = itemWrapper.getBoundingClientRect();
        const itemLeftInScroll =
          itemRect.left - scrollerRect.left + scroller.scrollLeft;
        targetScrollLeft = computeScrollLeftToCenterItem(
          scroller.scrollLeft,
          scroller.clientWidth,
          scroller.scrollWidth,
          itemLeftInScroll,
          itemRect.width,
        );
      }

      const reduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const onUserInterrupt = () => {
        cancelPendingAlign();
      };
      window.addEventListener('pointerdown', onUserInterrupt, {
        passive: true,
        once: true,
      });
      window.addEventListener('touchstart', onUserInterrupt, {
        passive: true,
        once: true,
      });
      window.addEventListener('wheel', onUserInterrupt, {
        passive: true,
        once: true,
      });

      const removeInterruptListeners = () => {
        window.removeEventListener('pointerdown', onUserInterrupt);
        window.removeEventListener('touchstart', onUserInterrupt);
        window.removeEventListener('wheel', onUserInterrupt);
      };

      let cancelRunner: (() => void) | null = null;
      pendingAlignCleanupRef.current = () => {
        removeInterruptListeners();
        cancelRunner?.();
        cancelRunner = null;
      };

      cancelRunner = runPreOpenAlignment({
        targetScrollY,
        scroller,
        targetScrollLeft,
        reducedMotion: reduced,
        onComplete: ({ windowScrollY, scrollLeft }) => {
          removeInterruptListeners();
          cancelRunner = null;
          openNow(windowScrollY, scrollLeft);
        },
      });
    },
    [cancelPendingAlign, cancelPendingRestore],
  );

  const handleOpenPhoto = useCallback(
    (position: CarouselReturnPosition) => {
      alignAndOpenViewer(position);
    },
    [alignAndOpenViewer],
  );

  const handleOpenPhotoActions = useCallback(
    (albumId: string, photo: PhotoItem, photoIndex: number) => {
      setActionTarget({ albumId, photoId: photo.id, photoIndex });
    },
    [],
  );

  const handleCloseActions = useCallback(() => {
    setActionTarget(null);
  }, []);

  const handleUpdateAppPreferences = useCallback(
    (patch: {
      theme?: AppThemeId;
      music?: Partial<AppPreferences['music']>;
    }) => {
      setAppPreferences((prev) => {
        const next: AppPreferences = {
          theme: patch.theme ?? prev.theme,
          music: {
            ...prev.music,
            ...(patch.music ?? {}),
          },
        };
        saveAppPreferences(next);
        return next;
      });
    },
    [],
  );

  const handleClosePrivacySheet = useCallback(() => {
    setPrivacySheetOpen(false);
  }, []);

  const handleOpenSettingsSheet = useCallback(() => {
    setPrivacySheetTab('settings');
    setPrivacySheetOpen(true);
  }, []);

  const favoriteEntries = useMemo(() => extractFavoritePhotos(albums), [albums]);

  const activeAlbum = useMemo(
    () =>
      viewer.albumId && viewer.albumId !== FAVORITES_VIEWER_KEY
        ? albums.find((album) => album.id === viewer.albumId) ?? null
        : null,
    [albums, viewer.albumId],
  );

  const activeViewerPhotos = useMemo(() => {
    if (viewer.albumId === FAVORITES_VIEWER_KEY) {
      return favoriteEntries.map((entry) => entry.photo);
    }
    return activeAlbum?.photos ?? [];
  }, [viewer.albumId, favoriteEntries, activeAlbum]);

  const handleCloseViewer = useCallback(() => {
    cancelPendingAlign();
    cancelPendingRestore();
    const restore = viewer.returnPosition;
    const targetAlbumId = viewer.albumId ?? restore?.albumId ?? null;
    const resolvedIndex = resolveLastViewedPhotoIndex(
      activeViewerPhotos,
      viewer.lastViewedPhotoId ?? restore?.photoId,
      viewer.photoIndex,
    );
    const targetPhotoId =
      activeViewerPhotos[resolvedIndex]?.id ??
      viewer.lastViewedPhotoId ??
      restore?.photoId ??
      null;

    if (targetAlbumId) {
      pendingCloseRestoreRef.current = {
        albumId: targetAlbumId,
        photoId: targetPhotoId,
        photoIndex: resolvedIndex,
        windowScrollY:
          restore && Number.isFinite(restore.windowScrollY)
            ? restore.windowScrollY
            : window.scrollY,
        scrollLeft:
          restore && Number.isFinite(restore.scrollLeft)
            ? restore.scrollLeft
            : 0,
      };
    } else {
      pendingCloseRestoreRef.current = null;
    }

    setViewer(CLOSED_VIEWER);
  }, [
    cancelPendingAlign,
    cancelPendingRestore,
    viewer.returnPosition,
    viewer.albumId,
    viewer.lastViewedPhotoId,
    viewer.photoIndex,
    activeViewerPhotos,
  ]);

  // Restauración inmediata previa al pintado al cerrar el visor:
  // se ejecuta síncronamente justo después de que PhotoViewer libere el body fijo,
  // evitando cualquier destello del primer elemento o viaje animado por el carrusel.
  useLayoutEffect(() => {
    if (viewer.isOpen) {
      return;
    }
    const restore = pendingCloseRestoreRef.current;
    if (!restore) {
      return;
    }
    pendingCloseRestoreRef.current = null;

    if (Math.abs(window.scrollY - restore.windowScrollY) > 1) {
      applyInstantVerticalScroll(restore.windowScrollY);
    }

    const triggerButton = restore.photoId
      ? photoButtonMapRef.current.get(`${restore.albumId}:${restore.photoId}`) ?? null
      : null;
    const itemWrapper =
      triggerButton?.closest<HTMLElement>('[data-carousel-item="true"]') ?? null;
    const scroller = scrollerMapRef.current.get(restore.albumId) ?? null;

    const computeExactTargetScrollLeft = (
      activeScroller: HTMLElement,
      activeItem: HTMLElement | null,
    ): number => {
      if (activeItem) {
        const scrollerRect = activeScroller.getBoundingClientRect();
        const itemRect = activeItem.getBoundingClientRect();
        const itemLeftInScroll =
          itemRect.left - scrollerRect.left + activeScroller.scrollLeft;
        const maxScroll = Math.max(
          0,
          activeScroller.scrollWidth - activeScroller.clientWidth,
        );
        const rawTarget =
          itemLeftInScroll + itemRect.width / 2 - activeScroller.clientWidth / 2;
        return Math.round(Math.min(maxScroll, Math.max(0, rawTarget)));
      }
      return restore.scrollLeft;
    };

    let restoreSnapStyles: (() => void) | null = null;
    if (scroller && itemWrapper) {
      const targetScrollLeft = computeExactTargetScrollLeft(scroller, itemWrapper);
      restoreSnapStyles = applyInstantHorizontalScroll(scroller, targetScrollLeft);
    } else if (scroller) {
      restoreSnapStyles = applyInstantHorizontalScroll(scroller, restore.scrollLeft);
    }

    triggerButton?.focus({ preventScroll: true });

    if (restoreSnapStyles && scroller) {
      const onUserInterrupt = () => {
        cancelPendingRestore();
      };
      window.addEventListener('pointerdown', onUserInterrupt, {
        passive: true,
        once: true,
      });
      window.addEventListener('touchstart', onUserInterrupt, {
        passive: true,
        once: true,
      });
      window.addEventListener('wheel', onUserInterrupt, {
        passive: true,
        once: true,
      });
      pendingRestoreCleanupRef.current = () => {
        window.removeEventListener('pointerdown', onUserInterrupt);
        window.removeEventListener('touchstart', onUserInterrupt);
        window.removeEventListener('wheel', onUserInterrupt);
        restoreSnapStyles?.();
        restoreSnapStyles = null;
      };

      pendingRestoreRafRef.current = window.requestAnimationFrame(() => {
        pendingRestoreRafRef.current = null;
        if (itemWrapper) {
          const settledTarget = computeExactTargetScrollLeft(scroller, itemWrapper);
          if (Math.abs(scroller.scrollLeft - settledTarget) > 1) {
            scroller.scrollLeft = settledTarget;
          }
        }
        if (Math.abs(window.scrollY - restore.windowScrollY) > 1) {
          applyInstantVerticalScroll(restore.windowScrollY);
        }
        cancelPendingRestore();
      });
    }
  }, [viewer.isOpen, cancelPendingRestore]);

  const handleOpenFavoritePhoto = useCallback(
    (index: number, photoId: string, scrollLeft: number, windowScrollY: number) => {
      alignAndOpenViewer({
        albumId: FAVORITES_VIEWER_KEY,
        scrollLeft,
        windowScrollY,
        photoIndex: index,
        photoId,
      });
    },
    [alignAndOpenViewer],
  );

  const actionSourceAlbum = useMemo(
    () =>
      actionTarget
        ? albums.find((album) => album.id === actionTarget.albumId) ?? null
        : null,
    [albums, actionTarget],
  );

  const actionPhoto = useMemo(
    () =>
      actionSourceAlbum && actionTarget
        ? actionSourceAlbum.photos.find((p) => p.id === actionTarget.photoId) ??
          null
        : null,
    [actionSourceAlbum, actionTarget],
  );

  const actionPhotoIndex = useMemo(() => {
    if (!actionSourceAlbum || !actionTarget) {
      return 0;
    }
    const idx = actionSourceAlbum.photos.findIndex(
      (p) => p.id === actionTarget.photoId,
    );
    return idx >= 0 ? idx : actionTarget.photoIndex;
  }, [actionSourceAlbum, actionTarget]);

  const handleNavigateViewer = useCallback(
    (direction: 'prev' | 'next') => {
      if (activeViewerPhotos.length <= 1) {
        return;
      }
      setViewer((prev) => {
        if (!prev.isOpen) {
          return prev;
        }
        const currentIdx = resolveLastViewedPhotoIndex(
          activeViewerPhotos,
          prev.lastViewedPhotoId,
          prev.photoIndex,
        );
        const nextIndex = getNextViewerIndex(
          currentIdx,
          activeViewerPhotos.length,
          direction,
        );
        return {
          ...prev,
          photoIndex: nextIndex,
          lastViewedPhotoId: activeViewerPhotos[nextIndex]?.id ?? prev.lastViewedPhotoId,
          turnDirection: direction,
          turnToken: prev.turnToken + 1,
        };
      });
    },
    [activeViewerPhotos],
  );

  const populatedAlbumCount = useMemo(
    () => albums.filter((album) => album.photos.length > 0).length,
    [albums],
  );

  const activeToast = toast ?? localNotice;
  const handleDismissToast = useCallback(() => {
    if (toast) {
      dismissToast();
    } else {
      setLocalNotice(null);
    }
  }, [toast, dismissToast]);

  // Evita destellar el álbum privado antes de leer el estado local del PIN.
  if (!privacy.isLoaded) {
    return (
      <div className="min-h-svh bg-canvas" aria-busy="true" />
    );
  }

  // Si existe PIN y la sesión está bloqueada, ocultar el contenido del álbum por completo.
  if (privacy.isLocked) {
    return (
      <>
        <PinLockScreen
          lockoutSeconds={privacy.lockoutSeconds}
          viaNfc={entryRoute.isDirectAlbumEntry}
          onUnlock={privacy.verifyPin}
        />
        <OfflineIndicator />
      </>
    );
  }

  const activeWelcomePortraitSrc = customWelcomePortraitUrl ?? INTRO_PORTRAIT_SRC;
  const isIntroMounted = introState !== 'closed';
  const isIntroOpen = introState === 'open';

  return (
    <div className="relative min-h-svh bg-canvas archival-grain text-ink">
      {isIntroMounted && (
        <IntroScreen
          portraitSrc={activeWelcomePortraitSrc}
          isClosing={introState === 'closing'}
          onRequestClose={handleRequestCloseIntroOverlay}
          onCloseComplete={handleIntroCloseComplete}
        />
      )}

      {playLaunchReveal && (
        <div
          aria-hidden="true"
          data-testid="app-launch-gleam"
          className="app-launch-gleam pointer-events-none fixed inset-x-0 top-0 z-40 h-px bg-gradient-to-r from-transparent via-accent to-transparent"
        />
      )}

      <main
        data-launch-reveal={playLaunchReveal ? 'active' : 'done'}
        className={`pb-24 opacity-100 ${playLaunchReveal ? 'animate-app-launch' : ''}`}
        aria-hidden={isIntroOpen}
      >
        <EditorialMasthead
          isFavoritesOpen={isFavoritesOpen}
          onToggleFavorites={() => {
            window.scrollTo({ top: 0, behavior: 'instant' });
            setIsFavoritesOpen((open) => !open);
          }}
          onReturnToIntro={handleOpenIntroOverlay}
          onOpenPrivacy={handleOpenSettingsSheet}
        />

        {isFavoritesOpen ? (
          <FavoritesView
            entries={favoriteEntries}
            onBack={() => {
              window.scrollTo({ top: 0, behavior: 'instant' });
              setIsFavoritesOpen(false);
            }}
            onOpenFavoritePhoto={handleOpenFavoritePhoto}
            onOpenPhotoActions={handleOpenPhotoActions}
            onToggleFavorite={toggleFavorite}
            registerScroller={(el) => registerScroller(FAVORITES_VIEWER_KEY, el)}
            registerPhotoButton={(photoId, el) =>
              registerPhotoButton(FAVORITES_VIEWER_KEY, photoId, el)
            }
          />
        ) : (
          <div className="flex flex-col divide-y divide-ink/[0.08]">
            {albums.map((album, idx) => {
              const isTrailingEmpty =
                idx === albums.length - 1 && album.photos.length === 0;
              return (
                <AlbumCarousel
                  key={album.id}
                  album={album}
                  albumIndex={idx}
                  populatedAlbumCount={populatedAlbumCount}
                  isTrailingEmpty={isTrailingEmpty}
                  onOpenPhoto={handleOpenPhoto}
                  onOpenPhotoActions={handleOpenPhotoActions}
                  onReorderPhotos={reorderPhotos}
                  onAddPhotoFiles={addPhotosFromFiles}
                  onUpdateAlbum={updateAlbumDetails}
                  onMoveAlbum={moveAlbum}
                  onToggleFavorite={toggleFavorite}
                  pickQuotation={pickQuotation}
                  releaseQuotation={releaseQuotation}
                  registerScroller={registerScroller}
                  registerPhotoButton={registerPhotoButton}
                />
              );
            })}
          </div>
        )}

        {!isFavoritesOpen && (
          <footer
            data-testid="album-dedication-footer"
            className="mx-auto mt-12 w-full max-w-[1200px] px-5 pt-10 pb-6 text-center sm:px-8"
          >
            <span
              className="mx-auto mb-5 block h-px w-10 bg-accent/35"
              aria-hidden="true"
            />
            <p className="font-editorial text-[14px] sm:text-[15px] italic leading-relaxed tracking-[0.03em] text-accent/85 [text-wrap:balance]">
              Creado por Rafael Guillén López, con todo mi amor.
            </p>
          </footer>
        )}
      </main>

      <SaveFeedbackToast message={activeToast} onDismiss={handleDismissToast} />
      <OfflineIndicator />

      <PrivacyAccessSheet
        isOpen={privacySheetOpen}
        initialTab={privacySheetTab}
        onClose={handleClosePrivacySheet}
        hasPin={privacy.hasPin}
        pinConfig={privacy.pinConfig}
        albums={albums}
        appPreferences={appPreferences}
        onUpdateAppPreferences={handleUpdateAppPreferences}
        isMusicPlaying={ambientMusic.isPlaying}
        previewingTrackId={ambientMusic.previewingTrackId}
        onPreviewTrack={ambientMusic.previewTrack}
        onStopMusicPreview={ambientMusic.stopPreview}
        welcomePortraitSrc={activeWelcomePortraitSrc}
        hasCustomWelcomePortrait={customWelcomePortraitUrl !== null}
        onSaveWelcomePortrait={handleSaveWelcomePortrait}
        onResetWelcomePortrait={handleResetWelcomePortrait}
        onExportBackup={exportEncryptedBackup}
        onRestoreBackup={restoreEncryptedBackup}
        onSetupPin={privacy.setupPin}
        onChangePin={privacy.changePin}
        onDisablePin={privacy.disablePin}
        onLockNow={privacy.lockNow}
        onUpdateLockPreferences={privacy.updateLockPreferences}
        onNotify={showLocalNotice}
      />

      <PhotoActionSheet
        isOpen={actionTarget !== null && actionPhoto !== null && actionSourceAlbum !== null}
        photo={actionPhoto}
        sourceAlbum={actionSourceAlbum}
        photoIndex={actionPhotoIndex}
        albums={albums}
        onClose={handleCloseActions}
        onReplaceFile={replacePhotoFromFile}
        onMoveToAlbum={movePhotoToAlbum}
        onReorder={reorderPhotos}
        onDelete={deletePhoto}
        onRemoveLocation={removePhotoLocation}
        onRemoveExifLocation={removePhotoExifLocation}
        onSaveManualLocation={savePhotoManualLocation}
        onRemoveManualLocation={removePhotoManualLocation}
      />

      <PhotoViewer
        isOpen={viewer.isOpen && activeViewerPhotos.length > 0}
        photos={activeViewerPhotos}
        currentIndex={resolveLastViewedPhotoIndex(
          activeViewerPhotos,
          viewer.lastViewedPhotoId,
          viewer.photoIndex,
        )}
        turnDirection={viewer.turnDirection}
        turnToken={viewer.turnToken}
        onClose={handleCloseViewer}
        onNavigate={handleNavigateViewer}
        resolveOriginalPhotoUrl={resolveOriginalPhotoUrl}
      />
    </div>
  );
}
