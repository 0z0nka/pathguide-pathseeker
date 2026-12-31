/**
 * Прослойка вместо Foundry: документы (в Foundry — foundry.abstract.Document и его «клиентская» часть),
 * наборы документов и хранилище. У нас всё живёт в памяти: сохранением в файл кампании занимается
 * хозяин движка, которому сообщается о каждом изменении.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { DataModel } from './model.ts';
import type { DataField } from './fields.ts';
import { Collection, deepClone, diffObject, expandObject, getProperty, isEmpty, mergeObject, randomID, type Any } from './utils.ts';

const G = globalThis as Any;
const NOOP_SHEET = Object.freeze({
  rendered: false,
  render() {
    return this;
  },
  close() {
    return Promise.resolve();
  },
});

// --- Набор вложенных документов ---------------------------------------------------------------------

export class EmbeddedCollection extends Collection<Any> {
  declare readonly _source: Any[];
  declare readonly documentClass: Any;
  declare readonly name: string;
  declare readonly model: Any;
  _initialized = false;
  invalidDocumentIds = new Set<string>();

  constructor(name: string, parent: Any, sourceArray: Any[]) {
    super();
    Object.defineProperties(this, {
      _source: { value: sourceArray, writable: false },
      documentClass: { value: parent.constructor.hierarchy[name].model, writable: false },
      name: { value: name, writable: false },
      model: { value: parent, writable: false },
    });
  }

  initialize(options: Any = {}): void {
    // Вложенные документы здесь только строятся заново; их данные готовит владелец в prepareEmbeddedDocuments.
    const inner = { ...options, lodgeSkipPrepare: true };
    if (this._initialized) {
      for (const doc of this.values()) doc._initialize(inner);
      return;
    }
    this.clear();
    for (const data of this._source) {
      if (!data._id) data._id = randomID(16);
      this._initializeDocument(data, inner);
    }
    this._initialized = true;
  }

  _initializeDocument(data: Any, options: Any): void {
    try {
      const doc = this.createDocument(data, options);
      super.set(doc.id, doc);
    } catch (error) {
      this.invalidDocumentIds.add(data._id);
      console.warn(`Вложенный документ ${this.name} [${data._id}] «${data.name ?? ''}» не прошёл проверку и пропущен: ${(error as Error).message}`);
    }
  }

  createDocument(data: Any, context: Any = {}): Any {
    return new this.documentClass(data, { ...context, parent: this.model, parentCollection: this.name, pack: this.model.pack });
  }

  override get(id: string, options: { strict?: boolean; invalid?: boolean } = {}): Any {
    const doc = super.get(id);
    if (doc !== undefined) return doc;
    if (options.strict) throw new Error(`${this.documentClass?.documentName ?? this.name} ${id} does not exist in the EmbeddedCollection Collection`);
    return undefined;
  }

  override set(key: string, value: Any, options: { modifySource?: boolean } = {}): this {
    if ((options.modifySource ?? true) && !this.has(key)) this._source.push(value._source);
    else if (options.modifySource ?? true) {
      const index = this._source.findIndex((item) => item._id === key);
      if (index >= 0) this._source[index] = value._source;
    }
    return super.set(key, value);
  }

  override delete(key: string, options: { modifySource?: boolean } = {}): boolean {
    if ((options.modifySource ?? true) && this.has(key)) {
      const index = this._source.findIndex((item) => item._id === key);
      if (index >= 0) this._source.splice(index, 1);
    }
    return super.delete(key);
  }

  /** Обновление набора целиком через обновление владельца: существующие документы правятся, новые добавляются. */
  _replaceSource(changes: Any[]): void {
    for (const data of changes ?? []) {
      if (!data?._id) continue;
      const doc = this.get(data._id);
      if (doc) doc.updateSource(data);
      else {
        const created = this.createDocument(data, { lodgeSkipPrepare: true });
        this.set(created.id, created);
      }
    }
  }

  getInvalid(id: string): Any {
    throw new Error(`Invalid ${this.name} ${id}`);
  }

  toObject(source = true): Any[] {
    const result: Any[] = [];
    for (const doc of this.values()) result.push(doc.toObject(source));
    return result;
  }
}

// --- Документ ---------------------------------------------------------------------------------------

export class Document extends DataModel {
  declare readonly pack: string | null;
  declare readonly parentCollection: string | null;
  declare readonly collections: Record<string, EmbeddedCollection>;

  static metadata: Any = Object.freeze({
    name: 'Document',
    label: 'DOCUMENT.Document',
    collection: 'documents',
    indexed: false,
    compendiumIndexFields: [],
    embedded: {},
    hasTypeData: false,
    permissions: { view: 'LIMITED', create: 'ASSISTANT', update: 'OWNER', delete: 'ASSISTANT' },
    preserveOnImport: ['_id', 'sort', 'ownership', 'folder'],
  });

  // Поля не задаются прямо в классе: такие значения присваиваются уже после конструктора родителя
  // и затёрли бы то, что успела сделать подготовка данных. Всё начальное ставится в _configure.
  declare apps: Any;
  declare _sheet: Any;

  override _configure(options: Any = {}): void {
    this.apps = {};
    this._sheet = null;
    const pack = this.parent ? (this.parent.pack ?? null) : (options.pack ?? null);
    Object.defineProperty(this, 'pack', { value: pack, writable: false, configurable: true });
    Object.defineProperty(this, 'parentCollection', { value: options.parentCollection ?? this._getParentCollection(), writable: false, configurable: true });
    const collections: Record<string, EmbeddedCollection> = {};
    for (const [fieldName, field] of Object.entries((this.constructor as Any).hierarchy) as [string, Any][]) {
      if (!Array.isArray(this._source[fieldName])) continue;
      const collection = new EmbeddedCollection(fieldName, this, this._source[fieldName]);
      collections[fieldName] = collection;
      Object.defineProperty(this, fieldName, { value: collection, writable: false, configurable: true });
      void field;
    }
    Object.defineProperty(this, 'collections', { value: Object.seal(collections), writable: false, configurable: true });
  }

  _getParentCollection(): string | null {
    if (!this.parent) return null;
    return this.parent.constructor.getCollectionName?.((this.constructor as Any).documentName) ?? null;
  }

  // --- Сведения о классе ---

  static get documentName(): string {
    return this.metadata.name;
  }

  static get collectionName(): string {
    return this.metadata.collection;
  }

  static get baseDocument(): Any {
    let cls: Any = this;
    while (cls) {
      if (Object.prototype.hasOwnProperty.call(cls, 'metadata') && cls.name.startsWith('Base')) return cls;
      cls = Object.getPrototypeOf(cls);
    }
    return this;
  }

  static get implementation(): Any {
    return G.CONFIG?.[this.documentName]?.documentClass ?? this;
  }

  static get hierarchy(): Record<string, DataField> {
    if (Object.prototype.hasOwnProperty.call(this, '_hierarchy')) return (this as Any)._hierarchy;
    const hierarchy: Record<string, DataField> = {};
    for (const [name, field] of this.schema.entries()) {
      if ((field.constructor as Any).hierarchical) hierarchy[name] = field;
    }
    Object.defineProperty(this, '_hierarchy', { value: Object.freeze(hierarchy), writable: false, configurable: true });
    return hierarchy;
  }

  static get hasTypeData(): boolean {
    return Boolean(this.metadata.hasTypeData);
  }

  static get TYPES(): string[] {
    const name = this.documentName;
    const types = new Set<string>(['base', ...Object.keys(G.game?.model?.[name] ?? {}), ...Object.keys(G.CONFIG?.[name]?.dataModels ?? {})]);
    return [...types];
  }

  static get database(): Any {
    return G.CONFIG.DatabaseBackend;
  }

  static override *_initializationOrder(): Generator<[string, DataField]> {
    const hierarchy = this.hierarchy;
    for (const [name, field] of this.schema.entries()) {
      if (name in hierarchy) continue;
      yield [name, field];
    }
    for (const entry of Object.entries(hierarchy)) yield entry;
  }

  static getCollectionName(name: string): string | null {
    if (name in this.hierarchy) return name;
    for (const [collectionName, field] of Object.entries(this.hierarchy) as [string, Any][]) {
      if (field.model?.documentName === name) return collectionName;
    }
    return null;
  }

  static canUserCreate(): boolean {
    return true;
  }

  static getDefaultArtwork(_data?: Any): { img: string } {
    return { img: 'icons/svg/item-bag.svg' };
  }

  static defaultName(): string {
    return this.documentName;
  }

  // --- Сведения о документе ---

  get id(): string | null {
    return this._id;
  }

  get documentName(): string {
    return (this.constructor as Any).documentName;
  }

  get collectionName(): string {
    return (this.constructor as Any).collectionName;
  }

  get isEmbedded(): boolean {
    return Boolean(this.parent && this.parentCollection);
  }

  get inCompendium(): boolean {
    return Boolean(this.pack);
  }

  get uuid(): string {
    let parts: Any[] = [this.documentName, this.id];
    if (this.parent) parts = [this.parent.uuid, ...parts];
    else if (this.pack) parts = ['Compendium', this.pack, ...parts];
    return parts.join('.');
  }

  get collection(): Any {
    if (this.isEmbedded) return this.parent[this.parentCollection!];
    if (this.pack) return G.game?.packs?.get(this.pack);
    return G.game?.collections?.get(this.documentName);
  }

  get compendium(): Any {
    return this.pack ? G.game?.packs?.get(this.pack) : undefined;
  }

  /**
   * Документ сохранён: лежит в своём собрании (мире, у владельца или в компендиуме). Система PF2e по этому
   * выбирает update (с сохранением и событиями) или тихий updateSource — без этого «элитное / слабое»
   * менялось молча: не сохранялось и не перерисовывалось .
   */
  get persisted(): boolean {
    if (!this.id) return false;
    const collection = this.collection;
    return Boolean(collection && typeof collection.has === 'function' && collection.has(this.id));
  }

  get isOwner(): boolean {
    return true;
  }

  get hasPlayerOwner(): boolean {
    return false;
  }

  get limited(): boolean {
    return false;
  }

  get permission(): number {
    return 3;
  }

  get visible(): boolean {
    return true;
  }

  get link(): string {
    return `@UUID[${this.uuid}]{${this.name}}`;
  }

  get sheet(): Any {
    return NOOP_SHEET;
  }

  get schemaVersion(): Any {
    return null;
  }

  canUserModify(): boolean {
    return true;
  }

  testUserPermission(): boolean {
    return true;
  }

  getUserLevel(): number {
    return 3;
  }

  getFlag(scope: string, key: string): Any {
    return getProperty(this.flags?.[scope] ?? {}, key);
  }

  async setFlag(scope: string, key: string, value: Any): Promise<Any> {
    return this.update({ flags: { [scope]: expandObject({ [key]: value }) } });
  }

  async unsetFlag(scope: string, key: string): Promise<Any> {
    const head = key.split('.');
    const tail = `-=${head.pop()}`;
    return this.update({ [['flags', scope, ...head, tail].join('.')]: null });
  }

  // --- Подготовка данных ---

  override _initialize(options: Any = {}): void {
    super._initialize(options);
    if (!G.game?._documentsReady) return;
    if (options.lodgeSkipPrepare) return;
    this._safePrepareData();
  }

  _safePrepareData(): void {
    try {
      this.prepareData();
    } catch (error) {
      G.Hooks?.onError?.('ClientDocumentMixin#_safePrepareData', error, { log: 'error', uuid: this.uuid });
    }
  }

  prepareData(): void {
    const isTypeData = this.system instanceof DataModel;
    if (isTypeData) this.system.prepareBaseData?.();
    this.prepareBaseData();
    this.prepareEmbeddedDocuments();
    if (isTypeData) this.system.prepareDerivedData?.();
    this.prepareDerivedData();
  }

  prepareBaseData(): void {}

  prepareEmbeddedDocuments(): void {
    for (const collectionName of Object.keys((this.constructor as Any).hierarchy)) {
      const collection = this.collections[collectionName];
      if (!collection) continue;
      for (const doc of collection.values()) doc._safePrepareData();
    }
  }

  prepareDerivedData(): void {}

  render(): Any {
    return this;
  }

  // --- Вложенные документы ---

  getEmbeddedCollection(embeddedName: string): Any {
    const collectionName = (this.constructor as Any).getCollectionName(embeddedName);
    if (!collectionName) throw new Error(`${embeddedName} is not a valid embedded Document within the ${this.documentName} Document`);
    return this[collectionName];
  }

  getEmbeddedDocument(embeddedName: string, id: string, options: Any = {}): Any {
    return this.getEmbeddedCollection(embeddedName).get(id, options);
  }

  async createEmbeddedDocuments(embeddedName: string, data: Any[] = [], operation: Any = {}): Promise<Any[]> {
    operation.parent = this;
    operation.pack = this.pack;
    return G.getDocumentClass(embeddedName).createDocuments(data, operation);
  }

  async updateEmbeddedDocuments(embeddedName: string, updates: Any[] = [], operation: Any = {}): Promise<Any[]> {
    operation.parent = this;
    operation.pack = this.pack;
    return G.getDocumentClass(embeddedName).updateDocuments(updates, operation);
  }

  async deleteEmbeddedDocuments(embeddedName: string, ids: string[], operation: Any = {}): Promise<Any[]> {
    operation.parent = this;
    operation.pack = this.pack;
    return G.getDocumentClass(embeddedName).deleteDocuments(ids, operation);
  }

  *traverseEmbeddedDocuments(parentPath = ''): Generator<[string, Any]> {
    for (const [fieldName, collection] of Object.entries(this.collections)) {
      for (const doc of collection.values()) {
        const path = `${parentPath ? `${parentPath}.` : ''}${fieldName}.${doc.id}`;
        yield [path, doc];
        yield* doc.traverseEmbeddedDocuments(path);
      }
    }
  }

  _dispatchDescendantDocumentEvents(event: string, collection: string, args: Any[], origin?: Any): void {
    origin ||= this;
    const handler = this[`_${event}DescendantDocuments`];
    if (typeof handler === 'function') handler.call(this, origin, collection, ...args);
    this.parent?._dispatchDescendantDocumentEvents?.(event, collection, args, origin);
  }

  _preCreateDescendantDocuments(..._args: Any[]): void {}
  _onCreateDescendantDocuments(..._args: Any[]): void {}
  _preUpdateDescendantDocuments(..._args: Any[]): void {}
  _onUpdateDescendantDocuments(..._args: Any[]): void {}
  _preDeleteDescendantDocuments(..._args: Any[]): void {}
  _onDeleteDescendantDocuments(..._args: Any[]): void {}

  // --- Изменение ---

  static async createDocuments(data: Any[] = [], operation: Any = {}): Promise<Any[]> {
    return this.database.create(this.implementation, { ...operation, data });
  }

  static async updateDocuments(updates: Any[] = [], operation: Any = {}): Promise<Any[]> {
    return this.database.update(this.implementation, { ...operation, updates });
  }

  static async deleteDocuments(ids: string[] = [], operation: Any = {}): Promise<Any[]> {
    return this.database.delete(this.implementation, { ...operation, ids });
  }

  static async create(data: Any = {}, operation: Any = {}): Promise<Any> {
    const many = Array.isArray(data);
    const created = await this.createDocuments(many ? data : [data], operation);
    return many ? created : created[0];
  }

  async update(data: Any = {}, operation: Any = {}): Promise<Any> {
    data._id = this.id;
    operation.parent = this.parent;
    operation.pack = this.pack;
    const updated = await (this.constructor as Any).updateDocuments([data], operation);
    return updated[0];
  }

  async delete(operation: Any = {}): Promise<Any> {
    operation.parent = this.parent;
    operation.pack = this.pack;
    const deleted = await (this.constructor as Any).deleteDocuments([this.id], operation);
    return deleted[0];
  }

  static get(documentId: string, operation: Any = {}): Any {
    if (operation.pack) return G.game?.packs?.get(operation.pack)?.get(documentId) ?? null;
    return G.game?.collections?.get(this.documentName)?.get(documentId) ?? null;
  }

  async _preCreate(_data: Any, _options: Any, _user: Any): Promise<boolean | void> {}
  _onCreate(_data: Any, _options: Any, _userId: string): void {}
  async _preUpdate(_changes: Any, _options: Any, _user: Any): Promise<boolean | void> {}
  _onUpdate(_changed: Any, _options: Any, _userId: string): void {}
  async _preDelete(_options: Any, _user: Any): Promise<boolean | void> {}
  _onDelete(_options: Any, _userId: string): void {}

  static async _preCreateOperation(_documents: Any[], _operation: Any, _user: Any): Promise<boolean | void> {}
  static async _onCreateOperation(_documents: Any[], _operation: Any, _user: Any): Promise<void> {}
  static async _preUpdateOperation(_documents: Any[], _operation: Any, _user: Any): Promise<boolean | void> {}
  static async _onUpdateOperation(_documents: Any[], _operation: Any, _user: Any): Promise<void> {}
  static async _preDeleteOperation(_documents: Any[], _operation: Any, _user: Any): Promise<boolean | void> {}
  static async _onDeleteOperation(_documents: Any[], _operation: Any, _user: Any): Promise<void> {}

  override clone(data: Any = {}, context: Any = {}): Any {
    const { save = false, keepId = false, addSource = false, ...rest } = context;
    const merged = mergeObject(this.toObject(), data, { insertKeys: false, performDeletions: true, inplace: true });
    if (!keepId) delete merged._id;
    void addSource;
    const cls = this.constructor as Any;
    const clone = new cls(merged, { parent: this.parent, pack: this.pack, ...rest });
    if (save) return cls.create(clone, { parent: this.parent, pack: this.pack, ...rest });
    return clone;
  }

  override toObject(source = true): Any {
    const data = super.toObject(source);
    return data;
  }

  static fromDropData(): Any {
    return null;
  }

  static async fromImport(source: Any, context: Any = {}): Promise<Any> {
    return this.fromSource(source, context);
  }

  toCompendium(_pack?: Any, options: Any = {}): Any {
    const data = this.toObject();
    if (options.clearSort) delete data.sort;
    if (options.clearOwnership) delete data.ownership;
    return data;
  }

  toDragData(): Any {
    return { type: this.documentName, uuid: this.uuid };
  }

  exportToJSON(): void {}

  async importFromJSON(json: string): Promise<Any> {
    const data = JSON.parse(json);
    delete data._id;
    return this.update(data, { diff: false, recursive: false });
  }

  getRelativeUUID(): string {
    return this.uuid;
  }

  toAnchor(): Any {
    return null;
  }

  async toEmbed(): Promise<Any> {
    return null;
  }

  static async createDialog(): Promise<Any> {
    return null;
  }

  async deleteDialog(): Promise<Any> {
    return this.delete();
  }

  static migrateSystemData(): Any {
    return {};
  }
}

// --- Наборы документов мира и библиотеки ------------------------------------------------------------

export class DocumentCollection extends Collection<Any> {
  apps: Any[] = [];
  _source: Any[] = [];
  invalidDocumentIds = new Set<string>();

  static documentName = '';

  get documentName(): string {
    return (this.constructor as Any).documentName;
  }

  get documentClass(): Any {
    return G.getDocumentClass(this.documentName);
  }

  get name(): string {
    return this.constructor.name;
  }

  get folders(): Any {
    return new Collection();
  }

  override get(id: string, options: { strict?: boolean; invalid?: boolean } = {}): Any {
    const doc = super.get(id);
    if (doc !== undefined) return doc;
    if (options.strict) throw new Error(`The key ${id} does not exist in the ${this.name} Collection`);
    return undefined;
  }

  getInvalid(id: string): Any {
    throw new Error(`Invalid ${this.documentName} ${id}`);
  }

  render(): void {}

  search(): Any[] {
    return [];
  }

  async updateAll(transformation: Any, condition: Any = null, options: Any = {}): Promise<Any[]> {
    const updates: Any[] = [];
    for (const doc of this.values()) {
      if (condition && !condition(doc)) continue;
      const update = typeof transformation === 'function' ? transformation(doc) : transformation;
      if (!isEmpty(update)) updates.push({ _id: doc.id, ...update });
    }
    return this.documentClass.updateDocuments(updates, options);
  }

  _onModifyContents(): void {}

  static registerSheet(): void {}

  static unregisterSheet(): void {}

  static get instance(): Any {
    return G.game?.collections?.get(this.documentName);
  }

  fromCompendium(document: Any, options: Any = {}): Any {
    const data = typeof document.toCompendium === 'function' ? document.toCompendium(null, options) : deepClone(document);
    if (!options.keepId) delete data._id;
    return data;
  }

  async importFromCompendium(pack: Any, id: string, updateData: Any = {}, operation: Any = {}): Promise<Any> {
    const document = await pack.getDocument(id);
    const data = mergeObject(this.fromCompendium(document, operation), updateData);
    return this.documentClass.create(data, operation);
  }
}

/** Что прослойке нужно от библиотеки правил. Отвечает хозяин движка: у Ложи это база library.db. */
export interface CompendiumProvider {
  packs(): { id: string; name: string; label: string; type: string; packageName: string }[];
  /** Оглавление компендиума: короткие сведения о каждой записи. */
  index(pack: string): { _id: string; name: string; type: string; img: string | null; [key: string]: unknown }[];
  /** Запись целиком в том виде, в каком она лежала бы в компендиуме Foundry. */
  document(pack: string, id: string): Record<string, unknown> | null;
  /** Все записи компендиума целиком. */
  documents(pack: string): Record<string, unknown>[];
  /** Записи одного вида, отобранные базой (признак, метка, категория, уровень): см. engine/choice-query.ts. */
  find?(filter: { type: string; pack?: string | null; trait?: string | null; tag?: string | null; category?: string | null; level?: number | null }): { pack: string; source: Record<string, unknown> }[];
}

export class CompendiumCollection extends DocumentCollection {
  metadata: Any;
  provider: CompendiumProvider;
  #index: Collection<Any> | null = null;
  #full = false;

  constructor(metadata: Any, provider: CompendiumProvider) {
    super();
    this.metadata = metadata;
    this.provider = provider;
  }

  get collection(): string {
    return this.metadata.id;
  }

  override get documentName(): string {
    return this.metadata.type;
  }

  get title(): string {
    return this.metadata.label;
  }

  get locked(): boolean {
    return true;
  }

  get visible(): boolean {
    return true;
  }

  get indexed(): boolean {
    return true;
  }

  get index(): Collection<Any> {
    if (!this.#index) {
      const index = new Collection<Any>();
      for (const entry of this.provider.index(this.collection)) {
        index.set(entry._id, { ...entry, uuid: `Compendium.${this.collection}.${this.documentName}.${entry._id}`, pack: this.collection });
      }
      this.#index = index;
    }
    return this.#index;
  }

  /** Оглавление с дополнительными полями: проще всего взять их из самих записей. */
  async getIndex(options: { fields?: string[] } = {}): Promise<Collection<Any>> {
    const fields = options.fields ?? [];
    if (!fields.length || this.#full) return this.index;
    const index = this.index;
    for (const source of this.provider.documents(this.collection) as Any[]) {
      const entry = index.get(source._id);
      if (!entry) continue;
      for (const key of Object.keys(source)) {
        if (!(key in entry) && key !== 'items' && key !== 'pages') entry[key] = source[key];
      }
    }
    this.#full = true;
    return index;
  }

  override get(id: string, options: Any = {}): Any {
    const cached = super.get(id);
    if (cached !== undefined) return cached;
    const source = this.provider.document(this.collection, id);
    if (!source) {
      if (options.strict) throw new Error(`The key ${id} does not exist in the ${this.collection} Collection`);
      return undefined;
    }
    const doc = this.documentClass.fromSource(source, { pack: this.collection });
    super.set(id, doc);
    return doc;
  }

  override has(id: string): boolean {
    return super.has(id) || this.index.has(id);
  }

  async getDocument(id: string): Promise<Any> {
    return this.get(id) ?? null;
  }

  async getDocuments(query: Any = {}): Promise<Any[]> {
    let entries = this.index.contents;
    if (query && Object.keys(query).length) {
      entries = entries.filter((entry: Any) =>
        Object.entries(query).every(([key, value]: [string, Any]) => {
          const [field, operator] = key.split('__');
          const actual = getProperty(entry, field!) ?? getProperty(this.get(entry._id)?._source ?? {}, field!);
          if (operator === 'in') return (value as Any[]).includes(actual);
          if (operator === 'ne') return actual !== value;
          return actual === value;
        }),
      );
    }
    return entries.map((entry: Any) => this.get(entry._id)).filter(Boolean);
  }

  override getName(name: string, options: Any = {}): Any {
    const entry = this.index.find((item: Any) => item.name === name || item.originalName === name);
    return entry ? this.get(entry._id, options) : undefined;
  }

  async configure(): Promise<void> {}

  testUserPermission(): boolean {
    return true;
  }

  getUserLevel(): number {
    return 3;
  }

  get ownership(): Any {
    return { PLAYER: 'OBSERVER', ASSISTANT: 'OWNER' };
  }

  get config(): Any {
    return {};
  }

  get folder(): Any {
    return null;
  }

  get banner(): Any {
    return null;
  }

  async importDocument(): Promise<Any> {
    return null;
  }

  getUuid(id: string): string {
    return `Compendium.${this.collection}.${this.documentName}.${id}`;
  }

  /** Сбрасывает кэш индекса и документов пака (для пользовательского пака сокровищ). */
  invalidate(): void {
    this.clear();
    this.#index = null;
    this.#full = false;
  }
}

// --- Хранилище --------------------------------------------------------------------------------------

/**
 * Хранилище документов в памяти. Повторяет порядок действий Foundry: проверка, обработчики «до»,
 * изменение, пересчёт владельца, обработчики «после», события.
 */
export class ClientDatabaseBackend {
  async get(documentClass: Any, operation: Any, user?: Any): Promise<Any[]> {
    return this._getDocuments(documentClass, operation, user ?? G.game.user);
  }

  async create(documentClass: Any, operation: Any, user?: Any): Promise<Any[]> {
    return this._createDocuments(documentClass, operation, user ?? G.game.user);
  }

  async update(documentClass: Any, operation: Any, user?: Any): Promise<Any[]> {
    return this._updateDocuments(documentClass, operation, user ?? G.game.user);
  }

  async delete(documentClass: Any, operation: Any, user?: Any): Promise<Any[]> {
    return this._deleteDocuments(documentClass, operation, user ?? G.game.user);
  }

  #liveParent(parent: Any): Any {
    if (!parent || parent.parent || !parent.id || !parent.documentName) return parent;
    return G.game?.collections?.get?.(parent.documentName)?.get?.(parent.id) ?? parent;
  }

  async _getDocuments(documentClass: Any, operation: Any, _user?: Any): Promise<Any[]> {
    if (operation.pack) {
      const pack = G.game.packs.get(operation.pack);
      if (!pack) return [];
      if (operation.index) return (await pack.getIndex({ fields: operation.indexFields })).contents;
      return pack.getDocuments(operation.query ?? {});
    }
    const parent = this.#liveParent(operation.parent ?? null);
    const collection = parent ? parent.getEmbeddedCollection(documentClass.documentName) : G.game.collections.get(documentClass.documentName);
    return collection?.contents ?? [];
  }

  #collectionFor(documentClass: Any, operation: Any): Any {
    const parent = this.#liveParent(operation.parent ?? null);
    if (parent) return parent.getEmbeddedCollection(documentClass.documentName);
    if (operation.pack) return G.game.packs.get(operation.pack);
    return G.game.collections.get(documentClass.documentName);
  }

  async _createDocuments(documentClass: Any, operation: Any, user: Any): Promise<Any[]> {
    const { data = [], pack = null } = operation;
    const parent = this.#liveParent(operation.parent ?? null);
    const type = documentClass.documentName;
    const options = operation;
    const pending: Any[] = [];
    for (let source of data) {
      if (source instanceof Document) source = source.toObject();
      else source = expandObject(deepClone(source));
      if (!options.keepId) delete source._id;
      let doc: Any;
      try {
        doc = new documentClass(source, { parent, pack, lodgeSkipPrepare: false });
      } catch (error) {
        G.Hooks.onError('ClientDatabaseBackend#create', error, { log: 'error', notify: 'error' });
        continue;
      }
      let allowed = (await doc._preCreate(source, options, user)) ?? true;
      allowed &&= options.noHook || G.Hooks.call(`preCreate${type}`, doc, source, options, user.id);
      if (allowed === false) continue;
      pending.push(doc);
    }
    if ((await documentClass._preCreateOperation(pending, operation, user)) === false) return [];
    if (!pending.length) return [];

    const collection = this.#collectionFor(documentClass, operation);
    // Журнал событий запоминает прежний вид документа, который сейчас изменится (для отмены).
    if (parent) G.Hooks.callAll('lodge.beforeChange', parent, { action: 'create', type, documents: [] });
    const created: Any[] = [];
    const results: Any[] = [];
    for (const temporary of pending) {
      const source = temporary.toObject();
      source._id ||= randomID(16);
      if (options.keepEmbeddedIds === false) {
        for (const name of Object.keys(documentClass.hierarchy)) for (const child of source[name] ?? []) child._id = randomID(16);
      }
      let doc: Any;
      if (parent) {
        doc = collection.createDocument(source, { lodgeSkipPrepare: true });
        collection.set(doc.id, doc);
      } else {
        doc = new documentClass(source, { pack });
        collection?.set(doc.id, doc);
      }
      created.push(doc);
      results.push(source);
    }
    // Новые документы верхнего уровня (актёр, встреча): для журнала их «прежний вид» — пусто.
    if (!parent) G.Hooks.callAll('lodge.beforeChange', null, { action: 'create', type, documents: created, created: true });
    if (parent) parent.reset();
    for (const [index, doc] of created.entries()) {
      doc._onCreate(results[index], options, user.id);
      G.Hooks.callAll(`create${type}`, doc, options, user.id);
    }
    await documentClass._onCreateOperation(created, operation, user);
    parent?._dispatchDescendantDocumentEvents('onCreate', collection.name, [created, results, options, user.id]);
    G.Hooks.callAll('lodge.changed', parent ?? created[0], { action: 'create', type, documents: created });
    return created;
  }

  async _updateDocuments(documentClass: Any, operation: Any, user: Any): Promise<Any[]> {
    const { updates = [] } = operation;
    const parent = this.#liveParent(operation.parent ?? null);
    const type = documentClass.documentName;
    const options = operation;
    options.diff ??= true;
    options.recursive ??= true;
    const collection = this.#collectionFor(documentClass, operation);
    const pending: [Any, Any][] = [];
    for (let update of updates) {
      if (update instanceof Document) update = update.toObject();
      if (!update._id) throw new Error('You must provide an _id for every object in the update data Array.');
      const doc = collection.get(update._id);
      if (!doc) throw new Error(`${type} ${update._id} не найден: обновление невозможно`);
      let changes = expandObject(update);
      try {
        doc.constructor.cleanData(changes, { partial: true, source: mergeObject(deepClone(doc._source), changes, { performDeletions: true, inplace: true }) }, { source: doc._source });
      } catch (error) {
        G.Hooks.onError('ClientDatabaseBackend#update', error, { log: 'error', notify: 'error' });
        continue;
      }
      if (options.diff) {
        changes = diffObject(doc._source, changes, { deletionKeys: true });
        if (isEmpty(changes)) continue;
        changes._id = doc.id;
      }
      let allowed = (await doc._preUpdate(changes, options, user)) ?? true;
      allowed &&= options.noHook || G.Hooks.call(`preUpdate${type}`, doc, changes, options, user.id);
      if (allowed === false) continue;
      pending.push([doc, changes]);
    }
    if (
      (await documentClass._preUpdateOperation(
        pending.map(([doc]) => doc),
        operation,
        user,
      )) === false
    ) {
      return [];
    }
    if (!pending.length) return [];

    G.Hooks.callAll('lodge.beforeChange', parent, { action: 'update', type, documents: pending.map(([doc]) => doc) });
    const updated: Any[] = [];
    const changeList: Any[] = [];
    for (const [doc, changes] of pending) {
      doc.updateSource(changes, { ...options, lodgeEmbedded: Boolean(parent) });
      updated.push(doc);
      changeList.push(changes);
    }
    if (parent) parent.reset();
    for (const [index, doc] of updated.entries()) {
      doc._onUpdate(changeList[index], options, user.id);
      G.Hooks.callAll(`update${type}`, doc, changeList[index], options, user.id);
    }
    await documentClass._onUpdateOperation(updated, operation, user);
    parent?._dispatchDescendantDocumentEvents('onUpdate', collection.name, [updated, changeList, options, user.id]);
    G.Hooks.callAll('lodge.changed', parent ?? updated[0], { action: 'update', type, documents: updated });
    return updated;
  }

  async _deleteDocuments(documentClass: Any, operation: Any, user: Any): Promise<Any[]> {
    const parent = this.#liveParent(operation.parent ?? null);
    const type = documentClass.documentName;
    const options = operation;
    const collection = this.#collectionFor(documentClass, operation);
    const ids: string[] = operation.deleteAll ? collection.contents.map((doc: Any) => doc.id) : (operation.ids ?? []);
    const pending: Any[] = [];
    for (const id of ids) {
      const doc = collection.get(id);
      if (!doc) continue;
      let allowed = (await doc._preDelete(options, user)) ?? true;
      allowed &&= options.noHook || G.Hooks.call(`preDelete${type}`, doc, options, user.id);
      if (allowed === false) continue;
      pending.push(doc);
    }
    if ((await documentClass._preDeleteOperation(pending, operation, user)) === false) return [];
    if (!pending.length) return [];

    G.Hooks.callAll('lodge.beforeChange', parent, { action: 'delete', type, documents: pending });
    for (const doc of pending) collection.delete(doc.id);
    if (parent) parent.reset();
    for (const doc of pending) {
      doc._onDelete(options, user.id);
      G.Hooks.callAll(`delete${type}`, doc, options, user.id);
    }
    await documentClass._onDeleteOperation(pending, operation, user);
    parent?._dispatchDescendantDocumentEvents('onDelete', collection.name, [pending, pending.map((doc) => doc.id), options, user.id]);
    G.Hooks.callAll('lodge.changed', parent ?? pending[0], { action: 'delete', type, documents: pending });
    return pending;
  }
}

/**
 * Несколько изменений одним вызовом (в Foundry 14 — foundry.documents.modifyBatch): создать предметы,
 * поправить другие, удалить третьи. Выполняются по порядку; результат — документы каждой операции.
 */
export async function modifyBatch(operations: Any[]): Promise<Any[][]> {
  const backend = G.CONFIG.DatabaseBackend;
  const results: Any[][] = [];
  for (const operation of operations ?? []) {
    const { action, documentName, ...rest } = operation;
    const documentClass = G.getDocumentClass(documentName);
    if (!documentClass) throw new Error(`Неизвестный вид документа: ${documentName}`);
    if (rest.parent === null) delete rest.parent;
    if (action === 'create') results.push(await backend.create(documentClass, rest));
    else if (action === 'update') results.push(await backend.update(documentClass, rest));
    else if (action === 'delete') results.push(await backend.delete(documentClass, rest));
    else throw new Error(`Неизвестное действие: ${action}`);
  }
  return results;
}

export class DocumentSocketResponse {
  result: Any[];

  constructor(response: Any) {
    this.result = response?.result ?? [];
  }
}
