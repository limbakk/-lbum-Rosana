/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useAlbumStore } from './hooks/useAlbumStore';
import { usePrivacyLock } from './hooks/usePrivacyLock';
import type {
  CarouselReturnPosition,
  PhotoItem,
  QuotationEntry,
  UploadFeedbackMessage,
  ViewerState,
} from './types/album';
import {
  extractFavoritePhotos,
  getNextViewerIndex,
  pickUniqueQuotation,
} from './utils/albumLogic';
import { parseAlbumEntryRoute } from './utils/nfcRouting';

const FAVORITES_VIEWER_KEY = '__favorites__';

function shouldSkipIntro(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return new URLSearchParams(window.location.search).get('autostart') === '1';
}

const CLOSED_VIEWER: ViewerState = {
  isOpen: false,
  albumId: null,
  photoIndex: 0,
  returnPosition: null,
};

interface ActionTargetState {
  albumId: string;
  photoId: string;
  photoIndex: number;
}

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

  const [showIntro, setShowIntro] = useState<boolean>(
    () => !shouldSkipIntro() && !entryRoute.isDirectAlbumEntry,
  );
  const [isFavoritesOpen, setIsFavoritesOpen] = useState(false);
  const [privacySheetOpen, setPrivacySheetOpen] = useState(false);
  const [privacySheetTab, setPrivacySheetTab] = useState<'pin' | 'nfc' | 'backups' | 'privacy'>('pin');
  const [shareChapterId, setShareChapterId] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<UploadFeedbackMessage | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const privacy = usePrivacyLock();
  const {
    albums,
    toast,
    dismissToast,
    addPhotosFromFiles,
    replacePhotoFromFile,
    movePhotoToAlbum,
    renameAlbum,
    deletePhoto,
    reorderPhotos,
    toggleFavorite,
    savePhotoLocation,
    removePhotoLocation,
    exportEncryptedBackup,
    restoreEncryptedBackup,
    resolveOriginalPhotoUrl,
    resolveOriginalPhotoBlob,
  } = useAlbumStore();
  const [viewer, setViewer] = useState<ViewerState>(CLOSED_VIEWER);
  const [actionTarget, setActionTarget] = useState<ActionTargetState | null>(null);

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

  const handleReturnToIntro = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    setShowIntro(true);
  }, []);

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
    (albumId: string, photoIndex: number, el: HTMLButtonElement | null) => {
      const key = `${albumId}:${photoIndex}`;
      if (el) {
        photoButtonMapRef.current.set(key, el);
      } else {
        photoButtonMapRef.current.delete(key);
      }
    },
    [],
  );

  const handleOpenPhoto = useCallback((position: CarouselReturnPosition) => {
    setViewer({
      isOpen: true,
      albumId: position.albumId,
      photoIndex: position.photoIndex,
      returnPosition: position,
    });
  }, []);

  const handleOpenPhotoActions = useCallback(
    (albumId: string, photo: PhotoItem, photoIndex: number) => {
      setActionTarget({ albumId, photoId: photo.id, photoIndex });
    },
    [],
  );

  const handleCloseActions = useCallback(() => {
    setActionTarget(null);
  }, []);

  const handleClosePrivacySheet = useCallback(() => {
    setPrivacySheetOpen(false);
    setShareChapterId(null);
  }, []);

  const handleOpenPrivacySheet = useCallback(() => {
    setPrivacySheetTab('pin');
    setShareChapterId(null);
    setPrivacySheetOpen(true);
  }, []);

  const handleShareChapter = useCallback((albumId: string) => {
    setPrivacySheetTab('backups');
    setShareChapterId(albumId);
    setPrivacySheetOpen(true);
  }, []);

  const handleCloseViewer = useCallback(() => {
    const restore = viewer.returnPosition;
    setViewer(CLOSED_VIEWER);

    if (!restore) {
      return;
    }

    window.requestAnimationFrame(() => {
      window.scrollTo({ top: restore.windowScrollY, behavior: 'instant' });
      const scroller = scrollerMapRef.current.get(restore.albumId);
      if (scroller) {
        scroller.scrollTo({ left: restore.scrollLeft, behavior: 'instant' });
      }
      const triggerButton = photoButtonMapRef.current.get(
        `${restore.albumId}:${restore.photoIndex}`,
      );
      triggerButton?.focus({ preventScroll: true });
    });
  }, [viewer.returnPosition]);

  const favoriteEntries = useMemo(() => extractFavoritePhotos(albums), [albums]);

  const handleOpenFavoritePhoto = useCallback(
    (index: number, scrollLeft: number, windowScrollY: number) => {
      setViewer({
        isOpen: true,
        albumId: FAVORITES_VIEWER_KEY,
        photoIndex: index,
        returnPosition: {
          albumId: FAVORITES_VIEWER_KEY,
          scrollLeft,
          windowScrollY,
          photoIndex: index,
        },
      });
    },
    [],
  );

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
      setViewer((prev) => ({
        ...prev,
        photoIndex: getNextViewerIndex(
          prev.photoIndex,
          activeViewerPhotos.length,
          direction,
        ),
      }));
    },
    [activeViewerPhotos.length],
  );

  const populatedCount = useMemo(
    () => albums.filter((album) => album.photos.length > 0).length,
    [albums],
  );

  const totalPhotoCount = useMemo(
    () => albums.reduce((sum, album) => sum + album.photos.length, 0),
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
      <div className="min-h-svh bg-[#060605]" aria-busy="true" />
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

  return (
    <div className="relative min-h-svh bg-[#060605] archival-grain text-[#f2ebdc]">
      {showIntro && <IntroScreen onComplete={() => setShowIntro(false)} />}

      <main
        className={`pb-24 transition-opacity duration-500 ${
          showIntro ? 'opacity-0' : 'opacity-100'
        }`}
        aria-hidden={showIntro}
      >
        <EditorialMasthead
          chapterCount={populatedCount}
          photoCount={totalPhotoCount}
          hasPin={privacy.hasPin}
          isFavoritesOpen={isFavoritesOpen}
          onToggleFavorites={() => {
            window.scrollTo({ top: 0, behavior: 'instant' });
            setIsFavoritesOpen((open) => !open);
          }}
          onReturnToIntro={handleReturnToIntro}
          onOpenPrivacy={handleOpenPrivacySheet}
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
          />
        ) : (
          <div className="flex flex-col divide-y divide-[#f2ebdc]/[0.06]">
            {albums.map((album, idx) => {
              const isTrailingEmpty =
                idx === albums.length - 1 && album.photos.length === 0;
              return (
                <AlbumCarousel
                  key={album.id}
                  album={album}
                  chapterIndex={idx}
                  isTrailingEmpty={isTrailingEmpty}
                  onOpenPhoto={handleOpenPhoto}
                  onOpenPhotoActions={handleOpenPhotoActions}
                  onReorderPhotos={reorderPhotos}
                  onAddPhotoFiles={addPhotosFromFiles}
                  onRenameAlbum={renameAlbum}
                  onToggleFavorite={toggleFavorite}
                  onShareChapter={handleShareChapter}
                  isAutoScrollPaused={
                    showIntro ||
                    privacy.isLocked ||
                    viewer.isOpen ||
                    actionTarget !== null ||
                    privacySheetOpen ||
                    isFavoritesOpen
                  }
                  pickQuotation={pickQuotation}
                  releaseQuotation={releaseQuotation}
                  registerScroller={registerScroller}
                  registerPhotoButton={registerPhotoButton}
                />
              );
            })}
          </div>
        )}

        <footer className="mx-auto mt-10 w-full max-w-[1200px] px-5 pt-10 text-center sm:px-8">
          <span
            className="mx-auto mb-5 block h-px w-10 bg-[#c2a266]/30"
            aria-hidden="true"
          />
          <p className="font-editorial text-[15px] tracking-[0.06em] text-[#d9d0be]">
            Rosana Díaz López
          </p>
          <p className="mt-1.5 font-editorial text-[13.5px] italic text-[#8a806e]">
            Colección local privada
          </p>
          <button
            type="button"
            onClick={handleOpenPrivacySheet}
            className="press-feedback mt-3 min-h-[40px] px-3 font-editorial text-[13.5px] tracking-[0.04em] text-[#a19784] hover:text-[#c2a266] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
          >
            Acceso privado, NFC y copias
          </button>
        </footer>
      </main>

      <SaveFeedbackToast message={activeToast} onDismiss={handleDismissToast} />
      <OfflineIndicator />

      <PrivacyAccessSheet
        isOpen={privacySheetOpen}
        initialTab={privacySheetTab}
        initialChapterId={shareChapterId}
        onClose={handleClosePrivacySheet}
        hasPin={privacy.hasPin}
        pinConfig={privacy.pinConfig}
        albums={albums}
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
        onSaveLocation={savePhotoLocation}
        onRemoveLocation={removePhotoLocation}
        onResolvePhotoBlob={resolveOriginalPhotoBlob}
        onNotify={showLocalNotice}
      />

      <PhotoViewer
        isOpen={viewer.isOpen && activeViewerPhotos.length > 0}
        photos={activeViewerPhotos}
        currentIndex={Math.min(
          viewer.photoIndex,
          Math.max(0, activeViewerPhotos.length - 1),
        )}
        onClose={handleCloseViewer}
        onNavigate={handleNavigateViewer}
        resolveOriginalPhotoUrl={resolveOriginalPhotoUrl}
      />
    </div>
  );
}
