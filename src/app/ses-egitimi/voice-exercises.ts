/**
 * The exercises as run plans: which notes, when, inside the user's range (pure).
 */
import { ReferenceNote, RoundPlan, RunPlan, TargetSpec } from './voice-run';
import {
  IntervalGroupId,
  ScalePatternId,
  TEMPO_BPM,
  VoiceRange,
  VoiceSettings,
  toleranceCentsOf,
} from './voice-training.model';

export type RandomSource = () => number;

function baseRun(
  mode: RunPlan['mode'],
  rounds: RoundPlan[],
  settings: VoiceSettings,
): RunPlan {
  return {
    mode,
    rounds,
    toleranceCents: toleranceCentsOf(settings),
    octaveAgnostic: settings.octaveAgnostic,
    listenFirst: settings.listenFirst,
  };
}

export function beatMsOf(settings: Pick<VoiceSettings, 'tempo'>): number {
  return 60000 / TEMPO_BPM[settings.tempo];
}

/** Notes comfortably inside the range: away from its very edges when the range allows it. */
export function comfortableNotes(range: Pick<VoiceRange, 'low' | 'high'>) {
  const margin =
    range.high - range.low >= 10 ? 2 : range.high - range.low >= 7 ? 1 : 0;
  const notes: number[] = [];
  for (let m = range.low + margin; m <= range.high - margin; m++) {
    notes.push(m);
  }
  return notes;
}

function pick<T>(list: readonly T[], random: RandomSource): T {
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}

// ---------- (b) Uzun nota tut ----------

/** Seconds the reference note sounds. */
export const LONG_NOTE_REFERENCE_SECONDS = 1.5;

/** A random comfortable note, not the same as `previous` if there is a choice. */
export function pickLongNoteTarget(
  range: Pick<VoiceRange, 'low' | 'high'>,
  random: RandomSource,
  previous: number | null = null,
): number {
  const notes = comfortableNotes(range);
  const choices =
    notes.length > 1 ? notes.filter((n) => n !== previous) : notes;
  return pick(choices, random);
}

export function longNotePlan(
  targetMidi: number,
  settings: VoiceSettings,
): RunPlan {
  return baseRun(
    'long-note',
    [
      {
        reference: [
          {
            midi: targetMidi,
            startSec: 0,
            durationSec: LONG_NOTE_REFERENCE_SECONDS,
          },
        ],
        targets: [
          { midi: targetMidi, startMs: 0, endMs: settings.holdSeconds * 1000 },
        ],
        countInBeats: 0,
        beatMs: beatMsOf(settings),
        startOnOnset: true,
      },
    ],
    settings,
  );
}

// ---------- (c) Gam ----------

export interface ScalePattern {
  label: string;
  /** Semitones above the first note. */
  steps: readonly number[];
}

export const SCALE_PATTERNS: Record<ScalePatternId, ScalePattern> = {
  three: { label: 'Kısa: 3 nota çık, geri in', steps: [0, 2, 4, 2, 0] },
  five: {
    label: 'Orta: 5 nota çık, geri in',
    steps: [0, 2, 4, 5, 7, 5, 4, 2, 0],
  },
  octave: {
    label: 'Uzun: 8 nota (bir oktav) çık, geri in',
    steps: [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0],
  },
};

export function patternSpan(pattern: ScalePattern): number {
  return Math.max(...pattern.steps);
}

/** The longest pattern that fits the range, starting with the wanted one. */
export function fittingPattern(
  range: Pick<VoiceRange, 'low' | 'high'>,
  wanted: ScalePatternId,
): ScalePatternId {
  const order: ScalePatternId[] = ['octave', 'five', 'three'];
  const span = range.high - range.low;
  for (const id of order.slice(order.indexOf(wanted))) {
    if (patternSpan(SCALE_PATTERNS[id]) <= span) {
      return id;
    }
  }
  return 'three';
}

/** Every first note for which the whole pattern stays in the range (lowest first). */
export function scaleTonics(
  range: Pick<VoiceRange, 'low' | 'high'>,
  pattern: ScalePattern,
): number[] {
  const tonics: number[] = [];
  for (let m = range.low; m + patternSpan(pattern) <= range.high; m++) {
    tonics.push(m);
  }
  return tonics.length ? tonics : [range.low];
}

/**
 * The first note of the next scale: a comfortable low-middle start the first time, then one
 * semitone higher each time ("Sonraki"), back to the bottom after the top of the range.
 */
export function nextScaleTonic(
  range: Pick<VoiceRange, 'low' | 'high'>,
  pattern: ScalePattern,
  current: number | null,
): number {
  const tonics = scaleTonics(range, pattern);
  if (current === null || !tonics.includes(current)) {
    return tonics[Math.floor((tonics.length - 1) / 3)];
  }
  const index = tonics.indexOf(current);
  return tonics[(index + 1) % tonics.length];
}

export const SCALE_COUNT_IN_BEATS = 3;

/** Every note one beat, the last one two beats; the reference plays the same. */
export function scalePlan(
  tonic: number,
  patternId: ScalePatternId,
  settings: VoiceSettings,
): RunPlan {
  const steps = SCALE_PATTERNS[patternId].steps;
  const beatMs = beatMsOf(settings);
  const beats = steps.map((_, i) => (i === steps.length - 1 ? 2 : 1));
  const reference: ReferenceNote[] = [];
  const targets: TargetSpec[] = [];
  let beat = 0;
  for (let i = 0; i < steps.length; i++) {
    reference.push({
      midi: tonic + steps[i],
      startSec: (beat * beatMs) / 1000,
      durationSec: (beats[i] * beatMs * 0.95) / 1000,
    });
    targets.push({
      midi: tonic + steps[i],
      startMs: beat * beatMs,
      endMs: (beat + beats[i]) * beatMs,
    });
    beat += beats[i];
  }
  return baseRun(
    'scale',
    [
      {
        reference,
        targets,
        countInBeats: SCALE_COUNT_IN_BEATS,
        beatMs,
        startOnOnset: false,
      },
    ],
    settings,
  );
}

// ---------- (d) Aralık atlama ----------

export interface IntervalGroup {
  label: string;
  semitones: readonly number[];
}

export const INTERVAL_GROUPS: Record<IntervalGroupId, IntervalGroup> = {
  steps: { label: 'Küçük adımlar (yan yana notalar)', semitones: [1, 2] },
  thirds: { label: 'Üçlü atlamalar (Do–Mi gibi)', semitones: [3, 4] },
  'fourths-fifths': {
    label: 'Dörtlü ve beşli (Do–Fa, Do–Sol)',
    semitones: [5, 7],
  },
  octave: { label: 'Oktav (Do’dan bir üst Do’ya)', semitones: [12] },
};

/** Turkish interval names as in the "Aralıklar" exercise. */
export const INTERVAL_NAMES: Record<number, string> = {
  1: 'Küçük 2’li',
  2: 'Büyük 2’li',
  3: 'Küçük 3’lü',
  4: 'Büyük 3’lü',
  5: 'Tam 4’lü',
  7: 'Tam 5’li',
  12: 'Oktav',
};

export interface JumpPair {
  from: number;
  to: number;
}

export const JUMP_PAIRS_PER_RUN = 4;

/**
 * Random jumps (up or down) with the chosen intervals, both notes inside the range. Intervals that
 * do not fit the range are left out; if none fits, small steps are used.
 */
export function jumpPairs(
  range: Pick<VoiceRange, 'low' | 'high'>,
  groups: readonly IntervalGroupId[],
  random: RandomSource,
  count = JUMP_PAIRS_PER_RUN,
): JumpPair[] {
  const span = range.high - range.low;
  const all: number[] = [];
  for (const group of groups) {
    all.push(...INTERVAL_GROUPS[group].semitones);
  }
  let intervals = [...new Set(all)].filter((s) => s <= span);
  if (!intervals.length) {
    intervals = [...INTERVAL_GROUPS.steps.semitones];
  }
  const pairs: JumpPair[] = [];
  for (let i = 0; i < count; i++) {
    let pair: JumpPair;
    let attempts = 0;
    do {
      const interval = pick(intervals, random);
      const up = random() < 0.5;
      const lowest = up ? range.low : range.low + interval;
      const highest = up ? range.high - interval : range.high;
      const from = lowest + Math.floor(random() * (highest - lowest + 1));
      pair = { from, to: up ? from + interval : from - interval };
      attempts++;
      // avoid the same pair twice in a row
    } while (
      attempts < 10 &&
      pairs.length > 0 &&
      pairs[pairs.length - 1].from === pair.from &&
      pairs[pairs.length - 1].to === pair.to
    );
    pairs.push(pair);
  }
  return pairs;
}

export const JUMP_COUNT_IN_BEATS = 2;
/** Beats each sung note of a jump lasts. */
export const JUMP_NOTE_BEATS = 2;

/** One round per pair: listen to both notes, then sing them (two beats each). */
export function jumpsPlan(
  pairs: readonly JumpPair[],
  settings: VoiceSettings,
): RunPlan {
  const beatMs = beatMsOf(settings);
  const rounds: RoundPlan[] = pairs.map((pair) => ({
    reference: [
      { midi: pair.from, startSec: 0, durationSec: (beatMs * 0.95) / 1000 },
      {
        midi: pair.to,
        startSec: beatMs / 1000,
        durationSec: (beatMs * 1.5) / 1000,
      },
    ],
    targets: [
      { midi: pair.from, startMs: 0, endMs: JUMP_NOTE_BEATS * beatMs },
      {
        midi: pair.to,
        startMs: JUMP_NOTE_BEATS * beatMs,
        endMs: 2 * JUMP_NOTE_BEATS * beatMs,
      },
    ],
    countInBeats: JUMP_COUNT_IN_BEATS,
    beatMs,
    startOnOnset: false,
  }));
  return baseRun('jumps', rounds, settings);
}
