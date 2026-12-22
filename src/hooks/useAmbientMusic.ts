import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AMBIENT_TRACKS,
  shouldAmbientMusicPlay,
  type AmbientMusicPreferences,
} from '../utils/userPreferences';

export function useAmbientMusic(
  music: AmbientMusicPreferences,
  isLocked: boolean,
) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentSrcRef = useRef<string>('');
  const [previewingTrackId, setPreviewingTrackId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current && typeof Audio !== 'undefined') {
      const audio = new Audio();
      audio.loop = true;
      audio.preload = 'none';
      audio.addEventListener('play', () => setIsPlaying(true));
      audio.addEventListener('pause', () => setIsPlaying(false));
      audio.addEventListener('ended', () => setIsPlaying(false));
      audioRef.current = audio;
    }
    return audioRef.current;
  }, []);

  const syncPlayback = useCallback(
    (overridePreviewId?: string | null) => {
      const audio = ensureAudio();
      if (!audio) {
        return;
      }

      const activePreview =
        overridePreviewId !== undefined ? overridePreviewId : previewingTrackId;
      const shouldPlay = shouldAmbientMusicPlay({
        enabled: music.enabled,
        isLocked,
        previewingTrackId: activePreview,
      });

      audio.volume = music.volume;

      if (!shouldPlay) {
        audio.pause();
        if (isLocked) {
          audio.currentTime = 0;
        }
        return;
      }

      const targetTrackId = activePreview ?? music.trackId;
      const track =
        AMBIENT_TRACKS.find((t) => t.id === targetTrackId) ?? AMBIENT_TRACKS[0];

      if (currentSrcRef.current !== track.src) {
        currentSrcRef.current = track.src;
        audio.src = track.src;
        audio.currentTime = 0;
      }

      const playResult = audio.play();
      if (playResult && typeof playResult.catch === 'function') {
        playResult.catch(() => {
          // Respeta las restricciones de reproducción automática del navegador.
          setIsPlaying(false);
        });
      }
    },
    [ensureAudio, isLocked, music.enabled, music.trackId, music.volume, previewingTrackId],
  );

  // Detiene cualquier vista previa cuando el álbum se bloquea.
  useEffect(() => {
    if (isLocked && previewingTrackId !== null) {
      setPreviewingTrackId(null);
    }
  }, [isLocked, previewingTrackId]);

  useEffect(() => {
    syncPlayback();
  }, [syncPlayback]);

  // Si la música está activada y el navegador bloqueó el inicio automático,
  // reintenta discretamente en la primera interacción de la usuaria.
  useEffect(() => {
    if (!music.enabled || isLocked) {
      return;
    }
    const handleFirstInteraction = () => {
      const audio = audioRef.current;
      if (audio && audio.paused) {
        syncPlayback();
      }
    };
    window.addEventListener('pointerdown', handleFirstInteraction, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstInteraction);
    };
  }, [music.enabled, isLocked, syncPlayback]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
        audioRef.current = null;
      }
    };
  }, []);

  const previewTrack = useCallback(
    (trackId: string) => {
      if (isLocked) {
        return;
      }
      if (previewingTrackId === trackId) {
        setPreviewingTrackId(null);
        syncPlayback(null);
        return;
      }
      setPreviewingTrackId(trackId);
      syncPlayback(trackId);
    },
    [isLocked, previewingTrackId, syncPlayback],
  );

  const stopPreview = useCallback(() => {
    setPreviewingTrackId(null);
    syncPlayback(null);
  }, [syncPlayback]);

  const startFromUserGesture = useCallback(() => {
    if (!isLocked && music.enabled) {
      syncPlayback();
    }
  }, [isLocked, music.enabled, syncPlayback]);

  return {
    isPlaying,
    previewingTrackId,
    previewTrack,
    stopPreview,
    startFromUserGesture,
  };
}
