/**
 * Прослойка вместо Foundry: поля данных (в Foundry — foundry.data.fields).
 * Поле знает, как привести значение к нужному виду (clean), проверить его (validate)
 * и превратить сохранённое значение в рабочее (initialize).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { applyDataOperators, Color, DataFieldOperator, deepClone, ForcedDeletion, ForcedReplacement, getType, isEmpty, mergeObject, type Any } from './utils.ts';

// --- Ошибки проверки --------------------------------------------------------------------------------

export class DataModelValidationFailure {
  invalidValue: Any;
  fallbackValue: Any;
  fieldPath: string | undefined;
  dropped: boolean;
  fields: Record<string, DataModelValidationFailure> = {};
  elements: { id: string | number; name?: string; failure: DataModelValidationFailure }[] = [];
  joint: string | undefined;
  message: string;
  options: Any;
  unresolved: boolean;

  constructor(message?: Any, options: Any = {}) {
    // Старый вид вызова: один объект с настройками.
    if (message && typeof message === 'object') {
      options = message;
      message = options.message;
    }
    this.message = message ?? '';
    this.invalidValue = options.invalidValue;
    this.fallbackValue = options.fallbackValue ?? options.fallback;
    this.fieldPath = options.fieldPath;
    this.dropped = options.dropped ?? false;
    this.unresolved = options.unresolved ?? false;
    this.options = options;
  }

  get empty(): boolean {
    return !this.message && isEmpty(this.fields) && this.elements.length === 0;
  }

  asError(): DataModelValidationError {
    return new DataModelValidationError(this);
  }

  getFailure(key?: string): DataModelValidationFailure | null {
    if (!key) return this;
    let current: DataModelValidationFailure | undefined = this;
    for (const part of key.split('.')) {
      if (!current) return null;
      current = current.fields[part] ?? current.elements.find((element) => String(element.id) === part)?.failure;
    }
    return current ?? null;
  }

  getAllFailures(prefix = '', out: Record<string, DataModelValidationFailure> = {}): Record<string, DataModelValidationFailure> {
    if (this.message && prefix) out[prefix] = this;
    for (const [name, failure] of Object.entries(this.fields)) failure.getAllFailures(prefix ? `${prefix}.${name}` : name, out);
    for (const element of this.elements) element.failure.getAllFailures(prefix ? `${prefix}.${element.id}` : String(element.id), out);
    return out;
  }

  toObject(): Any {
    return { invalidValue: this.invalidValue, fallbackValue: this.fallbackValue, dropped: this.dropped, message: this.message };
  }

  toString(): string {
    const lines: string[] = [];
    const walk = (failure: DataModelValidationFailure, label: string, indent: string): void => {
      if (label || failure.message) lines.push(`${indent}${label}${label && failure.message ? ': ' : ''}${failure.message}`);
      for (const [name, inner] of Object.entries(failure.fields)) walk(inner, name, `${indent}  `);
      for (const element of failure.elements) walk(element.failure, String(element.name ?? element.id), `${indent}  `);
    };
    walk(this, '', '');
    return lines.join('\n');
  }

  copyTo(failure: DataModelValidationFailure): void {
    Object.assign(failure, { invalidValue: this.invalidValue, fallbackValue: this.fallbackValue, dropped: this.dropped, message: this.message, unresolved: this.unresolved });
    failure.fields = this.fields;
    failure.elements = this.elements;
  }

  logAsTable(): void {}

  asHTML(): string {
    return this.toString();
  }
}

export class DataModelValidationError extends Error {
  failure: DataModelValidationFailure | null;

  constructor(failure: DataModelValidationFailure | string, params?: ErrorOptions) {
    super(typeof failure === 'string' ? failure : failure.toString(), params);
    this.name = 'DataModelValidationError';
    this.failure = typeof failure === 'string' ? null : failure;
  }

  getFailure(path?: string): Any {
    return this.failure?.getFailure(path) ?? null;
  }

  getAllFailures(): Any {
    return this.failure?.getAllFailures() ?? {};
  }

  logAsTable(): void {}

  asHTML(): string {
    return this.message;
  }
}

// --- Базовое поле -----------------------------------------------------------------------------------

export class DataField {
  name!: string;
  parent: DataField | undefined;
  options: Any;
  required!: boolean;
  nullable!: boolean;
  initial: Any;
  readonly!: boolean;
  label!: string;
  hint!: string;
  gmOnly!: boolean;
  persisted!: boolean;
  validationError!: string;
  [key: string]: Any;

  static hierarchical = false;
  static recursive = false;

  static get _defaults(): Any {
    return { required: false, nullable: false, initial: undefined, readonly: false, gmOnly: false, label: '', hint: '', persisted: true, validationError: 'is not a valid value' };
  }

  static get hasFormSupport(): boolean {
    return false;
  }

  constructor(options: Any = {}, context: Any = {}) {
    this.name = context.name;
    this.parent = context.parent;
    this.options = options;
    const defaults = (this.constructor as Any)._defaults;
    for (const key of Object.keys(defaults)) this[key] = key in options ? options[key] : defaults[key];
  }

  get fieldPath(): string {
    return [this.parent?.fieldPath, this.name].filter(Boolean).join('.');
  }

  apply(fn: Any, value?: Any, options: Any = {}): Any {
    const callback = typeof fn === 'string' ? this[fn] : fn;
    return callback.call(this, value, options);
  }

  _getField(parts: string[]): DataField | undefined {
    return parts.length ? undefined : this;
  }

  getInitialValue(data?: Any): Any {
    const initial = typeof this.initial === 'function' ? this.initial(data) : this.initial;
    // Поле, которому нельзя быть пустым (null), не может и начинаться с пустого: тогда значения просто нет.
    return initial === null && !this.nullable ? undefined : initial;
  }

  clean(value: Any, options: Any = {}, state: Any = {}): Any {
    if (value instanceof ForcedDeletion) return value;
    if (value instanceof ForcedReplacement) {
      value.value = this.clean(value.value, { ...options, partial: false }, state);
      return value;
    }
    if (value === null) {
      if (this.nullable) return value;
      value = undefined;
    }
    if (value === undefined) return this.getInitialValue(options.source ?? state.source);
    value = this._cast(value);
    return this._cleanType(value, options, state);
  }

  _cast(value: Any): Any {
    return value;
  }

  _cleanType(value: Any, _options?: Any, _state?: Any): Any {
    return value;
  }

  /** Проверка значения. Возвращает описание ошибки или undefined; при strict — бросает ошибку. */
  validate(value: Any, options: Any = {}): Any {
    let failure: DataModelValidationFailure | undefined;
    try {
      failure = this.runValidators(value, options);
    } catch (error) {
      failure =
        error instanceof DataModelValidationFailure
          ? error
          : new DataModelValidationFailure((error as Error).message, { invalidValue: value, unresolved: true, fieldPath: this.fieldPath });
    }
    if (failure && options.strict && failure.unresolved) throw failure.asError();
    return failure;
  }

  private runValidators(value: Any, options: Any): DataModelValidationFailure | undefined {
    const steps: ((value: Any, options: Any) => Any)[] = [this._validateSpecial, this._validateType, this._validateRecursive];
    if (typeof this.options.validate === 'function') steps.push(this.options.validate);
    for (const step of steps) {
      const result = step.call(this, value, options);
      if (result instanceof DataModelValidationFailure) return result;
      if (result === true && step === this._validateSpecial) return undefined;
      if (result === false) return new DataModelValidationFailure(this.validationError, { invalidValue: value, unresolved: true, fieldPath: this.fieldPath });
    }
    return undefined;
  }

  _validateSpecial(value: Any): Any {
    if (value === null) {
      if (this.nullable) return true;
      throw new Error('may not be null');
    }
    if (value === undefined) {
      if (this.required) throw new Error('may not be undefined');
      return true;
    }
    return undefined;
  }

  _validateType(_value: Any, _options?: Any): Any {
    return undefined;
  }

  _validateRecursive(_value: Any, _options?: Any): Any {
    return undefined;
  }

  _validateModel(_data: Any, _options?: Any): void {}

  initialize(value: Any, _model?: Any, _options?: Any): Any {
    return value;
  }

  toObject(value: Any): Any {
    return value;
  }

  // Формы Foundry нам не нужны: поля ввода рисует своя программа.
  toInput(): Any {
    return null;
  }

  _toInput(): Any {
    return null;
  }

  toFormGroup(): Any {
    return null;
  }

  applyChange(value: Any): Any {
    return value;
  }
}

// --- Составные поля ---------------------------------------------------------------------------------

export class SchemaField extends DataField {
  fields: Record<string, DataField>;

  static override recursive = true;

  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false };
  }

  constructor(fields: Record<string, DataField>, options: Any = {}, context: Any = {}) {
    super(options, context);
    this.fields = this._initialize(fields);
  }

  _initialize(fields: Record<string, DataField>): Record<string, DataField> {
    if (!(fields instanceof Object)) throw new Error('A DataSchema must be an object with string keys and DataField values.');
    const own: Record<string, DataField> = { ...fields };
    for (const [name, field] of Object.entries(own)) {
      if (!(field instanceof DataField)) throw new Error(`The "${name}" field is not an instance of the DataField class.`);
      if (field.parent !== undefined && field.parent !== this) throw new Error(`The "${field.fieldPath}" field already belongs to some other parent and may not be reused.`);
      field.name = name;
      field.parent = this;
    }
    return own;
  }

  extendFields(fields: Record<string, DataField>): void {
    Object.assign(this.fields, this._initialize(fields));
  }

  removeFields(names: string[]): void {
    for (const name of names) delete this.fields[name];
  }

  *[Symbol.iterator](): Generator<DataField> {
    for (const field of Object.values(this.fields)) yield field;
  }

  keys(): string[] {
    return Object.keys(this.fields);
  }

  values(): DataField[] {
    return Object.values(this.fields);
  }

  entries(): [string, DataField][] {
    return Object.entries(this.fields);
  }

  has(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.fields, name);
  }

  get(name: string): DataField | undefined {
    return this.has(name) ? this.fields[name] : undefined;
  }

  getField(path: string | string[]): DataField | undefined {
    const parts = Array.isArray(path) ? [...path] : path.split('.');
    return this._getField(parts);
  }

  override _getField(parts: string[]): DataField | undefined {
    if (!parts.length) return this;
    const field = this.get(parts.shift()!);
    return field?._getField(parts);
  }

  override getInitialValue(data?: Any): Any {
    const initial = super.getInitialValue(data);
    if (this.options.initial !== undefined || initial !== undefined) return initial;
    if (!this.required) return undefined;
    if (this.nullable) return null;
    const value: Any = {};
    for (const [name, field] of this.entries()) value[name] = field.getInitialValue(data);
    return value;
  }

  override _cast(value: Any): Any {
    return getType(value) === 'Object' ? value : {};
  }

  override _cleanType(data: Any, options: Any = {}, state: Any = {}): Any {
    const inner = { ...options, source: options.source ?? data };
    for (const [name, field] of this.entries()) {
      if (!(name in data) && options.partial) continue;
      data[name] = field.clean(data[name], inner, { ...state, source: state.source?.[name] });
      if (data[name] === undefined) delete data[name];
    }
    for (const key of Object.keys(data)) {
      if (this.has(key)) continue;
      // Служебные ключи «-=имя» и «==имя» остаются: их обработает обновление данных.
      if (key[1] === '=' && this.has(key.slice(2))) continue;
      delete data[key];
    }
    return data;
  }

  static expandObject(): void {}

  /** Восстанавливает оператор, записанный при передаче как { __operator__, value }. */
  static reconstructOperator(data: Any, key: string, value: Any): void {
    if (value && typeof value === 'object' && !(value instanceof DataFieldOperator) && typeof value.__operator__ === 'string') {
      data[key] = value.__operator__ === 'ForcedDeletion' ? new ForcedDeletion() : new ForcedReplacement(value.value);
    }
  }

  override initialize(value: Any, model?: Any, options: Any = {}): Any {
    if (!value) return value;
    const data: Any = {};
    for (const [key, field] of this.entries()) {
      const initialized = field.initialize(value[key], model, options);
      if (field.readonly) Object.defineProperty(data, key, { value: initialized, writable: false, enumerable: true });
      else if (typeof initialized === 'function' && !initialized.prototype) Object.defineProperty(data, key, { get: initialized, set() {}, configurable: true, enumerable: true });
      else data[key] = initialized;
    }
    return data;
  }

  override _validateType(data: Any): Any {
    if (!(data instanceof Object)) throw new Error('must be an object');
    return undefined;
  }

  override _validateRecursive(data: Any, options: Any = {}): Any {
    const inner = { ...options, source: options.source ?? data, strict: false };
    const schemaFailure = new DataModelValidationFailure();
    for (const [key, field] of this.entries()) {
      if (options.partial && !(key in data)) continue;
      const value = data[key];
      if (value instanceof ForcedDeletion) continue;
      const failure: DataModelValidationFailure | undefined = field.validate(value instanceof ForcedReplacement ? value.value : value, inner);
      if (!failure) continue;
      schemaFailure.fields[key] = failure;
      if (!failure.unresolved) continue;
      if (options.fallback) {
        const initial = field.getInitialValue(inner.source);
        const fallbackFailure = field.validate(initial, { ...inner, fallback: false });
        if (fallbackFailure) {
          failure.unresolved = schemaFailure.unresolved = true;
        } else {
          data[key] = failure.fallbackValue = initial;
          failure.unresolved = false;
        }
      } else {
        schemaFailure.unresolved = true;
      }
    }
    if (!isEmpty(schemaFailure.fields)) throw schemaFailure;
    return undefined;
  }

  override _validateModel(data: Any, options: Any = {}): void {
    if (!data) return;
    for (const [name, field] of this.entries()) {
      if (data[name] !== undefined && data[name] !== null) field._validateModel(data[name], options);
    }
  }

  override toObject(value: Any): Any {
    if (value === undefined || value === null) return value;
    const data: Any = {};
    for (const [name, field] of this.entries()) data[name] = field.toObject(value[name]);
    return data;
  }

  override apply(fn: Any, data: Any = {}, options: Any = {}): Any {
    const results: Any = {};
    for (const [key, field] of this.entries()) {
      if (options.partial && !(key in data)) continue;
      const result = field.apply(fn, data?.[key], options);
      if (result !== undefined && !(result instanceof Object && isEmpty(result))) results[key] = result;
    }
    return results;
  }
}

export class BooleanField extends DataField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false, initial: false };
  }

  override _cast(value: Any): Any {
    if (typeof value === 'string') return value === 'true';
    if (typeof value === 'object') return false;
    return Boolean(value);
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'boolean') throw new Error('must be a boolean');
    return undefined;
  }
}

export class NumberField extends DataField {
  static override get _defaults(): Any {
    return { ...super._defaults, initial: null, nullable: true, min: undefined, max: undefined, step: undefined, integer: false, positive: false, choices: undefined };
  }

  constructor(options: Any = {}, context: Any = {}) {
    super(options, context);
    if (this.choices) this.nullable = options.nullable ?? false;
    if (Number.isFinite(this.min) && Number.isFinite(this.max) && this.min > this.max) throw new Error('NumberField minimum constraint cannot exceed its maximum constraint');
  }

  override _cast(value: Any): Any {
    return Number(value);
  }

  override _cleanType(value: Any): Any {
    if (typeof value !== 'number') return value;
    if (this.integer) value = Math.round(value);
    if (Number.isFinite(this.min)) value = Math.max(value, this.min);
    if (Number.isFinite(this.max)) value = Math.min(value, this.max);
    if (Number.isFinite(this.step)) value = Math.round(value / this.step) * this.step;
    return value;
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'number') throw new Error('must be a number');
    if (this.positive && value <= 0) throw new Error('must be a positive number');
    if (Number.isFinite(this.min) && value < this.min) throw new Error(`must be at least ${this.min}`);
    if (Number.isFinite(this.max) && value > this.max) throw new Error(`must be at most ${this.max}`);
    if (this.choices && !isValidChoice(this.choices, value)) throw new Error(`${value} is not a valid choice`);
    if (this.integer) {
      if (!Number.isInteger(value)) throw new Error('must be an integer');
    } else if (!Number.isFinite(value)) {
      throw new Error('must be a finite number');
    }
    return undefined;
  }
}

function isValidChoice(choices: Any, value: Any): boolean {
  if (typeof choices === 'function') choices = choices();
  if (Array.isArray(choices)) return choices.includes(value);
  if (choices instanceof Set) return choices.has(value);
  return String(value) in choices;
}

export class StringField extends DataField {
  static override get _defaults(): Any {
    return { ...super._defaults, blank: true, trim: true, choices: undefined, textSearch: false };
  }

  constructor(options: Any = {}, context: Any = {}) {
    super(options, context);
    if (this.choices) {
      this.nullable = options.nullable ?? false;
      this.blank = options.blank ?? false;
    }
    // Значение по умолчанию зависит от настроек поля, если его не задали явно.
    if (!('initial' in options) && this.initial === undefined) {
      if (this.required && this.blank) this.initial = '';
      else if (this.required && this.nullable) this.initial = null;
    }
  }

  override clean(value: Any, options: Any = {}, state: Any = {}): Any {
    if (typeof value === 'string' && this.trim) value = value.trim();
    if (value === '') {
      if (this.blank) return value;
      value = undefined;
    }
    return super.clean(value, options, state);
  }

  override _cast(value: Any): Any {
    return String(value);
  }

  override _validateSpecial(value: Any): Any {
    if (value === '') {
      if (this.blank) return true;
      throw new Error('may not be a blank string');
    }
    return super._validateSpecial(value);
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'string') throw new Error('must be a String');
    if (this.choices && !isValidChoice(this.choices, value)) throw new Error(`${value} is not a valid choice`);
    return undefined;
  }

  static _prepareChoiceConfig(): void {}
}

export class ObjectField extends DataField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false };
  }

  override getInitialValue(data?: Any): Any {
    const initial = super.getInitialValue(data);
    if (initial) return deepClone(initial);
    if (!this.required) return undefined;
    if (this.nullable) return null;
    return {};
  }

  override _cast(value: Any): Any {
    return getType(value) === 'Object' ? value : {};
  }

  override initialize(value: Any, _model?: Any, _options?: Any): Any {
    if (!value) return value;
    return deepClone(value);
  }

  override toObject(value: Any): Any {
    return deepClone(value);
  }

  override _validateType(value: Any, _options?: Any): Any {
    if (getType(value) !== 'Object') throw new Error('must be an object');
    return undefined;
  }
}

export class TypedObjectField extends ObjectField {
  element: DataField;

  static override recursive = true;

  constructor(element: DataField, options: Any = {}, context: Any = {}) {
    super(options, context);
    if (!(element instanceof DataField)) throw new Error('The element of a TypedObjectField must be a DataField');
    element.parent = this;
    this.element = element;
  }

  override _cleanType(data: Any, options: Any = {}, state: Any = {}): Any {
    for (const key of Object.keys(data)) {
      if (key[1] === '=' || data[key] instanceof ForcedDeletion) continue;
      data[key] = this.element.clean(data[key], { ...options, partial: false }, state);
    }
    return data;
  }

  override _validateRecursive(data: Any, options: Any = {}): Any {
    const failure = new DataModelValidationFailure();
    for (const [key, value] of Object.entries(data)) {
      if (key[1] === '=' || value instanceof ForcedDeletion) continue;
      const inner = this.element.validate(DataFieldOperator.get(value), { ...options, strict: false });
      if (!inner) continue;
      failure.fields[key] = inner;
      if (inner.unresolved) failure.unresolved = true;
    }
    if (!isEmpty(failure.fields)) throw failure;
    return undefined;
  }

  override initialize(value: Any, model?: Any, options: Any = {}): Any {
    if (!value) return value;
    const data: Any = {};
    for (const [key, item] of Object.entries(value)) data[key] = this.element.initialize(item, model, options);
    return data;
  }

  override toObject(value: Any): Any {
    if (value === undefined || value === null) return value;
    const data: Any = {};
    for (const [key, item] of Object.entries(value)) data[key] = this.element.toObject(item);
    return data;
  }

  override _getField(parts: string[]): DataField | undefined {
    if (!parts.length) return this;
    parts.shift();
    return this.element._getField(parts);
  }
}

export class ArrayField extends DataField {
  element: Any;

  static override recursive = true;

  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false, empty: true, exact: undefined, min: 0, max: Infinity, initial: () => [] };
  }

  constructor(element: Any, options: Any = {}, context: Any = {}) {
    super(options, context);
    this.element = (this.constructor as Any)._validateElementType(element);
    if (this.element instanceof DataField) this.element.parent = this;
  }

  static _validateElementType(element: Any): Any {
    if (!(element instanceof DataField)) throw new Error(`${this.name} must have a DataField as its contained element`);
    return element;
  }

  override _cast(value: Any): Any {
    const type = getType(value);
    if (type === 'Object') {
      const array: Any[] = [];
      for (const [key, item] of Object.entries(value)) {
        const index = Number(key);
        if (Number.isInteger(index) && index >= 0) array[index] = item;
      }
      return array;
    }
    if (type === 'Set') return Array.from(value);
    return Array.isArray(value) ? value : [value];
  }

  override _cleanType(value: Any, options: Any = {}, state: Any = {}): Any {
    // Массив всегда заменяется целиком, поэтому его элементы чистятся полностью.
    return value.map((item: Any) => this.element.clean(item, { ...options, partial: false }, { ...state, source: undefined }));
  }

  override _validateType(value: Any): Any {
    if (!Array.isArray(value)) throw new Error('must be an Array');
    if (value.length < this.min) throw new Error(`cannot have fewer than ${this.min} elements`);
    if (value.length > this.max) throw new Error(`cannot have more than ${this.max} elements`);
    return undefined;
  }

  override _validateRecursive(value: Any, options: Any = {}): Any {
    const arrayFailure = new DataModelValidationFailure();
    for (let index = 0; index < value.length; index++) {
      const failure = this._validateElement(value[index], options);
      if (failure) {
        arrayFailure.elements.push({ id: index, failure });
        arrayFailure.unresolved ||= failure.unresolved;
      }
    }
    if (arrayFailure.elements.length) throw arrayFailure;
    return undefined;
  }

  _validateElement(value: Any, options: Any): Any {
    return this.element.validate(value, { ...options, strict: false });
  }

  override initialize(value: Any, model?: Any, options: Any = {}): Any {
    if (!value) return value;
    return value.map((item: Any) => this.element.initialize(item, model, options));
  }

  override toObject(value: Any): Any {
    if (!value) return value;
    return value.map((item: Any) => this.element.toObject(item));
  }

  override _validateModel(data: Any, options: Any = {}): void {
    if (!Array.isArray(data)) return;
    for (const item of data) this.element._validateModel?.(item, options);
  }

  override _getField(parts: string[]): DataField | undefined {
    if (!parts.length) return this;
    if (parts[0] === 'element') parts.shift();
    return this.element._getField(parts);
  }
}

export class SetField extends ArrayField {
  override _validateRecursive(value: Any, options: Any = {}): Any {
    const seen = new Set();
    const failure = new DataModelValidationFailure();
    for (let index = 0; index < value.length; index++) {
      const inner = seen.has(value[index]) ? new DataModelValidationFailure('is a duplicate of an existing element', { invalidValue: value[index] }) : this._validateElement(value[index], options);
      seen.add(value[index]);
      if (inner) {
        failure.elements.push({ id: index, failure: inner });
        failure.unresolved ||= inner.unresolved;
      }
    }
    if (failure.elements.length) throw failure;
    return undefined;
  }

  override _cleanType(value: Any, options: Any = {}, state: Any = {}): Any {
    return [...new Set(super._cleanType(value, options, state))];
  }

  override initialize(value: Any, model?: Any, options: Any = {}): Any {
    if (!value) return value;
    return new Set(super.initialize(value, model, options));
  }

  override toObject(value: Any): Any {
    if (!value) return value;
    return Array.from(value).map((item) => this.element.toObject(item));
  }
}

export class EmbeddedDataField extends SchemaField {
  model: Any;

  constructor(model: Any, options: Any = {}, context: Any = {}) {
    // Поля берутся копией схемы модели: одно и то же поле не может принадлежать двум родителям.
    super(model.defineSchema(), options, context);
    this.model = model;
  }

  override clean(value: Any, options: Any = {}, state: Any = {}): Any {
    return super.clean(value, { ...options, source: value }, state);
  }

  override _cast(value: Any): Any {
    if (value && typeof value.toObject === 'function') return value.toObject();
    return super._cast(value);
  }

  override initialize(value: Any, model?: Any, options: Any = {}): Any {
    if (!value) return value;
    const instance = new this.model(value, { parent: model, ...options, strict: false });
    Object.defineProperty(instance, 'schema', { value: this, configurable: true });
    return instance;
  }

  override toObject(value: Any): Any {
    if (!value) return value;
    return typeof value.toObject === 'function' ? value.toObject(false) : super.toObject(value);
  }

  override _validateModel(data: Any, options: Any = {}): void {
    this.model.validateJoint?.(data);
    super._validateModel(data, options);
  }
}

// --- Поля с особым смыслом --------------------------------------------------------------------------

export class DocumentIdField extends StringField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, blank: false, nullable: true, initial: null, readonly: true, validationError: 'is not a valid Document ID string' };
  }

  override _cast(value: Any): Any {
    if (value && typeof value === 'object' && '_id' in value) return value._id;
    return String(value);
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9]{16}$/.test(value)) throw new Error('must be a valid 16-character alphanumeric ID');
    return undefined;
  }
}

export class DocumentUUIDField extends StringField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, blank: false, nullable: true, initial: null, type: undefined, embedded: undefined };
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'string') throw new Error('must be a String');
    return undefined;
  }
}

export class ForeignDocumentField extends DocumentIdField {
  model: Any;

  static override get _defaults(): Any {
    return { ...super._defaults, nullable: true, readonly: false, idOnly: false };
  }

  constructor(model: Any, options: Any = {}, context: Any = {}) {
    super(options, context);
    this.model = model;
  }

  override _cast(value: Any): Any {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object' && '_id' in value) return value._id;
    throw new Error(`The value provided to a ForeignDocumentField must be a ${this.model?.name} instance.`);
  }

  override initialize(value: Any, model?: Any): Any {
    if (this.idOnly) return value;
    return () => (value ? (this.model?.get?.(value, { pack: model?.pack }) ?? null) : null);
  }

  override toObject(value: Any): Any {
    return value?._id ?? value;
  }
}

export class HTMLField extends StringField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, blank: true };
  }
}

export class FilePathField extends StringField {
  static override get _defaults(): Any {
    return { ...super._defaults, categories: [], base64: false, wildcard: false, virtual: false, nullable: true, blank: false, initial: null };
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'string') throw new Error('must be a String');
    return undefined;
  }
}

export class ColorField extends StringField {
  static override get _defaults(): Any {
    return { ...super._defaults, nullable: true, initial: null, blank: false, validationError: 'is not a valid hexadecimal color string' };
  }

  override _cast(value: Any): Any {
    if (value instanceof Color) return value.css;
    return String(value);
  }

  override initialize(value: Any): Any {
    if (value === null || value === undefined) return value;
    return Color.from(value);
  }

  override toObject(value: Any): Any {
    return value instanceof Color ? value.css : value;
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'string') throw new Error('must be a String');
    return undefined;
  }
}

export class AlphaField extends NumberField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false, initial: 1, min: 0, max: 1, validationError: 'is not a number between 0 and 1' };
  }
}

export class AngleField extends NumberField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false, initial: 0, normalize: true, min: 0, max: 360 };
  }

  override _cast(value: Any): Any {
    const number = Number(value);
    if (!this.normalize || Number.isNaN(number)) return number;
    const normalized = number % 360;
    return normalized < 0 ? normalized + 360 : normalized;
  }
}

export class HueField extends NumberField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false, initial: 0, min: 0, max: 1 };
  }
}

export class IntegerSortField extends NumberField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, nullable: false, integer: true, initial: 0 };
  }
}

export class AnyField extends DataField {
  override _cast(value: Any): Any {
    return value;
  }

  override _validateType(): Any {
    return true;
  }
}

export class JSONField extends StringField {
  static override get _defaults(): Any {
    return { ...super._defaults, blank: false, trim: false, initial: undefined, validationError: 'is not a valid JSON string' };
  }

  override clean(value: Any, options: Any = {}, state: Any = {}): Any {
    if (value === '') return '""';
    return super.clean(value, options, state);
  }

  override _cast(value: Any): Any {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }

  override initialize(value: Any): Any {
    if (value === undefined || value === null) return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  override toObject(value: Any): Any {
    if (value === undefined || (this.nullable && value === null)) return value;
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
}

export class JavaScriptField extends StringField {
  static override get _defaults(): Any {
    return { ...super._defaults, required: true, blank: true, nullable: false, async: false };
  }
}

export class DocumentTypeField extends StringField {
  constructor(documentClass: Any, options: Any = {}, context: Any = {}) {
    // Набор видов документа известен только во время работы, поэтому заранее не фиксируется.
    super({ required: true, nullable: false, blank: false, ...options }, context);
    this.documentClass = documentClass;
  }

  override _validateType(value: Any): Any {
    if (typeof value !== 'string') throw new Error('must be a String');
    return undefined;
  }
}

export class DocumentOwnershipField extends ObjectField {
  static override get _defaults(): Any {
    return { ...super._defaults, initial: { default: 0 }, validationError: 'is not a mapping of user IDs and document permission levels', gmOnly: true };
  }
}

export class DocumentFlagsField extends ObjectField {}

export class DocumentStatsField extends SchemaField {
  constructor(options: Any = {}, context: Any = {}) {
    super(
      {
        coreVersion: new StringField({ required: true, blank: false, nullable: true, initial: null }),
        systemId: new StringField({ required: true, blank: false, nullable: true, initial: null }),
        systemVersion: new StringField({ required: true, blank: false, nullable: true, initial: null }),
        createdTime: new NumberField(),
        modifiedTime: new NumberField(),
        lastModifiedBy: new StringField({ required: true, blank: false, nullable: true, initial: null }),
        compendiumSource: new DocumentUUIDField(),
        duplicateSource: new DocumentUUIDField(),
        exportSource: new ObjectField({ required: false, nullable: true, initial: null }),
      },
      options,
      context,
    );
  }
}

/** Данные «system» документа: устройство зависит от вида документа (персонаж, NPC, оружие…). */
export class TypeDataField extends ObjectField {
  document: Any;

  static override recursive = true;

  static override get _defaults(): Any {
    return { ...super._defaults, required: true };
  }

  constructor(document: Any, options: Any = {}, context: Any = {}) {
    super(options, context);
    this.document = document;
  }

  get documentName(): string {
    return this.document.documentName;
  }

  getModelForType(type: string): Any {
    if (!type) return null;
    return (globalThis as Any).CONFIG?.[this.documentName]?.dataModels?.[type] ?? null;
  }

  override getInitialValue(data?: Any): Any {
    const cls = this.getModelForType(data?.type);
    if (cls) return cls.cleanData();
    const template = (globalThis as Any).game?.model?.[this.documentName]?.[data?.type];
    if (template) return deepClone(template);
    return {};
  }

  override _cleanType(value: Any, options: Any = {}, state: Any = {}): Any {
    if (!(typeof value === 'object') || value === null) value = {};
    const type = options.source?.type ?? state.documentType;
    const cls = this.getModelForType(type);
    if (cls) return cls.cleanData(value, { ...options, source: value }, state);
    if (options.partial) return value;
    // Вид без собственной модели: недостающее дополняется из шаблона системы.
    const template = this.getInitialValue(options.source ?? { type });
    return mergeObject(template, value, { insertKeys: true, inplace: true });
  }

  override initialize(value: Any, model?: Any, options: Any = {}): Any {
    const cls = this.getModelForType(model?._source?.type);
    if (cls) {
      const instance = new cls(value, { parent: model, ...options, strict: false });
      if (!('modelProvider' in instance)) Object.defineProperty(instance, 'modelProvider', { value: null, writable: false, configurable: true });
      return instance;
    }
    return deepClone(value);
  }

  override _validateType(value: Any, options: Any = {}): Any {
    if (getType(value) !== 'Object') throw new Error('must be an object');
    const cls = this.getModelForType(options.source?.type);
    if (!cls) return undefined;
    const failure = cls.schema.validate(value, { ...options, source: value, strict: false });
    if (failure) throw failure;
    return undefined;
  }

  override _validateModel(data: Any, options: Any = {}): void {
    const cls = this.getModelForType(options.source?.type);
    if (!cls) return;
    cls.schema._validateModel(data, { ...options, source: data });
    cls.validateJoint?.(data);
  }

  override toObject(value: Any): Any {
    if (!value) return value;
    return typeof value.toObject === 'function' ? value.toObject(false) : deepClone(value);
  }

  override _getField(parts: string[]): DataField | undefined {
    if (!parts.length) return this;
    return undefined;
  }
}

/** Поле-набор: значение — объект с ключом type, по которому выбирается схема. */
export class TypedSchemaField extends DataField {
  types: Record<string, Any>;

  static override recursive = true;

  static override get _defaults(): Any {
    return { ...super._defaults, required: true };
  }

  constructor(types: Record<string, Any>, options: Any = {}, context: Any = {}) {
    super(options, context);
    this.types = {};
    for (const [type, field] of Object.entries(types)) {
      let schema: Any = field;
      if (typeof field === 'function' && typeof field.defineSchema === 'function') schema = new EmbeddedDataField(field);
      else if (!(field instanceof DataField)) schema = new SchemaField(field);
      schema.name = type;
      schema.parent = this;
      this.types[type] = schema;
    }
  }

  override _cleanType(value: Any, options: Any = {}, state: Any = {}): Any {
    const field = this.types[value?.type];
    return field ? field.clean(value, options, state) : value;
  }

  override _validateType(value: Any, options: Any = {}): Any {
    if (!value || typeof value !== 'object') throw new Error('must be an object');
    const field = this.types[value.type];
    if (!field) throw new Error(`${value.type} is not a valid type`);
    return field.validate(value, { ...options, strict: false });
  }

  override initialize(value: Any, model?: Any, options: Any = {}): Any {
    const field = this.types[value?.type];
    return field ? field.initialize(value, model, options) : value;
  }

  override toObject(value: Any): Any {
    if (!value) return value;
    const field = this.types[value.type];
    return field ? field.toObject(value) : deepClone(value);
  }
}

/** Набор вложенных документов (предметы актёра, эффекты). Сам набор создаёт документ-владелец. */
export class EmbeddedCollectionField extends ArrayField {
  static override hierarchical = true;

  static override _validateElementType(element: Any): Any {
    if (typeof element !== 'function') throw new Error('An EmbeddedCollectionField must specify a Document subclass as its type');
    return element;
  }

  get model(): Any {
    return this.element.implementation ?? this.element;
  }

  get schema(): Any {
    return this.model.schema;
  }

  override _cast(value: Any): Any {
    if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.toObject === 'function') return value.toObject();
    return Array.isArray(value) ? value : [];
  }

  override _cleanType(value: Any, options: Any = {}): Any {
    return value.map((item: Any) => this.schema.clean(item, { ...options, source: item, partial: false }));
  }

  override _validateRecursive(value: Any, options: Any = {}): Any {
    // Битые вложенные документы не роняют владельца: они просто не попадут в набор.
    void value;
    void options;
    return undefined;
  }

  override initialize(_value: Any, model?: Any, options: Any = {}): Any {
    const collection = model.collections[this.name];
    collection.initialize(options);
    return collection;
  }

  override toObject(value: Any): Any {
    return value.toObject(false);
  }

  override _validateModel(): void {}

  override _getField(parts: string[]): DataField | undefined {
    if (!parts.length) return this;
    return this.schema._getField(parts);
  }
}

export class EmbeddedCollectionDeltaField extends EmbeddedCollectionField {}

export class EmbeddedDocumentField extends EmbeddedDataField {
  static override hierarchical = true;
}

export { applyDataOperators };
