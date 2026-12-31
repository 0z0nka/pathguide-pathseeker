const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  minus: '−',
  times: '×',
  hellip: '…',
  laquo: '«',
  raquo: '»',
};

/**
 * Превращает описание из данных PF2e (HTML со вставками вида @UUID[...]{Текст}, @Check[...], [[/r 1d6]])
 * в обычный текст — для поиска и коротких подписей. Вставки с подписью заменяются подписью, без подписи — убираются.
 */
export function plainText(html: unknown): string {
  if (typeof html !== 'string' || html === '') return '';
  return (
    html
      // Внутри скобок бывают свои скобки: [[/r 2d6[fire]]] и @Damage[6d6[fire]] — поэтому один уровень вложенности.
      // [[/r 2d6 #flavor]]{подпись} и [[/r 2d6]]
      .replace(/\[\[(?:[^[\]]|\[[^[\]]*\])*\]\]\{([^}]*)\}/g, '$1')
      .replace(/\[\[\/\w+\s+((?:[^[\]#]|\[[^[\]]*\])*)(?:#[^\]]*)?\]\]/g, '$1')
      // @Тип[...]{подпись} -> подпись;  @Тип[...] -> пусто
      .replace(/@\w+\[(?:[^[\]]|\[[^[\]]*\])*\]\{([^}]*)\}/g, '$1')
      .replace(/@\w+\[(?:[^[\]]|\[[^[\]]*\])*\]/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
      .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
      .replace(/\s+/g, ' ')
      .trim()
  );
}
