import { ChordEntry } from './chord-library';
import { CHORD_TYPE_IDS, ChordTypeId, pitchClass } from './chord-theory';

/**
 * Chord and note names: the international symbol first, the Turkish name in parentheses,
 * e.g. "G♯ / A♭ (Sol diyez / La bemol majör)", "Am (La minör)", "D/F♯ (Re majör, basta Fa diyez)".
 */

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
type Letter = (typeof LETTERS)[number];
const LETTER_PC: Readonly<Record<Letter, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};
export const LETTER_TURKISH: Readonly<Record<Letter, string>> = {
  C: 'Do',
  D: 'Re',
  E: 'Mi',
  F: 'Fa',
  G: 'Sol',
  A: 'La',
  B: 'Si',
};

/** -1 = ♭, 0 = natural, 1 = ♯ */
type Accidental = -1 | 0 | 1;

export interface NoteSpelling {
  readonly letter: Letter;
  readonly accidental: Accidental;
}

const SIGN: Record<Accidental, string> = { [-1]: '♭', 0: '', 1: '♯' };
const ASCII_SIGN: Record<Accidental, string> = { [-1]: 'b', 0: '', 1: '#' };
const TURKISH_SIGN: Record<Accidental, string> = {
  [-1]: ' bemol',
  0: '',
  1: ' diyez',
};

/** "G♯" */
export const spellingSymbol = (s: NoteSpelling) =>
  s.letter + SIGN[s.accidental];
/** "G#" */
export const spellingAscii = (s: NoteSpelling) =>
  s.letter + ASCII_SIGN[s.accidental];
/** "Sol diyez" */
export const spellingTurkish = (s: NoteSpelling) =>
  LETTER_TURKISH[s.letter] + TURKISH_SIGN[s.accidental];
/** "Sol♯" (short, for small labels) */
export const spellingTurkishShort = (s: NoteSpelling) =>
  LETTER_TURKISH[s.letter] + SIGN[s.accidental];

const spell = (letter: Letter, accidental: Accidental = 0): NoteSpelling => ({
  letter,
  accidental,
});

/** Parses "F#", "Bb", "C". */
export function parseSpelling(name: string): NoteSpelling {
  const letter = name[0] as Letter;
  if (!(letter in LETTER_PC)) {
    throw new Error(`bad note name ${name}`);
  }
  const rest = name.slice(1);
  const accidental: Accidental =
    rest === '#' || rest === '♯' ? 1 : rest === 'b' || rest === '♭' ? -1 : 0;
  return spell(letter, accidental);
}

/**
 * How each root is written. Black keys have a conventional spelling (C♯, E♭, F♯, G♯, B♭: the
 * ones guitar songbooks use most) and the other spelling as an alias that is shown next to it and
 * found by the search.
 */
export const ROOT_SPELLINGS: ReadonlyArray<{
  readonly primary: NoteSpelling;
  readonly alias?: NoteSpelling;
}> = [
  { primary: spell('C') },
  { primary: spell('C', 1), alias: spell('D', -1) },
  { primary: spell('D') },
  { primary: spell('E', -1), alias: spell('D', 1) },
  { primary: spell('E') },
  { primary: spell('F') },
  { primary: spell('F', 1), alias: spell('G', -1) },
  { primary: spell('G') },
  { primary: spell('G', 1), alias: spell('A', -1) },
  { primary: spell('A') },
  { primary: spell('B', -1), alias: spell('A', 1) },
  { primary: spell('B') },
];

export interface ChordTypeInfo {
  readonly id: ChordTypeId;
  /** Written after the root: "", "m", "7", "maj7", "m7♭5", … */
  readonly suffix: string;
  /** Turkish name, e.g. "majör", "minör yedili". */
  readonly turkish: string;
  /** One plain-language line about how it sounds. */
  readonly description: string;
}

export const CHORD_TYPES: Readonly<Record<ChordTypeId, ChordTypeInfo>> = {
  major: {
    id: 'major',
    suffix: '',
    turkish: 'majör',
    description: 'Parlak, neşeli bir tını. Şarkıların çoğu bunlarla çalınır.',
  },
  minor: {
    id: 'minor',
    suffix: 'm',
    turkish: 'minör',
    description: 'Hüzünlü, duygusal bir tını.',
  },
  '7': {
    id: '7',
    suffix: '7',
    turkish: 'yedili',
    description:
      'Gergin bir tını; bir sonraki akora gitmek ister. Blues’da çok kullanılır.',
  },
  maj7: {
    id: 'maj7',
    suffix: 'maj7',
    turkish: 'majör yedili',
    description: 'Yumuşak, rüya gibi, hafif caz havası.',
  },
  m7: {
    id: 'm7',
    suffix: 'm7',
    turkish: 'minör yedili',
    description: 'Yumuşak ve hafif hüzünlü; pop ve cazda sık duyulur.',
  },
  '6': {
    id: '6',
    suffix: '6',
    turkish: 'altılı',
    description: 'Tatlı, biraz eski usul, neşeli bir tını.',
  },
  m6: {
    id: 'm6',
    suffix: 'm6',
    turkish: 'minör altılı',
    description: 'Gizemli, biraz karanlık bir tını.',
  },
  '9': {
    id: '9',
    suffix: '9',
    turkish: 'dokuzlu',
    description: 'Yedilinin daha zengin hâli; funk ve blues’da sık.',
  },
  m9: {
    id: 'm9',
    suffix: 'm9',
    turkish: 'minör dokuzlu',
    description: 'Yumuşak ve zengin bir minör tını.',
  },
  add9: {
    id: 'add9',
    suffix: 'add9',
    turkish: 'majör, 9 eklenmiş',
    description: 'Majöre parıltı katar; açık, ferah bir tını.',
  },
  sus2: {
    id: 'sus2',
    suffix: 'sus2',
    turkish: 'asılı 2’li',
    description: 'Ne neşeli ne hüzünlü; açık, havada kalan bir tını.',
  },
  sus4: {
    id: 'sus4',
    suffix: 'sus4',
    turkish: 'asılı 4’lü',
    description:
      'Bekleyen, çözülmek isteyen bir tını; çoğu zaman ardından majör gelir.',
  },
  '7sus4': {
    id: '7sus4',
    suffix: '7sus4',
    turkish: 'yedili asılı 4’lü',
    description: 'Yedilinin daha yumuşak, bekleyen hâli.',
  },
  dim: {
    id: 'dim',
    suffix: 'dim',
    turkish: 'eksik',
    description: 'Gergin, tedirgin bir tını; iki akor arasında geçiş için.',
  },
  dim7: {
    id: 'dim7',
    suffix: 'dim7',
    turkish: 'eksik yedili',
    description: 'Çok gergin, gerilim dolu; geçişlerde kullanılır.',
  },
  m7b5: {
    id: 'm7b5',
    suffix: 'm7♭5',
    turkish: 'yarım eksik',
    description: 'Karanlık ve gergin; caz ve minör şarkılarda geçiş akoru.',
  },
  aug: {
    id: 'aug',
    suffix: 'aug',
    turkish: 'artık',
    description: 'Tuhaf, havada asılı bir tını; bir sonraki akora kayar.',
  },
  '5': {
    id: '5',
    suffix: '5',
    turkish: 'beşli, power akor',
    description:
      'Sadece iki farklı nota (kök ve beşli); ne neşeli ne hüzünlü. Rock’ta, distorsiyonlu gitarla çalınır.',
  },
};

/** Shown with the passing slash chords (bass not in the chord), see PASSING_SLASH_CHORDS. */
export const PASSING_CHORD_TEXT =
  'Geçiş akoru: bas notası akordan değil; bir akordan diğerine yürürken kullanılır.';

/** A typical progression for each passing slash chord (by chord id). */
export const PASSING_CHORD_USES: Readonly<Record<string, string>> = {
  'D/C': 'D → D/C → G/B',
  'G/F#': 'G → G/F♯ → Em',
  'G/F': 'G → G/F → C/E',
  'Am/G': 'Am → Am/G → F',
  'A/G': 'A → A/G → D/F♯',
  'A/G#': 'A → A/G♯ → F♯m',
  'Em/D': 'Em → Em/D → C',
  'F/E': 'F → F/E → Dm',
  'C/B': 'C → C/B → Am',
};

/** Explains slash chords in the legend. */
export const SLASH_CHORD_DESCRIPTION =
  'D/F♯ gibi akorlar: eğik çizgiden sonraki nota, en kalın (en pes) çalınan notadır. Bas yürüyüşlerinde akorlar arasını yumuşatır.';

export interface ChordName {
  /** "G♯", "Am", "D/F♯" */
  readonly symbol: string;
  /** "Sol diyez majör", "La minör", "Re majör, basta Fa diyez" */
  readonly turkish: string;
  /** Black-key roots: the other spelling, "A♭" / "La bemol majör". */
  readonly aliasSymbol?: string;
  readonly aliasTurkish?: string;
  /** What the page shows as the title: "G♯ / A♭" */
  readonly title: string;
  /** Turkish under the title: "Sol diyez / La bemol majör" */
  readonly subtitle: string;
  /** Everything on one line: "G♯ / A♭ (Sol diyez / La bemol majör)" */
  readonly full: string;
}

export function chordName(
  entry: Pick<ChordEntry, 'spec' | 'bassName'>,
): ChordName {
  const { root, type } = entry.spec;
  const info = CHORD_TYPES[type];
  const { primary, alias } = ROOT_SPELLINGS[pitchClass(root)];
  if (entry.bassName) {
    const bass = parseSpelling(entry.bassName);
    const symbol = `${spellingSymbol(primary)}${info.suffix}/${spellingSymbol(bass)}`;
    const turkish = `${spellingTurkish(primary)} ${info.turkish}, basta ${spellingTurkish(bass)}`;
    return {
      symbol,
      turkish,
      title: symbol,
      subtitle: turkish,
      full: `${symbol} (${turkish})`,
    };
  }
  const symbol = spellingSymbol(primary) + info.suffix;
  const turkish = `${spellingTurkish(primary)} ${info.turkish}`;
  if (!alias) {
    return {
      symbol,
      turkish,
      title: symbol,
      subtitle: turkish,
      full: `${symbol} (${turkish})`,
    };
  }
  const aliasSymbol = spellingSymbol(alias) + info.suffix;
  const aliasTurkish = `${spellingTurkish(alias)} ${info.turkish}`;
  const title = `${symbol} / ${aliasSymbol}`;
  const subtitle = `${spellingTurkish(primary)} / ${spellingTurkish(alias)} ${info.turkish}`;
  return {
    symbol,
    turkish,
    aliasSymbol,
    aliasTurkish,
    title,
    subtitle,
    full: `${title} (${subtitle})`,
  };
}

/** Which letter (scale degree, 0 = root) each interval is written with. */
function degreeOf(interval: number, type: ChordTypeId): number {
  switch (interval) {
    case 0:
      return 0;
    case 1:
    case 2:
      return 1;
    case 3:
    case 4:
      return 2;
    case 5:
      return 3;
    case 6:
    case 7:
    case 8:
      return 4;
    case 9:
      // the 7th of a diminished seventh chord is a "double flat 7th" (B dim7: B D F A♭)
      return type === 'dim7' ? 6 : 5;
    default:
      return 6;
  }
}

const SHARP_SPELLINGS: readonly NoteSpelling[] = [
  spell('C'),
  spell('C', 1),
  spell('D'),
  spell('D', 1),
  spell('E'),
  spell('F'),
  spell('F', 1),
  spell('G'),
  spell('G', 1),
  spell('A'),
  spell('A', 1),
  spell('B'),
];
const FLAT_SPELLINGS: readonly NoteSpelling[] = [
  spell('C'),
  spell('D', -1),
  spell('D'),
  spell('E', -1),
  spell('E'),
  spell('F'),
  spell('G', -1),
  spell('G'),
  spell('A', -1),
  spell('A'),
  spell('B', -1),
  spell('B'),
];

/**
 * How the note `pc` is written inside the chord `entry`: by its scale degree from the root
 * (C minor: C E♭ G; G♯ major: G♯ C D♯). Never uses double sharps/flats or B♯/E♯/C♭/F♭ (the plain
 * name is easier for a beginner); the slash chord bass keeps the name from the chord symbol.
 */
export function spellNoteInChord(
  pc: number,
  entry: Pick<ChordEntry, 'spec' | 'bassName'>,
): NoteSpelling {
  pc = pitchClass(pc);
  const { root, type, bass } = entry.spec;
  const rootSpelling = ROOT_SPELLINGS[pitchClass(root)].primary;
  if (entry.bassName && bass !== undefined && pc === pitchClass(bass)) {
    return parseSpelling(entry.bassName);
  }
  const interval = pitchClass(pc - root);
  const letterIndex =
    (LETTERS.indexOf(rootSpelling.letter) + degreeOf(interval, type)) % 7;
  const letter = LETTERS[letterIndex];
  let difference = pitchClass(pc - LETTER_PC[letter]);
  if (difference > 6) {
    difference -= 12;
  }
  const awkward =
    (letter === 'B' && difference === 1) ||
    (letter === 'E' && difference === 1) ||
    (letter === 'C' && difference === -1) ||
    (letter === 'F' && difference === -1);
  if (Math.abs(difference) <= 1 && !awkward) {
    return spell(letter, difference as Accidental);
  }
  return (rootSpelling.accidental === -1 ? FLAT_SPELLINGS : SHARP_SPELLINGS)[
    pc
  ];
}

// ---------------------------------------------------------------------------------------------
// Search

/**
 * Lower-cases the Turkish way (İ → i, I → ı), then drops accents and dotless i (ı → i, ö → o, ş → s,
 * …), turns ♯ into # and ♭ into b, and removes spaces and punctuation other than "#" and "/".
 */
export function normalizeSearch(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[♯＃]/g, '#')
    .replace(/♭/g, 'b')
    .replace(/[^a-z0-9#/+]/g, '');
}

/** Other common ways to write a type's symbol. */
const SUFFIX_ALTERNATIVES: Partial<Record<ChordTypeId, readonly string[]>> = {
  major: ['maj', 'major'],
  minor: ['min', 'minor'],
  maj7: ['ma7', 'major7'],
  m7: ['min7'],
  m7b5: ['m7-5'],
  aug: ['+'],
};

const keyCache = new WeakMap<object, string[]>();

/** All texts (normalized) that find this chord. */
export function searchKeys(
  entry: Pick<ChordEntry, 'spec' | 'bassName'>,
): string[] {
  let keys = keyCache.get(entry);
  if (!keys) {
    keys = computeSearchKeys(entry);
    keyCache.set(entry, keys);
  }
  return keys;
}

function computeSearchKeys(
  entry: Pick<ChordEntry, 'spec' | 'bassName'>,
): string[] {
  const { root, type } = entry.spec;
  const info = CHORD_TYPES[type];
  const { primary, alias } = ROOT_SPELLINGS[pitchClass(root)];
  const suffixes = [info.suffix, ...(SUFFIX_ALTERNATIVES[type] ?? [])];
  const bass = entry.bassName ? parseSpelling(entry.bassName) : null;
  const bassPc = bass
    ? pitchClass(LETTER_PC[bass.letter] + bass.accidental)
    : 0;
  const bassAliases = bass
    ? [bass, SHARP_SPELLINGS[bassPc], FLAT_SPELLINGS[bassPc]]
    : [];
  const keys = new Set<string>();
  for (const rootSpelling of alias ? [primary, alias] : [primary]) {
    const letter = spellingAscii(rootSpelling);
    const letterTurkishSign =
      rootSpelling.letter + TURKISH_SIGN[rootSpelling.accidental];
    const turkishRoot = spellingTurkish(rootSpelling);
    // "Sol#", "Solb" (♯/♭ normalize to #/b)
    const turkishRootSign =
      LETTER_TURKISH[rootSpelling.letter] + ASCII_SIGN[rootSpelling.accidental];
    const roots = [letter, letterTurkishSign, turkishRoot, turkishRootSign];
    for (const r of roots) {
      for (const suffix of suffixes) {
        if (bass) {
          for (const b of bassAliases) {
            keys.add(`${r}${suffix}/${spellingAscii(b)}`);
            keys.add(`${r}${suffix}/${spellingTurkish(b)}`);
            keys.add(
              `${r}${suffix}/${LETTER_TURKISH[b.letter]}${ASCII_SIGN[b.accidental]}`,
            );
          }
        } else {
          keys.add(`${r}${suffix}`);
        }
      }
      if (bass) {
        keys.add(`${r} ${info.turkish} basta ${spellingTurkish(bass)}`);
      } else {
        keys.add(`${r} ${info.turkish}`);
      }
    }
  }
  return [...keys].map(normalizeSearch);
}

/**
 * Chords that match `query`, best first: exact names, then names starting with the query (the
 * closest first: "sol" → G, Gm, G7 … before G♯ "sol diyez …"), then, for queries of 3+ characters,
 * names containing it. Ties keep the order of the chord types (majör, minör, yedili, …) and roots.
 */
export function searchChords(
  query: string,
  entries: readonly ChordEntry[],
): ChordEntry[] {
  const q = normalizeSearch(query);
  if (!q) {
    return [];
  }
  const results: Array<{ entry: ChordEntry; score: number; order: number }> =
    [];
  entries.forEach((entry) => {
    // 0 = exact; 1xx/2xx = starts with the query (xx = letters left over); 1000 = contains it
    let best = Infinity;
    for (const k of searchKeys(entry)) {
      if (k === q) {
        best = 0;
        break;
      }
      if (k.startsWith(q)) {
        // "sol" → G chords before "sol#…"/"solb…" (another root)
        const otherRoot = /^[#b]/.test(k.slice(q.length)) ? 100 : 0;
        best = Math.min(
          best,
          100 + otherRoot + Math.min(k.length - q.length, 99),
        );
      } else if (q.length >= 3 && k.includes(q)) {
        best = Math.min(best, 1000);
      }
    }
    if (best < Infinity) {
      const typeOrder = CHORD_TYPE_IDS.indexOf(entry.spec.type);
      const slash = entry.spec.bass === undefined ? 0 : 1;
      results.push({
        entry,
        score: best,
        order:
          slash * 1e6 +
          typeOrder * 1e4 +
          entry.spec.root * 100 +
          (entry.spec.bass ?? 0),
      });
    }
  });
  return results
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map((r) => r.entry);
}
