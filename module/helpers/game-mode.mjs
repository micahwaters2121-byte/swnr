/**
 * Game mode: a single world setting that selects which Without Number game
 * the world runs (Stars, Worlds, Cities or Ashes).
 *
 * Choosing a game applies that game's preset to the individual rule toggles,
 * the currency settings and the language list. The individual toggles stay
 * editable afterwards, so a GM can still homebrew. "custom" applies nothing
 * and is the default, so existing worlds are unchanged until a GM picks a game.
 *
 * Other code (sheets, themes, class automation) should read the active game
 * through getGameMode() rather than the setting directly.
 */

import { addLanguagePreset, applyCurrencyPreset, getLanguagePresetList } from "./register-settings.mjs";

/** Setting key. */
export const GAME_MODE_SETTING = "gameMode";

/** The games this system supports, in display order. */
export const GAME_MODES = ["swn", "wwn", "cwn", "awn"];

/**
 * Rule toggles applied for each game. Keys are swnr setting keys.
 * Any toggle not listed for a game is left as it is.
 */
export const GAME_MODE_PRESETS = {
  swn: {
    toggles: {
      useTrauma: false,
      useCWNArmor: false,
      useCWNCyber: true,
      showAccess: false,
      useStress: false,
      useAWNVehicle: false,
      useAWNGearCondition: false,
    },
    currency: "swn",
    languages: "earth",
  },
  wwn: {
    toggles: {
      useTrauma: false,
      useCWNArmor: false,
      useCWNCyber: false,
      showAccess: false,
      useStress: false,
      useAWNVehicle: false,
      useAWNGearCondition: false,
    },
    currency: "wwn",
    languages: "wwn",
  },
  cwn: {
    toggles: {
      useTrauma: true,
      useCWNArmor: true,
      useCWNCyber: true,
      showAccess: true,
      useStress: false,
      useAWNVehicle: false,
      useAWNGearCondition: false,
    },
    currency: "cwn",
    languages: "earth",
  },
  awn: {
    toggles: {
      useTrauma: true,
      useCWNArmor: false,
      useCWNCyber: false,
      showAccess: false,
      useStress: true,
      useAWNVehicle: true,
      useAWNGearCondition: true,
    },
    currency: "awn",
    languages: "earth",
  },
};

/**
 * Register the game mode setting. Call during init, after registerSettings().
 */
export function registerGameModeSetting() {
  const choices = { custom: "swnr.settings.gameModes.custom" };
  for (const mode of GAME_MODES) {choices[mode] = `swnr.settings.gameModes.${mode}`;}

  game.settings.register("swnr", GAME_MODE_SETTING, {
    name: "swnr.settings.gameMode",
    hint: "swnr.settings.gameModeHint",
    scope: "world",
    config: true,
    type: String,
    choices,
    default: "custom",
    onChange: onGameModeChange,
  });
}

/** Client setting: which sheet theme this user sees. */
export const SHEET_THEME_SETTING = "sheetTheme";

/**
 * Register the per-user sheet theme setting. "game" follows the world's Game
 * setting; "classic" is the original look.
 */
export function registerSheetThemeSetting() {
  const choices = {
    game: "swnr.settings.sheetThemes.game",
    classic: "swnr.settings.sheetThemes.classic",
  };
  for (const mode of GAME_MODES) {
    choices[mode] = `swnr.settings.gameModes.${mode}`;
  }

  game.settings.register("swnr", SHEET_THEME_SETTING, {
    name: "swnr.settings.sheetTheme",
    hint: "swnr.settings.sheetThemeHint",
    scope: "client",
    config: true,
    type: String,
    choices,
    default: "game",
    onChange: () => applyGameModeBodyClass(),
  });
}

/**
 * The sheet theme in effect for this user: a game key, or "classic".
 * @returns {"classic"|"swn"|"wwn"|"cwn"|"awn"}
 */
export function getSheetTheme() {
  let choice = "game";
  try {
    choice = game.settings.get("swnr", SHEET_THEME_SETTING) ?? "game";
  } catch {
    // not registered yet
  }
  if (choice === "game") {
    const mode = getGameMode();
    return GAME_MODES.includes(mode) ? mode : "classic";
  }
  return choice;
}

/**
 * The active game, or "custom" when no game has been chosen.
 * @returns {"custom"|"swn"|"wwn"|"cwn"|"awn"}
 */
export function getGameMode() {
  try {
    return game.settings.get("swnr", GAME_MODE_SETTING) ?? "custom";
  } catch {
    // Setting not registered yet (very early in init).
    return "custom";
  }
}

/**
 * Whether a given game is the active one.
 * @param {string} mode
 */
export function isGameMode(mode) {
  return getGameMode() === mode;
}

/**
 * Add `swnr-game-<mode>` and `swnr-theme-<theme>` classes to the document
 * body. Sheet styles key off the theme class (see src/scss/themes). Safe to
 * call repeatedly.
 */
export function applyGameModeBodyClass() {
  const body = globalThis.document?.body;
  if (!body) {
    return;
  }
  for (const mode of ["custom", "classic", ...GAME_MODES]) {
    body.classList.remove(`swnr-game-${mode}`, `swnr-theme-${mode}`);
  }
  body.classList.add(`swnr-game-${getGameMode()}`, `swnr-theme-${getSheetTheme()}`);
}

/**
 * Apply a game's preset to the world settings. GM only.
 * @param {string} mode
 */
export async function applyGameModePreset(mode) {
  const preset = GAME_MODE_PRESETS[mode];
  if (!preset) {
    return;
  }

  await Promise.all(
    Object.entries(preset.toggles).map(([key, value]) =>
      game.settings.set("swnr", key, value)
    )
  );
  if (preset.currency) {await applyCurrencyPreset(preset.currency);}
  if (preset.languages) {
    await game.settings.set("swnr", "languagePresetSelector", preset.languages);
    addLanguagePreset(preset.languages);
  }
}

/**
 * Setting change handler. Every client receives it; only the active GM writes
 * the preset, then each client reloads so sheets and data pick up the change.
 * @param {string} mode
 */
async function onGameModeChange(mode) {
  applyGameModeBodyClass();
  if (mode !== "custom" && game.users?.activeGM?.isSelf) {
    // Let the Settings window finish saving its own fields first, so its
    // values can't land after (and over) the preset.
    await new Promise(resolve => setTimeout(resolve, 500));
    await applyGameModePreset(mode);
    const label = game.i18n.localize(`swnr.settings.gameModes.${mode}`);
    ui.notifications?.info(game.i18n.format("swnr.settings.gameModeApplied", { game: label }));
  }
  // Other clients wait a moment so the GM's preset writes land before they reload.
  const isWriter = game.users?.activeGM?.isSelf;
  setTimeout(() => foundry.utils.debouncedReload(), isWriter ? 0 : 2500);
}

/**
 * Mirror a game's preset into an open Settings form.
 *
 * The Settings window saves every field when the GM presses Save, so without
 * this the old toggle values in the form are written back over the preset.
 * Updating the inputs as soon as the Game dropdown changes means the saved form
 * already matches the preset, and the GM can see what will change.
 * @param {HTMLElement} root - The settings form (or an ancestor of it)
 * @param {string} mode
 */
export function syncSettingsFormToPreset(root, mode) {
  const preset = GAME_MODE_PRESETS[mode];
  if (!preset) {
    return;
  }
  for (const [key, value] of Object.entries(preset.toggles)) {
    const input = root.querySelector(`[name="swnr.${key}"]`);
    if (!input) {
      continue;
    }
    if (typeof value === "boolean" && "checked" in input) {
      input.checked = value;
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (preset.languages) {
    const selector = root.querySelector('[name="swnr.languagePresetSelector"]');
    if (selector) {
      selector.value = preset.languages;
    }
    const langInput = root.querySelector('[name="swnr.availableLanguages"]');
    if (langInput) {
      const current = (langInput.value || "").split(",").map(l => l.trim()).filter(l => l);
      const merged = [...current, ...getLanguagePresetList(preset.languages).filter(l => !current.includes(l))];
      langInput.value = merged.join(", ");
    }
  }
}

Hooks.on("renderSettingsConfig", (app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const select = root?.querySelector(`[name="swnr.${GAME_MODE_SETTING}"]`);
  if (!select || select.dataset.swnrGameModeBound) {
    return;
  }
  select.dataset.swnrGameModeBound = "1";
  select.addEventListener("change", () => syncSettingsFormToPreset(root, select.value));
});
