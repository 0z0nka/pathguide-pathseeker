export type BuilderSection =
  | 'basics'
  | 'attributes'
  | 'skills'
  | 'feats'
  | 'spells'
  | 'languages'
  | 'equipment'
  | 'companions'
  | 'plan';

/**
 * Переводит активную вкладку листа (Ложа или Путеискатель) в соответствующий раздел Конструктора.
 */
export function sheetTabToBuilderSection(tab: string | null | undefined): BuilderSection {
  switch (tab) {
    case 'inventory':
    case 'items':
    case 'crafting':
      return 'equipment';
    case 'spells':
      return 'spells';
    case 'skills':
      return 'skills';
    case 'feats':
      return 'feats';
    default:
      return 'basics';
  }
}
