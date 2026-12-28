export type Preset = "low" | "medium" | "high" | "ultra";
export type EnvName = "wood" | "glass" | "tournament" | "sunset" | "arena";
export type BoardSet = "walnut" | "marble" | "glass";
export type PieceSet = "wood" | "ceramic" | "marble" | "glass" | "metal";

export type Settings = {
  preset: Preset;
  shadows: 0 | 1024 | 2048 | 4096;
  textureSize: 256 | 512 | 1024;
  antialias: boolean;
  resolution: number; // multiplier on the preset pixel ratio
  fpsCap: 30 | 60 | 0;
  showStats: boolean;
  environment: EnvName;
  board: BoardSet;
  pieces: PieceSet;
  view2d: boolean;
  reducedMotion: boolean;
  highContrast: boolean;
  music: number;
  effects: number;
  muted: boolean;
};

export const PRESETS: Record<Preset, Pick<Settings, "shadows" | "textureSize" | "antialias"> & { maxPixelRatio: number; segments: number; transmission: boolean }> = {
  low: { shadows: 0, textureSize: 256, antialias: false, maxPixelRatio: 0.85, segments: 14, transmission: false },
  medium: { shadows: 1024, textureSize: 512, antialias: true, maxPixelRatio: 1.25, segments: 24, transmission: false },
  high: { shadows: 2048, textureSize: 512, antialias: true, maxPixelRatio: 1.75, segments: 36, transmission: true },
  ultra: { shadows: 4096, textureSize: 1024, antialias: true, maxPixelRatio: 2, segments: 48, transmission: true },
};

export const ENVIRONMENT_NAMES: Record<EnvName, string> = {
  wood: "Luxury Wooden Room",
  glass: "Modern Glass Hall",
  tournament: "Dark Tournament Room",
  sunset: "Sunset Terrace",
  arena: "Minimal Arena",
};

export function detectPreset(): Preset {
  if (typeof navigator === "undefined") return "medium";
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const cores = navigator.hardwareConcurrency ?? 4;
  const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  if (memory <= 2 || cores <= 2) return "low";
  if (mobile || memory <= 4 || cores <= 4) return "medium";
  return "high";
}

export function defaultSettings(preset: Preset = "medium"): Settings {
  const { shadows, textureSize, antialias } = PRESETS[preset];
  return {
    preset,
    shadows,
    textureSize,
    antialias,
    resolution: 1,
    fpsCap: 0,
    showStats: false,
    environment: "wood",
    board: "walnut",
    pieces: "wood",
    view2d: false,
    reducedMotion: false,
    highContrast: false,
    music: 0.35,
    effects: 0.7,
    muted: false,
  };
}

const KEY = "gambit-hall-settings";

export function loadSettings(): Settings {
  const base = defaultSettings(detectPreset());
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return base;
  }
}

export function storeSettings(settings: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {}
}
