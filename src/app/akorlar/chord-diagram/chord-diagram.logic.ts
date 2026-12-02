import { ChordEntry } from '../chord-library';
import {
  spellNoteInChord,
  spellingTurkish,
  spellingTurkishShort,
} from '../chord-naming';
import {
  MUTED,
  STRING_COUNT,
  Voicing,
  baseFretOf,
  deriveBarres,
  soundingMidi,
} from '../chord-theory';

/** Open-string names from the 6th (thick, low) string to the 1st. */
export const STRING_NAMES = ['Mi', 'La', 'Re', 'Sol', 'Si', 'Mi'] as const;
export const STRING_LETTERS = ['E', 'A', 'D', 'G', 'B', 'E'] as const;

export const FINGER_NAMES = ['', 'işaret', 'orta', 'yüzük', 'serçe'] as const;

// geometry (SVG user units; the SVG scales to its box)
const LEFT = 58;
const STRING_GAP = 32;
const TOP = 34;
const FRET_GAP = 38;
const DOT_RADIUS = 12.5;
export const MIN_FRET_ROWS = 4;

export interface DiagramColumn {
  /** 0 = 6th (low Mi) … 5 = 1st string */
  readonly string: number;
  readonly x: number;
  readonly strokeWidth: number;
  /** "×" don't play, "○" play open, null when fretted */
  readonly marker: '×' | '○' | null;
  /** Short name of the note this string sounds ("Sol♯"), null when not played. */
  readonly note: string | null;
  readonly isRoot: boolean;
  readonly stringName: string;
  readonly letter: string;
}

export interface DiagramDot {
  readonly string: number;
  readonly fret: number;
  readonly finger: number;
  readonly x: number;
  readonly y: number;
  readonly isRoot: boolean;
}

export interface DiagramBarre {
  readonly fret: number;
  readonly finger: number;
  readonly fromString: number;
  readonly toString: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface DiagramLayout {
  readonly width: number;
  readonly height: number;
  readonly baseFret: number;
  /** "5. perde" when the box does not start at the nut. */
  readonly baseFretLabel: string | null;
  readonly fretRows: number;
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly fretLineYs: readonly number[];
  readonly columns: readonly DiagramColumn[];
  readonly dots: readonly DiagramDot[];
  readonly barres: readonly DiagramBarre[];
  readonly dotRadius: number;
  readonly markerY: number;
  readonly noteY: number;
  readonly stringNameY: number;
  readonly letterY: number;
  readonly baseFretLabelX: number;
  readonly baseFretLabelAnchor: 'start' | 'end';
  readonly baseFretLabelY: number;
}

/**
 * Where everything goes in the chord box. Strings run left to right from the thick low Mi
 * (6th string); `mirrored` (left-handed view) reverses that order.
 */
export function layoutDiagram(
  voicing: Voicing,
  entry: Pick<ChordEntry, 'spec' | 'bassName'>,
  mirrored = false,
): DiagramLayout {
  const baseFret = baseFretOf(voicing.frets);
  const fretted = voicing.frets.filter((f) => f > 0);
  const highest = fretted.length ? Math.max(...fretted) : 0;
  const fretRows = Math.max(MIN_FRET_ROWS, highest - baseFret + 1);
  const xOf = (string: number) =>
    LEFT + (mirrored ? STRING_COUNT - 1 - string : string) * STRING_GAP;
  const yOf = (fret: number) => TOP + (fret - baseFret + 0.5) * FRET_GAP;
  const midi = soundingMidi(voicing.frets);
  const rootPc = entry.spec.root;
  const isRoot = (string: number) =>
    midi[string] !== null && (midi[string]! - rootPc) % 12 === 0;

  const columns: DiagramColumn[] = voicing.frets.map((fret, string) => ({
    string,
    x: xOf(string),
    strokeWidth: [2.6, 2.2, 1.9, 1.6, 1.3, 1.1][string],
    marker: fret === MUTED ? '×' : fret === 0 ? '○' : null,
    note:
      midi[string] === null
        ? null
        : spellingTurkishShort(spellNoteInChord(midi[string]!, entry)),
    isRoot: isRoot(string),
    stringName: STRING_NAMES[string],
    letter: STRING_LETTERS[string],
  }));

  const barres = deriveBarres(voicing);
  const coveredByBarre = (string: number, fret: number) =>
    barres.some(
      (b) =>
        b.fret === fret &&
        b.finger === voicing.fingers[string] &&
        string >= b.fromString &&
        string <= b.toString,
    );

  const dots: DiagramDot[] = [];
  voicing.frets.forEach((fret, string) => {
    if (fret > 0 && !coveredByBarre(string, fret)) {
      dots.push({
        string,
        fret,
        finger: voicing.fingers[string],
        x: xOf(string),
        y: yOf(fret),
        isRoot: isRoot(string),
      });
    }
  });

  const diagramBarres: DiagramBarre[] = barres.map((b) => {
    const x1 = Math.min(xOf(b.fromString), xOf(b.toString));
    const x2 = Math.max(xOf(b.fromString), xOf(b.toString));
    return {
      ...b,
      x: x1 - DOT_RADIUS,
      y: yOf(b.fret) - DOT_RADIUS,
      width: x2 - x1 + 2 * DOT_RADIUS,
      height: 2 * DOT_RADIUS,
    };
  });

  const bottom = TOP + fretRows * FRET_GAP;
  const right = LEFT + (STRING_COUNT - 1) * STRING_GAP;
  return {
    width: right + LEFT,
    height: bottom + 66,
    baseFret,
    baseFretLabel: baseFret > 1 ? `${baseFret}. perde` : null,
    fretRows,
    top: TOP,
    bottom,
    left: LEFT,
    right,
    fretLineYs: Array.from(
      { length: fretRows + 1 },
      (_, i) => TOP + i * FRET_GAP,
    ),
    columns,
    dots,
    barres: diagramBarres,
    dotRadius: DOT_RADIUS,
    markerY: TOP - 12,
    noteY: bottom + 20,
    stringNameY: bottom + 42,
    letterY: bottom + 58,
    // two lines ("7." over "perde") left of the first fret row, clear of a barre's rounded end
    // next to the thick string: on the left, or on the right when mirrored
    baseFretLabelX: mirrored ? right + DOT_RADIUS + 4 : LEFT - DOT_RADIUS - 4,
    baseFretLabelAnchor: mirrored ? 'start' : 'end',
    baseFretLabelY: yOf(baseFret) - 2,
  };
}

/**
 * What a screen reader says about the diagram, string by string from the 6th:
 * "6. tel: çalma; 5. tel: 3. perde, 3. parmak (yüzük), Do; …".
 */
export function diagramAriaLabel(
  voicing: Voicing,
  entry: Pick<ChordEntry, 'spec' | 'bassName'>,
): string {
  const midi = soundingMidi(voicing.frets);
  const barres = deriveBarres(voicing);
  const parts = voicing.frets.map((fret, string) => {
    const label = `${STRING_COUNT - string}. tel`;
    if (fret === MUTED) {
      return `${label}: çalma`;
    }
    const note = spellingTurkish(spellNoteInChord(midi[string]!, entry));
    if (fret === 0) {
      return `${label}: açık çal, ${note}`;
    }
    const finger = voicing.fingers[string];
    const barre = barres.some(
      (b) =>
        b.fret === fret &&
        b.finger === finger &&
        string >= b.fromString &&
        string <= b.toString,
    );
    return `${label}: ${fret}. perde, ${finger}. parmak (${FINGER_NAMES[finger]}${barre ? ', barre' : ''}), ${note}`;
  });
  return parts.join('; ');
}
