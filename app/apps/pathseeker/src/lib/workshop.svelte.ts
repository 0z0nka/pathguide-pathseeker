import type { BasicActionRequest, BasicActionView, BuildCommand, BuildOptionsRequest, BuildView, ChoiceQuestion, Engine, EngineCommand, ImportNote, ItemCastContext, RollInput, RollPreview, RollRequest, RollResult, SheetView } from '@lodge/core';
import { defaultShardAllocation, defaultSpellVariant, evaluateFlatChecks, forceBarrageTotalShards, makeFlatCheckFailedResult } from '@lodge/core';
import { fixActorSpells } from '@lodge/data';
import type { PhoneCard, PhoneLinkTarget, PhoneRollActionResponse, PhoneRollPreview } from '@lodge/sync';
import type { BuilderApi } from '@lodge/ui';
import { newCharacterId, type CharacterBrief } from './characters';
import { characters } from './characters-db';
import { connection } from './connection.svelte';
import { log } from './diagnostics';
import { game } from './game.svelte';
import { localCard, localCardBySlug, localItemCard, localLinks } from './local-cards';
import { rules } from './rules.svelte';
import { nextPaint } from './ui.svelte';

/**
 * «Свои персонажи» на телефоне : список, конструктор и лист
 * без ноутбука и без интернета. Персонажи лежат в базе телефона; открытый персонаж живёт в движке правил
 * (том же, что считает листы в Ложе) и после каждого выбора записывается в базу целиком.
 *
 * В движке держится один персонаж — тот, что открыт: память телефона не резиновая.
 */
type Json = Record<string, unknown>;

const STRICT_KEY = 'pathseeker.strictBuild';
const FREE_ARCHETYPE = 'freeArchetypeVariant';
const PERSIST_NO_UNDO = new Set(['freeArchetype', 'addCompanion', 'removeCompanion', 'companionStage', 'companionSubtype', 'companionAbility', 'toggleManifest']);

/** Герой, связанный с персонажем кампании Ложи: откуда он и как подписать. */
export interface HeroLink {
  lodgeId: string;
  lodgeName: string;
  actorId: string;
  campaign: string;
  at: number;
}

function readStrict(): boolean {
  try {
    return localStorage.getItem(STRICT_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Файл персонажа — в том же виде, в каком его держит движок и читает Ложа («Из файла…»). */
export function isCharacterFile(data: unknown): data is Json {
  if (typeof data !== 'object' || data === null) return false;
  const doc = data as Json;
  return doc['type'] === 'character' && typeof doc['system'] === 'object' && doc['system'] !== null && Array.isArray(doc['items']);
}

class Workshop {
  list = $state<CharacterBrief[]>([]);
  loaded = $state(false);
  /** Персонаж, открытый в движке правил. */
  openId = $state<string | null>(null);
  openName = $state('');
  /** Кого сейчас показываем на листе (сам герой или его фамильяр/спутник). Конструктор всегда меняет хозяина (openId). */
  activeActorId = $state<string | null>(null);
  companions = $state<{ id: string; name: string; kind: string }[]>([]);
  /** Открыт ли конструктор (true) или лист персонажа (false); хранится в workshop, чтобы не сбрасывалось при переходе на другие вкладки. */
  building = $state(false);
  sheet = $state<SheetView | null>(null);
  links = $state<Record<string, PhoneLinkTarget | null>>({});
  /** Меняется при каждом изменении открытого персонажа: по нему конструктор перечитывает его. */
  stamp = $state(0);
  /** Что сейчас делается: «Запускаю движок правил…»; пусто — ничего. */
  working = $state('');
  error = $state('');
  /** Вопрос правил («выбери божество»), на который ждут ответа. */
  question = $state<ChoiceQuestion | null>(null);
  /** Строгий конструктор — настройка телефона (по умолчанию включён). */
  strict = $state(readStrict());
  /** Отчёт последнего импорта из Pathbuilder: что не перенеслось. */
  importReport = $state<ImportNote[] | null>(null);
  /** Что сказать игроку после отправки персонажа или ответа Ведущего. */
  notice = $state('');
  /** Итог последней выполненной команды (например, бросок лечения). */
  lastNote = $state('');

  /**
   * Связь с Ложей — её ведёт hero-sync. linkOf — с каким персонажем кампании связан герой;
   * editBlock — почему героя сейчас менять нельзя (Ведущий выбирает версию); onPersist — герой изменился:
   * разница уходит в Ложу; onRemove — героя удалили.
   */
  linkOf: (ownId: string) => HeroLink | null = () => null;
  editBlock: (ownId: string) => string | null = () => null;
  onPersist: ((ownId: string, before: Json, after: Json) => void) | null = null;
  onRemove: ((ownId: string) => void) | null = null;
  onOpenSpellCard: ((card: { uuid: string; rank: number | null }) => void) | null = null;

  private engine: Engine | null = null;
  private origin: 'own' | 'lodge' = 'own';
  private answer: ((index: number | null) => void) | null = null;
  /** Открытый герой, каким он записан в базе телефона: от него считается разница для Ложи. */
  private saved: Json | null = null;
  private opQueue: Promise<unknown> = Promise.resolve();

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.opQueue.catch(() => undefined).then(job);
    this.opQueue = run;
    return run;
  }

  /** Через это экран конструктора говорит с движком на этой же странице. */
  readonly api: BuilderApi = {
    view: async () => this.need().build(this.id()),
    options: async (request: BuildOptionsRequest) => this.need().buildOptions(this.id(), request),
    command: (command: BuildCommand) =>
      this.serial(async () => {
        const engine = this.need();
        const blocked = this.editBlock(this.id());
        if (blocked) return { ok: false, error: blocked };
        // Свободный архетип у героя из кампании — как настройка кампании.
        if (command.type === 'freeArchetype' && this.linkOf(this.id())) return { ok: false, error: 'Свободный архетип у персонажа кампании задаёт Ведущий настройкой кампании' };
        const result = await engine.buildCommand(this.id(), command);
        if (result.ok && command.type === 'removeCompanion' && this.activeActorId === command.companionId) {
          this.activeActorId = this.openId;
        }
        // Свободный архетип у каждого персонажа свой: настройку системы меняем вслед за галочкой.
        if (result.ok && command.type === 'freeArchetype') await engine.setSetting(FREE_ARCHETYPE, command.value === true);
        if (result.undo || PERSIST_NO_UNDO.has(command.type)) await this.persist();
        for (const problem of engine.takeProblems().slice(0, 5)) log.add('warn', `Движок правил: ${problem.where}: ${problem.message}`);
        return { ok: result.ok, error: result.error };
      }),
  };

  private need(): Engine {
    if (!this.engine || !this.openId) throw new Error('Персонаж не открыт');
    return this.engine;
  }

  private id(): string {
    return this.openId ?? '';
  }

  async refresh(): Promise<void> {
    try {
      this.list = await characters.list();
    } catch (error) {
      this.error = `Список персонажей не читается: ${(error as Error).message}`;
    }
    this.loaded = true;
  }

  setStrict(value: boolean): void {
    this.strict = value;
    try {
      localStorage.setItem(STRICT_KEY, value ? '1' : '0');
    } catch {
      // не сохранилось — до перезапуска всё равно действует
    }
    if (this.engine) this.engine.options = { ...this.engine.options, strictBuild: value };
    this.stamp++;
  }

  async refreshAmmoSettings(): Promise<void> {
    if (!this.engine || !this.openId) return;
    this.engine.options = {
      ...this.engine.options,
      ammoReloadModeForActor: () => ({
        enabled: game.settings.trackAmmoReload,
        strict: game.settings.strictAmmoReload,
      }),
      shouldKeepSpentBombs: () => game.settings.keepSpentBombs,
    };
    await this.redraw();
  }

  private async start(silent = false): Promise<Engine> {
    if (!silent) this.working = rules.state === 'ready' ? 'Открываю…' : 'Запускаю движок правил — несколько секунд…';
    const engine = await rules.start();
    rules.onAsk = (question) => this.ask(question);
    engine.options = {
      ...engine.options,
      strictBuild: this.strict,
      ammoReloadModeForActor: () => ({
        enabled: game.settings.trackAmmoReload,
        strict: game.settings.strictAmmoReload,
      }),
      shouldKeepSpentBombs: () => game.settings.keepSpentBombs,
    };
    this.engine = engine;
    return engine;
  }

  private ask(question: ChoiceQuestion): Promise<number | null> {
    // Спросить некого (конструктор закрыт) — берём первый вариант, как делала проба.
    if (!this.openId) return Promise.resolve(0);
    return new Promise((resolve) => {
      this.answer = resolve;
      this.question = question;
    });
  }

  answerQuestion(index: number | null): void {
    const resolve = this.answer;
    this.answer = null;
    this.question = null;
    resolve?.(index);
  }

  /**
   * Кладёт персонажа в движок (прежнего убирает) и показывает его. save — сразу записать то, что получилось
   * у движка; у героя из кампании — нет: просто открыть его не значит изменить (копии не должны разойтись).
   */
  private async show(data: Json, origin: 'own' | 'lodge', save = true, silent = false): Promise<void> {
    const engine = await this.start(silent);
    engine.clear();
    const flags = (data['flags'] as { lodge?: { freeArchetype?: boolean } } | undefined)?.lodge;
    await engine.setSetting(FREE_ARCHETYPE, flags?.freeArchetype === true);
    const id = await engine.create(fixActorSpells(structuredClone(data)), { keepId: true });
    await engine.ensureCompanions(id);
    this.origin = origin;
    this.openId = id;
    this.activeActorId = id;
    this.saved = data['_id'] === id ? structuredClone(data) : null;
    // Учёт навыков конструктора сверяется с тем, что уже есть у персонажа (файл, лист от Ведущего).
    await engine.reconcileBuild(id);
    if (save) await this.persist();
    else await this.redraw();
    for (const problem of engine.takeProblems().slice(0, 5)) log.add('warn', `Движок правил: ${problem.where}: ${problem.message}`);
  }

  private guard(action: () => Promise<void>): Promise<boolean> {
    return this.serial(async () => {
      this.error = '';
      try {
        await action();
        return true;
      } catch (error) {
        this.error = (error as Error).message;
        log.add('error', `Свои персонажи: ${this.error}`);
        return false;
      } finally {
        this.working = '';
      }
    });
  }

  /** Новый пустой персонаж: сразу открывается в конструкторе. */
  create(name: string): Promise<boolean> {
    return this.guard(async () => {
      const engine = await this.start();
      engine.clear();
      await engine.setSetting(FREE_ARCHETYPE, false);
      this.origin = 'own';
      this.openId = await engine.createCharacter(name);
      this.activeActorId = this.openId;
      this.building = true;
      await this.persist();
    });
  }

  open(id: string): Promise<boolean> {
    return this.guard(async () => {
      const brief = this.list.find((item) => item.id === id) ?? (await characters.list()).find((item) => item.id === id);
      const data = await characters.load(id);
      if (!data) throw new Error('Этого персонажа в памяти телефона уже нет');
      this.building = false;
      await this.show(data, brief?.origin ?? 'own', !this.linkOf(id));
    });
  }

  /** Открыть героя, если он ещё не открыт (лист без связи меняет его копию на телефоне). */
  async ensureOpen(id: string): Promise<boolean> {
    if (this.openId === id && this.engine) return true;
    return this.open(id);
  }

  /** Подготовить данные конструктора (с паузой на отрисовку спиннера перед синхронной сборкой BuildView). */
  async prepareBuilder(id?: string): Promise<BuildView | null> {
    if (id && !(await this.ensureOpen(id))) return null;
    if (!this.engine || !this.openId) return null;
    await nextPaint();
    return this.engine.build(this.id());
  }

  /** Копия героя пришла из Ложи: если он открыт — обновить тихо, не дёргая интерфейс баннером «Открываю…». */
  async reload(id: string, data: Json): Promise<void> {
    await this.guard(async () => {
      if (this.openId !== id || !this.engine) return;
      const prevActive = this.activeActorId;
      await this.show(data, this.origin, false, true);
      if (prevActive && prevActive !== id && this.engine?.has(prevActive)) {
        this.activeActorId = prevActive;
        await this.redraw();
      }
    });
  }

  /** Закрывает открытого персонажа (он уже записан) и освобождает движок. */
  close(): void {
    this.answerQuestion(null);
    this.engine?.clear();
    this.openId = null;
    this.activeActorId = null;
    this.companions = [];
    this.building = false;
    this.saved = null;
    this.sheet = null;
    this.links = {};
    void this.refresh();
  }

  /** Записывает открытого персонажа в базу телефона и перерисовывает его лист. */
  private async persist(): Promise<void> {
    const engine = this.need();
    const id = this.id();
    const summary = engine.summary(id);
    const after = engine.source(id);
    const before = this.saved;
    await characters.save({ id, name: summary.name, level: summary.level ?? 1, summary: summary.line, img: summary.img, origin: this.origin }, after);
    this.saved = after;
    // Герой из кампании: правка уходит в Ложу разницей (без связи — сверится при встрече).
    if (before) this.onPersist?.(id, before, after);
    await this.redraw();
  }

  get ready(): boolean {
    return Boolean(this.engine && this.openId);
  }

  private async redraw(): Promise<void> {
    const engine = this.need();
    const id = this.id();
    this.companions = engine.companionsOf(id).map((c) => ({ id: c.id, name: c.name, kind: c.kind }));
    const targetId = this.activeActorId && engine.has(this.activeActorId) ? this.activeActorId : id;
    this.activeActorId = targetId;
    this.openName = engine.summary(id).name;
    const rawSheet = await engine.sheet(targetId);
    const sheet: SheetView =
      this.origin === 'lodge'
        ? {
            ...rawSheet,
            afflictions: (rawSheet.afflictions ?? []).map((aff) =>
              aff.revealed
                ? aff
                : {
                    ...aff,
                    name: 'Неизвестный недуг',
                    dc: 0,
                    stage: 0,
                    stageCount: 0,
                    stageText: '',
                    nextSaveText: '',
                    virulent: false,
                  },
            ),
            effects: rawSheet.effects.map((eff) =>
              eff.name && eff.slug === 'internal-affliction-speed'
                ? { ...eff, name: 'Неизвестный недуг' }
                : eff,
            ),
            speeds: rawSheet.speeds.map((sp) =>
              sp.breakdown && (rawSheet.afflictions ?? []).some((a) => !a.revealed)
                ? {
                    ...sp,
                    breakdown: (rawSheet.afflictions ?? []).reduce(
                      (txt, a) => (!a.revealed && a.name ? txt.replaceAll(a.name, 'Неизвестный недуг') : txt),
                      sp.breakdown,
                    ),
                  }
                : sp,
            ),
          }
        : rawSheet;
    this.sheet = sheet;
    const actionTexts = Object.values(sheet.actions).flatMap((list) => list.map((action) => action.description ?? ''));
    this.links = localLinks([...sheet.texts.map((item) => item.html), ...actionTexts]);
    this.stamp++;
  }

  async selectActor(actorId: string): Promise<void> {
    if (!this.engine || !this.openId || !this.engine.has(actorId)) return;
    if (this.activeActorId === actorId) return;
    this.activeActorId = actorId;
    if (actorId !== this.openId) this.building = false;
    await this.redraw();
  }

  remove(id: string): Promise<boolean> {
    return this.guard(async () => {
      if (this.openId === id) this.close();
      await characters.remove(id);
      this.onRemove?.(id);
      await this.refresh();
    });
  }

  duplicate(id: string): Promise<boolean> {
    return this.guard(async () => {
      await characters.duplicate(id);
      await this.refresh();
    });
  }

  /** Данные персонажа для файла. */
  async fileOf(id: string): Promise<{ name: string; text: string } | null> {
    const data = this.openId === id && this.engine ? this.engine.source(id) : await characters.load(id);
    if (!data) return null;
    return { name: String(data['name'] ?? 'personazh'), text: JSON.stringify(data, null, 2) };
  }

  /**
   * Персонаж из файла: кладётся отдельной записью (свой идентификатор), прежние не трогает.
   * Файл Pathbuilder (часть 6.3) собирается конструктором заново; что не перенеслось — в отчёте импорта.
   */
  importFile(text: string): Promise<boolean> {
    return this.guard(async () => {
      let data: unknown;
      try {
        data = JSON.parse(text.replace(/^﻿/, ''));
      } catch {
        throw new Error('Файл не читается: это не файл персонажа');
      }
      this.importReport = null;
      if (typeof data === 'object' && data !== null && 'build' in data && 'success' in data) {
        this.working = 'Собираю персонажа по файлу Pathbuilder — до полуминуты…';
        const engine = await this.start();
        engine.clear();
        await engine.setSetting(FREE_ARCHETYPE, false);
        this.working = 'Собираю персонажа по файлу Pathbuilder — до полуминуты…';
        const { actorId, companionIds, report } = await engine.importPathbuilder(data, {
          // Свободный архетип на телефоне — у каждого персонажа свой.
          freeArchetype: async (value) => {
            await engine.setSetting(FREE_ARCHETYPE, value);
            return true;
          },
        });
        this.origin = 'own';
        this.openId = actorId;
        await engine.ensureCompanions(actorId);
        this.activeActorId = actorId;
        this.building = false;
        await this.persist();
        this.importReport = report;
        for (const problem of engine.takeProblems().slice(0, 5)) log.add('warn', `Движок правил: ${problem.where}: ${problem.message}`);
        log.add('info', `Импорт из Pathbuilder: «${this.openName}»${companionIds.length ? `, спутников: ${companionIds.length}` : ''}, в отчёте ${report.length}`);
        await this.refresh();
        return;
      }
      if (!isCharacterFile(data)) throw new Error('В файле нет персонажа: нужен файл, сохранённый из Путеискателя или Ложи, или файл Pathbuilder.');
      this.building = false;
      await this.show({ ...data, _id: newCharacterId() }, 'own');
      await this.refresh();
    });
  }

  // --- Подключение своего персонажа к Ложе (часть 6.3) ---

  /**
   * Свой персонаж — на ноутбук Ведущего: первый раз в кампании появляется его копия, и телефон показывает её
   * лист. Дальше герой и копия держатся вместе: правки идут в обе стороны.
   */
  connectToLodge(id: string): Promise<boolean> {
    return this.guard(async () => {
      this.notice = '';
      const data = this.openId === id && this.engine ? this.engine.source(id) : await characters.load(id);
      if (!data) throw new Error('Этого персонажа в памяти телефона уже нет');
      this.working = 'Отправляю персонажа Ведущему…';
      const name = String(data['name'] ?? 'Персонаж');
      const answer = await connection.sendCharacter(id, name, data);
      if (answer.status === 'rejected') throw new Error(answer.message);
      this.notice = answer.message;
    });
  }

  /**
   * Переключатель или вещь в листе своего персонажа: меняется сам персонаж,
   * движок телефона пересчитывает числа, персонаж записывается.
   */
  sheetCommand(command: EngineCommand): Promise<boolean> {
    return this.guard(async () => {
      this.lastNote = '';
      const engine = this.need();
      const blocked = this.editBlock(this.id());
      if (blocked) throw new Error(blocked);
      this.working = 'Считаю…';
      const targetId = this.activeActorId && engine.has(this.activeActorId) ? this.activeActorId : this.id();
      const result = await engine.command(targetId, command);
      if (!result.ok) throw new Error(result.error ?? 'Не получилось');
      this.lastNote = result.note ?? '';
      if (result.openSpellCard) this.onOpenSpellCard?.(result.openSpellCard);
      await this.persist();
      for (const problem of engine.takeProblems().slice(0, 5)) log.add('warn', `Движок правил: ${problem.where}: ${problem.message}`);
    });
  }

  /** Описание: записи библиотеки по ссылке или того, что есть у открытого персонажа. */
  card(request: { itemId?: string; uuid?: string; slug?: string; rank?: number; actorId?: string }): PhoneCard | null {
    const targetId =
      request.actorId && this.engine?.has(request.actorId)
        ? request.actorId
        : this.activeActorId && this.engine?.has(this.activeActorId)
          ? this.activeActorId
          : this.openId;
    if (request.itemId && this.engine && targetId) {
      const uuid = `Actor.${targetId}.Item.${request.itemId}`;
      const fctx = this.engine.formulaContext(targetId, request.itemId);
      const actionEffect = this.engine.actionEffectForItem(targetId, request.itemId);
      // Заклинание — сразу на своём ранге : движок телефона накладывает усиление сам.
      const heightened = this.engine.spellAtRank(targetId, request.itemId, typeof request.rank === 'number' ? request.rank : null);
      if (heightened) return localItemCard(heightened.source, uuid, { rank: heightened.rank, baseRank: heightened.baseRank, damage: heightened.damage }, fctx);
      const item = this.engine.item(targetId, request.itemId);
      if (item) return localItemCard(item, uuid, null, fctx, actionEffect);
    }
    if (request.uuid) {
      const hit = localCard(request.uuid, typeof request.rank === 'number' ? request.rank : null);
      if (hit) return hit;
    }
    return request.slug ? localCardBySlug(request.slug) : null;
  }

  // --- Оффлайн-броски и действия для экрана «Герои» и автономного режима ---

  private rollActorId(actorId?: string | null): string {
    const engine = this.need();
    if (actorId && engine.has(actorId)) return actorId;
    if (this.activeActorId && engine.has(this.activeActorId)) return this.activeActorId;
    return this.id();
  }

  private async resolveOfflineSpellVariant(
    actorId: string,
    request: RollRequest,
    targetsCount: number,
  ): Promise<{ overlayId?: string | null; actions?: 1 | 2 | 3 | null; variantId?: string | null; maxTargets?: number | null; slug?: string | null; rank?: number }> {
    if (request.kind !== 'spell-attack' && request.kind !== 'spell-damage') return {};
    const sheet = this.sheet?.id === actorId ? this.sheet : await this.engine?.sheet(actorId);
    let foundSpell: import('@lodge/core').SpellView | null = null;
    for (const entry of sheet?.spellcasting?.entries ?? []) {
      for (const group of entry.groups) {
        if (typeof request.rank === 'number' && group.rank !== request.rank) continue;
        for (const sp of group.spells) {
          if (sp && sp.id === request.spellId) {
            foundSpell = sp;
            break;
          }
        }
        if (foundSpell) break;
      }
      if (foundSpell) break;
    }
    if (!foundSpell && request.itemCast) {
      const itemSp = sheet?.spellcasting?.items
        ?.find((it) => it.itemId === request.itemCast!.itemId)
        ?.spells?.find((s) => s.uuid === request.itemCast!.spellUuid);
      if (itemSp) {
        foundSpell = {
          id: itemSp.uuid ?? request.spellId,
          name: itemSp.name,
          rank: itemSp.rank,
          variants: itemSp.variants ?? [],
          maxTargets: itemSp.maxTargets ?? null,
          slug: itemSp.slug ?? null,
        } as unknown as import('@lodge/core').SpellView;
      } else {
        const actSp = sheet?.itemActivations?.find(
          (a) => a.itemId === request.itemCast!.itemId && a.spell?.uuid === request.itemCast!.spellUuid,
        )?.spell;
        if (actSp) {
          foundSpell = {
            id: actSp.uuid ?? request.spellId,
            name: actSp.name,
            rank: actSp.rank,
            variants: actSp.variants ?? [],
            maxTargets: actSp.maxTargets ?? null,
            slug: actSp.slug ?? null,
          } as unknown as import('@lodge/core').SpellView;
        }
      }
    }
    const variants = foundSpell?.variants ?? [];
    if (!variants.length) {
      return {
        overlayId: request.overlayId ?? null,
        actions: request.actions ?? null,
        variantId: request.variantId ?? null,
        maxTargets: foundSpell?.maxTargets ?? null,
        slug: foundSpell?.slug ?? null,
        rank: foundSpell?.rank ?? request.rank ?? 1,
      };
    }
    const chosen =
      (request.variantId ? variants.find((v) => v.id === request.variantId) : null) ??
      (request.actions ? variants.find((v) => v.actions === request.actions && (!request.overlayId || v.overlayId === request.overlayId)) : null) ??
      (request.overlayId ? variants.find((v) => v.overlayId === request.overlayId) : null) ??
      defaultSpellVariant(variants, targetsCount);
    return {
      overlayId: chosen?.overlayId ?? null,
      actions: chosen?.actions ?? null,
      variantId: chosen?.id ?? null,
      maxTargets: chosen?.maxTargets ?? foundSpell?.maxTargets ?? null,
      slug: foundSpell?.slug ?? null,
      rank: foundSpell?.rank ?? request.rank ?? 1,
    };
  }

  async previewRoll(
    actorId: string,
    request: RollRequest,
    opts: { entryId?: string; slot?: number | null; targetIds?: string[]; hideVariants?: boolean } = {},
  ): Promise<PhoneRollPreview | null> {
    if (!this.engine) return null;
    const id = this.rollActorId(actorId);
    const targets = (opts.targetIds ?? []).filter((tid) => this.engine!.has(tid));
    const isSpell = request.kind === 'spell-attack' || request.kind === 'spell-damage';
    const resolved = isSpell ? await this.resolveOfflineSpellVariant(id, request, targets.length) : {};
    const firstTarget = targets[0] ?? ('targetId' in request ? request.targetId ?? null : null);
    const reqWithVariant = {
      ...request,
      ...(firstTarget ? { targetId: firstTarget } : {}),
      ...(resolved.variantId !== undefined ? { variantId: resolved.variantId } : {}),
      ...(resolved.overlayId !== undefined ? { overlayId: resolved.overlayId } : {}),
      ...(resolved.actions !== undefined ? { actions: resolved.actions } : {}),
      ...(opts.entryId ? { entryId: opts.entryId } : {}),
      ...(opts.slot !== undefined ? { slot: opts.slot } : {}),
    } as RollRequest;
    const preview: RollPreview | null = await this.engine.previewRoll(id, reqWithVariant, { ignoreMap: true });
    if (!preview) return null;
    const { situation: _s, ...rest } = preview;
    let selectedVariantId = resolved.variantId ?? rest.selectedVariantId ?? null;
    if (isSpell && rest.variants?.length && !selectedVariantId) {
      selectedVariantId = defaultSpellVariant(rest.variants, targets.length)?.id ?? rest.variants[0]!.id;
    }
    return {
      ...rest,
      dcHidden: false,
      secret: Boolean(rest.secret),
      ...(targets.length ? { targets: targets.map((tid) => ({ id: tid, name: this.engine!.summary(tid).name })) } : {}),
      ...(request.kind === 'spell-attack' ? { showMapPicker: true, map: (((Math.max(1, request.attackNumber ?? 1) - 1) as 0 | 1 | 2)) } : {}),
      ...(selectedVariantId ? { selectedVariantId } : {}),
      ...(opts.hideVariants ? { hideVariants: true } : {}),
      ...(isSpell
        ? request.itemCast && request.itemCast.rank > 0 && !request.itemCast.alreadySpent
          ? { canSpendSlot: true, spendSlot: true }
          : { canSpendSlot: false, spendSlot: false }
        : {}),
    };
  }

  async roll(actorId: string, request: RollRequest, input?: RollInput, targetIds?: string[]): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const cleanTargets = (targetIds ?? []).filter((tid) => this.engine!.has(tid));
    let effective = { ...request };
    if (input?.map !== undefined) {
      if (effective.kind === 'strike') effective = { ...effective, variant: input.map };
      else if (effective.kind === 'spell-attack') effective = { ...effective, attackNumber: input.map + 1 };
    }
    let offlineSpellInfo: { maxTargets?: number | null; slug?: string | null; rank?: number; actions?: 1 | 2 | 3 | null } = {};
    if (effective.kind === 'spell-attack' || effective.kind === 'spell-damage') {
      if (input && (input.variantId !== undefined || input.overlayId !== undefined || input.actions !== undefined)) {
        effective = {
          ...effective,
          ...(input.variantId !== undefined ? { variantId: input.variantId } : {}),
          ...(input.overlayId !== undefined ? { overlayId: input.overlayId } : {}),
          ...(input.actions !== undefined ? { actions: input.actions } : {}),
        };
      } else {
        const resolved = await this.resolveOfflineSpellVariant(id, effective, cleanTargets.length);
        effective = {
          ...effective,
          ...(resolved.variantId !== undefined ? { variantId: resolved.variantId } : {}),
          ...(resolved.overlayId !== undefined ? { overlayId: resolved.overlayId } : {}),
          ...(resolved.actions !== undefined ? { actions: resolved.actions } : {}),
        };
      }
      offlineSpellInfo = await this.resolveOfflineSpellVariant(id, effective, cleanTargets.length);
      const isForceBarrageDamage = effective.kind === 'spell-damage' && offlineSpellInfo.slug === 'force-barrage';
      if (!isForceBarrageDamage && offlineSpellInfo.maxTargets && cleanTargets.length > offlineSpellInfo.maxTargets) {
        return { ok: false, error: `Выбрано ${cleanTargets.length} целей, а этот вариант рассчитан максимум на ${offlineSpellInfo.maxTargets}` };
      }
    }

    const rayMax = offlineSpellInfo.maxTargets ?? 3;
    const rayCount =
      effective.kind === 'spell-attack' && cleanTargets.length === 0 && input?.rayCount && input.rayCount > 1
        ? Math.max(1, Math.min(rayMax, Math.trunc(input.rayCount)))
        : 0;

    let forceBarragePlan: { targetId: string; shards: number }[] | null = null;
    if (effective.kind === 'spell-damage' && offlineSpellInfo.slug === 'force-barrage' && cleanTargets.length >= 2) {
      const castRank = Math.max(1, Number(effective.rank ?? offlineSpellInfo.rank ?? 1) || 1);
      const fbActions =
        effective.actions === 1 || effective.actions === 2 || effective.actions === 3
          ? effective.actions
          : 1;
      const totalShards = forceBarrageTotalShards(castRank, fbActions);
      const alloc = input?.shardAllocation ?? defaultShardAllocation(cleanTargets, totalShards);
      let sum = 0;
      const entries: { targetId: string; shards: number }[] = [];
      for (const tid of cleanTargets) {
        const cnt = Math.max(0, Math.trunc(Number(alloc[tid] ?? 0) || 0));
        sum += cnt;
        if (cnt > 0) entries.push({ targetId: tid, shards: cnt });
      }
      if (sum !== totalShards || !entries.length) {
        return { ok: false, error: `Нужно распределить ровно ${totalShards} стрел по целям (сейчас ${sum})` };
      }
      forceBarragePlan = entries;
    }

    if (!forceBarragePlan && cleanTargets.length <= 1 && rayCount <= 1) {
      const singleTarget = cleanTargets[0] ?? ('targetId' in effective ? effective.targetId ?? null : null);
      const singleReq = singleTarget ? ({ ...effective, targetId: singleTarget } as RollRequest) : effective;
      const res = await this.engine.roll(id, singleReq, { input: input ?? {}, interactive: false, ignoreMap: true });
      if (
        res.ok &&
        res.result &&
        (singleReq.kind === 'spell-attack' || singleReq.kind === 'spell-damage') &&
        singleReq.itemCast &&
        input?.spendSlot !== false &&
        singleReq.itemCast.rank > 0
      ) {
        const ic = input?.staffPayMode
          ? { ...singleReq.itemCast, staffPayMode: input.staffPayMode, spontaneousEntryId: input.spontaneousEntryId ?? singleReq.itemCast.spontaneousEntryId ?? null }
          : singleReq.itemCast;
        await this.engine.consumeItemCast(id, ic);
      }
      await this.persist();
      const canHeroReroll =
        Boolean(res.ok && res.result?.kind === 'check' && !res.result.secret && (res.result.outcome === 'failure' || res.result.outcome === 'criticalFailure') && (this.sheet?.heroPoints?.value ?? 0) > 0);
      const flatReroll =
        canHeroReroll && res.result?.kind === 'check' && res.result.flatCheckFailed
          ? {
              actionKind: 'roll' as const,
              failed: res.result.flatCheckFailed,
              passedBefore: (res.result.flatChecks ?? []).filter((fc) => fc.passed),
              remaining: res.flatCheckRemaining ?? [],
              request: singleReq,
              input: { ...(input ?? {}), spendSlot: false },
              targetId: singleTarget,
              targetIds: singleTarget ? [singleTarget] : [],
            }
          : null;
      return {
        ok: res.ok,
        ...(res.result ? { result: res.result } : {}),
        ...(res.result?.kind === 'check' && res.result.secret ? { secret: true } : {}),
        ...(canHeroReroll ? { canHeroReroll: true } : {}),
        ...(flatReroll ? { flatReroll } : {}),
        ...(res.error ? { error: res.error } : {}),
      };
    }

    const loopTargets: (string | null)[] = forceBarragePlan
      ? forceBarragePlan.map((e) => e.targetId)
      : cleanTargets.length > 0
        ? cleanTargets
        : Array.from({ length: rayCount }, () => null);
    const multiResults: import('@lodge/sync').PhoneRollOutcomeItem[] = [];
    for (let i = 0; i < loopTargets.length; i++) {
      const tid = loopTargets[i] ?? null;
      const shardCount = forceBarragePlan?.[i]?.shards ?? null;
      const tKey = tid ?? (rayCount > 1 ? `ray:${i}` : 'none');
      const dice = input?.perTargetDice?.[tKey] ?? (i === 0 ? input?.dice : undefined);
      const tInput: RollInput = { ...(input ?? {}), ...(dice ? { dice } : { dice: undefined }) };
      let tReq = tid ? ({ ...effective, targetId: tid } as RollRequest) : effective;
      if (shardCount !== null && tReq.kind === 'spell-damage') {
        tReq = { ...tReq, shards: shardCount };
      }
      const res = await this.engine.roll(id, tReq, { input: tInput, interactive: false, ignoreMap: true });
      if (!res.ok || !res.result) {
        if (multiResults.length === 0) return { ok: false, error: res.error ?? 'Бросок не состоялся' };
        continue;
      }
      const baseName = tid ? this.engine.summary(tid).name : rayCount > 1 ? `Луч ${i + 1}` : null;
      multiResults.push({
        targetId: tid,
        targetName: shardCount !== null && baseName ? `${baseName} (${shardCount} сн.)` : baseName,
        result: res.result,
        ...(res.result.kind === 'check' && !res.result.secret && (res.result.outcome === 'failure' || res.result.outcome === 'criticalFailure') && (this.sheet?.heroPoints?.value ?? 0) > 0
          ? { canHeroReroll: true }
          : {}),
      });
    }
    await this.persist();
    if (multiResults.length > 0 && 'itemCast' in effective && effective.itemCast && !effective.itemCast.alreadySpent && input?.spendSlot !== false) {
      await this.engine.consumeItemCast(id, effective.itemCast);
      await this.persist();
    }
    const primary = multiResults[0]!.result;
    return {
      ok: true,
      result: primary,
      ...(multiResults.length > 1 ? { multiResults } : {}),
      canHeroReroll: multiResults.some((item) => item.canHeroReroll),
    };
  }

  basicActions(actorId: string): BasicActionView[] {
    if (!this.engine) return [];
    return this.engine.basicActions(this.rollActorId(actorId));
  }

  async previewBasicAction(actorId: string, request: BasicActionRequest): Promise<PhoneRollPreview | null> {
    if (!this.engine) return null;
    const id = this.rollActorId(actorId);
    const preview = await this.engine.previewBasicAction(id, request, { ignoreMap: true });
    if (!preview) return null;
    const { situation: _s, ...rest } = preview;
    const actionView = this.engine.basicActions(id).find((a) => a.key === request.key);
    const targets = request.targetIds?.length
      ? request.targetIds.map((tid) => ({ id: tid, name: this.engine!.has(tid) ? this.engine!.summary(tid).name : 'Цель' }))
      : rest.targets;
    return {
      ...rest,
      ...(targets ? { targets } : {}),
      dcHidden: false,
      secret: Boolean(actionView?.secret || rest.secret),
    };
  }

  private canHeroReroll(result?: RollResult | null): boolean {
    if (!result || result.kind !== 'check' || result.secret) return false;
    if (result.outcome !== 'failure' && result.outcome !== 'criticalFailure') return false;
    return (this.sheet?.heroPoints?.value ?? 0) > 0;
  }

  async basicAction(actorId: string, request: BasicActionRequest, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const effective = input?.map !== undefined ? { ...request, map: input.map } : request;
    const res = await this.engine.basicAction(id, effective, { interactive: false, input: input ?? {}, ignoreMap: true });
    await this.persist();
    const canHero = this.canHeroReroll(res.result);
    const flatReroll =
      canHero && res.result?.kind === 'check' && res.result.flatCheckFailed
        ? {
            actionKind: 'basic-action' as const,
            failed: res.result.flatCheckFailed,
            passedBefore: (res.result.flatChecks ?? []).filter((fc) => fc.passed),
            remaining: res.flatCheckRemaining ?? [],
            request: effective,
            input: input ?? {},
            targetId: effective.targetId ?? null,
          }
        : null;
    return {
      ok: res.ok,
      ...(res.result ? { result: res.result } : {}),
      ...(canHero ? { canHeroReroll: true } : {}),
      ...(flatReroll ? { flatReroll } : {}),
      ...(res.note ? { note: res.note } : {}),
      ...(res.notes ? { notes: res.notes } : {}),
      ...(res.error ? { error: res.error } : {}),
    };
  }

  async useAction(actorId: string, itemId: string, targetIds?: string[], unstableDie?: number): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.useAction(id, itemId, {
      ...(targetIds?.length ? { targetIds } : {}),
      interactive: false,
      ...(typeof unstableDie === 'number' ? { unstableDie } : {}),
    });
    if (res.cancelled) return { ok: false, error: '' };
    await this.persist();
    const parts = [
      ...(res.use?.selfEffect ? [`+ ${res.use.selfEffect}`] : []),
      ...(res.use?.frequency ? [`осталось: ${res.use.frequency}`] : []),
      ...(res.use?.hint ? [res.use.hint] : []),
    ];
    return {
      ok: res.ok,
      ...(res.use ? { note: parts.length ? `${res.use.name}: ${parts.join(' · ')}` : res.use.name } : {}),
      ...(res.error ? { error: res.error } : {}),
    };
  }

  async inventorOverdrive(actorId: string, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.command(id, { type: 'inventorOverdrive' }, { input: input ?? {}, interactive: false });
    await this.persist();
    return {
      ok: res.ok,
      ...(res.rollResult ? { result: res.rollResult } : {}),
      ...(res.note ? { note: res.note } : {}),
      canHeroReroll: this.canHeroReroll(res.rollResult ?? null),
      ...(res.error ? { error: res.error } : {}),
    };
  }

  async inventorExplode(actorId: string, payload: Record<string, unknown>, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const targetIds = Array.isArray(payload['targetIds']) ? payload['targetIds'].map(String) : undefined;
    const unstableDie =
      typeof payload['unstableDie'] === 'number' && Number.isFinite(payload['unstableDie'])
        ? Math.trunc(payload['unstableDie'])
        : undefined;
    const res = await this.engine.command(
      id,
      { type: 'inventorExplode', ...(targetIds ? { targetIds } : {}) },
      { input: input ?? {}, interactive: false, ...(unstableDie !== undefined ? { unstableDie } : {}) },
    );
    await this.persist();
    return {
      ok: res.ok,
      ...(res.rollResult ? { result: res.rollResult } : {}),
      ...(res.note ? { note: res.note } : {}),
      ...(res.error ? { error: res.error } : {}),
    };
  }

  async previewItemActivation(
    actorId: string,
    itemId: string,
    activationId: string,
    targetId?: string | null,
    forceDialog = false,
  ): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const act = this.engine.getItemActivation(id, itemId, activationId);
    if (!act) return { ok: false, error: 'Активация предмета не найдена' };
    if (!act.ready) return { ok: false, error: act.readyHint ?? 'Предмет нельзя активировать сейчас' };
    if (act.exhausted) return { ok: false, error: 'Использования этой активации исчерпаны' };
    const flatChecks = this.engine.detectItemCastFlatChecks(id, itemId, false, targetId ? [targetId] : [], activationId);
    const hasRoll = Boolean(act.roll && !act.roll.fullRestore);
    const allowAlly = Boolean(act.allowAllyTarget);
    const allies = allowAlly
      ? this.engine
          .list()
          .filter((a) => a.id === id || (a.alliance !== 'opposition' && (a.alliance === 'party' || a.type === 'character' || a.masterId === id)))
          .map((a) => ({ id: a.id, name: a.id === id ? `${a.name} (себя)` : a.name }))
      : [];
    const smartRecipient = allowAlly
      ? (targetId && allies.some((a) => a.id === targetId && a.id !== id) ? targetId : id)
      : (targetId ?? id);
    if (!hasRoll && !flatChecks.length && !(allowAlly && forceDialog && allies.length > 1)) return { ok: true };
    if (hasRoll && act.roll) {
      const request=this.engine.activationRollRequest(id,itemId,act.itemName,act.roll,smartRecipient);
      const preview = await this.previewRoll(actorId,request);
      if (!preview) return { ok: false, error: 'Не удалось подготовить бросок активации' };
      if (flatChecks.length) preview.flatChecks = flatChecks;
      if (allies.length > 1) {
        preview.recipientOptions = allies;
        preview.selectedRecipientId = smartRecipient;
      }
      return { ok: true, preview };
    }
    const title = act.name === act.itemName ? act.itemName : `${act.itemName}: ${act.name}`;
    return {
      ok: true,
      preview: {
        kind: 'check',
        actorId: id,
        title,
        modifiers: [],
        total: null,
        formula: null,
        dc: null,
        dcLabel: null,
        target: smartRecipient && this.engine.has(smartRecipient) ? { id: smartRecipient, name: this.engine.summary(smartRecipient).name } : null,
        rollTwice: false,
        dice: [],
        flatChecks,
        dcHidden: false,
        ...(allies.length > 1 ? { recipientOptions: allies, selectedRecipientId: smartRecipient } : {}),
      },
    };
  }

  async overchargeWandPreview(actorId: string, itemId: string): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const sheet = await this.engine.sheet(id);
    const wand = sheet.spellcasting.items.find((it) => it.itemId === itemId);
    if (!wand) return { ok: false, error: 'Палочка не найдена' };
    return {
      ok: true,
      preview: {
        kind: 'check',
        actorId: id,
        title: `Перегрузка: ${wand.name} (КС 10)`,
        modifiers: [{ slug: 'flat', label: 'Чистая проверка', value: 0, type: 'untyped', enabled: true, itemId: null }],
        total: 0,
        formula: null,
        dc: 10,
        dcLabel: 'Успех — сломана, провал — уничтожена',
        target: null,
        rollTwice: false,
        dice: [{ number: 1, faces: 20, label: null }],
        dcHidden: false,
      },
    };
  }

  private lastOverchargeSnapshot = new Map<string, Record<string, unknown>>();
  private lastDrugMeta = new Map<string, {
    afflictionId: string | null;
    snapshot: import('@lodge/core').AfflictionInput | null;
    itemName?: string;
    itemLevel?: number;
    itemRarity?: string;
    itemDescription?: string;
  }>();

  async overchargeWand(actorId: string, itemId: string, input?: RollInput): Promise<PhoneRollActionResponse & { spellUuid?: string | null; rank?: number }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.overchargeWand(id, itemId, { input: input ?? null });
    if (res.ok && res.wandSnapshot) this.lastOverchargeSnapshot.set(itemId, res.wandSnapshot);
    await this.persist();
    return {
      ok: res.ok,
      result: res.result,
      note: res.note,
      error: res.error,
      spellUuid: res.spellUuid,
      rank: res.rank,
      canHeroReroll: Boolean(res.ok && res.result && this.canHeroReroll(res.result)),
      ...(res.ok
        ? {
            overcharge: {
              itemId,
              itemName: res.itemName ?? 'Палочка',
              broken: Boolean(res.broken),
              destroyed: Boolean(res.destroyed),
              spellUuid: res.spellUuid ?? null,
              rank: res.rank ?? 1,
              spellView: res.spellView ?? null,
              itemCast: res.itemCast ?? null,
            },
          }
        : {}),
    };
  }

  async repairWandPreview(actorId: string, itemId: string): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const sheet = await this.engine.sheet(id);
    const wand = sheet.spellcasting.items.find((it) => it.itemId === itemId);
    if (!wand) return { ok: false, error: 'Палочка не найдена' };
    const dc = wand.repairDc ?? 14;
    const preview = await this.previewRoll(actorId, { kind: 'check', statistic: 'crafting', dc, title: `Починка палочки: ${wand.name}` });
    return preview ? { ok: true, preview } : { ok: false, error: 'Не удалось подготовить проверку' };
  }

  async repairWand(actorId: string, itemId: string, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.repairWandCheck(id, itemId, { interactive: false, input: input ?? {} });
    await this.persist();
    return { ok: res.ok, result: res.result, note: res.note, error: res.error, canHeroReroll: this.canHeroReroll(res.result ?? null) };
  }

  async drugActivationPreview(actorId: string, itemId: string, activationId: string): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const act = this.engine.getItemActivation(id, itemId, activationId);
    if (!act?.drugAffliction) return { ok: false, error: 'Испытание препарата не найдено' };
    const dc = act.drugAffliction.dc ?? 14;
    const preview = await this.previewRoll(actorId, { kind: 'check', statistic: act.drugAffliction.save, dc, title: `Препарат: ${act.itemName}` });
    return preview ? { ok: true, preview } : { ok: false, error: 'Не удалось подготовить испытание' };
  }

  async drugActivation(
    actorId: string,
    itemId: string,
    activationId: string | null,
    input?: RollInput,
    skipConsume = false,
    voluntaryFail = false,
  ): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const prevMeta = skipConsume ? this.lastDrugMeta.get(itemId) : undefined;
    const res = await this.engine.applyDrugActivation(id, itemId, activationId, id, {
      interactive: false,
      input: input ?? {},
      skipConsume,
      voluntaryFail,
      ...(prevMeta
        ? {
            drugAfflictionSnapshot: prevMeta.snapshot,
            replaceAfflictionId: prevMeta.afflictionId,
            itemName: prevMeta.itemName,
            itemLevel: prevMeta.itemLevel,
            itemRarity: prevMeta.itemRarity,
            itemDescription: prevMeta.itemDescription,
          }
        : {}),
    });
    if (res.ok && res.drugAfflictionSnapshot) {
      this.lastDrugMeta.set(itemId, {
        afflictionId: res.createdAfflictionId ?? null,
        snapshot: res.drugAfflictionSnapshot,
        itemName: res.itemName,
        itemLevel: res.itemLevel,
        itemRarity: res.itemRarity,
        itemDescription: res.itemDescription,
      });
    }
    await this.persist();
    return { ok: res.ok, result: res.result, note: res.note, error: res.error, canHeroReroll: !voluntaryFail && this.canHeroReroll(res.result ?? null) };
  }

  async activateItem(
    actorId: string,
    itemId: string,
    activationId: string,
    input?: RollInput,
    targetId?: string | null,
  ): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const act = this.engine.getItemActivation(id, itemId, activationId);
    if (!act) return { ok: false, error: 'Активация предмета не найдена' };
    if (!act.ready) return { ok: false, error: act.readyHint ?? 'Предмет нельзя активировать сейчас' };
    if (act.exhausted) return { ok: false, error: 'Использования этой активации исчерпаны' };
    const flatPrompts = input?.skipFlatChecks
      ? []
      : this.engine.detectItemCastFlatChecks(id, itemId, false, targetId ? [targetId] : [], activationId);
    if (flatPrompts.length) {
      const evaluated = evaluateFlatChecks(flatPrompts, input?.flatChecks);
      const failed = evaluated.casterFailed ?? [...evaluated.failedTargets.values()][0] ?? null;
      if (failed) {
        const title = act.name === act.itemName ? act.itemName : `${act.itemName}: ${act.name}`;
        const failedRes = makeFlatCheckFailedResult(
          { id, name: this.engine.summary(id).name },
          title,
          failed,
          evaluated.outcomes,
          false,
          targetId && this.engine.has(targetId) ? { id: targetId, name: this.engine.summary(targetId).name } : null,
        );
        return {
          ok: true,
          result: failedRes,
          note: failedRes.outcomeLabel ?? 'Провалена чистая проверка',
          canHeroReroll: this.canHeroReroll(failedRes),
          flatReroll: {
            failed,
            remaining: evaluated.remainingAfterCasterFail,
            actionKind: 'activate-item',
            targetId: targetId ?? null,
            targetIds: targetId ? [targetId] : [],
            input: { ...(input ?? {}), skipFlatChecks: true },
            activateItem: { itemId, activationId, targetId: targetId ?? null },
          },
        };
      }
    }
    const res = await this.engine.command(
      id,
      { type: 'activateItem', itemId, activationId, ...(targetId ? { targetId } : {}) },
      { input: input ?? {}, interactive: false },
    );
    await this.persist();
    if (res.ok && res.openSpellCard) this.onOpenSpellCard?.(res.openSpellCard);
    return {
      ok: res.ok,
      ...(res.rollResult ? { result: res.rollResult } : {}),
      ...(res.note ? { note: res.note } : {}),
      ...(res.error ? { error: res.error } : {}),
    };
  }

  async applyCardEffect(
    actorId: string,
    payload: { kind: 'effect' | 'condition' | 'persistent'; uuid?: string; slug?: string; value?: number | null; formula?: string; damageType?: string; dc?: number; spellId?: string | null; rank?: number | null },
  ): Promise<PhoneRollActionResponse> {
    const cmd: EngineCommand | null =
      payload.kind === 'effect' && payload.uuid
        ? { type: 'applyEffect', uuid: payload.uuid, originId: actorId, rank: payload.rank ?? null, spellId: payload.spellId ?? null }
        : payload.kind === 'condition' && payload.slug
          ? { type: 'condition', slug: payload.slug, action: typeof payload.value === 'number' && payload.value > 0 ? 'set' : 'increase', ...(typeof payload.value === 'number' && payload.value > 0 ? { value: payload.value } : {}) }
          : payload.kind === 'persistent' && payload.formula && payload.damageType
            ? { type: 'persistent', formula: payload.formula, damageType: payload.damageType, ...(typeof payload.dc === 'number' ? { dc: payload.dc } : {}) }
            : null;
    if (!cmd) return { ok: false, error: 'Неверные данные эффекта' };
    const ok = await this.sheetCommand(cmd);
    return { ok, ...(ok ? { note: 'Наложено на персонажа' } : { error: this.error || 'Не получилось' }) };
  }

  async repairShieldCheck(actorId: string, itemId: string, dc?: number, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.repairShieldCheck(id, itemId, { ...(typeof dc === 'number' ? { dc } : {}), input: input ?? {}, interactive: false });
    await this.persist();
    return { ok: res.ok, result: res.result, canHeroReroll: this.canHeroReroll(res.result), error: res.error };
  }

  async afflictionSave(actorId: string, afflictionId: string, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.afflictionSave(id, afflictionId, { input: input ?? {}, interactive: false });
    await this.persist();
    return { ok: res.ok, result: res.result, canHeroReroll: this.canHeroReroll(res.result), note: res.outcomeNote, error: res.error };
  }

  async treatAffliction(actorId: string, afflictionId: string, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.treatAffliction(id, afflictionId, { input: input ?? {}, interactive: false });
    await this.persist();
    return { ok: res.ok, result: res.result, canHeroReroll: this.canHeroReroll(res.result), error: res.error };
  }

  async craftItem(actorId: string, payload: Record<string, unknown>, input?: RollInput): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.command(
      id,
      {
        type: 'craftItem',
        uuid: String(payload['uuid'] ?? ''),
        ...(typeof payload['quantity'] === 'number' ? { quantity: payload['quantity'] } : {}),
        ...(typeof payload['extraDays'] === 'number' ? { extraDays: payload['extraDays'] } : {}),
        ...(typeof payload['spendCoins'] === 'boolean' ? { spendCoins: payload['spendCoins'] } : {}),
        ...(typeof payload['hasFormula'] === 'boolean' ? { hasFormula: payload['hasFormula'] } : {}),
        ...(typeof payload['spellUuid'] === 'string' && payload['spellUuid'] ? { spellUuid: payload['spellUuid'] } : {}),
        ...(payload['step'] === 'check' || payload['step'] === 'finish' ? { step: payload['step'] } : {}),
        ...(typeof payload['outcome'] === 'string'
          ? { outcome: payload['outcome'] as 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' }
          : {}),
      },
      { input: input ?? {}, interactive: false },
    );
    await this.persist();
    return {
      ok: res.ok,
      ...(res.rollResult ? { result: res.rollResult } : {}),
      ...(res.note ? { note: res.note } : {}),
      ...(res.craftPending ? { craftPending: res.craftPending } : {}),
      canHeroReroll: res.ok && !res.craftPending ? this.canHeroReroll(res.rollResult ?? null) : false,
      ...(res.error ? { error: res.error } : {}),
    };
  }

  async magusSpellstrikePreview(actorId: string, payload: Record<string, unknown>): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.magusSpellstrike(
      id,
      {
        strikeIndex: Number(payload['strikeIndex'] ?? 0) || 0,
        entryId: typeof payload['entryId'] === 'string' ? payload['entryId'] : null,
        spellId: String(payload['spellId'] ?? ''),
        rank: Number(payload['rank'] ?? 1) || 1,
        slotIndex: typeof payload['slotIndex'] === 'number' ? payload['slotIndex'] : null,
        targetId: typeof payload['targetId'] === 'string' && payload['targetId'] ? payload['targetId'] : null,
        map: Math.min(2, Math.max(0, Math.trunc(Number(payload['map'] ?? 0) || 0))) as 0 | 1 | 2,
        itemCast: (payload['itemCast'] as import('@lodge/core').ItemCastContext | null | undefined) ?? null,
      },
      { previewOnly: true, ignoreMap: true, skipConsume: payload['skipConsume'] === true },
    );
    return { ok: res.ok, preview: res.preview ?? undefined, error: res.error };
  }

  async magusSpellstrike(actorId: string, payload: Record<string, unknown>, input?: RollInput, skipConsume = false): Promise<PhoneRollActionResponse> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.magusSpellstrike(
      id,
      {
        strikeIndex: Number(payload['strikeIndex'] ?? 0) || 0,
        entryId: typeof payload['entryId'] === 'string' ? payload['entryId'] : null,
        spellId: String(payload['spellId'] ?? ''),
        rank: Number(payload['rank'] ?? 1) || 1,
        slotIndex: typeof payload['slotIndex'] === 'number' ? payload['slotIndex'] : null,
        targetId: typeof payload['targetId'] === 'string' && payload['targetId'] ? payload['targetId'] : null,
        map: Math.min(2, Math.max(0, Math.trunc(Number(payload['map'] ?? 0) || 0))) as 0 | 1 | 2,
        itemCast: (payload['itemCast'] as import('@lodge/core').ItemCastContext | null | undefined) ?? null,
      },
      { input: input ?? {}, interactive: false, ignoreMap: true, skipConsume },
    );
    await this.persist();
    return {
      ok: res.ok,
      ...(res.rollResult ? { result: res.rollResult } : {}),
      ...(res.note ? { note: res.note } : {}),
      ...(res.saveSpec ? { saveSpec: res.saveSpec } : {}),
      canHeroReroll: res.ok ? this.canHeroReroll(res.rollResult ?? null) : false,
      ...(res.error ? { error: res.error } : {}),
    };
  }

  async heroReroll(
    actorId: string,
    payload: {
      checkKind: 'roll' | 'basic-action' | 'special' | 'flat-check';
      request?: RollRequest | BasicActionRequest;
      specialKind?: string;
      specialPayload?: Record<string, unknown>;
      flatReroll?: import('@lodge/sync').FlatCheckRerollContext | null;
      input?: RollInput;
    },
  ): Promise<PhoneRollActionResponse> {
    const hp = this.sheet?.heroPoints?.value ?? 0;
    if (hp <= 0) return { ok: false, error: 'Очки героизма закончились' };
    await this.sheetCommand({ type: 'counter', name: 'heroPoints', value: hp - 1 });
    if (payload.checkKind === 'flat-check' && payload.flatReroll) {
      const { evaluateFlatChecks, makeFlatCheckFailedResult, rollFlatD20 } = await import('@lodge/core');
      const ctx = payload.flatReroll;
      const manual = payload.input?.dice?.[0];
      const die = typeof manual === 'number' && manual >= 1 && manual <= 20 ? Math.trunc(manual) : rollFlatD20();
      const retried: import('@lodge/core').FlatCheckOutcome = { ...ctx.failed, die, passed: die >= ctx.failed.dc, heroRerolled: true };
      const allOutcomes: import('@lodge/core').FlatCheckOutcome[] = [retried];
      if (!retried.passed) {
        const failedRes = makeFlatCheckFailedResult(
          { id: actorId, name: this.sheet?.name ?? 'Герой' },
          'Переброс чистой проверки',
          retried,
          allOutcomes,
          false,
        );
        return { ok: true, result: failedRes, canHeroReroll: false };
      }
      if (ctx.remaining?.length) {
        const remEval = evaluateFlatChecks(ctx.remaining);
        allOutcomes.push(...remEval.outcomes);
        const remFail = remEval.casterFailed ?? [...remEval.failedTargets.values()][0] ?? null;
        if (remFail) {
          const failedRes = makeFlatCheckFailedResult(
            { id: actorId, name: this.sheet?.name ?? 'Герой' },
            'Чистая проверка',
            remFail,
            allOutcomes,
            false,
          );
          return { ok: true, result: failedRes, canHeroReroll: false };
        }
      }
      const out =
        ctx.actionKind === 'activate-item' && ctx.activateItem
          ? await this.activateItem(actorId, ctx.activateItem.itemId, ctx.activateItem.activationId, { ...(ctx.input ?? {}), skipFlatChecks: true }, ctx.activateItem.targetId)
          : ctx.actionKind === 'basic-action' && ctx.request
            ? await this.basicAction(actorId, ctx.request as BasicActionRequest, { ...(ctx.input ?? {}), skipFlatChecks: true })
            : ctx.request
              ? await this.roll(actorId, ctx.request as RollRequest, { ...(ctx.input ?? {}), skipFlatChecks: true }, ctx.targetIds)
              : { ok: false, error: 'Не удалось продолжить действие' };
      if (out.result) out.result.flatChecks = [...allOutcomes, ...(out.result.flatChecks ?? [])];
      return { ...out, canHeroReroll: false };
    }
    if (payload.checkKind === 'special' && payload.specialKind) {
      const sp = payload.specialPayload ?? {};
      const out =
        payload.specialKind === 'repair-shield'
          ? await this.repairShieldCheck(actorId, String(sp['itemId'] ?? ''), typeof sp['dc'] === 'number' ? sp['dc'] : undefined, payload.input)
          : payload.specialKind === 'affliction-save'
            ? await this.afflictionSave(actorId, String(sp['afflictionId'] ?? ''), payload.input)
            : payload.specialKind === 'treat-affliction'
              ? await this.treatAffliction(actorId, String(sp['afflictionId'] ?? ''), payload.input)
              : payload.specialKind === 'craft-item'
                ? await this.craftItem(actorId, sp, payload.input)
                : payload.specialKind === 'inventor-overdrive'
                  ? await this.inventorOverdrive(actorId, payload.input)
                  : payload.specialKind === 'repair-wand'
                    ? await this.repairWand(actorId, String(sp['itemId'] ?? ''), payload.input)
                    : payload.specialKind === 'overcharge-wand'
                      ? await this.engine!.rerollOverchargeWand(this.rollActorId(actorId), String(sp['itemId'] ?? ''), this.lastOverchargeSnapshot.get(String(sp['itemId'] ?? '')) ?? {}, { input: payload.input ?? null, spendHeroPoint: false }).then(async (r) => {
                          await this.persist();
                          const itemId = String(sp['itemId'] ?? '');
                          return {
                            ok: r.ok,
                            result: r.result,
                            note: r.note,
                            error: r.error,
                            canHeroReroll: false,
                            ...(r.ok
                              ? {
                                  overcharge: {
                                    itemId,
                                    itemName: r.itemName ?? 'Палочка',
                                    broken: Boolean(r.broken),
                                    destroyed: Boolean(r.destroyed),
                                    spellUuid: r.spellUuid ?? null,
                                    rank: r.rank ?? 1,
                                    spellView: r.spellView ?? null,
                                    itemCast: r.itemCast ?? null,
                                  },
                                }
                              : {}),
                          };
                        })
                      : payload.specialKind === 'drug-activation'
                        ? await this.drugActivation(actorId, String(sp['itemId'] ?? ''), typeof sp['activationId'] === 'string' ? sp['activationId'] : null, payload.input, true)
                        : payload.specialKind === 'magus-spellstrike'
                          ? await this.magusSpellstrike(actorId, sp, payload.input, true)
                      : { ok: false, error: 'Переброс для этого действия недоступен' };
      return { ...out, canHeroReroll: false };
    }
    const out =
      payload.checkKind === 'basic-action'
        ? await this.basicAction(actorId, payload.request as BasicActionRequest, payload.input)
        : await this.roll(actorId, payload.request as RollRequest, payload.input);
    return { ...out, canHeroReroll: false };
  }
  async castSpellDirect(
    actorId: string,
    params: {
      spellId?: string | null;
      spellUuid?: string | null;
      spellName?: string | null;
      entryId?: string | null;
      slot?: number | null;
      rank?: number | null;
      targetIds?: string[];
      spendSlot?: boolean;
      itemCast?: ItemCastContext | null;
    },
  ): Promise<{ ok: boolean; note?: string | null; error?: string }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const id = this.rollActorId(actorId);
    const res = await this.engine.applySpellDirect(id, params);
    if (res.cancelled) return { ok: false };
    if (!res.ok) return { ok: false, error: res.error ?? 'Не удалось сотворить заклинание' };
    await this.persist();
    const lines = [...res.notes];
    if (res.tabletopHint) lines.push(`За столом: ${res.tabletopHint}`);
    return { ok: true, note: lines.join(' · ') || `Сотворено «${params.spellName ?? 'Заклинание'}»` };
  }
}

export const workshop = new Workshop();
