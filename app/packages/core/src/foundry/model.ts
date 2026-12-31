/**
 * Прослойка вместо Foundry: модель данных (в Foundry — foundry.abstract.DataModel).
 * Модель хранит «исходник» (_source — то, что лежит в базе) и строит из него рабочие значения по схеме полей.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { DataModelValidationFailure, EmbeddedCollectionField, ObjectField, SchemaField, type DataField } from './fields.ts';
import { deepClone, diffObject, expandObject, ForcedDeletion, ForcedReplacement, getType, isEmpty, mergeObject, applyDataOperators, type Any } from './utils.ts';

export class DataModel {
  declare readonly _source: Any;
  declare readonly parent: Any;
  [key: string]: Any;

  #validationFailures: { fields: DataModelValidationFailure | null; joint: DataModelValidationFailure | null } = { fields: null, joint: null };

  static LOCALIZATION_PREFIXES: string[] = [];

  constructor(data: Any = {}, options: Any = {}) {
    const { parent = null, strict = true, ...rest } = options;
    Object.defineProperty(this, 'parent', { value: parent, writable: false, enumerable: false, configurable: true });
    const source = this._initializeSource(data, { strict, ...rest });
    Object.defineProperty(this, '_source', { value: source, writable: false, enumerable: false, configurable: true });
    this._configure(rest);
    const fallback = rest.fallback ?? !strict;
    const dropInvalidEmbedded = rest.dropInvalidEmbedded ?? !strict;
    this.validate({ strict, fallback, dropInvalidEmbedded, fields: true, joint: true });
    this._initialize({ strict, ...rest });
  }

  _configure(_options?: Any): void {}

  static defineSchema(): Record<string, DataField> {
    throw new Error(`The ${this.name} subclass of DataModel must define its Document schema`);
  }

  static get schema(): SchemaField {
    if (Object.prototype.hasOwnProperty.call(this, '_schema')) return (this as Any)._schema;
    const schema = new SchemaField(Object.freeze(this.defineSchema()) as Any, {}, { name: this.name });
    Object.defineProperty(this, '_schema', { value: schema, writable: false, configurable: true });
    return schema;
  }

  get schema(): SchemaField {
    return (this.constructor as Any).schema;
  }

  get invalid(): boolean {
    return Boolean(this.#validationFailures.fields || this.#validationFailures.joint);
  }

  get validationFailures(): { fields: DataModelValidationFailure | null; joint: DataModelValidationFailure | null } {
    return this.#validationFailures;
  }

  _initializeSource(data: Any, _options: Any = {}): Any {
    if (data instanceof DataModel) data = data.toObject();
    if (getType(data) !== 'Object') throw new Error('The source data for a DataModel must be an object');
    const cls = this.constructor as Any;
    data = cls.migrateDataSafe(data);
    data = cls.cleanData(data);
    return cls.shimData(data);
  }

  static cleanData(source: Any = {}, options: Any = {}, state: Any = {}): Any {
    return this.schema.clean(source, options, state);
  }

  static *_initializationOrder(): Generator<[string, DataField]> {
    for (const entry of this.schema.entries()) yield entry;
  }

  _initialize(options: Any = {}): void {
    for (const [name, field] of (this.constructor as Any)._initializationOrder() as Generator<[string, DataField]>) {
      const value = field.initialize(this._source[name], this, options);
      if (name === '_id' && (!Object.getOwnPropertyDescriptor(this, '_id') || this['_id'] === null)) {
        Object.defineProperty(this, name, { value, writable: false, configurable: true, enumerable: true });
      } else if (field.readonly) {
        if (this[name] !== undefined) continue;
        Object.defineProperty(this, name, { value, writable: false, configurable: true, enumerable: true });
      } else if (typeof value === 'function' && !value.prototype) {
        Object.defineProperty(this, name, { get: value, set() {}, configurable: true, enumerable: true });
      } else {
        Object.defineProperty(this, name, { value, writable: true, configurable: true, enumerable: true });
      }
    }
  }

  reset(): void {
    this._initialize();
  }

  clone(data: Any = {}, context: Any = {}): Any {
    data = mergeObject(this.toObject(), data, { insertKeys: false, performDeletions: true, inplace: true });
    return new (this.constructor as Any)(data, { parent: this.parent, ...context });
  }

  validate(options: Any = {}): boolean {
    const { changes, clean = false, fallback = false, dropInvalidEmbedded = false, strict = true, fields = true } = options;
    const source = changes ?? this._source;
    this.#validationFailures.fields = this.#validationFailures.joint = null;
    const partial = Boolean(changes);
    const joint = options.joint ?? !changes;
    const cls = this.constructor as Any;
    if (partial && clean) cls.cleanData(source, { partial });

    if (fields) {
      const failure: DataModelValidationFailure | undefined = this.schema.validate(source, { partial, fallback, dropInvalidEmbedded, model: this });
      if (failure) {
        const id = this._source?._id ? `[${this._source._id}] ` : '';
        failure.message = `${cls.name} ${id}validation errors:`;
        this.#validationFailures.fields = failure;
        if (strict && failure.unresolved) throw failure.asError();
        // Исправленное подстановкой значения по умолчанию ошибкой не считается.
        if (!failure.unresolved) this.#validationFailures.fields = null;
      }
    }

    if (joint && !partial) {
      try {
        this.schema._validateModel(source, { source });
        cls.validateJoint(source);
      } catch (error) {
        const id = this._source?._id ? `[${this._source._id}] ` : '';
        const failure = new DataModelValidationFailure(`${cls.name} ${id}Joint Validation Error:\n${(error as Error).message}`, { unresolved: true });
        this.#validationFailures.joint = failure;
        if (strict) throw failure.asError();
      }
    }
    return !this.invalid;
  }

  static validateJoint(_data: Any): void {}

  static formatValidationErrors(errors: Any): string {
    return JSON.stringify(errors);
  }

  /** Меняет исходник и заново строит рабочие значения. Возвращает то, что действительно изменилось. */
  updateSource(changes: Any = {}, options: Any = {}): Any {
    const schema = this.schema;
    const source = this._source;
    if (Object.keys(changes).some((key) => key.includes('.'))) changes = expandObject(changes);
    else changes = { ...changes };
    const cls = this.constructor as Any;
    cls.cleanData(changes, { partial: true, source: mergeObject(deepClone(source), changes, { performDeletions: true, inplace: true }) }, { source });
    const diff: Any = {};
    updateData(schema, source, changes, diff, options, this.collections);
    // Вложенный документ пересчитает владелец: его сразу после этого сбрасывает хранилище.
    if (!options.dryRun) this._initialize(options.lodgeEmbedded ? { lodgeSkipPrepare: true } : {});
    return diff;
  }

  toObject(source = true): Any {
    if (source) return deepClone(this._source);
    return this.schema.toObject(this);
  }

  toJSON(): Any {
    return this.toObject(true);
  }

  static fromSource(source: Any, context: Any = {}): Any {
    const { strict = false, ...rest } = context;
    return new (this as Any)(source, { strict, ...rest });
  }

  static fromJSON(json: string): Any {
    return this.fromSource(JSON.parse(json));
  }

  static migrateData(source: Any): Any {
    return source;
  }

  static migrateDataSafe(source: Any): Any {
    try {
      return this.migrateData(source);
    } catch (error) {
      console.error(error);
      return source;
    }
  }

  static shimData(data: Any, _options?: Any): Any {
    return data;
  }
}

/** Применяет изменения к исходнику поле за полем, собирая разницу. */
function updateData(schema: SchemaField, source: Any, changes: Any, diff: Any, options: Any, collections?: Any): void {
  const recursive = options.recursive ?? true;
  for (let [name, value] of Object.entries(changes) as [string, Any][]) {
    // Старая запись удаления и замены ключами.
    if (name.startsWith('-=')) {
      name = name.slice(2);
      value = new ForcedDeletion();
    } else if (name.startsWith('==')) {
      name = name.slice(2);
      value = new ForcedReplacement(value);
    }
    const field = schema.get(name);
    if (!field) continue;
    const prior = source[name];

    if (value instanceof ForcedDeletion) {
      if (name in source) {
        diff[name] = value;
        if (!options.dryRun) source[name] = field.getInitialValue(source);
      }
      continue;
    }
    const replace = value instanceof ForcedReplacement;
    if (replace) value = applyDataOperators(value.value);
    if (prior === value) continue;
    if (value !== null && value !== undefined && typeof value.equals === 'function' && value.equals(prior)) continue;

    if (field instanceof EmbeddedCollectionField) {
      diff[name] = value;
      if (!options.dryRun) collections?.[name]?._replaceSource?.(value);
      continue;
    }

    if (!replace && recursive && field instanceof SchemaField && getType(prior) === 'Object' && getType(value) === 'Object') {
      const inner: Any = {};
      updateData(field, prior, value, inner, options);
      if (!isEmpty(inner)) diff[name] = inner;
      continue;
    }

    if (!replace && recursive && field instanceof ObjectField && getType(prior) === 'Object' && getType(value) === 'Object') {
      const inner = diffObject(prior, value, { deletionKeys: true });
      if (isEmpty(inner)) continue;
      diff[name] = inner;
      if (!options.dryRun) mergeObject(prior, value, { insertKeys: true, insertValues: true, performDeletions: true, inplace: true });
      continue;
    }

    if (Array.isArray(prior) && Array.isArray(value) && JSON.stringify(prior) === JSON.stringify(value)) continue;
    diff[name] = value;
    if (!options.dryRun) source[name] = getType(value) === 'Object' || Array.isArray(value) ? applyDataOperators(deepClone(value)) : value;
  }
}

/** Модель данных «system» документа определённого вида. */
export class TypeDataModel extends DataModel {
  static override LOCALIZATION_PREFIXES: string[] = [];

  prepareBaseData(): void {}

  prepareDerivedData(): void {}

  toEmbed(): Any {
    return null;
  }

  async _preCreate(_data: Any, _options: Any, _user: Any): Promise<boolean | void> {}

  _onCreate(_data: Any, _options: Any, _userId: string): void {}

  async _preUpdate(_changes: Any, _options: Any, _user: Any): Promise<boolean | void> {}

  _onUpdate(_changed: Any, _options: Any, _userId: string): void {}

  async _preDelete(_options: Any, _user: Any): Promise<boolean | void> {}

  _onDelete(_options: Any, _userId: string): void {}
}
