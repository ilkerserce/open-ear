/**
 * One-beat rhythm cells.
 *
 * Durations are measured in "units" of 1/12 of a beat, so that both binary
 * subdivisions (halves, quarters) and triplets (thirds) are whole numbers.
 * */
export const UNITS_PER_BEAT = 12;

export type RhythmCellId =
  | 'quarter'
  | 'eighths'
  | 'sixteenths'
  | 'eighth-sixteenths'
  | 'sixteenths-eighth'
  | 'dotted-eighth-sixteenth'
  | 'triplet'
  | 'quarter-rest'
  | 'eighth-rest-eighth';

/**
 * The written value of a symbol, used to draw it
 * */
export type RhythmSymbolValue =
  | 'quarter'
  | 'eighth'
  | 'sixteenth'
  | 'dotted-eighth'
  | 'triplet-eighth';

export interface RhythmSymbol {
  kind: 'note' | 'rest';
  value: RhythmSymbolValue;
  /** In units (1/12 of a beat) */
  duration: number;
}

export interface RhythmCell {
  id: RhythmCellId;
  /** Turkish name, used for accessibility and in the explanation */
  name: string;
  /** Turkish rhythm syllables (shown under the notation) */
  syllables: string;
  symbols: RhythmSymbol[];
}

const note = (value: RhythmSymbolValue, duration: number): RhythmSymbol => ({
  kind: 'note',
  value,
  duration,
});
const rest = (value: RhythmSymbolValue, duration: number): RhythmSymbol => ({
  kind: 'rest',
  value,
  duration,
});

export const rhythmCells: Record<RhythmCellId, RhythmCell> = {
  quarter: {
    id: 'quarter',
    name: 'Dörtlük',
    syllables: 'ta',
    symbols: [note('quarter', 12)],
  },
  eighths: {
    id: 'eighths',
    name: 'İki sekizlik',
    syllables: 'ti-ti',
    symbols: [note('eighth', 6), note('eighth', 6)],
  },
  sixteenths: {
    id: 'sixteenths',
    name: 'Dört onaltılık',
    syllables: 'tika-tika',
    symbols: [
      note('sixteenth', 3),
      note('sixteenth', 3),
      note('sixteenth', 3),
      note('sixteenth', 3),
    ],
  },
  'eighth-sixteenths': {
    id: 'eighth-sixteenths',
    name: 'Bir sekizlik, iki onaltılık',
    syllables: 'ti-tika',
    symbols: [note('eighth', 6), note('sixteenth', 3), note('sixteenth', 3)],
  },
  'sixteenths-eighth': {
    id: 'sixteenths-eighth',
    name: 'İki onaltılık, bir sekizlik',
    syllables: 'tika-ti',
    symbols: [note('sixteenth', 3), note('sixteenth', 3), note('eighth', 6)],
  },
  'dotted-eighth-sixteenth': {
    id: 'dotted-eighth-sixteenth',
    name: 'Noktalı sekizlik ve onaltılık',
    syllables: 'tim-ka',
    symbols: [note('dotted-eighth', 9), note('sixteenth', 3)],
  },
  triplet: {
    id: 'triplet',
    name: 'Sekizlik triyole',
    syllables: 'tri-o-le',
    symbols: [
      note('triplet-eighth', 4),
      note('triplet-eighth', 4),
      note('triplet-eighth', 4),
    ],
  },
  'quarter-rest': {
    id: 'quarter-rest',
    name: 'Dörtlük sus',
    syllables: 'sus',
    symbols: [rest('quarter', 12)],
  },
  'eighth-rest-eighth': {
    id: 'eighth-rest-eighth',
    name: 'Sekizlik sus ve sekizlik',
    syllables: '(sus) ti',
    symbols: [rest('eighth', 6), note('eighth', 6)],
  },
};

export const allRhythmCellIds = Object.keys(rhythmCells) as RhythmCellId[];

export function isRhythmCellId(value: string): value is RhythmCellId {
  return Object.prototype.hasOwnProperty.call(rhythmCells, value);
}

/**
 * Start times of the sounding notes of a cell, in units from the start of the beat.
 * Rests produce no onset.
 * */
export function getCellOnsets(cellId: RhythmCellId): number[] {
  const onsets: number[] = [];
  let position = 0;
  for (const symbol of rhythmCells[cellId].symbols) {
    if (symbol.kind === 'note') {
      onsets.push(position);
    }
    position += symbol.duration;
  }
  return onsets;
}

export function getCellLength(cellId: RhythmCellId): number {
  return rhythmCells[cellId].symbols.reduce(
    (sum, symbol) => sum + symbol.duration,
    0,
  );
}
