export const APP_PREFERENCES_STORAGE_KEY = 'rosana_app_preferences_v2';
const LEGACY_APP_PREFERENCES_STORAGE_KEY = 'rosana_app_preferences_v1';

export type AppThemeId =
  | 'black-gold'
  | 'cream-sand'
  | 'natural-green'
  | 'burgundy-rose';

export interface AppThemeDefinition {
  id: AppThemeId;
  label: string;
  description: string;
  metaThemeColor: string;
  swatches: readonly [string, string, string];
}

export const APP_THEMES: readonly AppThemeDefinition[] = [
  {
    id: 'black-gold',
    label: 'Negro y oro',
    description: 'Fondos oscuros, acentos en oro envejecido y marfil cálido',
    metaThemeColor: '#060605',
    swatches: ['#060605', '#c2a266', '#f2ebdc'],
  },
  {
    id: 'cream-sand',
    label: 'Crema y arena',
    description: 'Fondos crema cálidos, acentos en arena y tinta marrón oscura',
    metaThemeColor: '#f4ede0',
    swatches: ['#f4ede0', '#8a6532', '#2b2118'],
  },
  {
    id: 'natural-green',
    label: 'Verde natural',
    description: 'Verde bosque profundo, salvia serena y marfil cálido',
    metaThemeColor: '#0e1a15',
    swatches: ['#0e1a15', '#a7bfa5', '#f1ede2'],
  },
  {
    id: 'burgundy-rose',
    label: 'Burdeos y rosa empolvado',
    description: 'Burdeos profundo, rosa empolvado suave y marfil cálido',
    metaThemeColor: '#1c0d12',
    swatches: ['#1c0d12', '#d49ba3', '#f4ebe6'],
  },
] as const;

export const DEFAULT_APP_THEME: AppThemeId = 'black-gold';

const VALID_THEME_IDS = new Set<string>(APP_THEMES.map((theme) => theme.id));

export function isValidAppThemeId(value: unknown): value is AppThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value);
}

export function getAppThemeDefinition(themeId: AppThemeId): AppThemeDefinition {
  return APP_THEMES.find((theme) => theme.id === themeId) ?? APP_THEMES[0];
}

export function applyAppTheme(themeId: AppThemeId): void {
  if (typeof document === 'undefined') {
    return;
  }
  const resolved = isValidAppThemeId(themeId) ? themeId : DEFAULT_APP_THEME;
  const def = getAppThemeDefinition(resolved);
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', def.metaThemeColor);
  }
}

export interface AmbientTrackDefinition {
  id: string;
  title: string;
  description: string;
  src: string;
}

export const AMBIENT_TRACKS: readonly AmbientTrackDefinition[] = [
  {
    id: 'luz-de-tarde',
    title: 'Luz de tarde',
    description: 'Piano suave y acordes cálidos en bucle',
    src: '/audio/luz-de-tarde.wav',
  },
  {
    id: 'notas-de-cedro',
    title: 'Notas de cedro',
    description: 'Arpa delicada de reflejos serenos',
    src: '/audio/notas-de-cedro.wav',
  },
  {
    id: 'silencio-dorado',
    title: 'Silencio dorado',
    description: 'Colchón armónico sutil con campanas suaves',
    src: '/audio/silencio-dorado.wav',
  },
] as const;

export interface AmbientMusicPreferences {
  enabled: boolean;
  trackId: string;
  volume: number;
}

export interface AppPreferences {
  theme: AppThemeId;
  music: AmbientMusicPreferences;
}

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  theme: DEFAULT_APP_THEME,
  music: {
    enabled: true,
    trackId: AMBIENT_TRACKS[0].id,
    volume: 0.15,
  },
};

export function clampMusicVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_APP_PREFERENCES.music.volume;
  }
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

export function normalizeAppPreferences(raw: unknown): AppPreferences {
  if (!raw || typeof raw !== 'object') {
    return {
      theme: DEFAULT_APP_THEME,
      music: { ...DEFAULT_APP_PREFERENCES.music },
    };
  }
  const obj = raw as Partial<AppPreferences> & {
    music?: Partial<AmbientMusicPreferences>;
  };
  const validTrackIds = new Set(AMBIENT_TRACKS.map((t) => t.id));
  const trackId =
    typeof obj.music?.trackId === 'string' && validTrackIds.has(obj.music.trackId)
      ? obj.music.trackId
      : DEFAULT_APP_PREFERENCES.music.trackId;
  const theme = isValidAppThemeId(obj.theme) ? obj.theme : DEFAULT_APP_THEME;

  return {
    theme,
    music: {
      enabled:
        typeof obj.music?.enabled === 'boolean'
          ? obj.music.enabled
          : DEFAULT_APP_PREFERENCES.music.enabled,
      trackId,
      volume:
        typeof obj.music?.volume === 'number'
          ? clampMusicVolume(obj.music.volume)
          : DEFAULT_APP_PREFERENCES.music.volume,
    },
  };
}

export function loadAppPreferences(): AppPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return normalizeAppPreferences(null);
  }
  try {
    const raw = window.localStorage.getItem(APP_PREFERENCES_STORAGE_KEY);
    if (raw) {
      return normalizeAppPreferences(JSON.parse(raw));
    }
    const legacyRaw = window.localStorage.getItem(LEGACY_APP_PREFERENCES_STORAGE_KEY);
    if (legacyRaw) {
      return normalizeAppPreferences(null);
    }
    return normalizeAppPreferences(null);
  } catch {
    return normalizeAppPreferences(null);
  }
}

export function saveAppPreferences(prefs: AppPreferences): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(
      APP_PREFERENCES_STORAGE_KEY,
      JSON.stringify(normalizeAppPreferences(prefs)),
    );
  } catch {
    // Silencioso si el navegador restringe localStorage.
  }
}

export function shouldAmbientMusicPlay(params: {
  enabled: boolean;
  isLocked: boolean;
  previewingTrackId: string | null;
}): boolean {
  if (params.isLocked) {
    return false;
  }
  return Boolean(params.previewingTrackId) || params.enabled;
}
