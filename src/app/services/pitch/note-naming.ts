/**
 * Frequency <-> note mapping (12-tone equal temperament).
 *
 * Naming convention: sharps only, written with the "♯" sign
 * (Turkish fixed-do: Do, Do♯, Re, Re♯, Mi, Fa, Fa♯, Sol, Sol♯, La, La♯, Si).
 */

export const DEFAULT_A4_FREQUENCY = 440;

export const TURKISH_NOTE_NAMES = [
  'Do',
  'Do♯',
  'Re',
  'Re♯',
  'Mi',
  'Fa',
  'Fa♯',
  'Sol',
  'Sol♯',
  'La',
  'La♯',
  'Si',
] as const;

export const LETTER_NOTE_NAMES = [
  'C',
  'C♯',
  'D',
  'D♯',
  'E',
  'F',
  'F♯',
  'G',
  'G♯',
  'A',
  'A♯',
  'B',
] as const;

/** ASCII names as used by Tone.js / the rest of the app (e.g. "C#4"). */
const ASCII_NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export interface NoteInfo {
  /** Nearest MIDI note number (A4 = 69, C4 = 60). */
  midi: number;
  /** Turkish note name without octave, e.g. "Do♯". */
  turkishName: string;
  /** Letter name with octave, e.g. "C♯4". */
  letterName: string;
  /** ASCII scientific pitch name as used by Tone.js, e.g. "C#4". */
  scientificName: string;
  /** Octave number (scientific pitch notation, C4 = middle C). */
  octave: number;
}

export interface FrequencyNoteInfo extends NoteInfo {
  frequency: number;
  /** Fractional MIDI number, e.g. 69.2 */
  exactMidi: number;
  /** Deviation from the nearest note, −50..+50. Negative = flat ("Pes"), positive = sharp ("Tiz"). */
  cents: number;
}

export function frequencyToMidi(
  frequency: number,
  a4: number = DEFAULT_A4_FREQUENCY,
): number {
  return 69 + 12 * Math.log2(frequency / a4);
}

export function midiToFrequency(
  midi: number,
  a4: number = DEFAULT_A4_FREQUENCY,
): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteInfo(midi: number): NoteInfo {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  return {
    midi: rounded,
    turkishName: TURKISH_NOTE_NAMES[pitchClass],
    letterName: `${LETTER_NOTE_NAMES[pitchClass]}${octave}`,
    scientificName: `${ASCII_NOTE_NAMES[pitchClass]}${octave}`,
    octave,
  };
}

export function frequencyToNoteInfo(
  frequency: number,
  a4: number = DEFAULT_A4_FREQUENCY,
): FrequencyNoteInfo {
  const exactMidi = frequencyToMidi(frequency, a4);
  const info = midiToNoteInfo(exactMidi);
  return {
    ...info,
    frequency,
    exactMidi,
    cents: (exactMidi - info.midi) * 100,
  };
}

/** Parses "C4", "C#4", "Db4", "A♯3", "B♭2" into a MIDI number. Returns null for invalid input. */
export function noteNameToMidi(name: string): number | null {
  const match = /^([A-Ga-g])([#♯b♭]?)(-?\d+)$/.exec(name.trim());
  if (!match) {
    return null;
  }
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[
    match[1].toUpperCase() as 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B'
  ];
  const accidental =
    match[2] === '#' || match[2] === '♯' ? 1 : match[2] ? -1 : 0;
  return (Number(match[3]) + 1) * 12 + base + accidental;
}

export type TuningStatus = 'flat' | 'in-tune' | 'sharp';

/** ±5 cents counts as in tune. */
export const IN_TUNE_CENTS = 5;

export function tuningStatus(cents: number): TuningStatus {
  if (cents < -IN_TUNE_CENTS) return 'flat';
  if (cents > IN_TUNE_CENTS) return 'sharp';
  return 'in-tune';
}
