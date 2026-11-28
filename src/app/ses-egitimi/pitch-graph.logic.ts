/**
 * Pure helpers of the live pitch graph: coordinate mapping, lane labels, deviation and its colour,
 * and the Turkish readout ("+18 sent · biraz tiz", "biraz alçalt").
 */
import {
  LETTER_NOTE_NAMES,
  TURKISH_NOTE_NAMES,
} from '../services/pitch/note-naming';
import { mod, semitonesFromPitchClass } from '../services/pitch/sing-judge';

// ---------- names ----------

/** "Do", "Do♯" … "Si" */
export function noteName(midi: number): string {
  return TURKISH_NOTE_NAMES[mod(Math.round(midi), 12)];
}

/** Octave number in scientific pitch notation (C4 = middle C). */
export function octaveOf(midi: number): number {
  return Math.floor(Math.round(midi) / 12) - 1;
}

/** "La (A2)" */
export function noteNameWithLetter(midi: number): string {
  const rounded = Math.round(midi);
  return `${noteName(rounded)} (${LETTER_NOTE_NAMES[mod(rounded, 12)]}${octaveOf(rounded)})`;
}

// ---------- deviation ----------

/**
 * Signed distance in cents from the target to what was sung (negative = lower/"pes").
 * Octave-agnostic: the distance to the nearest octave of the target, in (−600, +600].
 */
export function deviationCents(
  sungMidi: number,
  targetMidi: number,
  octaveAgnostic: boolean,
): number {
  const semitones = octaveAgnostic
    ? semitonesFromPitchClass(sungMidi, targetMidi)
    : sungMidi - targetMidi;
  return semitones * 100;
}

export type DeviationClass = 'good' | 'close' | 'off';

/** Absorbs floating point noise (e.g. 52.3 − 52 = 0.29999999999999716). */
const EPSILON = 1e-6;

/** Green within the tolerance, amber within twice the tolerance, red beyond. Boundaries count inside. */
export function classifyDeviation(
  cents: number,
  toleranceCents: number,
): DeviationClass {
  const d = Math.abs(cents);
  if (d <= toleranceCents + EPSILON) {
    return 'good';
  }
  if (d <= 2 * toleranceCents + EPSILON) {
    return 'close';
  }
  return 'off';
}

/** "+12", "−7", "0" (as on the Akort page) */
export function formatSignedCents(cents: number): string {
  const rounded = Math.round(cents);
  return rounded > 0 ? `+${rounded}` : rounded < 0 ? `−${-rounded}` : '0';
}

export interface Readout {
  /** e.g. "+18 sent · biraz tiz", "Hedefin 2 nota üstünde" */
  text: string;
  /** e.g. "biraz alçalt", "yükselt", "tam!" */
  hint: string;
  cls: DeviationClass;
}

/** What the user is told about their current pitch relative to the target. */
export function readoutFor(cents: number, toleranceCents: number): Readout {
  const cls = classifyDeviation(cents, toleranceCents);
  const rounded = Math.round(cents);
  if (cls === 'good') {
    return {
      text: `${formatSignedCents(rounded)} sent · tam yerinde`,
      hint: 'tam!',
      cls,
    };
  }
  const high = cents > 0;
  const notes = Math.floor(Math.abs(cents) / 100 + 1e-9);
  if (notes >= 1) {
    return {
      text: `Hedefin ${notes} nota ${high ? 'üstünde' : 'altında'}`,
      hint: high ? 'alçalt' : 'yükselt',
      cls,
    };
  }
  return {
    text: `${formatSignedCents(rounded)} sent · biraz ${high ? 'tiz' : 'pes'}`,
    hint: high ? 'biraz alçalt' : 'biraz yükselt',
    cls,
  };
}

/**
 * Readout without a target ("Serbest", range finding): the voice compared with the NEAREST note.
 * Never "tam!": that would sound like hitting a target.
 */
export function freeReadoutFor(cents: number, toleranceCents: number): Readout {
  const cls = classifyDeviation(cents, toleranceCents);
  const rounded = Math.round(cents);
  if (cls === 'good') {
    return {
      text: `${formatSignedCents(rounded)} sent`,
      hint: 'notanın tam ortasında',
      cls,
    };
  }
  return {
    text: `${formatSignedCents(rounded)} sent`,
    hint: rounded > 0 ? 'notadan biraz tiz' : 'notadan biraz pes',
    cls,
  };
}

/**
 * How many octaves the voice is away from the target, ignoring how far it is from the target's
 * pitch class (a Sol sung for a Do is not "an octave up": it is the octave of the nearest Do).
 */
export function octavesAway(sungMidi: number, targetMidi: number): number {
  const pitchClassCents = deviationCents(sungMidi, targetMidi, true);
  return Math.round((sungMidi - targetMidi - pitchClassCents / 100) / 12);
}

/**
 * "Hedefin bir oktav üstünde söylüyorsun; bu da doğru sayılır." Only when the voice really is that
 * note in another octave (not 'off' as the run compares it), else null.
 */
export function octaveNoteText(
  sungMidi: number,
  targetMidi: number,
  cents: number,
  toleranceCents: number,
): string | null {
  if (classifyDeviation(cents, toleranceCents) === 'off') {
    return null;
  }
  const octaves = octavesAway(sungMidi, targetMidi);
  if (octaves === 0) {
    return null;
  }
  const count = Math.abs(octaves) === 1 ? 'bir' : `${Math.abs(octaves)}`;
  return `Hedefin ${count} oktav ${octaves < 0 ? 'altında' : 'üstünde'} söylüyorsun; bu da doğru sayılır.`;
}

/**
 * Readout when the voice is the right note but in another octave than the one the round compares
 * in ("Oktav fark etmesin": the octave is fixed for the round).
 */
export function otherOctaveReadout(cents: number): Readout {
  const up = cents > 0;
  const octaves = Math.max(1, Math.round(Math.abs(cents) / 1200));
  const count = octaves === 1 ? 'Bir' : `${octaves}`;
  return {
    text: `${count} oktav ${up ? 'yukarıdasın' : 'aşağıdasın'} — bu turda ilk söylediğin oktavda kal`,
    hint: up ? 'alçalt' : 'yükselt',
    cls: 'off',
  };
}

/** "+12 sent (biraz tiz)" for the average deviation of a run. */
export function meanDeviationText(meanCents: number): string {
  const rounded = Math.round(meanCents);
  const words =
    Math.abs(rounded) <= 5
      ? 'neredeyse tam'
      : rounded > 0
        ? 'biraz tiz'
        : 'biraz pes';
  return `${formatSignedCents(rounded)} sent (${words})`;
}

// ---------- layout and mapping ----------

/** The lanes shown: every semitone from `low` to `high` (inclusive) has one lane. */
export interface GraphView {
  low: number;
  high: number;
}

export interface GraphLayout {
  /** CSS pixels */
  width: number;
  height: number;
  /** Space on the left for the lane labels. */
  gutter: number;
  /** Where "now" is, as a fraction of the plot width (the rest shows what comes next). */
  cursorFraction: number;
  /** How many seconds of the past are visible left of "now". */
  pastSeconds: number;
}

export const DEFAULT_LAYOUT: Omit<GraphLayout, 'width' | 'height'> = {
  gutter: 46,
  cursorFraction: 0.62,
  pastSeconds: 4,
};

export function plotWidth(layout: GraphLayout): number {
  return Math.max(1, layout.width - layout.gutter);
}

export function cursorX(layout: GraphLayout): number {
  return layout.gutter + plotWidth(layout) * layout.cursorFraction;
}

export function pixelsPerMs(layout: GraphLayout): number {
  return (
    (plotWidth(layout) * layout.cursorFraction) / (layout.pastSeconds * 1000)
  );
}

/** Time scrolls from right to left: "now" is at the cursor, the past to its left. */
export function timeToX(t: number, now: number, layout: GraphLayout): number {
  return cursorX(layout) + (t - now) * pixelsPerMs(layout);
}

/** The time range [from, to] that is visible at `now`. */
export function visibleTimeRange(
  now: number,
  layout: GraphLayout,
): { from: number; to: number } {
  const ppm = pixelsPerMs(layout);
  return {
    from: now - (cursorX(layout) - layout.gutter) / ppm,
    to: now + (layout.width - cursorX(layout)) / ppm,
  };
}

/** Height of one lane (one semitone) in CSS pixels. */
export function laneHeight(view: GraphView, height: number): number {
  return height / (view.high - view.low + 1);
}

/** Lane `n` spans n − 0.5 … n + 0.5: its centre line is at the exact pitch of the note. */
export function pitchToY(
  midi: number,
  view: GraphView,
  height: number,
): number {
  return (view.high + 0.5 - midi) * laneHeight(view, height);
}

export function yToPitch(y: number, view: GraphView, height: number): number {
  return view.high + 0.5 - y / laneHeight(view, height);
}

export interface LaneLabel {
  midi: number;
  /** "Do", "Do♯" … */
  name: string;
  /** Do♯, Re♯, Fa♯, Sol♯, La♯ (drawn lighter, like the black keys of a piano). */
  isSharp: boolean;
  /** Every Do starts a new octave: its lane is marked and gets the octave number. */
  isOctaveStart: boolean;
  octave: number;
}

/** The lanes of a view, from the highest (top) to the lowest (bottom). */
export function laneLabels(view: GraphView): LaneLabel[] {
  const labels: LaneLabel[] = [];
  for (let midi = view.high; midi >= view.low; midi--) {
    const pitchClass = mod(midi, 12);
    labels.push({
      midi,
      name: TURKISH_NOTE_NAMES[pitchClass],
      isSharp: TURKISH_NOTE_NAMES[pitchClass].endsWith('♯'),
      isOctaveStart: pitchClass === 0,
      octave: octaveOf(midi),
    });
  }
  return labels;
}

/** Lanes outside this are never shown (C1 … C7). */
export const VIEW_LIMITS = { low: 24, high: 96 } as const;
export const MIN_VIEW_SPAN = 12;

/**
 * The lanes for some notes: all of them with `margin` lanes around, at least MIN_VIEW_SPAN + 1
 * lanes (grown evenly around the middle).
 */
export function viewAround(
  midis: readonly number[],
  margin = 2,
  minSpan = MIN_VIEW_SPAN,
): GraphView {
  const finite = midis.filter((m) => Number.isFinite(m));
  if (!finite.length) {
    return { low: 48, high: 48 + minSpan };
  }
  let low = Math.floor(Math.min(...finite)) - margin;
  let high = Math.ceil(Math.max(...finite)) + margin;
  while (high - low < minSpan) {
    // grow the side that is closer to the middle first, so the notes stay centred
    if (high - low < minSpan) high++;
    if (high - low < minSpan) low--;
  }
  return clampView({ low, high });
}

function clampView(view: GraphView): GraphView {
  let { low, high } = view;
  if (low < VIEW_LIMITS.low) {
    high += VIEW_LIMITS.low - low;
    low = VIEW_LIMITS.low;
  }
  if (high > VIEW_LIMITS.high) {
    low -= high - VIEW_LIMITS.high;
    high = VIEW_LIMITS.high;
  }
  return { low: Math.max(VIEW_LIMITS.low, low), high };
}

/** The view, grown (never shrunk) so that every given pitch fits with one lane to spare. */
export function expandViewToInclude(
  view: GraphView,
  midis: readonly number[],
): GraphView {
  let { low, high } = view;
  for (const m of midis) {
    if (!Number.isFinite(m)) continue;
    if (m < low - 0.5) low = Math.floor(m) - 1;
    if (m > high + 0.5) high = Math.ceil(m) + 1;
  }
  return clampView({ low, high });
}
