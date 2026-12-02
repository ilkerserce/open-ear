import { ChordSpec, ChordTypeId, MUTED, Voicing } from './chord-theory';
import { GUITAR_CHORD_DATA } from './guitar-chords.data';

/** A chord as stored in guitar-chords.data.ts. */
export interface RawChord {
  readonly root: number;
  readonly type: ChordTypeId;
  readonly bass?: number;
  /** Slash chords: how the bass is spelled ("F#", "Bb"). */
  readonly bassName?: string;
  /** [frets "x,3,2,0,1,0" from the 6th string, fingers "032010"] */
  readonly voicings: readonly (readonly [string, string])[];
}

export interface ChordEntry {
  /** Stable id, e.g. "G#", "Am7", "D/F#" (used for favourites). */
  readonly id: string;
  readonly spec: ChordSpec;
  readonly bassName?: string;
  readonly voicings: readonly Voicing[];
}

export function parseVoicing([frets, fingers]: readonly [
  string,
  string,
]): Voicing {
  return {
    frets: frets.split(',').map((f) => (f === 'x' ? MUTED : Number(f))),
    fingers: [...fingers].map(Number),
  };
}

/** Root spelled as in ids and searches (ASCII): C, C#, D, Eb, E, F, F#, G, G#, A, Bb, B. */
export const ROOT_ASCII = [
  'C',
  'C#',
  'D',
  'Eb',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'Bb',
  'B',
] as const;

export const TYPE_ASCII_SUFFIX: Readonly<Record<ChordTypeId, string>> = {
  major: '',
  minor: 'm',
  '7': '7',
  maj7: 'maj7',
  m7: 'm7',
  '6': '6',
  m6: 'm6',
  '9': '9',
  m9: 'm9',
  add9: 'add9',
  sus2: 'sus2',
  sus4: 'sus4',
  '7sus4': '7sus4',
  dim: 'dim',
  dim7: 'dim7',
  m7b5: 'm7b5',
  aug: 'aug',
  '5': '5',
};

export function chordId(raw: Pick<RawChord, 'root' | 'type' | 'bassName'>) {
  const base = ROOT_ASCII[raw.root] + TYPE_ASCII_SUFFIX[raw.type];
  return raw.bassName ? `${base}/${raw.bassName}` : base;
}

export function buildLibrary(data: readonly RawChord[]): ChordEntry[] {
  return data.map((raw) => ({
    id: chordId(raw),
    spec:
      raw.bass === undefined
        ? { root: raw.root, type: raw.type }
        : { root: raw.root, type: raw.type, bass: raw.bass },
    bassName: raw.bassName,
    voicings: raw.voicings.map(parseVoicing),
  }));
}

let library: ChordEntry[] | null = null;

/** Every chord of the guide (built once). */
export function chordLibrary(): readonly ChordEntry[] {
  library ??= buildLibrary(GUITAR_CHORD_DATA);
  return library;
}

export function findChord(id: string): ChordEntry | undefined {
  return chordLibrary().find((c) => c.id === id);
}
