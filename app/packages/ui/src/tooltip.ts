/**
 * Всплывающие подсказки в цветах программы — вместо белых системных.
 * Элемент получает подсказку атрибутом data-tip="текст" или обычным title — его текст подсказка забирает себе
 * при первом наведении. Один обработчик на весь документ:
 * подсказка появляется при наведении и при переходе клавишей Tab, гаснет при уходе, нажатии и прокрутке.
 */

let box: HTMLDivElement | null = null;
let current: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function hide(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  current = null;
  if (box) box.style.display = 'none';
}

function place(target: HTMLElement): void {
  if (!box) return;
  const rect = target.getBoundingClientRect();
  const width = box.offsetWidth;
  const height = box.offsetHeight;
  const margin = 8;
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
  // По умолчанию — под элементом; если не помещается — над ним.
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - margin) top = Math.max(margin, rect.top - height - 6);
  box.style.left = `${Math.round(left)}px`;
  box.style.top = `${Math.round(top)}px`;
}

function show(target: HTMLElement): void {
  const text = target.dataset['tip'];
  if (!text) return;
  if (!box) {
    box = document.createElement('div');
    box.className = 'lodge-tip';
    box.setAttribute('role', 'tooltip');
    document.body.append(box);
  }
  box.textContent = text;
  box.style.display = 'block';
  place(target);
}

function find(event: Event): HTMLElement | null {
  const target = event.target;
  const found = target instanceof Element ? target.closest<HTMLElement>('[data-tip],[title]') : null;
  // Обычный title браузер показал бы белым системным окошком: забираем текст себе.
  if (found?.hasAttribute('title')) {
    const title = found.getAttribute('title') ?? '';
    found.removeAttribute('title');
    if (title) {
      found.dataset['tip'] = title;
      if (!found.hasAttribute('aria-label') && !found.textContent?.trim()) found.setAttribute('aria-label', title);
    }
  }
  return found;
}

/** Включает подсказки для всего окна. Повторный вызов ничего не делает. */
export function installTooltips(): void {
  if (typeof document === 'undefined' || document.documentElement.dataset['lodgeTips']) return;
  document.documentElement.dataset['lodgeTips'] = '1';
  const arm = (target: HTMLElement): void => {
    hide();
    if (!target.dataset['tip']) return;
    current = target;
    timer = setTimeout(() => current === target && show(target), 350);
  };
  document.addEventListener('mouseover', (event) => {
    const target = find(event);
    if (target === current) return;
    if (target) arm(target);
    else hide();
  });
  // Клавиатура: подсказка показывается у элемента, на который перешли клавишей Tab.
  // Перемещение фокуса само по себе подсказку под мышью не гасит.
  document.addEventListener('focusin', (event) => {
    const target = find(event);
    if (target && target !== current && target.matches(':focus-visible')) arm(target);
  });
  document.addEventListener('mouseout', (event) => {
    const related = (event as MouseEvent).relatedTarget;
    if (current && !(related instanceof Node && current.contains(related))) hide();
  });
  document.addEventListener('focusout', (event) => {
    if (current && event.target === current) hide();
  });
  document.addEventListener('mousedown', hide);
  document.addEventListener('scroll', hide, true);
  document.addEventListener('keydown', (event) => event.key === 'Escape' && hide());
}

/**
 * Телефон : наведения мыши там нет — подсказка признака открывается касанием.
 * Касание признака (или другого элемента с подсказкой в .trait, [data-tap-tip]) показывает описание,
 * касание где угодно ещё или прокрутка — прячет.
 */
export function installTapTips(): void {
  if (typeof document === 'undefined' || document.documentElement.dataset['lodgeTapTips']) return;
  document.documentElement.dataset['lodgeTapTips'] = '1';
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.trait, .inline-trait, .trait-line, [data-tap-tip]') : null;
      if (!target) {
        hide();
        return;
      }
      const found = find(event);
      if (!found || !found.dataset['tip']) return;
      if (current === found) {
        hide();
        return;
      }
      hide();
      current = found;
      show(found);
      event.stopPropagation();
    },
    true,
  );
  document.addEventListener('scroll', hide, true);
}
