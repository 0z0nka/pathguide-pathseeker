/**
 * Горизонтальный свайп для переключения вкладок на телефоне (лист персонажа и конструктор).
 * Игнорирует вертикальную прокрутку, мультитач, поля ввода и горизонтально прокручиваемые вложенные блоки.
 */
export interface SwipeHandlers {
  onprev: () => void;
  onnext: () => void;
}

const MIN_DISTANCE = 50;
const MAX_DURATION_MS = 600;
const HORIZONTAL_RATIO = 1.4;

function isInteractiveInput(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, select, textarea, [contenteditable]'));
}

function insideHorizontalScroller(target: EventTarget | null, boundary: HTMLElement): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== boundary) {
    if (el.scrollWidth > el.clientWidth + 2) {
      const style = getComputedStyle(el);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') return true;
    }
    el = el.parentElement;
  }
  return false;
}

export function swipeTabs(node: HTMLElement, initial: SwipeHandlers): { update(next: SwipeHandlers): void; destroy(): void } {
  let handlers = initial;
  let startX = 0;
  let startY = 0;
  let startAt = 0;
  let active = false;

  const onStart = (event: TouchEvent): void => {
    if (event.touches.length !== 1) {
      active = false;
      return;
    }
    if (isInteractiveInput(event.target) || insideHorizontalScroller(event.target, node)) {
      active = false;
      return;
    }
    const touch = event.touches[0]!;
    startX = touch.clientX;
    startY = touch.clientY;
    startAt = Date.now();
    active = true;
  };

  const onCancel = (): void => {
    active = false;
  };

  const onEnd = (event: TouchEvent): void => {
    if (!active || event.changedTouches.length !== 1) {
      active = false;
      return;
    }
    active = false;
    const touch = event.changedTouches[0]!;
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    const dt = Date.now() - startAt;
    if (dt > MAX_DURATION_MS) return;
    if (Math.abs(dx) < MIN_DISTANCE) return;
    if (Math.abs(dx) <= Math.abs(dy) * HORIZONTAL_RATIO) return;
    if (dx < 0) handlers.onnext();
    else handlers.onprev();
  };

  node.addEventListener('touchstart', onStart, { passive: true });
  node.addEventListener('touchend', onEnd, { passive: true });
  node.addEventListener('touchcancel', onCancel, { passive: true });

  return {
    update(next: SwipeHandlers) {
      handlers = next;
    },
    destroy() {
      node.removeEventListener('touchstart', onStart);
      node.removeEventListener('touchend', onEnd);
      node.removeEventListener('touchcancel', onCancel);
    },
  };
}
