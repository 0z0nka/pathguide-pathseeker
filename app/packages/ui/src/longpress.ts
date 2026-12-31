/**
 * Действие долгого нажатия (450 мс) для кнопок (например, переключение несгораемого очка героизма
 * или ручное открытие окна броска при включённом автоброске).
 * После срабатывания подавляет последующий click.
 */
export function longpress(
  node: HTMLElement,
  handler: (() => void) | undefined,
): { update: (next: (() => void) | undefined) => void; destroy: () => void } {
  let current = handler;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let fired = false;
  let startX = 0;
  let startY = 0;

  const clear = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (!current || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if ((node as HTMLButtonElement).disabled) return;
    fired = false;
    startX = event.clientX;
    startY = event.clientY;
    clear();
    timer = setTimeout(() => {
      timer = null;
      fired = true;
      current?.();
    }, 450);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!timer) return;
    if (Math.hypot(event.clientX - startX, event.clientY - startY) > 8) clear();
  };

  const onClickCapture = (event: MouseEvent): void => {
    if (!fired) return;
    fired = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onContextMenu = (event: MouseEvent): void => {
    if (!current) return;
    // На Android WebView долгое нажатие иногда вызывает системное меню; подавляем его, когда есть longpress.
    event.preventDefault();
  };

  node.addEventListener('pointerdown', onPointerDown);
  node.addEventListener('pointermove', onPointerMove);
  node.addEventListener('pointerup', clear);
  node.addEventListener('pointercancel', clear);
  node.addEventListener('pointerleave', clear);
  node.addEventListener('click', onClickCapture, true);
  node.addEventListener('contextmenu', onContextMenu);

  return {
    update(next: (() => void) | undefined): void {
      current = next;
    },
    destroy(): void {
      clear();
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('pointermove', onPointerMove);
      node.removeEventListener('pointerup', clear);
      node.removeEventListener('pointercancel', clear);
      node.removeEventListener('pointerleave', clear);
      node.removeEventListener('click', onClickCapture, true);
      node.removeEventListener('contextmenu', onContextMenu);
    },
  };
}
