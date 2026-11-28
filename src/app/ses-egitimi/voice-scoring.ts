/**
 * Scoring of sung target notes from a stream of analysis frames (pure, no Angular).
 *
 * A target is a note with a start and an end time. Every frame inside [start + grace, end] counts:
 * it is "in tune" when it has a clear pitch within the tolerance of the target. A frame without a
 * clear pitch (silence, breath, a gap) counts as not in tune, so starting late or stopping early
 * lowers the score. The share of in-tune frames is the note's score; a note is "right" (first try
 * correct in the progress statistics) at CORRECT_SHARE or more.
 */
import { SingFrame, isClearFrame } from '../services/pitch/sing-judge';
import { classifyDeviation, deviationCents } from './pitch-graph.logic';

/** One analysis frame as scoring sees it: the exact MIDI pitch of a clear frame, else null. */
export interface VoiceFrame {
  time: number;
  midi: number | null;
}

export function toVoiceFrame(frame: SingFrame): VoiceFrame {
  return {
    time: frame.time,
    midi: isClearFrame(frame.reading) ? frame.reading!.exactMidi : null,
  };
}

/** A note to sing, in absolute (performance.now()) milliseconds. */
export interface TimedTarget {
  midi: number;
  start: number;
  end: number;
}

/** Time the voice may take to move to a new note; not scored (at most 15% of the note). */
export const NOTE_ONSET_GRACE_MS = 150;
export const NOTE_ONSET_GRACE_SHARE = 0.15;
/** A note is right when at least this share of its time was in tune. */
export const CORRECT_SHARE = 0.7;
/**
 * Frames this close to the target describe "how" the note was sung (average, spread). Further away
 * the user sang another note: that is a wrong note, not a tendency to sing a little flat or sharp.
 */
export const NEAR_CENTS = 75;
/** Nominal frame interval of PitchDetectionService. */
export const FRAME_MS = 40;

export interface NoteScore {
  target: TimedTarget;
  /** Frames inside the scored part of the note. */
  frames: number;
  clearFrames: number;
  inTuneFrames: number;
  /** In-tune share 0..1 */
  share: number;
  correct: boolean;
  /** Frames within NEAR_CENTS of the target (octave-agnostic if chosen). */
  nearFrames: number;
  /** Average deviation of the near frames in cents (negative = flat); null without any. */
  meanCents: number | null;
  /** Standard deviation of the near frames in cents (how steady); null with fewer than 3. */
  spreadCents: number | null;
}

export interface ScoringOptions {
  toleranceCents: number;
  octaveAgnostic: boolean;
}

export function graceMs(target: TimedTarget): number {
  return Math.min(
    NOTE_ONSET_GRACE_MS,
    (target.end - target.start) * NOTE_ONSET_GRACE_SHARE,
  );
}

export function scoreNote(
  frames: readonly VoiceFrame[],
  target: TimedTarget,
  options: ScoringOptions,
): NoteScore {
  const from = target.start + graceMs(target);
  const inside = frames.filter((f) => f.time > from && f.time <= target.end);
  let clearFrames = 0;
  let inTuneFrames = 0;
  const near: number[] = [];
  for (const frame of inside) {
    if (frame.midi === null) {
      continue;
    }
    clearFrames++;
    const cents = deviationCents(
      frame.midi,
      target.midi,
      options.octaveAgnostic,
    );
    if (classifyDeviation(cents, options.toleranceCents) === 'good') {
      inTuneFrames++;
    }
    if (Math.abs(cents) <= NEAR_CENTS) {
      near.push(cents);
    }
  }
  // if frames went missing (e.g. the analysis stalled) the note must not look better than it was
  const expected = Math.floor(((target.end - from) / FRAME_MS) * 0.9);
  const denominator = Math.max(1, inside.length, expected);
  const share = inTuneFrames / denominator;
  const meanCents = near.length
    ? near.reduce((s, c) => s + c, 0) / near.length
    : null;
  const spreadCents =
    near.length >= 3 && meanCents !== null
      ? Math.sqrt(
          near.reduce((s, c) => s + (c - meanCents) ** 2, 0) / near.length,
        )
      : null;
  return {
    target,
    frames: inside.length,
    clearFrames,
    inTuneFrames,
    share,
    correct: share >= CORRECT_SHARE - 1e-9,
    nearFrames: near.length,
    meanCents,
    spreadCents,
  };
}

/** Scores consecutive targets: each frame belongs to the target whose time it falls in. */
export function scoreTargets(
  frames: readonly VoiceFrame[],
  targets: readonly TimedTarget[],
  options: ScoringOptions,
): NoteScore[] {
  return targets.map((target) => scoreNote(frames, target, options));
}

// ---------- the whole run ----------

export type TendencyDirection = 'flat' | 'sharp';

export interface Tendency {
  direction: TendencyDirection;
  /** Average deviation of all near frames (cents). */
  meanCents: number;
}

/** Below this average offset nothing is said. */
export const TENDENCY_MIN_CENTS = 10;
/** At least this many near frames (~1 s) are needed. */
export const TENDENCY_MIN_FRAMES = 25;
/** This share of the near frames must lie on the side of the average. */
export const TENDENCY_MIN_SAME_SIDE = 0.6;
/** With several notes: this share of them must lean the same way. */
export const TENDENCY_MIN_NOTES_SAME_SIDE = 2 / 3;
/** A note takes part in the per-note check with at least this many near frames. */
const TENDENCY_NOTE_MIN_FRAMES = 5;

/**
 * A consistent lean to one side ("Genelde biraz pes söylüyorsun"), or null when the offsets are
 * small, mixed (e.g. vibrato around the target, a drift through it) or based on too little.
 * Needs the frames themselves: pass the near-frame deviations of every note.
 */
export function tendencyOf(
  notes: readonly { meanCents: number | null; nearCents: readonly number[] }[],
): Tendency | null {
  const all: number[] = [];
  for (const note of notes) {
    all.push(...note.nearCents);
  }
  if (all.length < TENDENCY_MIN_FRAMES) {
    return null;
  }
  const mean = all.reduce((s, c) => s + c, 0) / all.length;
  if (Math.abs(mean) < TENDENCY_MIN_CENTS) {
    return null;
  }
  const sameSide = all.filter((c) => Math.sign(c) === Math.sign(mean)).length;
  if (sameSide / all.length < TENDENCY_MIN_SAME_SIDE) {
    return null;
  }
  const voted = notes.filter(
    (n) =>
      n.nearCents.length >= TENDENCY_NOTE_MIN_FRAMES && n.meanCents !== null,
  );
  if (voted.length >= 3) {
    const agreeing = voted.filter(
      (n) => Math.sign(n.meanCents!) === Math.sign(mean),
    ).length;
    if (agreeing / voted.length < TENDENCY_MIN_NOTES_SAME_SIDE - 1e-9) {
      return null;
    }
  }
  return { direction: mean < 0 ? 'flat' : 'sharp', meanCents: mean };
}

export function tendencyText(tendency: Tendency): string {
  const cents = Math.round(Math.abs(tendency.meanCents));
  return tendency.direction === 'flat'
    ? `Genelde biraz pes söylüyorsun (ortalama ${cents} sent aşağıda). Sesini çok az yükseltmeyi dene.`
    : `Genelde biraz tiz söylüyorsun (ortalama ${cents} sent yukarıda). Sesini çok az alçaltmayı dene.`;
}

/** How steady a held note was, in words. */
export function stabilityText(spreadCents: number): string {
  if (spreadCents <= 12) return 'Çok sabit';
  if (spreadCents <= 25) return 'Sabit';
  if (spreadCents <= 40) return 'Biraz dalgalı';
  return 'Dalgalı';
}

export interface RunSummary {
  notes: NoteScore[];
  /** Average in-tune share of all notes, 0..100 */
  scorePercent: number;
  correctCount: number;
  /** Average deviation of all near frames; null without any. */
  meanCents: number | null;
  /** Spread of all near frames around their average; null with fewer than 3. */
  spreadCents: number | null;
  tendency: Tendency | null;
}

/**
 * Summary of a run. `frames` are all frames the notes were scored from (used for the tendency,
 * which needs the individual deviations).
 */
export function summarizeRun(
  notes: readonly NoteScore[],
  frames: readonly VoiceFrame[],
  options: ScoringOptions,
): RunSummary {
  const perNote = notes.map((note) => {
    const from = note.target.start + graceMs(note.target);
    const nearCents = frames
      .filter(
        (f) => f.time > from && f.time <= note.target.end && f.midi !== null,
      )
      .map((f) =>
        deviationCents(f.midi!, note.target.midi, options.octaveAgnostic),
      )
      .filter((c) => Math.abs(c) <= NEAR_CENTS);
    return { meanCents: note.meanCents, nearCents };
  });
  const all: number[] = [];
  for (const note of perNote) {
    all.push(...note.nearCents);
  }
  const meanCents = all.length
    ? all.reduce((s, c) => s + c, 0) / all.length
    : null;
  const spreadCents =
    all.length >= 3 && meanCents !== null
      ? Math.sqrt(
          all.reduce((s, c) => s + (c - meanCents) ** 2, 0) / all.length,
        )
      : null;
  const scorePercent = notes.length
    ? Math.round((notes.reduce((s, n) => s + n.share, 0) / notes.length) * 100)
    : 0;
  return {
    notes: [...notes],
    scorePercent,
    correctCount: notes.filter((n) => n.correct).length,
    meanCents,
    spreadCents,
    tendency: tendencyOf(perNote),
  };
}
