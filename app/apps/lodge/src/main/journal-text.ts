/**
 * Подписи событий журнала: что сделал Ведущий, коротко и по-русски.
 * Подробности (что именно изменилось) движок даёт сам — по разнице до и после.
 */
import type { EncounterCommand, EngineCommand } from '@lodge/core';

const signed = (value: number): string => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);

/**
 * Пишется ли команда листа в журнал : журнал — для боя и бросков. Здоровье и временные ОЗ,
 * состояния, эффекты, продолжительный урон, прочность щита, заклинания, фокус и героизм — да; вещи, монеты,
 * опыт, имя, портрет, уровень, записи, сторона, переключатели, «элитное / слабое» — нет.
 */
export function journalCommand(command: EngineCommand): boolean {
  switch (command.type) {
    case 'hp':
    case 'condition':
    case 'effectValue':
    case 'customEffect':
    case 'persistent':
    case 'applyEffect':
    case 'itemHp':
    case 'castSpell':
    case 'restoreSpell':
    case 'itemSpell':
    case 'activateItem':
    case 'gear':
    case 'reloadWeapon':
    case 'prepareStaff':
    case 'chargeStaffSlot':
    case 'repairWand':
    case 'affixItem':
    case 'repairShield':
    case 'applyAffliction':
    case 'afflictionStage':
    case 'revealAffliction':
    case 'removeAffliction':
    case 'cloneEffect':
    case 'craftItem':
    case 'alchemistPrep':
    case 'alchemistVials':
    case 'inventorOverdrive':
    case 'inventorEndOverdrive':
    case 'inventorExplode':
    case 'inventorClearUnstable':
    case 'inventorPrepGadget':
    case 'switchExploitKind':
    case 'clearExploit':
    case 'thaumaturgeImplement':
    case 'animistAttune':
    case 'animistPrimary':
    case 'sustainSpell':
    case 'magusRecharge':
    case 'magusCascade':
    case 'bardLingering':
    case 'startRecharge':
    case 'setRecharge':
      return true;
    case 'counter':
      return command.name !== 'xp';
    default:
      return false;
  }
}

/** Подпись изменения листа. conditionName — русское название состояния по его имени. */
export function commandTitle(command: EngineCommand, conditionName: (slug: string) => string): string {
  switch (command.type) {
    case 'hp':
      if (typeof command.delta === 'number') return command.delta < 0 ? `Урон ${Math.abs(command.delta)}` : `Лечение ${command.delta}`;
      if (typeof command.value === 'number') return `Здоровье = ${command.value}`;
      return `Временное здоровье = ${command.temp ?? 0}`;
    case 'counter':
      return command.name === 'heroPoints'
        ? `Очки героизма: ${command.value}${command.permanent && command.permanent > 0 ? ` (несгораемых: ${command.permanent})` : ''}`
        : command.name === 'focus'
          ? `Очки фокуса: ${command.value}`
          : `Опыт: ${command.value}`;
    case 'condition': {
      const name = conditionName(command.slug);
      if (command.action === 'increase') return `${name}: повышено`;
      if (command.action === 'decrease') return `${name}: понижено`;
      if (command.action === 'remove') return `${name}: снято`;
      if (command.action === 'toggle') return `${name}: переключено`;
      return `${name} = ${command.value ?? 0}`;
    }
    case 'carry':
      return command.carry === 'held' ? (command.hands === 2 ? 'Взято в две руки' : 'Взято в руку') : command.carry === 'dropped' ? 'Брошено' : command.carry === 'stowed' ? 'Убрано в сумку' : command.inSlot ? 'Надето' : 'Убрано (при себе)';
    case 'invest':
      return 'Инвестирование';
    case 'identify':
      return command.value ? 'Вещь опознана' : 'Вещь стала неопознанной';
    case 'quantity':
      return `Количество = ${command.value}`;
    case 'split':
      return `Стопка разделена: отделено ${command.count ?? 1}`;
    case 'addItem':
      return 'Добавлено в лист';
    case 'removeItem':
      return 'Убрано из листа';
    case 'toggle':
      return command.value ? 'Переключатель включён' : 'Переключатель выключен';
    case 'effectValue':
      return command.delta > 0 ? 'Значение эффекта повышено' : 'Значение эффекта понижено';
    case 'itemHp':
      return `Прочность предмета = ${command.value}`;
    case 'rename':
      return `Новое имя: ${command.name}`;
    case 'image':
      return command.img ? 'Новый портрет' : 'Портрет убран';
    case 'level':
      return `Уровень ${command.value}`;
    case 'adjustment':
      return command.value === 'elite' ? 'Стало элитным' : command.value === 'weak' ? 'Стало слабым' : 'Стало обычным';
    case 'customEffect': {
      const parts = command.modifiers.filter((modifier) => modifier.value).map((modifier) => signed(modifier.value));
      return `Свой эффект: ${command.name}${parts.length ? ` (${parts.join(', ')})` : ''}`;
    }
    case 'persistent':
      return `Продолжительный урон ${command.formula}`;
    case 'applyEffect':
      return 'Наложен эффект';
    case 'cloneEffect':
      return 'Эффект перенесён на цель';
    case 'alliance':
      return command.value === 'party' ? 'Теперь в группе' : command.value === 'opposition' ? 'Теперь враг' : 'Ни на чьей стороне';
    case 'coins':
      return command.remove ? 'Монеты потрачены' : 'Монеты получены';
    case 'text':
      return 'Записи изменены';
    case 'castSpell':
      return command.rank > 0 ? `Сотворено заклинание (${command.rank} ранг)` : 'Сотворено заклинание';
    case 'restoreSpell':
      return 'Ячейка заклинания возвращена';
    case 'itemSpell':
      return command.restore ? 'Предмет с заклинанием: возвращено' : 'Сотворено из предмета';
    case 'gear': return 'Подготовка снаряжения';
    case 'selectAmmo':
      return 'Выбраны боеприпасы';
    case 'reloadWeapon':
      return 'Перезарядка оружия';
    case 'prepareStaff':
      return 'Подготовка посоха на день';
    case 'chargeStaffSlot':
      return 'Вложение ячейки в посох';
    case 'repairWand':
      return 'Починка палочки';
    case 'affixItem':
      return command.hostId ? 'Сердце заклинаний прикреплено' : 'Сердце заклинаний откреплено';
    case 'activateItem':
      return 'Активация предмета';
    case 'repairShield':
      return 'Починка щита';
    case 'applyAffliction':
      return `Недуг: ${command.affliction.name}`;
    case 'afflictionStage':
      return command.stage <= 0 ? 'Недуг: снят' : `Недуг: стадия ${command.stage}`;
    case 'revealAffliction':
      return command.value ? 'Недуг показан игроку' : 'Недуг скрыт от игрока';
    case 'removeAffliction':
      return 'Недуг снят';
    case 'dismissAfflictionDue':
      return 'Снято напоминание о недуге';
    case 'sustainSpell':
      return command.action === 'stop' || !command.active ? `Поддержание снято: ${command.name}` : `Поддержание: ${command.name}`;
    case 'magusRecharge':
      return 'Зачарованный удар перезаряжен (◆)';
    case 'magusCascade':
      return command.action === 'exit' ? 'Выход из «Арканного каскада»' : 'Стойка «Арканный каскад»';
    case 'bardLingering':
      return 'Затяжная композиция';
    case 'startRecharge':
      return 'Перезарядка способности';
    case 'setRecharge':
      return command.rounds <= 0 ? 'Способность готова' : `Перезарядка: ${command.rounds} раунд.`;
    case 'toggleManifest':
      return command.value ? 'Эйдолон проявлен' : 'Эйдолон отозван';
    case 'addFormula':
      return command.buy ? 'Куплена формула ремесла' : 'Добавлена формула ремесла';
    case 'removeFormula':
      return 'Удалена формула ремесла';
    case 'craftItem':
      return 'Изготовление предмета (Ремесло)';
    case 'alchemistPrep':
      return command.kind === 'quick' ? 'Быстрая алхимия' : 'Продвинутая алхимия';
    case 'alchemistVials':
      return 'Универсальные склянки';
    case 'inventorOverdrive':
      return 'Перегрузка (Изобретатель)';
    case 'inventorEndOverdrive':
      return 'Перегрузка снята';
    case 'inventorExplode':
      return 'Взрыв (Изобретатель)';
    case 'inventorClearUnstable':
      return 'Нестабильное устройство приведено в порядок';
    case 'inventorPrepGadget':
      return 'Подготовлен дневной гаджет';
    case 'switchExploitKind':
      return command.kind === 'mortal' ? 'Режим: Смертельная слабость' : 'Режим: Личная антитеза';
    case 'clearExploit':
      return 'Эксплуатация уязвимости снята';
    case 'thaumaturgeImplement':
      return command.mode === 'intensify' ? `Усиление уязвимости (${command.slug})` : `Орудие тауматурга (${command.slug})`;
    case 'animistAttune':
      return 'Сонастройка явлений (Анимист)';
    case 'animistPrimary':
      return 'Переключено основное явление';
  }
}

/** Подпись действия со встречей. names — имена по идентификаторам участников и актёров. */
export function encounterTitle(command: EncounterCommand, name: (id: string) => string): string {
  switch (command.type) {
    case 'create':
      return `Создана встреча «${command.name?.trim() || 'Встреча'}»`;
    case 'activate':
      return 'Выбрана встреча';
    case 'rename':
      return `Встреча переименована: ${command.name}`;
    case 'delete':
      return 'Встреча удалена';
    case 'add':
      return `Во встречу: ${command.actorIds.map(name).join(', ')}`;
    case 'remove':
      return `Убран из встречи: ${name(command.combatantId)}`;
    case 'initiative':
      return `Инициатива: ${name(command.combatantId)} = ${command.value ?? '—'}`;
    case 'rollInitiative':
      return 'Броски инициативы';
    case 'start':
      return 'Бой начался';
    case 'next':
      return 'Следующий ход';
    case 'previous':
      return 'Ход назад';
    case 'cancel':
      return 'Бой отменён (возврат к подготовке)';
    case 'end':
      return 'Бой окончен';
    case 'delay':
      return `${name(command.combatantId)} откладывает ход`;
    case 'return':
      return `${name(command.combatantId)} возвращается в порядок ходов`;
    case 'hidden':
      return `${name(command.combatantId)}: ${command.value ? 'скрыт от игроков' : 'виден игрокам'}`;
    case 'defeated':
      return `${name(command.combatantId)}: ${command.value ? 'выбыл из боя' : 'вернулся в бой'}`;
    case 'reveal':
      return `${name(command.combatantId)}: имя ${command.value ? 'раскрыто' : 'скрыто'}`;
    case 'move':
      return `${name(command.combatantId)}: ${command.direction === 'up' ? 'выше' : 'ниже'} по инициативе`;
    case 'awardXp':
      return 'Опыт за встречу';
  }
}
