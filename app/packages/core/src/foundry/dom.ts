/**
 * Лёгкая замена разметки страницы (DOM) для запуска движка вне окна: в главном процессе Ложи и в проверках.
 *
 * Код PF2e собирает подписи бросков и сообщения журнала средствами браузера: создаёт элементы, задаёт им классы
 * и содержимое, ищет вложенные по селектору, превращает обратно в текст. Здесь ровно это, без раскладки,
 * стилей и событий. В окне программы и на телефоне разметка настоящая — этот файл там не используется.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Any = any;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', minus: '−', times: '×' };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const point = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) ? String.fromCodePoint(point) : match;
    }
    return ENTITIES[code] ?? match;
  });
}

const escapeText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');
const escapeAttribute = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/ /g, '&nbsp;');
const camel = (name: string): string => name.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
const dashed = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

export class Node {
  static readonly ELEMENT_NODE = 1;
  static readonly TEXT_NODE = 3;
  static readonly COMMENT_NODE = 8;
  static readonly DOCUMENT_NODE = 9;
  static readonly DOCUMENT_FRAGMENT_NODE = 11;

  nodeType = 0;
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  ownerDocument: Any = null;

  get nodeName(): string {
    return '#node';
  }

  get parentElement(): Element | null {
    return this.parentNode instanceof Element ? this.parentNode : null;
  }

  get firstChild(): Node | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): Node | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): Node | null {
    const siblings = this.parentNode?.childNodes;
    return siblings ? (siblings[siblings.indexOf(this) + 1] ?? null) : null;
  }

  get previousSibling(): Node | null {
    const siblings = this.parentNode?.childNodes;
    return siblings ? (siblings[siblings.indexOf(this) - 1] ?? null) : null;
  }

  get isConnected(): boolean {
    return false;
  }

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.replaceChildren(...(value === '' || value === null || value === undefined ? [] : [new Text(String(value))]));
  }

  hasChildNodes(): boolean {
    return this.childNodes.length > 0;
  }

  contains(other: Node | null): boolean {
    for (let node: Node | null = other; node; node = node.parentNode) if (node === this) return true;
    return false;
  }

  /** Приводит аргументы append/prepend/replaceWith к списку узлов: строки — текст, фрагменты — их содержимое. */
  protected static nodes(items: Any[]): Node[] {
    const result: Node[] = [];
    for (const item of items.flat()) {
      if (item === null || item === undefined) continue;
      if (item instanceof DocumentFragment) result.push(...item.childNodes.splice(0));
      else if (item instanceof Node) result.push(item);
      else result.push(new Text(String(item)));
    }
    return result;
  }

  #adopt(nodes: Node[]): void {
    for (const node of nodes) {
      node.parentNode?.removeChild(node);
      node.parentNode = this;
    }
  }

  insertBefore<T extends Node>(node: T, reference: Node | null): T {
    const nodes = Node.nodes([node]);
    this.#adopt(nodes);
    const index = reference ? this.childNodes.indexOf(reference) : -1;
    if (index < 0) this.childNodes.push(...nodes);
    else this.childNodes.splice(index, 0, ...nodes);
    return node;
  }

  appendChild<T extends Node>(node: T): T {
    return this.insertBefore(node, null);
  }

  removeChild<T extends Node>(node: T): T {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    node.parentNode = null;
    return node;
  }

  replaceChild<T extends Node>(node: Node, old: T): T {
    this.insertBefore(node, old);
    return this.removeChild(old);
  }

  append(...items: Any[]): void {
    for (const node of Node.nodes(items)) this.insertBefore(node, null);
  }

  prepend(...items: Any[]): void {
    const first = this.firstChild;
    for (const node of Node.nodes(items)) this.insertBefore(node, first);
  }

  replaceChildren(...items: Any[]): void {
    for (const child of this.childNodes.splice(0)) child.parentNode = null;
    this.append(...items);
  }

  before(...items: Any[]): void {
    const parent = this.parentNode;
    if (parent) for (const node of Node.nodes(items)) parent.insertBefore(node, this);
  }

  after(...items: Any[]): void {
    const parent = this.parentNode;
    if (!parent) return;
    const next = this.nextSibling;
    for (const node of Node.nodes(items)) parent.insertBefore(node, next);
  }

  replaceWith(...items: Any[]): void {
    const parent = this.parentNode;
    if (!parent) return;
    for (const node of Node.nodes(items)) parent.insertBefore(node, this);
    parent.removeChild(this);
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  cloneNode(_deep = false): Node {
    return new Node();
  }

  normalize(): void {}

  addEventListener(): void {}

  removeEventListener(): void {}

  dispatchEvent(): boolean {
    return true;
  }
}

export class Text extends Node {
  data: string;

  constructor(data: Any = '') {
    super();
    this.nodeType = Node.TEXT_NODE;
    this.data = String(data);
  }

  override get nodeName(): string {
    return '#text';
  }

  override get textContent(): string {
    return this.data;
  }

  override set textContent(value: string) {
    this.data = String(value ?? '');
  }

  get nodeValue(): string {
    return this.data;
  }

  set nodeValue(value: string) {
    this.data = String(value ?? '');
  }

  get wholeText(): string {
    return this.data;
  }

  override cloneNode(): Text {
    return new Text(this.data);
  }
}

export class Comment extends Node {
  data: string;

  constructor(data = '') {
    super();
    this.nodeType = Node.COMMENT_NODE;
    this.data = data;
  }

  override get nodeName(): string {
    return '#comment';
  }

  override get textContent(): string {
    return '';
  }

  override set textContent(_value: string) {}

  override cloneNode(): Comment {
    return new Comment(this.data);
  }
}

// --- Селекторы --------------------------------------------------------------------------------------

interface SimpleSelector {
  tag: string | null;
  id: string | null;
  classes: string[];
  attributes: { name: string; operator: string | null; value: string }[];
  not: SimpleSelector[];
  pseudo: string[];
}

interface SelectorStep {
  simple: SimpleSelector;
  /** Как шаг связан с предыдущим: ' ' — где-то внутри, '>' — прямо внутри, '+' и '~' — соседи. */
  combinator: string;
}

const selectorCache = new Map<string, SelectorStep[][]>();

function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parseSimple(text: string): SimpleSelector {
  const simple: SimpleSelector = { tag: null, id: null, classes: [], attributes: [], not: [], pseudo: [] };
  let rest = text;
  const tag = /^(\*|[a-zA-Z][\w-]*)/.exec(rest);
  if (tag) {
    simple.tag = tag[1] === '*' ? null : tag[1]!.toLowerCase();
    rest = rest.slice(tag[0].length);
  }
  while (rest) {
    let match: RegExpExecArray | null;
    if ((match = /^#([\w-]+)/.exec(rest))) simple.id = match[1]!;
    else if ((match = /^\.([\w-]+)/.exec(rest))) simple.classes.push(match[1]!);
    else if ((match = /^\[\s*([\w:-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*(?:[is]\s*)?)?\]/.exec(rest))) {
      simple.attributes.push({ name: match[1]!, operator: match[2] ?? null, value: match[3] ?? match[4] ?? match[5] ?? '' });
    } else if ((match = /^:not\(/.exec(rest))) {
      let depth = 1;
      let end = match[0].length;
      for (; end < rest.length && depth > 0; end++) {
        if (rest[end] === '(') depth++;
        else if (rest[end] === ')') depth--;
      }
      for (const part of splitTop(rest.slice(match[0].length, end - 1), ',')) simple.not.push(parseSimple(part.trim()));
      rest = rest.slice(end);
      continue;
    } else if ((match = /^::?([\w-]+)(\([^)]*\))?/.exec(rest))) simple.pseudo.push(match[1]!);
    else break; // незнакомая запись: остаток пропускаем
    rest = rest.slice(match[0].length);
  }
  return simple;
}

function parseSelector(selector: string): SelectorStep[][] {
  const cached = selectorCache.get(selector);
  if (cached) return cached;
  const groups: SelectorStep[][] = [];
  for (const group of splitTop(selector, ',')) {
    const steps: SelectorStep[] = [];
    // Разбиваем по связкам, не заходя в скобки.
    const tokens = group
      .trim()
      .replace(/\s*([>+~])\s*/g, ' $1 ')
      .split(/\s+(?![^[(]*[\])])/)
      .filter(Boolean);
    let combinator = ' ';
    for (const token of tokens) {
      if (token === '>' || token === '+' || token === '~') {
        combinator = token;
        continue;
      }
      if (token === ':scope') {
        combinator = combinator === ' ' ? ' ' : combinator;
        continue;
      }
      steps.push({ simple: parseSimple(token), combinator });
      combinator = ' ';
    }
    if (steps.length) groups.push(steps);
  }
  selectorCache.set(selector, groups);
  return groups;
}

function matchesSimple(element: Element, simple: SimpleSelector): boolean {
  if (simple.tag && element.localName !== simple.tag) return false;
  if (simple.id && element.id !== simple.id) return false;
  for (const name of simple.classes) if (!element.classList.contains(name)) return false;
  for (const attribute of simple.attributes) {
    const actual = element.getAttribute(attribute.name);
    if (actual === null) return false;
    const expected = attribute.value;
    switch (attribute.operator) {
      case null:
        break;
      case '=':
        if (actual !== expected) return false;
        break;
      case '~=':
        if (!actual.split(/\s+/).includes(expected)) return false;
        break;
      case '|=':
        if (actual !== expected && !actual.startsWith(`${expected}-`)) return false;
        break;
      case '^=':
        if (!expected || !actual.startsWith(expected)) return false;
        break;
      case '$=':
        if (!expected || !actual.endsWith(expected)) return false;
        break;
      case '*=':
        if (!expected || !actual.includes(expected)) return false;
        break;
    }
  }
  for (const not of simple.not) if (matchesSimple(element, not)) return false;
  for (const pseudo of simple.pseudo) {
    if (pseudo === 'first-child' && element.previousElementSibling) return false;
    if (pseudo === 'last-child' && element.nextElementSibling) return false;
    if (pseudo === 'empty' && element.childNodes.length) return false;
    if (pseudo === 'checked' && !element.hasAttribute('checked')) return false;
    if (pseudo === 'disabled' && !element.hasAttribute('disabled')) return false;
  }
  return true;
}

function matchesSteps(element: Element, steps: SelectorStep[], index: number, scope: Node | null): boolean {
  const step = steps[index]!;
  if (!matchesSimple(element, step.simple)) return false;
  if (index === 0) return true;
  const previous = index - 1;
  if (step.combinator === '>') {
    const parent = element.parentElement;
    return parent !== null && matchesSteps(parent, steps, previous, scope);
  }
  if (step.combinator === '+') {
    const sibling = element.previousElementSibling;
    return sibling !== null && matchesSteps(sibling, steps, previous, scope);
  }
  if (step.combinator === '~') {
    for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) if (matchesSteps(sibling, steps, previous, scope)) return true;
    return false;
  }
  for (let parent = element.parentElement; parent; parent = parent.parentElement) if (matchesSteps(parent, steps, previous, scope)) return true;
  return false;
}

function matchesSelector(element: Element, selector: string, scope: Node | null = null): boolean {
  return parseSelector(selector).some((steps) => matchesSteps(element, steps, steps.length - 1, scope));
}

function descendants(root: Node, out: Element[] = []): Element[] {
  for (const child of root.childNodes) {
    if (child instanceof Element) {
      out.push(child);
      descendants(child, out);
    }
  }
  return out;
}

// --- Элементы ---------------------------------------------------------------------------------------

class ClassList {
  readonly #element: Element;

  constructor(element: Element) {
    this.#element = element;
  }

  #read(): string[] {
    return (this.#element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  }

  #write(names: string[]): void {
    if (names.length) this.#element.setAttribute('class', names.join(' '));
    else this.#element.removeAttribute('class');
  }

  get length(): number {
    return this.#read().length;
  }

  get value(): string {
    return this.#read().join(' ');
  }

  add(...names: string[]): void {
    const list = this.#read();
    for (const name of names) if (name && !list.includes(name)) list.push(name);
    this.#write(list);
  }

  remove(...names: string[]): void {
    this.#write(this.#read().filter((name) => !names.includes(name)));
  }

  contains(name: string): boolean {
    return this.#read().includes(name);
  }

  toggle(name: string, force?: boolean): boolean {
    const has = this.contains(name);
    const want = force ?? !has;
    if (want && !has) this.add(name);
    else if (!want && has) this.remove(name);
    return want;
  }

  replace(old: string, next: string): boolean {
    if (!this.contains(old)) return false;
    this.#write(this.#read().map((name) => (name === old ? next : name)));
    return true;
  }

  item(index: number): string | null {
    return this.#read()[index] ?? null;
  }

  forEach(fn: (name: string, index: number) => void): void {
    this.#read().forEach(fn);
  }

  [Symbol.iterator](): Iterator<string> {
    return this.#read()[Symbol.iterator]();
  }

  toString(): string {
    return this.value;
  }
}

/** Родитель с вложенными элементами: общее для элемента, фрагмента и документа. */
export class ParentNode extends Node {
  get children(): Element[] {
    return this.childNodes.filter((child): child is Element => child instanceof Element);
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get firstElementChild(): Element | null {
    return this.children[0] ?? null;
  }

  get lastElementChild(): Element | null {
    const children = this.children;
    return children[children.length - 1] ?? null;
  }

  querySelector(selector: string): Any {
    return descendants(this).find((element) => matchesSelector(element, selector, this)) ?? null;
  }

  querySelectorAll(selector: string): Any[] {
    return descendants(this).filter((element) => matchesSelector(element, selector, this));
  }

  getElementsByTagName(tag: string): Element[] {
    const name = tag.toLowerCase();
    return descendants(this).filter((element) => name === '*' || element.localName === name);
  }

  getElementsByClassName(names: string): Element[] {
    const list = names.split(/\s+/).filter(Boolean);
    return descendants(this).filter((element) => list.every((name) => element.classList.contains(name)));
  }

  getElementById(id: string): Element | null {
    return descendants(this).find((element) => element.id === id) ?? null;
  }
}

export class Element extends ParentNode {
  readonly localName: string;
  readonly #attributes = new Map<string, string>();
  readonly classList: ClassList;
  readonly dataset: Record<string, string>;
  readonly style: Record<string, Any>;

  constructor(tag = 'div') {
    super();
    this.nodeType = Node.ELEMENT_NODE;
    this.localName = String(tag).toLowerCase();
    this.classList = new ClassList(this);
    const attributes = this.#attributes;
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_target, key) => (typeof key === 'string' ? attributes.get(`data-${dashed(key)}`) : undefined),
      set: (_target, key, value) => {
        if (typeof key === 'string') attributes.set(`data-${dashed(key)}`, String(value));
        return true;
      },
      has: (_target, key) => typeof key === 'string' && attributes.has(`data-${dashed(key)}`),
      deleteProperty: (_target, key) => {
        if (typeof key === 'string') attributes.delete(`data-${dashed(key)}`);
        return true;
      },
      ownKeys: () => [...attributes.keys()].filter((name) => name.startsWith('data-')).map((name) => camel(name.slice(5))),
      getOwnPropertyDescriptor: (_target, key) => (typeof key === 'string' && attributes.has(`data-${dashed(key)}`) ? { value: attributes.get(`data-${dashed(key)}`), enumerable: true, configurable: true, writable: true } : undefined),
    });
    // Стили не считаются: объект только запоминает, что в него записали.
    this.style = Object.assign({} as Record<string, Any>, { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' });
  }

  get tagName(): string {
    return this.localName.toUpperCase();
  }

  override get nodeName(): string {
    return this.tagName;
  }

  get attributes(): { name: string; value: string }[] {
    return [...this.#attributes].map(([name, value]) => ({ name, value }));
  }

  getAttribute(name: string): string | null {
    return this.#attributes.get(name.toLowerCase()) ?? null;
  }

  setAttribute(name: string, value: Any): void {
    this.#attributes.set(name.toLowerCase(), String(value));
  }

  hasAttribute(name: string): boolean {
    return this.#attributes.has(name.toLowerCase());
  }

  removeAttribute(name: string): void {
    this.#attributes.delete(name.toLowerCase());
  }

  toggleAttribute(name: string, force?: boolean): boolean {
    const want = force ?? !this.hasAttribute(name);
    if (want) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return want;
  }

  getAttributeNames(): string[] {
    return [...this.#attributes.keys()];
  }

  get id(): string {
    return this.getAttribute('id') ?? '';
  }

  set id(value: string) {
    this.setAttribute('id', value);
  }

  get className(): string {
    return this.getAttribute('class') ?? '';
  }

  set className(value: string) {
    this.setAttribute('class', value);
  }

  get previousElementSibling(): Element | null {
    for (let node = this.previousSibling; node; node = node.previousSibling) if (node instanceof Element) return node;
    return null;
  }

  get nextElementSibling(): Element | null {
    for (let node = this.nextSibling; node; node = node.nextSibling) if (node instanceof Element) return node;
    return null;
  }

  get innerText(): string {
    return this.textContent;
  }

  set innerText(value: string) {
    this.textContent = value;
  }

  get innerHTML(): string {
    return this.childNodes.map(serialize).join('');
  }

  set innerHTML(html: string) {
    this.replaceChildren(...parseFragment(String(html ?? '')));
  }

  get outerHTML(): string {
    return serialize(this);
  }

  set outerHTML(html: string) {
    this.replaceWith(...parseFragment(String(html ?? '')));
  }

  matches(selector: string): boolean {
    return matchesSelector(this, selector);
  }

  closest(selector: string): Any {
    for (let element: Element | null = this; element; element = element.parentElement) if (matchesSelector(element, selector)) return element;
    return null;
  }

  insertAdjacentHTML(position: string, html: string): void {
    this.insertAdjacentElement(position, ...parseFragment(String(html ?? '')));
  }

  insertAdjacentText(position: string, text: string): void {
    this.insertAdjacentElement(position, new Text(text));
  }

  insertAdjacentElement(position: string, ...nodes: Node[]): Any {
    if (position === 'beforebegin') this.before(...nodes);
    else if (position === 'afterbegin') this.prepend(...nodes);
    else if (position === 'beforeend') this.append(...nodes);
    else this.after(...nodes);
    return nodes[0] ?? null;
  }

  override cloneNode(deep = false): Element {
    const copy = createElement(this.localName);
    for (const [name, value] of this.#attributes) copy.setAttribute(name, value);
    if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    return copy;
  }

  getBoundingClientRect(): Any {
    return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }

  focus(): void {}

  blur(): void {}

  click(): void {}

  scrollIntoView(): void {}

  // Свойства, которые у настоящих элементов отражают атрибуты.
  get title(): string {
    return this.getAttribute('title') ?? '';
  }

  set title(value: string) {
    this.setAttribute('title', value);
  }

  get hidden(): boolean {
    return this.hasAttribute('hidden');
  }

  set hidden(value: boolean) {
    this.toggleAttribute('hidden', Boolean(value));
  }

  get href(): string {
    return this.getAttribute('href') ?? '';
  }

  set href(value: string) {
    this.setAttribute('href', value);
  }

  get src(): string {
    return this.getAttribute('src') ?? '';
  }

  set src(value: string) {
    this.setAttribute('src', value);
  }

  get type(): string {
    return this.getAttribute('type') ?? '';
  }

  set type(value: string) {
    this.setAttribute('type', value);
  }

  get name(): string {
    return this.getAttribute('name') ?? '';
  }

  set name(value: string) {
    this.setAttribute('name', value);
  }

  get value(): string {
    return this.getAttribute('value') ?? '';
  }

  set value(value: string) {
    this.setAttribute('value', value);
  }

  get disabled(): boolean {
    return this.hasAttribute('disabled');
  }

  set disabled(value: boolean) {
    this.toggleAttribute('disabled', Boolean(value));
  }

  get draggable(): boolean {
    return this.getAttribute('draggable') === 'true';
  }

  set draggable(value: boolean) {
    this.setAttribute('draggable', String(Boolean(value)));
  }
}

export class DocumentFragment extends ParentNode {
  constructor() {
    super();
    this.nodeType = Node.DOCUMENT_FRAGMENT_NODE;
  }

  override get nodeName(): string {
    return '#document-fragment';
  }

  override cloneNode(deep = false): DocumentFragment {
    const copy = new DocumentFragment();
    if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    return copy;
  }
}

/** <template>: содержимое лежит отдельным фрагментом. */
export class HTMLTemplateElement extends Element {
  readonly content = new DocumentFragment();

  constructor() {
    super('template');
  }

  override get innerHTML(): string {
    return this.content.childNodes.map(serialize).join('');
  }

  override set innerHTML(html: string) {
    this.content.replaceChildren(...parseFragment(String(html ?? '')));
  }
}

function createElement(tag: string): Element {
  return String(tag).toLowerCase() === 'template' ? new HTMLTemplateElement() : new Element(tag);
}

// --- Текст ⇄ узлы ------------------------------------------------------------------------------------

function serialize(node: Node): string {
  if (node instanceof Text) return escapeText(node.data);
  if (node instanceof Comment) return `<!--${node.data}-->`;
  if (!(node instanceof Element)) return node.childNodes.map(serialize).join('');
  const attributes = node.attributes.map(({ name, value }) => ` ${name}="${escapeAttribute(value)}"`).join('');
  if (VOID.has(node.localName)) return `<${node.localName}${attributes}>`;
  return `<${node.localName}${attributes}>${node.innerHTML}</${node.localName}>`;
}

const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** Разбор HTML в узлы. Незакрытые и перепутанные теги прощаются, как в браузере. */
export function parseFragment(html: string): Node[] {
  const root = new DocumentFragment();
  const stack: ParentNode[] = [root];
  const top = (): ParentNode => stack[stack.length - 1]!;
  const add = (node: Node): void => {
    const parent = top();
    (parent instanceof HTMLTemplateElement ? parent.content : parent).appendChild(node);
  };
  let index = 0;
  while (index < html.length) {
    const open = html.indexOf('<', index);
    if (open < 0) {
      add(new Text(decode(html.slice(index))));
      break;
    }
    if (open > index) add(new Text(decode(html.slice(index, open))));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      add(new Comment(html.slice(open + 4, end < 0 ? html.length : end)));
      index = end < 0 ? html.length : end + 3;
      continue;
    }
    const close = /^<\/([a-zA-Z][\w:-]*)\s*>/.exec(html.slice(open, open + 80));
    if (close) {
      const name = close[1]!.toLowerCase();
      for (let depth = stack.length - 1; depth > 0; depth--) {
        if ((stack[depth] as Element).localName === name) {
          stack.length = depth;
          break;
        }
      }
      index = open + close[0].length;
      continue;
    }
    const tag = /^<([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/.exec(html.slice(open));
    if (!tag) {
      // Одинокий знак «<» (например, в формуле) — это текст.
      add(new Text('<'));
      index = open + 1;
      continue;
    }
    const element = createElement(tag[1]!);
    for (const match of (tag[2] ?? '').matchAll(ATTRIBUTE)) element.setAttribute(match[1]!, decode(match[2] ?? match[3] ?? match[4] ?? ''));
    add(element);
    index = open + tag[0].length;
    if (VOID.has(element.localName) || tag[3] === '/') continue;
    if (element.localName === 'script' || element.localName === 'style') {
      const end = html.toLowerCase().indexOf(`</${element.localName}`, index);
      const stop = end < 0 ? html.length : end;
      element.appendChild(new Text(html.slice(index, stop)));
      const after = html.indexOf('>', stop);
      index = after < 0 ? html.length : after + 1;
      continue;
    }
    stack.push(element);
  }
  return root.childNodes.splice(0).map((node) => {
    node.parentNode = null;
    return node;
  });
}

// --- Документ ---------------------------------------------------------------------------------------

export class Document extends ParentNode {
  readonly documentElement: Element;
  readonly head: Element;
  readonly body: Element;
  readonly readyState = 'complete';
  readonly defaultView: Any = null;
  /** Шрифты страницы: у замены их нет. */
  readonly fonts = { values: (): Any[] => [], add(): void {}, delete: (): boolean => false, ready: Promise.resolve() };

  constructor() {
    super();
    this.nodeType = Node.DOCUMENT_NODE;
    this.documentElement = new Element('html');
    this.head = new Element('head');
    this.body = new Element('body');
    this.documentElement.append(this.head, this.body);
    this.appendChild(this.documentElement);
  }

  override get nodeName(): string {
    return '#document';
  }

  get activeElement(): Element {
    return this.body;
  }

  createElement(tag: string): Element {
    return createElement(tag);
  }

  createElementNS(_namespace: string, tag: string): Element {
    return createElement(tag);
  }

  createTextNode(data: string): Text {
    return new Text(data);
  }

  createComment(data: string): Comment {
    return new Comment(data);
  }

  createDocumentFragment(): DocumentFragment {
    return new DocumentFragment();
  }

  createRange(): Any {
    return { createContextualFragment: (html: string) => fragmentOf(html), selectNodeContents() {}, setStart() {}, setEnd() {}, collapse() {} };
  }

  importNode<T extends Node>(node: T, deep = false): T {
    return node.cloneNode(deep) as T;
  }
}

function fragmentOf(html: string): DocumentFragment {
  const fragment = new DocumentFragment();
  fragment.append(...parseFragment(html));
  return fragment;
}

export class DOMParser {
  parseFromString(html: string): Document {
    const document = new Document();
    document.body.append(...parseFragment(String(html ?? '')));
    return document;
  }
}

/** Ставит замену разметки в глобальные имена, если настоящей разметки нет. Возвращает true, если поставила. */
export function installDom(target: Any): boolean {
  if (typeof target.document?.createElement === 'function' && target.document.body?.nodeType === 1 && !target.__LODGE_DOM__) return false;
  const define = (name: string, value: Any): void => Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
  define('__LODGE_DOM__', true);
  define('document', new Document());
  define('Node', Node);
  define('Text', Text);
  define('Comment', Comment);
  define('Element', Element);
  define('HTMLElement', Element);
  define('DocumentFragment', DocumentFragment);
  define('HTMLTemplateElement', HTMLTemplateElement);
  define('DOMParser', DOMParser);
  define('Document', Document);
  define('HTMLDocument', Document);
  // Частные виды элементов кодом различаются через instanceof: у нас элемент один, поэтому это отдельные пустые классы.
  for (const name of ['HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'HTMLImageElement', 'HTMLFormElement', 'HTMLDivElement', 'HTMLSpanElement', 'HTMLLIElement', 'HTMLUListElement', 'HTMLCanvasElement', 'HTMLVideoElement', 'HTMLTableElement', 'SVGElement']) {
    define(name, class extends Element {});
  }
  return true;
}
