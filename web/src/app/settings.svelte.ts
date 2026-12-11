// The app's own settings, kept in localStorage: they belong to this device, not to the
// collection (Anki's own options stay in the collection). Read once at start-up; each
// change is stored at once. The theme is applied to <html data-theme> (theme.css).
// License: GNU AGPL, version 3 or later.

export type Theme = "auto" | "light" | "dark";

export interface SettingsValues {
  /** Taps on the card answer: left third Again, right third Good, centre shows the answer / Good. */
  tapZones: boolean;
  /** Card text size, 1 = Anki's 100% (one of FONT_SCALES). */
  fontScale: number;
  /** Automatic follows the system's light or dark appearance. */
  theme: Theme;
  /** The answer buttons show the interval each one gives. */
  showIntervals: boolean;
}

export const DEFAULT_SETTINGS: Readonly<SettingsValues> = Object.freeze({
  tapZones: false,
  fontScale: 1,
  theme: "auto",
  showIntervals: true,
});

/** The card text sizes offered, smallest first. */
export const FONT_SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

const THEMES: readonly Theme[] = ["auto", "light", "dark"];

/** Where the settings live in localStorage. */
export const STORAGE_KEY = "anki-pocket.settings";

/** The settings stored as `raw` (JSON); each field that is missing or wrong gets its default. */
export function parseSettings(raw: string | null): SettingsValues {
  let stored: unknown;
  try {
    stored = raw === null ? undefined : JSON.parse(raw);
  } catch {
    stored = undefined;
  }
  const values: SettingsValues = { ...DEFAULT_SETTINGS };
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    return values;
  }
  const s = stored as Record<string, unknown>;
  if (typeof s.tapZones === "boolean") {
    values.tapZones = s.tapZones;
  }
  if (typeof s.showIntervals === "boolean") {
    values.showIntervals = s.showIntervals;
  }
  if ((FONT_SCALES as readonly unknown[]).includes(s.fontScale)) {
    values.fontScale = s.fontScale as number;
  }
  if ((THEMES as readonly unknown[]).includes(s.theme)) {
    values.theme = s.theme as Theme;
  }
  return values;
}

/** The settings, reactive (Svelte state); a change is stored in `storage` at once. */
export class Settings {
  #values = $state<SettingsValues>({ ...DEFAULT_SETTINGS });
  #storage: Storage | undefined;

  constructor(storage: Storage | undefined) {
    this.#storage = storage;
    let raw: string | null = null;
    try {
      raw = storage?.getItem(STORAGE_KEY) ?? null;
    } catch (e) {
      console.warn("settings could not be read:", e);
    }
    this.#values = parseSettings(raw);
  }

  get tapZones(): boolean {
    return this.#values.tapZones;
  }
  set tapZones(on: boolean) {
    this.#set("tapZones", on);
  }

  get fontScale(): number {
    return this.#values.fontScale;
  }
  /** Only a size of FONT_SCALES is taken. */
  set fontScale(scale: number) {
    if ((FONT_SCALES as readonly number[]).includes(scale)) {
      this.#set("fontScale", scale);
    }
  }

  get theme(): Theme {
    return this.#values.theme;
  }
  set theme(theme: Theme) {
    if (THEMES.includes(theme)) {
      this.#set("theme", theme);
    }
  }

  get showIntervals(): boolean {
    return this.#values.showIntervals;
  }
  set showIntervals(on: boolean) {
    this.#set("showIntervals", on);
  }

  #set<K extends keyof SettingsValues>(key: K, value: SettingsValues[K]): void {
    this.#values[key] = value;
    try {
      this.#storage?.setItem(STORAGE_KEY, JSON.stringify($state.snapshot(this.#values)));
    } catch (e) {
      // Storage full or refused: the setting holds for this visit.
      console.warn("settings could not be saved:", e);
    }
  }
}

function browserStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** The app's settings. */
export const settings = new Settings(browserStorage());

/** Applies `theme` to the page: <html data-theme="light|dark">, none for Automatic (theme.css). */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === "auto") {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = theme;
  }
}
