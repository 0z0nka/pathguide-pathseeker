/**
 * Прослойка вместо Foundry: виды документов. Подробно описаны только актёр и предмет — на них стоят расчёты.
 * Остальные (сцена, токен, сообщение чата, бой…) нужны коду PF2e как базовые классы и описаны по минимуму.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Document, DocumentCollection } from './document.ts';
import {
  AlphaField,
  AngleField,
  ArrayField,
  BooleanField,
  ColorField,
  DocumentFlagsField,
  DocumentIdField,
  DocumentOwnershipField,
  DocumentStatsField,
  DocumentTypeField,
  DocumentUUIDField,
  EmbeddedCollectionField,
  EmbeddedDataField,
  FilePathField,
  ForeignDocumentField,
  HTMLField,
  IntegerSortField,
  JSONField,
  NumberField,
  ObjectField,
  SchemaField,
  SetField,
  StringField,
  TypeDataField,
  type DataField,
} from './fields.ts';
import { DataModel } from './model.ts';
import { Roll } from './dice.ts';
import type { Any } from './utils.ts';

const G = globalThis as Any;

type Schema = Record<string, DataField>;

function metadata(name: string, collection: string, extra: Any = {}): Any {
  return Object.freeze({ ...Document.metadata, name, collection, label: `DOCUMENT.${name}`, labelPlural: `DOCUMENT.${name}s`, ...extra });
}

const common = (): Schema => ({
  folder: new ForeignDocumentField(BaseFolder),
  sort: new IntegerSortField(),
  ownership: new DocumentOwnershipField(),
  flags: new DocumentFlagsField(),
  _stats: new DocumentStatsField(),
});

export class BaseFolder extends Document {
  static override metadata = metadata('Folder', 'folders');

  static override defineSchema(): Schema {
    return {
      _id: new DocumentIdField(),
      name: new StringField({ required: true, blank: false }),
      type: new StringField({ required: true }),
      description: new HTMLField(),
      folder: new DocumentIdField({ required: false, readonly: false }),
      sorting: new StringField({ required: true, initial: 'a' }),
      sort: new IntegerSortField(),
      color: new ColorField(),
      flags: new DocumentFlagsField(),
      _stats: new DocumentStatsField(),
    };
  }
}

export class BaseActiveEffect extends Document {
  static override metadata = metadata('ActiveEffect', 'effects', { hasTypeData: true });

  static override defineSchema(): Schema {
    return {
      _id: new DocumentIdField(),
      name: new StringField({ required: true, blank: false }),
      img: new FilePathField({ categories: ['IMAGE'] }),
      type: new DocumentTypeField(this, { initial: 'base' }),
      system: new TypeDataField(this),
      changes: new ArrayField(new ObjectField()),
      disabled: new BooleanField(),
      duration: new ObjectField(),
      start: new ObjectField({ required: false, nullable: true, initial: null }),
      description: new HTMLField(),
      origin: new StringField({ nullable: true, blank: false, initial: null }),
      tint: new ColorField({ nullable: false, initial: '#ffffff' }),
      transfer: new BooleanField({ initial: true }),
      statuses: new SetField(new StringField({ required: true, blank: false })),
      showIcon: new NumberField({ required: false, nullable: true, initial: null }),
      sort: new IntegerSortField(),
      flags: new DocumentFlagsField(),
      _stats: new DocumentStatsField(),
    };
  }
}

export class BaseItem extends Document {
  static override metadata = metadata('Item', 'items', { hasTypeData: true, indexed: true, compendiumIndexFields: ['_id', 'name', 'img', 'type', 'sort', 'folder'], embedded: { ActiveEffect: 'effects' } });

  static DEFAULT_ICON = 'icons/svg/item-bag.svg';

  static override defineSchema(): Schema {
    return {
      _id: new DocumentIdField(),
      name: new StringField({ required: true, blank: false }),
      type: new DocumentTypeField(this),
      img: new FilePathField({ categories: ['IMAGE'], initial: (data: Any) => (this as Any).implementation.getDefaultArtwork(data).img }),
      system: new TypeDataField(this),
      effects: new EmbeddedCollectionField(BaseActiveEffect),
      ...common(),
    };
  }

  static override getDefaultArtwork(_data?: Any): { img: string } {
    return { img: this.DEFAULT_ICON };
  }
}

/** Заготовка токена актёра. Сама карта у нас своя, поэтому здесь только то, что читает код PF2e. */
export class PrototypeToken extends DataModel {
  static override defineSchema(): Schema {
    return {
      name: new StringField({ required: true, blank: true }),
      displayName: new NumberField({ required: true, nullable: false, initial: 0 }),
      actorLink: new BooleanField(),
      randomImg: new BooleanField(),
      appendNumber: new BooleanField(),
      prependAdjective: new BooleanField(),
      width: new NumberField({ required: true, nullable: false, initial: 1 }),
      height: new NumberField({ required: true, nullable: false, initial: 1 }),
      depth: new NumberField({ required: true, nullable: false, initial: 1 }),
      texture: new SchemaField({
        src: new FilePathField({ categories: ['IMAGE', 'VIDEO'], wildcard: true }),
        anchorX: new NumberField({ nullable: false, initial: 0.5 }),
        anchorY: new NumberField({ nullable: false, initial: 0.5 }),
        offsetX: new NumberField({ nullable: false, initial: 0 }),
        offsetY: new NumberField({ nullable: false, initial: 0 }),
        fit: new StringField({ initial: 'contain' }),
        scaleX: new NumberField({ nullable: false, initial: 1 }),
        scaleY: new NumberField({ nullable: false, initial: 1 }),
        rotation: new AngleField(),
        tint: new ColorField({ nullable: false, initial: '#ffffff' }),
        alphaThreshold: new AlphaField({ initial: 0.75 }),
      }),
      lockRotation: new BooleanField(),
      rotation: new AngleField(),
      alpha: new AlphaField(),
      disposition: new NumberField({ required: true, nullable: false, initial: -1 }),
      displayBars: new NumberField({ required: true, nullable: false, initial: 0 }),
      bar1: new SchemaField({ attribute: new StringField({ required: true, nullable: true, blank: false, initial: 'attributes.hp' }) }),
      bar2: new SchemaField({ attribute: new StringField({ required: true, nullable: true, blank: false, initial: null }) }),
      light: new ObjectField(),
      sight: new SchemaField({
        enabled: new BooleanField(),
        range: new NumberField({ required: true, nullable: true, initial: 0 }),
        angle: new AngleField({ initial: 360, normalize: false }),
        visionMode: new StringField({ required: true, blank: false, initial: 'basic' }),
        color: new ColorField(),
        attenuation: new AlphaField({ initial: 0.1 }),
        brightness: new NumberField({ required: true, nullable: false, initial: 0 }),
        saturation: new NumberField({ required: true, nullable: false, initial: 0 }),
        contrast: new NumberField({ required: true, nullable: false, initial: 0 }),
      }),
      detectionModes: new ObjectField(),
      occludable: new ObjectField(),
      ring: new ObjectField(),
      turnMarker: new ObjectField(),
      movementAction: new StringField({ required: true, nullable: true, blank: false, initial: null }),
      flags: new DocumentFlagsField(),
    };
  }

  get actor(): Any {
    return this.parent;
  }

  static get database(): Any {
    return G.CONFIG.DatabaseBackend;
  }

  async update(data: Any, options: Any = {}): Promise<Any> {
    return this.parent?.update({ prototypeToken: data }, options);
  }

  getBarAttribute(): Any {
    return null;
  }
}

export class BaseActor extends Document {
  static override metadata = metadata('Actor', 'actors', {
    hasTypeData: true,
    indexed: true,
    compendiumIndexFields: ['_id', 'name', 'img', 'type', 'sort', 'folder'],
    embedded: { ActiveEffect: 'effects', Item: 'items' },
  });

  static DEFAULT_ICON = 'icons/svg/mystery-man.svg';

  static override defineSchema(): Schema {
    return {
      _id: new DocumentIdField(),
      name: new StringField({ required: true, blank: false }),
      img: new FilePathField({ categories: ['IMAGE'], initial: (data: Any) => (this as Any).implementation.getDefaultArtwork(data).img }),
      type: new DocumentTypeField(this),
      system: new TypeDataField(this),
      prototypeToken: new EmbeddedDataField(PrototypeToken),
      items: new EmbeddedCollectionField(BaseItem),
      effects: new EmbeddedCollectionField(BaseActiveEffect),
      ...common(),
    };
  }

  static override getDefaultArtwork(_data?: Any): Any {
    return { img: this.DEFAULT_ICON, texture: { src: this.DEFAULT_ICON } };
  }
}

export class BaseUser extends Document {
  static override metadata = metadata('User', 'users');

  static override defineSchema(): Schema {
    return {
      _id: new DocumentIdField(),
      name: new StringField({ required: true, blank: false }),
      role: new NumberField({ required: true, nullable: false, initial: 1 }),
      color: new ColorField({ nullable: false, initial: '#c9a45c' }),
      character: new StringField({ required: false, nullable: true, initial: null }),
      pronouns: new StringField({ required: true }),
      hotbar: new ObjectField(),
      permissions: new ObjectField(),
      flags: new DocumentFlagsField(),
      _stats: new DocumentStatsField(),
    };
  }

  get isGM(): boolean {
    return this.role >= 4;
  }

  get active(): boolean {
    return true;
  }

  get isSelf(): boolean {
    return G.game?.user === this;
  }

  hasRole(role: Any): boolean {
    const level = typeof role === 'string' ? (G.CONST.USER_ROLES[role] ?? 0) : role;
    return this.role >= level;
  }

  hasPermission(): boolean {
    return true;
  }

  can(): boolean {
    return true;
  }
}

export class BaseChatMessage extends Document {
  static override metadata = metadata('ChatMessage', 'messages', { hasTypeData: true });

  static override defineSchema(): Schema {
    return {
      _id: new DocumentIdField(),
      type: new DocumentTypeField(this, { initial: 'base' }),
      system: new TypeDataField(this),
      style: new NumberField({ required: true, nullable: false, initial: 0 }),
      author: new StringField({ required: false, nullable: true, initial: null }),
      timestamp: new NumberField({ required: true, nullable: false, initial: () => Date.now() }),
      flavor: new HTMLField(),
      title: new StringField(),
      content: new HTMLField(),
      speaker: new SchemaField({
        scene: new StringField({ required: false, nullable: true, initial: null }),
        actor: new StringField({ required: false, nullable: true, initial: null }),
        token: new StringField({ required: false, nullable: true, initial: null }),
        alias: new StringField(),
      }),
      whisper: new ArrayField(new StringField()),
      blind: new BooleanField(),
      rolls: new ArrayField(new JSONField({ validate: () => true })),
      sound: new FilePathField({ categories: ['AUDIO'] }),
      emote: new BooleanField(),
      flags: new DocumentFlagsField(),
      _stats: new DocumentStatsField(),
    };
  }
}

/** Документ без особого устройства: имя, вид, произвольные данные. Хватает для видов, которые расчётам не нужны. */
function simpleDocument(name: string, collection: string, extra: () => Schema = () => ({}), meta: Any = {}): Any {
  return class extends Document {
    static override metadata = metadata(name, collection, meta);

    static override defineSchema(): Schema {
      return {
        _id: new DocumentIdField(),
        name: new StringField({ required: false, blank: true }),
        img: new FilePathField({ categories: ['IMAGE'] }),
        ...extra(),
        ...common(),
      };
    }
  };
}

const typed = (cls: Any): Schema => ({ type: new DocumentTypeField(cls, { initial: 'base' }), system: new TypeDataField(cls) });

export const BaseCombatant: Any = simpleDocument(
  'Combatant',
  'combatants',
  () => ({
    ...typed(BaseCombatant),
    actorId: new StringField({ required: false, nullable: true, initial: null }),
    tokenId: new StringField({ required: false, nullable: true, initial: null }),
    sceneId: new StringField({ required: false, nullable: true, initial: null }),
    hidden: new BooleanField(),
    initiative: new NumberField(),
    defeated: new BooleanField(),
    group: new StringField({ required: false, nullable: true, initial: null }),
  }),
  { hasTypeData: true },
);

export const BaseCombat: Any = simpleDocument(
  'Combat',
  'combats',
  () => ({
    ...typed(BaseCombat),
    scene: new StringField({ required: false, nullable: true, initial: null }),
    active: new BooleanField(),
    round: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
    turn: new NumberField({ required: true, integer: true, min: 0, initial: null }),
    combatants: new EmbeddedCollectionField(BaseCombatant),
  }),
  { hasTypeData: true, embedded: { Combatant: 'combatants' } },
);

export const BaseToken: Any = simpleDocument('Token', 'tokens', () => ({
  actorId: new StringField({ required: false, nullable: true, initial: null }),
  actorLink: new BooleanField(),
  delta: new ObjectField({ required: false, nullable: true, initial: null }),
  x: new NumberField({ required: true, nullable: false, initial: 0 }),
  y: new NumberField({ required: true, nullable: false, initial: 0 }),
  elevation: new NumberField({ required: true, nullable: false, initial: 0 }),
  width: new NumberField({ required: true, nullable: false, initial: 1 }),
  height: new NumberField({ required: true, nullable: false, initial: 1 }),
  hidden: new BooleanField(),
  disposition: new NumberField({ required: true, nullable: false, initial: -1 }),
  texture: new ObjectField(),
  sight: new ObjectField(),
  light: new ObjectField(),
  detectionModes: new ObjectField(),
}));

export const BaseScene: Any = simpleDocument(
  'Scene',
  'scenes',
  () => ({
    active: new BooleanField(),
    grid: new ObjectField(),
    width: new NumberField({ initial: 4000 }),
    height: new NumberField({ initial: 3000 }),
    tokens: new EmbeddedCollectionField(BaseToken),
    environment: new ObjectField(),
    /** Картинка карты : файл, его размер и как она подогнана под сетку. */
    background: new ObjectField(),
    /** Области Foundry (трудная местность и т. п.): у нас всегда пусто, но система их перебирает. */
    regions: new EmbeddedCollectionField(BaseRegion),
  }),
  { embedded: { Token: 'tokens', Region: 'regions' } },
);

export const BaseMacro: Any = simpleDocument('Macro', 'macros', () => ({
  type: new StringField({ required: true, initial: 'chat' }),
  command: new StringField({ required: true, blank: true }),
  scope: new StringField({ required: true, initial: 'global' }),
  author: new StringField({ required: false, nullable: true, initial: null }),
}));

export const BaseJournalEntryPage: Any = simpleDocument(
  'JournalEntryPage',
  'pages',
  () => ({
    ...typed(BaseJournalEntryPage),
    title: new ObjectField(),
    text: new ObjectField(),
    src: new StringField({ required: false, nullable: true, initial: null }),
  }),
  { hasTypeData: true },
);

export const BaseJournalEntry: Any = simpleDocument('JournalEntry', 'journal', () => ({ pages: new EmbeddedCollectionField(BaseJournalEntryPage), categories: new ObjectField() }), {
  embedded: { JournalEntryPage: 'pages' },
});

export const BaseTableResult: Any = simpleDocument('TableResult', 'results', () => ({
  type: new StringField({ required: true, initial: 'text' }),
  description: new HTMLField(),
  text: new HTMLField(),
  documentUuid: new DocumentUUIDField(),
  weight: new NumberField({ required: true, nullable: false, initial: 1 }),
  range: new ArrayField(new NumberField()),
  drawn: new BooleanField(),
}));

export const BaseRollTable: Any = simpleDocument(
  'RollTable',
  'tables',
  () => ({
    description: new HTMLField(),
    results: new EmbeddedCollectionField(BaseTableResult),
    formula: new StringField(),
    replacement: new BooleanField({ initial: true }),
    displayRoll: new BooleanField({ initial: true }),
  }),
  { embedded: { TableResult: 'results' } },
);

export const BaseSetting: Any = simpleDocument('Setting', 'settings', () => ({ key: new StringField({ required: true }), value: new JSONField({ required: true, nullable: true, initial: null }) }));
export const BaseRegionBehavior: Any = simpleDocument('RegionBehavior', 'behaviors', () => ({ ...typed(BaseRegionBehavior), disabled: new BooleanField() }), { hasTypeData: true });
export const BaseRegion: Any = simpleDocument('Region', 'regions', () => ({ shapes: new ArrayField(new ObjectField()), behaviors: new EmbeddedCollectionField(BaseRegionBehavior) }), {
  embedded: { RegionBehavior: 'behaviors' },
});
export const BaseWall: Any = simpleDocument('Wall', 'walls', () => ({ c: new ArrayField(new NumberField()), door: new NumberField({ initial: 0 }), ds: new NumberField({ initial: 0 }) }));
export const BaseAmbientLight: Any = simpleDocument('AmbientLight', 'lights', () => ({ config: new ObjectField() }));
export const BaseTile: Any = simpleDocument('Tile', 'tiles');
export const BaseDrawing: Any = simpleDocument('Drawing', 'drawings');
export const BaseNote: Any = simpleDocument('Note', 'notes');
export const BaseMeasuredTemplate: Any = simpleDocument('MeasuredTemplate', 'templates');
export const BaseAmbientSound: Any = simpleDocument('AmbientSound', 'sounds');
export const BasePlaylist: Any = simpleDocument('Playlist', 'playlists');
export const BasePlaylistSound: Any = simpleDocument('PlaylistSound', 'sounds');
export const BaseCards: Any = simpleDocument('Cards', 'cards');
export const BaseCard: Any = simpleDocument('Card', 'cards');
export const BaseAdventure: Any = simpleDocument('Adventure', 'adventures');
export const BaseFogExploration: Any = simpleDocument('FogExploration', 'fog');
export const BaseCombatantGroup: Any = simpleDocument('CombatantGroup', 'groups');
export const BaseActorDelta: Any = simpleDocument('ActorDelta', 'delta');
export const BaseLevel: Any = simpleDocument('Level', 'levels');

// --- «Клиентские» классы: то, от чего наследуются классы PF2e ---------------------------------------

export class ActiveEffect extends BaseActiveEffect {
  get isTemporary(): boolean {
    return false;
  }

  get active(): boolean {
    return !this.disabled;
  }

  get modifiesActor(): boolean {
    return false;
  }

  get target(): Any {
    return this.parent;
  }

  static applyChange(): Any {
    return {};
  }

  apply(): Any {
    return {};
  }
}

export class Item extends BaseItem {
  get actor(): Any {
    return this.parent instanceof Actor ? this.parent : null;
  }

  get thumbnail(): string {
    return this.img;
  }

  get isOwned(): boolean {
    return this.parent instanceof Actor;
  }

  get transferredEffects(): Any[] {
    return [];
  }

  getRollData(): Any {
    return this.system;
  }
}

export class Actor extends BaseActor {
  declare overrides: Any;
  declare statuses: Set<string>;
  declare tokenActiveEffectChanges: Record<string, Any[]>;
  declare _dependentTokens: Map<Any, Any>;

  override _configure(options: Any = {}): void {
    super._configure(options);
    this.overrides = {};
    this.statuses = new Set();
    this.tokenActiveEffectChanges = {};
    this._dependentTokens = new Map();
  }

  get thumbnail(): string {
    return this.img;
  }

  /** Предметы актёра, разложенные по видам. */
  get itemTypes(): Record<string, Any[]> {
    const types: Record<string, Any[]> = {};
    for (const type of G.game?.documentTypes?.Item ?? []) types[type] = [];
    for (const item of this.items.values()) (types[item.type] ??= []).push(item);
    return types;
  }

  get isToken(): boolean {
    return false;
  }

  /**
   * У нас один пользователь — Ведущий, но персонажи группы по правилам «принадлежат игрокам»: от этого зависят
   * союз по умолчанию и порядок при равной инициативе (враги ходят раньше). Смотрим союз в данных, а не в
   * готовых числах, — их подготовка сама спрашивает об игроке-владельце.
   */
  override get hasPlayerOwner(): boolean {
    const alliance = (this._source as Any)?.system?.details?.alliance;
    if (alliance === 'opposition') return false;
    if (alliance === 'party') return this.type === 'character' || this.type === 'familiar';
    return this.type === 'character';
  }

  get token(): Any {
    return null;
  }

  get appliedEffects(): Any[] {
    return [];
  }

  get temporaryEffects(): Any[] {
    return [];
  }

  get inCombat(): boolean {
    return Boolean(G.game?.combat?.getCombatantsByActor?.(this)?.length);
  }

  /** Жетоны актёра на открытой карте: документы (document = true) или сами жетоны. Карты нет — пусто. */
  getActiveTokens(_linked = false, document = false): Any[] {
    const scene = G.canvas?.scene;
    if (!scene?.tokens) return [];
    const tokens = scene.tokens.contents.filter((token: Any) => token.actorId === this.id);
    return document ? tokens : tokens.map((token: Any) => token.object).filter(Boolean);
  }

  getDependentTokens(): Any[] {
    return [];
  }

  *allApplicableEffects(): Generator<Any> {
    for (const effect of this.effects.values()) yield effect;
  }

  getRollData(): Any {
    return this.system;
  }

  async getTokenDocument(): Promise<Any> {
    return null;
  }

  async getTokenImages(): Promise<string[]> {
    return [this.img];
  }

  async modifyTokenAttribute(attribute: string, value: number, isDelta = false, isBar = true): Promise<Any> {
    const current = attribute.split('.').reduce((target: Any, key) => target?.[key], this.system);
    if (isBar && current && typeof current === 'object') {
      const next = isDelta ? Math.min(Math.max(0, Number(current.value) + value), current.max) : value;
      return this.update({ [`system.${attribute}.value`]: next });
    }
    return this.update({ [`system.${attribute}`]: isDelta ? Number(current) + value : value });
  }

  async toggleStatusEffect(): Promise<Any> {
    return undefined;
  }

  // Порядок подготовки как в Foundry 14: основа → предметы → «начальные» эффекты → производные числа → «конечные» эффекты.
  override prepareData(): void {
    this.overrides = {};
    this.statuses ??= new Set();
    this.tokenActiveEffectChanges = {};
    super.prepareData();
    this.applyActiveEffects('final');
  }

  override prepareEmbeddedDocuments(): void {
    super.prepareEmbeddedDocuments();
    this.applyActiveEffects('initial');
  }

  /** Активные эффекты Foundry системой PF2e не используются: их роль играют правила внутри предметов. */
  applyActiveEffects(_phase: string): void {}

  override _onCreateDescendantDocuments(...args: Any[]): void {
    super._onCreateDescendantDocuments(...args);
    this._onEmbeddedDocumentChange();
  }

  override _onUpdateDescendantDocuments(...args: Any[]): void {
    super._onUpdateDescendantDocuments(...args);
    this._onEmbeddedDocumentChange();
  }

  override _onDeleteDescendantDocuments(...args: Any[]): void {
    super._onDeleteDescendantDocuments(...args);
    this._onEmbeddedDocumentChange();
  }

  _onEmbeddedDocumentChange(): void {}

  async rollInitiative(): Promise<Any> {
    return null;
  }
}

export class User extends BaseUser {
  declare targets: Set<Any>;
  declare viewedScene: string | null;

  override _configure(options: Any = {}): void {
    super._configure(options);
    this.targets = new Set();
    this.viewedScene = null;
  }

  get character(): Any {
    const id = this._source.character;
    return id ? (G.game?.actors?.get(id) ?? null) : null;
  }

  set character(_value: Any) {}

  assignHotbarMacro(): Any {
    return this;
  }

  getHotbarMacros(): Any[] {
    return [];
  }

  updateTokenTargets(): void {}

  _onUpdateTokenTargets(): void {}

  clearTargets(): void {}

  broadcastActivity(): void {}
}

export class ChatMessage extends BaseChatMessage {
  get isAuthor(): boolean {
    return true;
  }

  get isRoll(): boolean {
    return this.rolls.length > 0;
  }

  get isContentVisible(): boolean {
    return true;
  }

  get alias(): string {
    return this.speaker?.alias ?? '';
  }

  get user(): Any {
    return G.game?.user ?? null;
  }

  override prepareDerivedData(): void {
    this.rolls = (this.rolls ?? []).map((roll: Any) => (roll instanceof Roll ? roll : typeof roll === 'object' && roll ? Roll.fromData(roll) : roll));
  }

  static getSpeaker(options: Any = {}): Any {
    const actor = options.actor ?? null;
    return { scene: null, actor: actor?.id ?? null, token: options.token?.id ?? null, alias: options.alias ?? actor?.name ?? '' };
  }

  static getSpeakerActor(speaker: Any): Any {
    return speaker?.actor ? (G.game?.actors?.get(speaker.actor) ?? null) : null;
  }

  static getWhisperRecipients(): Any[] {
    return [];
  }

  static applyMode(data: Any): Any {
    return data;
  }

  static applyRollMode(data: Any): Any {
    return data;
  }

  applyRollMode(): void {}

  getRollData(): Any {
    return {};
  }

  async getHTML(): Promise<Any> {
    return null;
  }

  async renderHTML(): Promise<Any> {
    return null;
  }
}

/**
 * Жетон актёра: цель броска, участник встречи (по жетонам система проходит концы ходов). Если актёр стоит
 * на открытой карте — это его настоящий жетон с координатами . Если нет — условный жетон без координат:
 * тогда расстояние, фланкирование и ауры для него не считаются, как до карты.
 */
const actorTokens = new WeakMap<object, Any>();

export function actorToken(actor: Any): Any {
  if (!actor) return null;
  const onMap = G.canvas?.scene?.tokens?.find?.((entry: Any) => entry.actorId === actor.id);
  if (onMap) return onMap;
  let token = actorTokens.get(actor);
  if (!token) {
    const Token = G.CONFIG?.Token?.documentClass ?? TokenDocument;
    try {
      token = new Token({ _id: actor.id, name: actor.name, actorId: actor.id, actorLink: true }, {});
    } catch {
      token = { id: actor.id, uuid: `Token.${actor.id}`, actorId: actor.id, flags: { pf2e: {} }, hidden: false };
    }
    // Имя и актёр — всегда нынешние: актёра могли переименовать после создания жетона.
    const getters: Record<string, () => Any> = {
      name: () => actor.name,
      actor: () => actor,
      object: () => null,
      combatant: () => G.game?.combat?.getCombatantsByActor?.(actor)?.[0] ?? null,
      playersCanSeeName: () => true,
    };
    for (const [key, get] of Object.entries(getters)) Object.defineProperty(token, key, { get, configurable: true });
    actorTokens.set(actor, token);
  }
  return token;
}

export class Combatant extends BaseCombatant {
  get combat(): Any {
    return this.parent;
  }

  get actor(): Any {
    return this.actorId ? (G.game?.actors?.get(this.actorId) ?? null) : null;
  }

  get token(): Any {
    const actor = this.actorId ? (G.game?.actors?.get(this.actorId) ?? null) : null;
    return actor ? actorToken(actor) : null;
  }

  get isNPC(): boolean {
    return !this.actor?.hasPlayerOwner;
  }

  get isDefeated(): boolean {
    return Boolean(this.defeated);
  }

  get players(): Any[] {
    return [];
  }

  getInitiativeRoll(formula?: string): Any {
    return Roll.create(formula ?? '1d20');
  }

  /** Участник отложил ход (действие «Задержка»): его пропускают, пока он не вернётся в порядок ходов. */
  get isDelayed(): boolean {
    return Boolean(this.flags?.lodge?.delayed);
  }

  async rollInitiative(): Promise<Any> {
    return this;
  }
}

/** Где сейчас бой: раунд, чей ход. По разнице «до» и «после» решается, какие события хода запускать. */
interface TurnState {
  round: number;
  turn: number | null;
  combatantId: string | null;
}

/**
 * Встреча (бой) — как Combat в Foundry: участники, порядок ходов, раунды и ходы.
 * События начала и конца хода (продолжительный урон, истечение эффектов) запускает система PF2e
 * в своих _onStartTurn/_onEndTurn; здесь — когда их звать.
 */
export class Combat extends BaseCombat {
  declare turns: Any[];
  declare current: TurnState;
  declare previous: TurnState;

  _configure(options: Any = {}): void {
    super._configure(options);
    this.turns = [];
    this.current = { round: 0, turn: null, combatantId: null };
    this.previous = { round: 0, turn: null, combatantId: null };
  }

  get combatant(): Any {
    return this.turn === null || this.turn === undefined ? null : (this.turns[this.turn] ?? null);
  }

  get started(): boolean {
    return this.round > 0;
  }

  get isActive(): boolean {
    return Boolean(this.active);
  }

  get isView(): boolean {
    return this.isActive;
  }

  get nextCombatant(): Any {
    const start = this.turn ?? -1;
    for (let index = start + 1; index < this.turns.length; index++) if (!this._lodgeSkipped(this.turns[index])) return this.turns[index];
    return this.turns.find((combatant) => !this._lodgeSkipped(combatant)) ?? null;
  }

  get settings(): Any {
    return { skipDefeated: true };
  }

  getCombatantsByActor(actor: Any): Any[] {
    const id = typeof actor === 'string' ? actor : actor?.id;
    return this.combatants.filter((combatant: Any) => combatant.actorId === id);
  }

  getCombatantsByToken(): Any[] {
    return [];
  }

  getCombatantByActor(actor: Any): Any {
    return this.getCombatantsByActor(actor)[0];
  }

  /** Побеждённых и отложивших ход пропускаем. (Не закрытые методы: подготовка данных идёт ещё в конструкторе родителя.) */
  _lodgeSkipped(combatant: Any): boolean {
    return Boolean(combatant?.isDefeated || combatant?.isDelayed);
  }

  _lodgeState(): TurnState {
    return { round: this.round, turn: this.turn ?? null, combatantId: this.combatant?.id ?? null };
  }

  setupTurns(): Any[] {
    this.turns = this.combatants.contents.sort((a: Any, b: Any) => this._sortCombatants(a, b));
    if (this.turn !== null && this.turn !== undefined && this.turns.length) this._source.turn = this.turn = Math.max(0, Math.min(this.turn, this.turns.length - 1));
    this.current = this._lodgeState();
    return this.turns;
  }

  _sortCombatants(a: Any, b: Any): number {
    const ia = typeof a.initiative === 'number' ? a.initiative : -Infinity;
    const ib = typeof b.initiative === 'number' ? b.initiative : -Infinity;
    return ib - ia || String(a.id).localeCompare(String(b.id));
  }

  prepareDerivedData(): void {
    if (this.combatants.size && !this.turns.length) this.setupTurns();
  }

  /** После изменения участников порядок пересобирается, а ход остаётся у того же участника. */
  _lodgeResort(): void {
    const current = this.combatant;
    this.setupTurns();
    if (!current) return;
    const index = this.turns.findIndex((combatant) => combatant.id === current.id);
    if (index >= 0 && index !== this.turn) this._source.turn = this.turn = index;
    this.current = this._lodgeState();
  }

  _onCreateDescendantDocuments(...args: Any[]): void {
    super._onCreateDescendantDocuments(...args);
    this._lodgeResort();
  }

  _onUpdateDescendantDocuments(...args: Any[]): void {
    super._onUpdateDescendantDocuments(...args);
    this._lodgeResort();
  }

  _onDeleteDescendantDocuments(...args: Any[]): void {
    const removed = new Set<string>((args[2] ?? []).map((combatant: Any) => combatant?.id ?? combatant));
    const before = this.turns.map((combatant) => combatant.id);
    super._onDeleteDescendantDocuments(...args);
    const currentId = this.current.combatantId;
    this.turns = this.combatants.contents.sort((a: Any, b: Any) => this._sortCombatants(a, b));
    if (currentId && !removed.has(currentId)) {
      const index = this.turns.findIndex((combatant) => combatant.id === currentId);
      if (index >= 0) this._source.turn = this.turn = index;
    } else if (this.turn !== null && this.turn !== undefined) {
      // Убрали того, чей был ход: ход переходит к следующему за ним.
      const position = before.indexOf(currentId ?? '');
      const nextId = before.slice(position + 1).find((id) => !removed.has(id));
      const index = nextId ? this.turns.findIndex((combatant) => combatant.id === nextId) : 0;
      this._source.turn = this.turn = this.turns.length ? Math.max(0, index) : null;
    }
    this.current = this._lodgeState();
  }

  _onUpdate(changed: Any, options: Any, userId: string): void {
    super._onUpdate(changed, options, userId);
    if ('combatants' in changed) this.setupTurns();
    this.current = this._lodgeState();
  }

  async activate(): Promise<Any> {
    for (const other of G.game.combats?.contents ?? []) {
      if (other !== this && other.active) await other.update({ active: false });
    }
    return this.update({ active: true });
  }

  async rollInitiative(): Promise<Any> {
    return this;
  }

  async rollAll(): Promise<Any> {
    return this;
  }

  async rollNPC(): Promise<Any> {
    return this;
  }

  async startCombat(): Promise<Any> {
    this.setupTurns();
    const first = Math.max(0, this.turns.findIndex((combatant) => !this._lodgeSkipped(combatant)));
    const prior = this._lodgeState();
    G.Hooks.callAll('combatStart', this, { round: 1, turn: first });
    await this.update({ round: 1, turn: first }, { direction: 1 });
    await this._manageTurnEvents(prior);
    return this;
  }

  async nextTurn(): Promise<Any> {
    const turn = this.turn ?? -1;
    let next: number | null = null;
    for (let index = turn + 1; index < this.turns.length; index++) {
      if (this._lodgeSkipped(this.turns[index])) continue;
      next = index;
      break;
    }
    if (this.round === 0 || next === null) return this.nextRound();
    const prior = this._lodgeState();
    G.Hooks.callAll('combatTurn', this, { round: this.round, turn: next }, { direction: 1 });
    await this.update({ round: this.round, turn: next }, { direction: 1 });
    await this._manageTurnEvents(prior);
    return this;
  }

  async nextRound(): Promise<Any> {
    let turn = this.turns.findIndex((combatant) => !this._lodgeSkipped(combatant));
    if (turn < 0) turn = 0;
    const prior = this._lodgeState();
    // Раунд — шесть секунд мирового времени: по нему истекают эффекты с длительностью в раундах.
    if (this.round > 0) await G.game.time.advance(G.CONFIG.time.roundTime || 6);
    G.Hooks.callAll('combatRound', this, { round: this.round + 1, turn }, { direction: 1 });
    await this.update({ round: this.round + 1, turn }, { direction: 1 });
    await this._manageTurnEvents(prior);
    return this;
  }

  /** Ход назад — без повторного запуска событий хода (для отката есть журнал событий). */
  async previousTurn(): Promise<Any> {
    if (this.round === 0) return this;
    const turn = this.turn ?? 0;
    for (let index = turn - 1; index >= 0; index--) {
      if (!this._lodgeSkipped(this.turns[index])) return this.update({ turn: index }, { direction: -1 });
    }
    return this.previousRound();
  }

  async previousRound(): Promise<Any> {
    if (this.round <= 0) return this;
    const round = this.round - 1;
    let turn: number | null = null;
    if (round > 0) {
      for (let index = this.turns.length - 1; index >= 0; index--) {
        if (!this._lodgeSkipped(this.turns[index])) {
          turn = index;
          break;
        }
      }
      await G.game.time.advance(-(G.CONFIG.time.roundTime || 6));
    }
    return this.update({ round, turn }, { direction: -1 });
  }

  /** Конец хода прежнего участника, конец и начало раунда, начало хода нового — как в Foundry. */
  async _manageTurnEvents(prior: TurnState): Promise<void> {
    if (!this.started) return;
    const current = this._lodgeState();
    const advanceRound = current.round > prior.round;
    const advanceTurn = advanceRound || (current.turn ?? -1) > (prior.turn ?? -1);
    const changeCombatant = current.combatantId !== prior.combatantId;
    if (!(advanceTurn || advanceRound || changeCombatant)) return;
    this.previous = prior;
    const priorCombatant = prior.combatantId ? this.combatants.get(prior.combatantId) : null;
    if (priorCombatant && prior.round > 0 && (advanceTurn || changeCombatant)) await this._onEndTurn(priorCombatant, { round: prior.round, turn: prior.turn, skipped: false });
    if (advanceRound && prior.round > 0) await this._onEndRound({ round: prior.round, skipped: false });
    if (advanceRound) await this._onStartRound({ round: current.round, skipped: false });
    const next = this.combatant;
    if (next && (advanceTurn || changeCombatant)) await this._onStartTurn(next, { round: current.round, turn: current.turn, skipped: false });
    G.Hooks.callAll('combatTurnChange', this, prior, current);
  }

  async _onStartTurn(_combatant: Any, _context: Any): Promise<void> {}
  async _onEndTurn(_combatant: Any, _context: Any): Promise<void> {}
  async _onStartRound(_context: Any): Promise<void> {}
  async _onEndRound(_context: Any): Promise<void> {}

  _updateTurnMarkers(): void {}

  async endCombat(): Promise<Any> {
    return this.delete();
  }
}

/** Жетоны на открытой сцене: у каждого документа жетона — свой «предмет на холсте» с правилами системы. */
const tokenObjects = new WeakMap<object, Any>();

export class TokenDocument extends BaseToken {
  get actor(): Any {
    return this.actorId ? (G.game?.actors?.get(this.actorId) ?? null) : null;
  }

  get scene(): Any {
    return this.parent;
  }

  /** Жетон на холсте (TokenPF2e): есть, только пока его сцена открыта. */
  get object(): Any {
    const scene = this.parent;
    if (!scene || G.canvas?.scene !== scene) return null;
    let object = tokenObjects.get(this);
    if (!object) {
      const ObjectClass = G.CONFIG?.Token?.objectClass;
      if (typeof ObjectClass !== 'function') return null;
      try {
        object = new ObjectClass(this);
      } catch (error) {
        G.Hooks?.onError?.('TokenDocument#object', error);
        return null;
      }
      tokenObjects.set(this, object);
    }
    return object;
  }

  get rendered(): boolean {
    return Boolean(this.object);
  }

  /** Участник идущей встречи: жетон связан с актёром, а участник — тоже с актёром. */
  get combatant(): Any {
    const actor = this.actor;
    return actor ? (G.game?.combat?.getCombatantsByActor?.(actor)?.[0] ?? null) : null;
  }

  get isLinked(): boolean {
    return Boolean(this.actorLink);
  }

  get inCombat(): boolean {
    return Boolean(this.combatant);
  }

  applyActiveEffects(): void {}

  getBarAttribute(): Any {
    return null;
  }

  static getTrackedAttributes(): Any {
    return { bar: [], value: [] };
  }

  static getTrackedAttributeChoices(): Any[] {
    return [];
  }
}

export class Scene extends BaseScene {
  get dimensions(): Any {
    return { size: 100, distance: 5, width: this.width, height: this.height, sceneWidth: this.width, sceneHeight: this.height };
  }

  /** Открытая в Ложе сцена — и «просматриваемая», и «активная»: Ведущий за ноутбуком один. */
  get isView(): boolean {
    return G.canvas?.scene === this;
  }

  get isInFocus(): boolean {
    return G.canvas?.scene === this;
  }

  getDimensions(): Any {
    return this.dimensions;
  }
}

export class Macro extends BaseMacro {
  async execute(): Promise<Any> {
    return undefined;
  }
}

export class JournalEntry extends BaseJournalEntry {}
export class JournalEntryPage extends BaseJournalEntryPage {}
export class RollTable extends BaseRollTable {}
export class TableResult extends BaseTableResult {}
export class Folder extends BaseFolder {
  get contents(): Any[] {
    return [];
  }

  get children(): Any[] {
    return [];
  }

  getSubfolders(): Any[] {
    return [];
  }
}
export class Setting extends BaseSetting {}
export class RegionDocument extends BaseRegion {}
export class RegionBehavior extends BaseRegionBehavior {}
export class WallDocument extends BaseWall {}
export class AmbientLightDocument extends BaseAmbientLight {}
export class TileDocument extends BaseTile {}
export class DrawingDocument extends BaseDrawing {}
export class NoteDocument extends BaseNote {}
export class MeasuredTemplateDocument extends BaseMeasuredTemplate {}
export class AmbientSoundDocument extends BaseAmbientSound {}
export class Playlist extends BasePlaylist {}
export class PlaylistSound extends BasePlaylistSound {}
export class Cards extends BaseCards {}
export class Card extends BaseCard {}
export class Adventure extends BaseAdventure {}
export class FogExploration extends BaseFogExploration {}
export class CombatantGroup extends BaseCombatantGroup {}
export class ActorDelta extends BaseActorDelta {}
export class Level extends BaseLevel {}

// --- Наборы документов мира -------------------------------------------------------------------------

const worldCollection = (documentName: string): Any =>
  class extends DocumentCollection {
    static override documentName = documentName;
  };

/** Пользователи мира. У нас он один — Ведущий. */
class Users extends DocumentCollection {
  static override documentName = 'User';

  get current(): Any {
    return G.game?.user ?? null;
  }

  get players(): Any[] {
    return this.filter((user: Any) => !user.isGM);
  }

  get activeGM(): Any {
    return this.find((user: Any) => user.isGM) ?? null;
  }

  getDesignatedUser(condition?: (user: Any) => boolean): Any {
    const users = this.contents.filter((user: Any) => user.active && (!condition || condition(user)));
    return users.find((user: Any) => user.isGM) ?? users[0] ?? null;
  }
}

/** Сцены (карты) кампании. Открытая — одна: её показывает Ложа. */
class Scenes extends DocumentCollection {
  static override documentName = 'Scene';

  get active(): Any {
    return G.canvas?.scene ?? null;
  }

  get viewed(): Any {
    return G.canvas?.scene ?? null;
  }

  get current(): Any {
    return G.canvas?.scene ?? null;
  }
}

export const collections: Record<string, Any> = {
  Actors: worldCollection('Actor'),
  Items: worldCollection('Item'),
  Users,
  Messages: worldCollection('ChatMessage'),
  Scenes,
  Folders: worldCollection('Folder'),
  Macros: worldCollection('Macro'),
  Journal: worldCollection('JournalEntry'),
  RollTables: worldCollection('RollTable'),
  CombatEncounters: worldCollection('Combat'),
  Playlists: worldCollection('Playlist'),
  CardStacks: worldCollection('Cards'),
  WorldSettings: worldCollection('Setting'),
};
