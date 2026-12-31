/**
 * Учебная программа арканной школы волшебника (Player Core): заклинания по рангам из описания школы.
 * «Curriculum cantrips: … 1st: … 2nd: …», в переводе — «Чары: … 1-й: …». Дальше — «School Spells» / «Заклинания школы»:
 * это фокусные заклинания, в программу они не входят.
 */

const LABEL = /(cantrips?|чары|заговоры|\b\d+(?:st|nd|rd|th)|\d+-(?:й|го))\s*:/gi;
const STOP = /(?:school spells|заклинания школы)[^a-zа-яё]*(?:initial|начальн)/i;
const LINK = /@UUID\[([^\]]+)\]/g;

/** Ранг → ссылки на заклинания программы (как записаны в тексте). Пусто — программы нет (единая магическая теория). */
export function parseCurriculum(html: string): Map<number, string[]> {
  const result = new Map<number, string[]>();
  const text = html.replace(/<[^>]+>/g, ' ');
  const stop = STOP.exec(text);
  const body = stop ? text.slice(0, stop.index) : text;
  const labels = [...body.matchAll(LABEL)];
  labels.forEach((match, index) => {
    const label = (match[1] ?? '').toLowerCase();
    const digit = /(\d+)/.exec(label);
    const rank = digit ? Number(digit[1]) : 0;
    const start = (match.index ?? 0) + match[0].length;
    const end = labels[index + 1]?.index ?? body.length;
    const links = [...body.slice(start, end).matchAll(LINK)].map((link) => link[1]!).filter((uuid) => /spells/i.test(uuid));
    if (!links.length) return;
    result.set(rank, [...(result.get(rank) ?? []), ...links]);
  });
  return result;
}
