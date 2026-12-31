/**
 * Кнопка «Назад» телефона: закрывает только верхнее окно.
 *
 * Каждое окно, пока оно открыто, стоит в этой стопке: карточка, разбивка числа, окно выбора, вопрос правил,
 * меню «⋯», открытый персонаж. «Назад» закрывает последнее открытое — по одному, не все сразу.
 * Стопка пуста — решает приложение (Путеискатель спрашивает «Действительно выйти?»).
 *
 * В Ложе стопку никто не читает: окна закрываются как раньше.
 */
interface Layer {
  close: () => void;
}

const layers: Layer[] = [];

export const backStack = {
  /** Окно открылось: close закроет его по «Назад». Возвращает «убрать из стопки» — вызвать, когда окно закрылось само. */
  push(close: () => void): () => void {
    const layer: Layer = { close };
    layers.push(layer);
    return () => {
      const index = layers.lastIndexOf(layer);
      if (index >= 0) layers.splice(index, 1);
    };
  },
  /** «Назад»: закрыть верхнее окно. false — окон нет. */
  back(): boolean {
    const layer = layers.pop();
    if (!layer) return false;
    try {
      layer.close();
    } catch {
      // Окно уже закрылось само: «Назад» всё равно израсходован на него.
    }
    return true;
  },
  get size(): number {
    return layers.length;
  },
};
