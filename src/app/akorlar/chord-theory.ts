/**
 * Guitar chord theory: chord types, sounding pitches of a voicing, and the checks every shipped
 * voicing must pass (right notes, playable fingering).
 *
 * Pure and dependency-free on purpose: build-tools/generate-guitar-chords.ts runs this file directly
 * with Node to build (and clean) the chord data, and the unit tests run the same checks on every
 * voicing that ships.
 *
 * Strings are indexed 0..5 from the thick low Mi (6th string, E2) to the thin high Mi (1st string,
 * E4), i.e. in the order guitar diagrams draw them from left to right.
 */

/** Standard tuning E2 A2 D3 G3 B3 E4 as MIDI numbers, string index 0 = 6th string. */
export const STANDARD_TUNING_MIDI: readonly number[] = [40, 45, 50, 55, 59, 64];

export const STRING_COUNT = 6;

/** Fret value for a string that is not played ("×"). 0 = played open ("○"). */
export const MUTED = -1;

export const CHORD_TYPE_IDS = [
  'major',
  'minor',
  '7',
  'maj7',
  'm7',
  '6',
  'm6',
  '9',
  'm9',
  'add9',
  'sus2',
  'sus4',
  '7sus4',
  'dim',
  'dim7',
  'm7b5',
  'aug',
  '5',
] as const;

export type ChordTypeId = (typeof CHORD_TYPE_IDS)[number];

export interface ChordTypeTones {
  /** Intervals above the root (semitones, 0..11) that every voicing must contain. */
  readonly required: readonly number[];
  /** Intervals that may sound but may also be left out. */
  readonly optional: readonly number[];
}

/**
 * Required and optional chord tones (semitones above the root).
 *
 * Rules:
 * - Triads (major, minor, sus2, sus4, dim, aug) need all three tones.
 * - dim / dim7 / m7♭5 need their ♭5 and aug its ♯5: the altered fifth is what defines them.
 * - Seventh, sixth and ninth chords (7, maj7, m7, 6, m6, 9, m9, add9, 7sus4) may leave out the
 *   perfect fifth, as guitarists commonly do; root, third (or the 4th for 7sus4) and the defining
 *   6th/7th/9th are required.
 * - The power chord ("5") is root and fifth only: a third would make it major or minor.
 */
export const CHORD_TYPE_TONES: Readonly<Record<ChordTypeId, ChordTypeTones>> = {
  major: { required: [0, 4, 7], optional: [] },
  minor: { required: [0, 3, 7], optional: [] },
  '7': { required: [0, 4, 10], optional: [7] },
  maj7: { required: [0, 4, 11], optional: [7] },
  m7: { required: [0, 3, 10], optional: [7] },
  '6': { required: [0, 4, 9], optional: [7] },
  m6: { required: [0, 3, 9], optional: [7] },
  '9': { required: [0, 4, 10, 2], optional: [7] },
  m9: { required: [0, 3, 10, 2], optional: [7] },
  add9: { required: [0, 4, 2], optional: [7] },
  sus2: { required: [0, 2, 7], optional: [] },
  sus4: { required: [0, 5, 7], optional: [] },
  '7sus4': { required: [0, 5, 10], optional: [7] },
  dim: { required: [0, 3, 6], optional: [] },
  dim7: { required: [0, 3, 6, 9], optional: [] },
  m7b5: { required: [0, 3, 6, 10], optional: [] },
  aug: { required: [0, 4, 8], optional: [] },
  '5': { required: [0, 7], optional: [] },
};

/** A chord: root pitch class (C = 0 … B = 11), type, and for slash chords the bass pitch class. */
export interface ChordSpec {
  readonly root: number;
  readonly type: ChordTypeId;
  /** Slash chords ("D/F♯"): the note that must sound lowest. */
  readonly bass?: number;
}

/**
 * One way to play a chord.
 * `frets[i]`: absolute fret on string i (0 = open, MUTED = not played).
 * `fingers[i]`: 1 index, 2 middle, 3 ring, 4 little finger; 0 for open/muted strings.
 * A finger on several strings at the same fret is a barre.
 */
export interface Voicing {
  readonly frets: readonly number[];
  readonly fingers: readonly number[];
}

export interface Barre {
  readonly fret: number;
  readonly finger: number;
  /** Lowest-index (thickest) string the bar covers. */
  readonly fromString: number;
  /** Highest-index (thinnest) string the bar covers. */
  readonly toString: number;
}

export const pitchClass = (midi: number) => ((midi % 12) + 12) % 12;

/** MIDI note sounding on each string; null for muted strings. */
export function soundingMidi(frets: readonly number[]): (number | null)[] {
  return frets.map((fret, string) =>
    fret === MUTED ? null : STANDARD_TUNING_MIDI[string] + fret,
  );
}

/** The barres of a voicing: one finger pressing two or more strings at the same fret. */
export function deriveBarres(voicing: Voicing): Barre[] {
  const barres: Barre[] = [];
  for (let finger = 1; finger <= 4; finger++) {
    const strings: number[] = [];
    voicing.fingers.forEach((f, string) => {
      if (f === finger && voicing.frets[string] > 0) {
        strings.push(string);
      }
    });
    if (strings.length < 2) {
      continue;
    }
    const frets = new Set(strings.map((s) => voicing.frets[s]));
    if (frets.size !== 1) {
      continue; // reported by validatePlayability
    }
    barres.push({
      fret: voicing.frets[strings[0]],
      finger,
      fromString: strings[0],
      toString: strings[strings.length - 1],
    });
  }
  return barres;
}

/**
 * Slash chords whose bass is NOT a chord tone, kept because guitarists use them all the time as
 * passing chords in a walking bass line (G → G/F♯ → Em). Every other slash chord must have a chord
 * tone in the bass (D/F♯, C/G, …).
 */
export const PASSING_SLASH_CHORDS: readonly ChordSpec[] = [
  { root: 2, type: 'major', bass: 0 }, // D/C
  { root: 7, type: 'major', bass: 6 }, // G/F♯
  { root: 7, type: 'major', bass: 5 }, // G/F
  { root: 9, type: 'minor', bass: 7 }, // Am/G
  { root: 9, type: 'major', bass: 7 }, // A/G
  { root: 9, type: 'major', bass: 8 }, // A/G♯
  { root: 4, type: 'minor', bass: 2 }, // Em/D
  { root: 5, type: 'major', bass: 4 }, // F/E
  { root: 0, type: 'major', bass: 11 }, // C/B
];

export function isPassingSlashChord(spec: ChordSpec): boolean {
  return PASSING_SLASH_CHORDS.some(
    (p) =>
      p.root === pitchClass(spec.root) &&
      p.type === spec.type &&
      spec.bass !== undefined &&
      p.bass === pitchClass(spec.bass),
  );
}

/** Problems with the notes of `voicing` as the chord `spec`; empty when correct. */
export function validateNotes(voicing: Voicing, spec: ChordSpec): string[] {
  const errors: string[] = [];
  const tones = CHORD_TYPE_TONES[spec.type];
  if (!tones) {
    return [`unknown chord type ${spec.type}`];
  }
  const sounding = soundingMidi(voicing.frets).filter(
    (m): m is number => m !== null,
  );
  if (sounding.length < 3) {
    errors.push(`only ${sounding.length} strings sound`);
    return errors;
  }
  const intervals = new Set(sounding.map((m) => pitchClass(m - spec.root)));
  const allowed = new Set([...tones.required, ...tones.optional]);
  const bassInterval =
    spec.bass === undefined ? 0 : pitchClass(spec.bass - spec.root);
  if (spec.bass !== undefined && !allowed.has(bassInterval)) {
    if (isPassingSlashChord(spec)) {
      allowed.add(bassInterval);
    } else {
      errors.push('the bass is not a chord tone');
    }
  }
  for (const interval of intervals) {
    if (!allowed.has(interval)) {
      errors.push(`interval ${interval} is not a chord tone`);
    }
  }
  for (const interval of tones.required) {
    if (!intervals.has(interval)) {
      errors.push(`required interval ${interval} is missing`);
    }
  }
  const lowest = Math.min(...sounding);
  if (pitchClass(lowest - spec.root) !== bassInterval) {
    errors.push(
      spec.bass === undefined
        ? 'lowest note is not the root'
        : 'lowest note is not the named bass',
    );
  }
  return errors;
}

export interface PlayabilityResult {
  readonly errors: string[];
  /** The fingers span 5 frets: playable, but a stretch. */
  readonly stretch: boolean;
}

/** Highest span (in frets, counting both ends) a voicing may have without being flagged. */
export const MAX_NORMAL_SPAN = 4;
export const MAX_STRETCH_SPAN = 5;
/** Highest fret a voicing may use. */
export const MAX_FRET = 17;

/** Problems with the fingering of `voicing`; empty when a person can play it. */
export function validatePlayability(voicing: Voicing): PlayabilityResult {
  const errors: string[] = [];
  const { frets, fingers } = voicing;
  if (frets.length !== STRING_COUNT || fingers.length !== STRING_COUNT) {
    return { errors: ['needs 6 frets and 6 fingers'], stretch: false };
  }
  const fretOfFinger = new Map<number, number>();
  for (let string = 0; string < STRING_COUNT; string++) {
    const fret = frets[string];
    const finger = fingers[string];
    if (!Number.isInteger(fret) || fret < MUTED || fret > MAX_FRET) {
      errors.push(`string ${string}: bad fret ${fret}`);
      continue;
    }
    if (fret <= 0) {
      if (finger !== 0) {
        errors.push(`string ${string}: open/muted but has finger ${finger}`);
      }
      continue;
    }
    if (!Number.isInteger(finger) || finger < 1 || finger > 4) {
      errors.push(`string ${string}: fretted without a finger 1-4`);
      continue;
    }
    const other = fretOfFinger.get(finger);
    if (other !== undefined && other !== fret) {
      errors.push(`finger ${finger} on two different frets`);
    }
    fretOfFinger.set(finger, fret);
  }
  if (errors.length) {
    return { errors, stretch: false };
  }

  // a barre lies across every string between its ends: those must be fretted at or above it
  for (const barre of deriveBarres(voicing)) {
    for (let s = barre.fromString; s <= barre.toString; s++) {
      if (frets[s] < barre.fret) {
        errors.push(
          `string ${s} is open, muted or fretted below the barre at fret ${barre.fret}`,
        );
      } else if (frets[s] === barre.fret && fingers[s] !== barre.finger) {
        errors.push(`string ${s} is under the barre but has another finger`);
      }
    }
  }

  // convention: a higher finger never presses a lower fret than a lower finger
  const used = [...fretOfFinger.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < used.length; i++) {
    if (used[i][1] < used[i - 1][1]) {
      errors.push(
        `finger ${used[i][0]} is on a lower fret than finger ${used[i - 1][0]}`,
      );
    }
  }

  let stretch = false;
  if (used.length) {
    const fretted = used.map(([, fret]) => fret);
    const span = Math.max(...fretted) - Math.min(...fretted) + 1;
    if (span > MAX_STRETCH_SPAN) {
      errors.push(`spans ${span} frets`);
    } else if (span > MAX_NORMAL_SPAN) {
      stretch = true;
    }
  }
  return { errors, stretch };
}

/** All problems of a voicing for a chord (notes and fingering). Empty when it may ship. */
export function validateVoicing(voicing: Voicing, spec: ChordSpec): string[] {
  return [
    ...validateNotes(voicing, spec),
    ...validatePlayability(voicing).errors,
  ];
}

/**
 * The first fret drawn in a chord box: 1 (with the nut) when everything fits in the first 4 frets,
 * otherwise the lowest fretted fret.
 */
export function baseFretOf(frets: readonly number[]): number {
  const fretted = frets.filter((f) => f > 0);
  if (!fretted.length || Math.max(...fretted) <= 4) {
    return 1;
  }
  return Math.min(...fretted);
}

/** Lowest fret used by a finger (0 when only open strings sound); for sorting positions. */
export function lowestFret(frets: readonly number[]): number {
  const fretted = frets.filter((f) => f > 0);
  return fretted.length ? Math.min(...fretted) : 0;
}

/**
 * Power chords (root + fifth + octave), built from three movable shapes:
 * root on the 6th string, on the 5th string, and on the 4th string. Played open where the root
 * is an open string (E5, A5, D5).
 */
export function powerChordVoicings(root: number): Voicing[] {
  const voicings: Voicing[] = [];
  const shape = (rootString: number, offsets: number[]): Voicing => {
    const rootFret = pitchClass(root - STANDARD_TUNING_MIDI[rootString]);
    const frets = Array<number>(STRING_COUNT).fill(MUTED);
    const fingers = Array<number>(STRING_COUNT).fill(0);
    offsets.forEach((offset, i) => {
      frets[rootString + i] = rootFret + offset;
    });
    if (rootFret === 0) {
      // open root: 1st finger on the fifth, 2nd and 3rd go up from there
      offsets.forEach((offset, i) => {
        fingers[rootString + i] = offset === 0 ? 0 : i;
      });
    } else {
      offsets.forEach((offset, i) => {
        fingers[rootString + i] = [1, 3, 4][i];
      });
    }
    return { frets, fingers };
  };
  // 6th and 5th string roots: fifth and octave two frets up on the next two strings
  voicings.push(shape(0, [0, 2, 2]));
  voicings.push(shape(1, [0, 2, 2]));
  // 4th string root: the B string is tuned a third (not a fourth) above G, so the octave is +3
  voicings.push(shape(2, [0, 2, 3]));
  return voicings;
}
