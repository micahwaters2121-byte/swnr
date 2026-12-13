/**
 * Character Creator: a step-by-step window for making a new PC in any of the
 * four Without Number games. It opens for the player who creates a character
 * and can be reopened from the sheet until it is finished.
 *
 *   1. Name
 *   2. Attributes: roll 3d6 in order (then optionally set one to 14),
 *      or assign the standard array 14, 12, 11, 10, 9, 7
 *   3. Background and skills: background name, its free skill, two
 *      background skills and one bonus skill of any kind
 *   4. Class (Stars/Worlds: a class or two Adventurer partial classes) or
 *      Edges (Cities/Ashes: two Edges)
 *   5. Foci: one free focus, plus one for a Warrior/Expert class or partial
 *   6. Hit points: uses the sheet's level-up HP roll, so class HP bonuses apply
 *
 * Steps are recorded in the `swnr.creator` flag so they can't be redone by
 * accident; a GM can shift-click a step's button to redo it.
 *
 * Classes, Edges and foci are read from the game's item compendium
 * (`swnr.<game>-items`), so homebrew items added there show up too.
 */

import { getGameMode, GAME_MODES } from "../helpers/game-mode.mjs";
import { initSkills, calcMod } from "../helpers/utils.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const STATS = ["str", "dex", "con", "int", "wis", "cha"];
const STANDARD_ARRAY = [14, 12, 11, 10, 9, 7];
const FLAG = "creator";

/** Skill list used for each game (keys of CONFIG.SWN.skills). */
const SKILL_SETS = { swn: "revised", wwn: "wwn", cwn: "cwn", awn: "cwn" };

/** Games with classes; the others use Edges. */
const CLASS_GAMES = ["swn", "wwn"];

/** Class names that grant an extra focus pick (full or partial). */
const BONUS_FOCUS_CLASSES = ["warrior", "expert", "partial warrior", "partial expert"];

export class CharacterCreator extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(actor, options = {}) {
    super({ ...options, id: `swnr-creator-${actor.id}` });
    this.actor = actor;
    /** Unsaved choices made in the window, keyed by input name. */
    this.draft = {};
  }

  static DEFAULT_OPTIONS = {
    classes: ["swnr", "swnr-creator"],
    tag: "form",
    window: { icon: "fas fa-hammer", resizable: true },
    position: { width: 620, height: "auto" },
    form: { handler: CharacterCreator.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      rollAttributes: CharacterCreator.#onRollAttributes,
      setFourteen: CharacterCreator.#onSetFourteen,
      useArray: CharacterCreator.#onUseArray,
      applyArray: CharacterCreator.#onApplyArray,
      applySkills: CharacterCreator.#onApplySkills,
      applyClass: CharacterCreator.#onApplyClass,
      applyFoci: CharacterCreator.#onApplyFoci,
      rollHp: CharacterCreator.#onRollHp,
      finish: CharacterCreator.#onFinish,
    },
  };

  static PARTS = { body: { template: "systems/swnr/templates/apps/character-creator.hbs" } };

  /** Open (or bring forward) the creator for an actor. */
  static open(actor) {
    const existing = foundry.applications.instances.get(`swnr-creator-${actor.id}`);
    if (existing) {
      return existing.render({ force: true });
    }
    return new CharacterCreator(actor).render({ force: true });
  }

  get title() {
    return `${game.i18n.localize("swnr.creator.title")}: ${this.actor.name}`;
  }

  /** The game this character is being made for. */
  get gameKey() {
    const chosen = this.actor.getFlag("swnr", `${FLAG}.game`);
    if (GAME_MODES.includes(chosen)) {
      return chosen;
    }
    const mode = getGameMode();
    return GAME_MODES.includes(mode) ? mode : "swn";
  }

  get steps() {
    return this.actor.getFlag("swnr", `${FLAG}.steps`) ?? {};
  }

  async #markDone(step, extra = {}) {
    await this.actor.setFlag("swnr", FLAG, { steps: { [step]: true }, ...extra });
  }

  /** Compendium entries of the game's items pack matching a predicate. */
  async #packItems(filter) {
    const pack = game.packs.get(`swnr.${this.gameKey}-items`);
    if (!pack) {
      return [];
    }
    const index = await pack.getIndex({ fields: ["system.type", "system.progression"] });
    return index
      .filter(e => e.type === "feature" && filter(e))
      .map(e => ({ value: e.uuid, label: e.name, entry: e }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  /** Skill names for this game's list, localized. */
  #skillOptions() {
    const set = SKILL_SETS[this.gameKey];
    const keys = CONFIG.SWN.skills[set] ?? [];
    const options = keys.map(k => game.i18n.localize(`swnr.skills.${set}.${k}.name`));
    if (this.gameKey === "swn" || this.gameKey === "cwn" || this.gameKey === "awn") {
      options.push(game.i18n.localize("swnr.creator.anyCombat"));
    }
    return options.sort().map(name => ({ value: name, label: name }));
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const sys = actor.system;
    const steps = this.steps;
    const gameKey = this.gameKey;
    const usesClasses = CLASS_GAMES.includes(gameKey);
    const draft = this.draft;

    const classes = usesClasses
      ? await this.#packItems(e => e.system?.type === "class")
      : [];
    const fullClasses = classes.filter(c => !c.entry.system?.progression?.partial);
    const partialClasses = classes.filter(c => c.entry.system?.progression?.partial);
    const edges = usesClasses ? [] : await this.#packItems(e => e.system?.type === "edge");
    const foci = await this.#packItems(e => e.system?.type === "focus");

    const classIsAdventurer = draft.classPick === "adventurer";
    const pickedClassNames = (actor.getFlag("swnr", `${FLAG}.classNames`) ?? []).map(n => n.toLowerCase());
    const bonusFoci = pickedClassNames.filter(n => BONUS_FOCUS_CLASSES.includes(n)).length;
    const fociCount = 1 + bonusFoci;

    return {
      ...context,
      actor,
      sys,
      steps,
      draft,
      gameKey,
      gameLabel: game.i18n.localize(`swnr.settings.gameModes.${gameKey}`),
      gameOptions: GAME_MODES.map(g => ({ value: g, label: game.i18n.localize(`swnr.settings.gameModes.${g}`) })),
      lockGame: !!steps.skills || !!steps.class,
      usesClasses,
      stats: STATS.map(k => ({
        key: k,
        label: game.i18n.localize(CONFIG.SWN.stats[k]),
        value: sys.stats[k].base,
        mod: calcMod(sys.stats[k].base),
      })),
      arrayValues: STANDARD_ARRAY,
      showArray: !!draft.showArray && !steps.attributes,
      canFourteen: !!steps.attributes && actor.getFlag("swnr", `${FLAG}.method`) === "roll" && !steps.fourteen,
      skillOptions: this.#skillOptions(),
      canSkills: !!steps.attributes && !steps.skills,
      fullClassOptions: [
        ...fullClasses.map(c => ({ value: c.value, label: c.label })),
        ...(partialClasses.length >= 2 ? [{ value: "adventurer", label: game.i18n.localize("swnr.creator.adventurer") }] : []),
      ],
      partialOptions: partialClasses.map(c => ({ value: c.value, label: c.label })),
      classIsAdventurer,
      edgeOptions: edges.map(c => ({ value: c.value, label: c.label })),
      noClassData: usesClasses ? classes.length === 0 : edges.length === 0,
      canClass: !!steps.attributes && !steps.class,
      classSummary: sys.class,
      fociSlots: Array.from({ length: fociCount }, (_, i) => ({ index: i, value: draft[`focus${i}`] ?? "" })),
      fociOptions: foci.map(c => ({ value: c.value, label: c.label })),
      canFoci: !!steps.class && !steps.foci,
      fociSummary: actor.getFlag("swnr", `${FLAG}.fociNames`)?.join(", ") ?? "",
      canHp: !!steps.attributes && !!steps.class && !steps.hp,
      hp: sys.health?.max,
      ab: sys.ab,
      allDone: ["attributes", "skills", "class", "foci", "hp"].every(s => steps[s]),
    };
  }

  /** Inputs save straight to the actor (name, background, game) or to the draft. */
  static async #onChange(_event, _form, formData) {
    const data = formData.object;
    const update = {};
    if (data.name !== undefined && data.name !== this.actor.name) {
      update.name = data.name;
      update["prototypeToken.name"] = data.name;
    }
    if (data.background !== undefined && data.background !== this.actor.system.background) {
      update["system.background"] = data.background;
    }
    if (Object.keys(update).length) {
      await this.actor.update(update);
    }
    if (data.game && data.game !== this.gameKey) {
      await this.actor.setFlag("swnr", `${FLAG}.game`, data.game);
    }
    for (const [k, v] of Object.entries(data)) {
      if (!["name", "background", "game"].includes(k)) {
        this.draft[k] = v;
      }
    }
    this.render();
  }

  #redoAllowed(event, step) {
    if (!this.steps[step]) {
      return true;
    }
    if (event.shiftKey && game.user.isGM) {
      return true;
    }
    ui.notifications.warn(game.i18n.localize("swnr.creator.alreadyDone"));
    return false;
  }

  // ---- Attributes -------------------------------------------------------

  static async #onRollAttributes(event) {
    if (!this.#redoAllowed(event, "attributes")) {
      return;
    }
    const roll = await new Roll(Array(6).fill("3d6").join(" + ")).evaluate();
    const update = {};
    const parts = [];
    STATS.forEach((k, i) => {
      const value = roll.dice[i].total;
      update[`system.stats.${k}.base`] = value;
      parts.push(`<b>${game.i18n.localize(CONFIG.SWN.stats[k])}</b> ${value}`);
    });
    await this.actor.update(update);
    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      flavor: `<h3>${game.i18n.localize("swnr.creator.attributes")}</h3><p>${parts.join(", ")}</p>`,
    });
    await this.#markDone("attributes", { method: "roll" });
    this.render();
  }

  /** After rolling, one attribute may be set to 14. */
  static async #onSetFourteen() {
    const stat = this.draft.fourteen;
    if (!STATS.includes(stat)) {
      ui.notifications.warn(game.i18n.localize("swnr.creator.pickAttribute"));
      return;
    }
    await this.actor.update({ [`system.stats.${stat}.base`]: 14 });
    await this.#markDone("fourteen");
    this.render();
  }

  static async #onUseArray(event) {
    if (!this.#redoAllowed(event, "attributes")) {
      return;
    }
    this.draft.showArray = true;
    this.render();
  }

  static async #onApplyArray() {
    const picks = STATS.map(k => Number(this.draft[`array_${k}`]));
    const sorted = [...picks].sort((a, b) => b - a);
    if (sorted.join() !== STANDARD_ARRAY.join()) {
      ui.notifications.warn(game.i18n.localize("swnr.creator.arrayInvalid"));
      return;
    }
    const update = {};
    STATS.forEach((k, i) => {
      update[`system.stats.${k}.base`] = picks[i];
    });
    await this.actor.update(update);
    await this.#markDone("attributes", { method: "array" });
    this.draft.showArray = false;
    this.render();
  }

  // ---- Background and skills -------------------------------------------

  static async #onApplySkills(event) {
    if (!this.#redoAllowed(event, "skills")) {
      return;
    }
    const picks = ["freeSkill", "skill1", "skill2", "bonusSkill"].map(k => this.draft[k]).filter(Boolean);
    if (picks.length < 4) {
      ui.notifications.warn(game.i18n.localize("swnr.creator.pickAllSkills"));
      return;
    }
    const set = SKILL_SETS[this.gameKey];
    const hasSkills = this.actor.items.some(i => i.type === "skill");
    if (!hasSkills) {
      await initSkills(this.actor, set);
    }
    const notes = await raiseSkills(this.actor, picks);
    await this.#markDone("skills");
    if (notes.length) {
      ui.notifications.info(notes.join(" "));
    }
    this.render();
  }

  // ---- Class or Edges ---------------------------------------------------

  static async #onApplyClass(event) {
    if (!this.#redoAllowed(event, "class")) {
      return;
    }
    let uuids;
    if (!CLASS_GAMES.includes(this.gameKey)) {
      uuids = [this.draft.edge1, this.draft.edge2];
    } else if (this.draft.classPick === "adventurer") {
      uuids = [this.draft.partial1, this.draft.partial2];
    } else {
      uuids = [this.draft.classPick];
    }
    uuids = uuids.filter(Boolean);
    const needed = !CLASS_GAMES.includes(this.gameKey) || this.draft.classPick === "adventurer" ? 2 : 1;
    if (uuids.length < needed) {
      ui.notifications.warn(game.i18n.localize("swnr.creator.pickClass"));
      return;
    }
    const docs = await Promise.all(uuids.map(u => fromUuid(u)));
    // Only a class with a "taken twice" progression (WWN Partial Mage) may repeat.
    if (needed === 2 && uuids[0] === uuids[1] && (docs[0]?.system.progression?.doubledAttack ?? "none") === "none") {
      ui.notifications.warn(game.i18n.localize("swnr.creator.noDouble"));
      return;
    }
    const items = docs.filter(Boolean).map(d => d.toObject());
    await this.actor.createEmbeddedDocuments("Item", items);
    const names = docs.filter(Boolean).map(d => d.name);
    let label = names.join(" / ");
    if (this.draft.classPick === "adventurer") {
      label = `${game.i18n.localize("swnr.creator.adventurer")} (${label})`;
    }
    if (CLASS_GAMES.includes(this.gameKey)) {
      await this.actor.update({ "system.class": label });
    }
    await this.#markDone("class", { classNames: CLASS_GAMES.includes(this.gameKey) ? names : [] });
    this.render();
  }

  // ---- Foci -------------------------------------------------------------

  static async #onApplyFoci(event) {
    if (!this.#redoAllowed(event, "foci")) {
      return;
    }
    const classNames = (this.actor.getFlag("swnr", `${FLAG}.classNames`) ?? []).map(n => n.toLowerCase());
    const count = 1 + classNames.filter(n => BONUS_FOCUS_CLASSES.includes(n)).length;
    const uuids = Array.from({ length: count }, (_, i) => this.draft[`focus${i}`]).filter(Boolean);
    if (uuids.length < count) {
      ui.notifications.warn(game.i18n.localize("swnr.creator.pickFoci"));
      return;
    }
    // Picking the same focus twice gives level 2 in it.
    const counts = {};
    for (const u of uuids) {
      counts[u] = (counts[u] ?? 0) + 1;
    }
    const items = [];
    const names = [];
    for (const [uuid, level] of Object.entries(counts)) {
      const doc = await fromUuid(uuid);
      if (!doc) {
        continue;
      }
      const data = doc.toObject();
      data.system.level = Math.min(level, 2);
      items.push(data);
      names.push(level > 1 ? `${doc.name} (2)` : doc.name);
    }
    await this.actor.createEmbeddedDocuments("Item", items);
    await this.#markDone("foci", { fociNames: names });
    this.render();
  }

  // ---- Hit points -------------------------------------------------------

  static async #onRollHp(event) {
    if (!this.#redoAllowed(event, "hp")) {
      return;
    }
    // Level 1, never rolled: the sheet's HP roll applies hit die, Con and class bonus.
    await this.actor.update({ "system.level.value": 1, "system.health_max_modified": 0 });
    await this.actor.system.rollHitDice();
    const actor = game.actors.get(this.actor.id) ?? this.actor;
    if ((actor.system.health_max_modified ?? 0) >= 1) {
      await actor.update({ "system.health.value": actor.system.health.max });
      await this.#markDone("hp");
    }
    this.render();
  }

  static async #onFinish() {
    await this.actor.setFlag("swnr", `${FLAG}.done`, true);
    await this.close();
    this.actor.sheet?.render(true);
  }
}

/**
 * Raise skills by name: unlearned (-1) goes to 0, 0 goes to 1. A skill that is
 * already 1 is left for the player to replace, as the rules say.
 * "Any Combat" picks are noted for the player to resolve on the sheet.
 * @returns {Promise<string[]>} notes to show the player
 */
async function raiseSkills(actor, names) {
  const notes = [];
  const updates = new Map();
  const anyCombat = game.i18n.localize("swnr.creator.anyCombat");
  for (const name of names) {
    if (name === anyCombat) {
      notes.push(game.i18n.localize("swnr.creator.anyCombatNote"));
      continue;
    }
    const skill = actor.items.find(i => i.type === "skill" && i.name.toLowerCase() === name.toLowerCase());
    if (!skill) {
      notes.push(game.i18n.format("swnr.creator.skillMissing", { skill: name }));
      continue;
    }
    const current = updates.get(skill.id) ?? skill.system.rank;
    if (current >= 1) {
      notes.push(game.i18n.format("swnr.creator.skillMaxed", { skill: name }));
      continue;
    }
    updates.set(skill.id, current + 1);
  }
  if (updates.size) {
    await actor.updateEmbeddedDocuments("Item",
      [...updates].map(([_id, rank]) => ({ _id, "system.rank": rank })));
  }
  return notes;
}

/** Whether a character still has creation to finish. */
export function creatorPending(actor) {
  return actor?.type === "character" && !actor.getFlag("swnr", `${FLAG}.done`);
}

/** Open the creator for the player who makes a new, empty level-1 character. */
export function registerCharacterCreator() {
  Hooks.on("createActor", (actor, _options, userId) => {
    if (userId !== game.user.id || actor.type !== "character") {
      return;
    }
    if ((actor.system.level?.value ?? 1) > 1 || actor.items.size > 0 || !creatorPending(actor)) {
      return;
    }
    // Let the new sheet open first, then put the creator on top of it.
    setTimeout(() => CharacterCreator.open(actor), 250);
  });
}
