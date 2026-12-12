/**
 * Words Nigerian shoppers use for the same thing (PRD §7.2 #2). A search word that
 * appears in a group also matches every other word in that group, so "earpiece"
 * finds earbuds and "minerals" finds soft drinks. Keep groups small and literal:
 * a wrong synonym makes results worse for everyone.
 */
const GROUPS: string[][] = [
  [
    'earbuds',
    'earbud',
    'earphone',
    'earphones',
    'earpiece',
    'earpod',
    'earpods',
    'airpods',
  ],
  ['headphones', 'headphone', 'headset', 'headsets'],
  ['charger', 'charging', 'cable', 'usb'],
  ['adapter', 'adaptor', 'converter', 'dongle'],
  ['mouse', 'mice'],
  ['keyboard', 'keypad'],
  ['controller', 'gamepad', 'joystick'],
  ['smartwatch', 'watch', 'wristwatch'],
  ['band', 'tracker', 'fitness'],
  ['case', 'pouch', 'cover', 'bag'],
  ['soda', 'minerals', 'mineral', 'soft drink', 'drink', 'drinks'],
  ['juice', 'drink', 'drinks'],
  ['snack', 'snacks', 'chops', 'small chops'],
  ['tea', 'lipton'],
  ['provisions', 'groceries', 'grocery', 'foodstuff'],
];

const byWord = new Map<string, string[]>();
for (const group of GROUPS)
  for (const word of group) {
    const merged = new Set([...(byWord.get(word) ?? []), ...group]);
    byWord.set(word, [...merged]);
  }

/** The word itself plus its synonyms (at most 8, so one word can't explode the query). */
export function expandWord(word: string): string[] {
  const w = word.toLowerCase();
  const extra = byWord.get(w) ?? byWord.get(w.replace(/s$/, '')) ?? [];
  return [w, ...extra.filter((x) => x !== w)].slice(0, 8);
}
