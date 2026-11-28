/**
 * Scoring of sung target notes from a stream of analysis frames (pure, no Angular).
 *
 * A target is a note with a start and an end time. What counts is TIME: every in-tune frame (a
 * clear pitch within the tolerance of the target) stands for one frame interval, and the note's
 * score is the share of its scored time [start + grace, end] covered by in-tune frames. Silence,
 * breath and gaps cover nothing, so starting late or stopping early lowers the score, and so do
 * frames that never arrived (the analysis stalled). The frame interval is measured (median of the
 * actual frame times), so a device that analyses every 60 ms scores like one at 40 ms; above
 * VOICE_MAX_FRAME_MS nothing is judged at all. A note is "right" (first try correct in the progress
 * statistics) at CORRECT_SHARE or more.
 *
 * Octaves: with "Oktav fark etmesin" the run fixes ONE octave offset per round (the octave the
 * user sings in) and then compares absolutely, so the steps between the notes of a round are still
 * checked: singing the same note twice is not an octave jump, and a fifth down is not a fourth up.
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
/** Nominal frame interval of PitchDetectionService (used until enough frames were measured). */
export const FRAME_MS = 40;
/**
 * Above this measured frame interval the device analyses too rarely to judge a voice.
 * (Same value as SING_MAX_FRAME_MS of the "Söyle" judge.)
 */
export const VOICE_MAX_FRAME_MS = 100;
/** Measured intervals are clamped to at least this (bursts of frames must not inflate coverage). */
export const VOICE_MIN_FRAME_MS = 10;
/** A run in which the voice was heard for less than this (or 10% of its target time) is not judged. */
export const MIN_HEARD_MS = 500;
export const MIN_HEARD_SHARE = 0.1;

/** Median interval between consecutive frame times (ms); null with fewer than 4 intervals. */
export function medianFrameInterval(times: readonly number[]): number | null {
  const intervals: number[] = [];
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > 0) {
      intervals.push(d);
    }
  }
  if (intervals.length < 4) {
    return null;
  }
  intervals.sort((a, b) => a - b);
  return intervals[Math.floor(intervals.length / 2)];
}

/** The frame interval scoring uses: measured (clamped), else the nominal one. */
export function effectiveFrameMs(measured: number | null): number {
  return measured === null ? FRAME_MS : Math.max(VOICE_MIN_FRAME_MS, measured);
}

export interface NoteScore {
  target: TimedTarget;
  /** Frames inside the scored part of the note. */
  frames: number;
  clearFrames: number;
  inTuneFrames: number;
  /** Share of the scored time covered by in-tune frames, 0..1 */
  share: number;
  /** Time covered by clear frames (any pitch), ms. */
  voicedMs: number;
  /** Length of the scored part of the note, ms. */
  scoredMs: number;
  correct: boolean;
  /** Frames within NEAR_CENTS of the target (octave-agnostic if chosen). */
  nearFrames: number;
  /** Average deviation of the near frames in cents (negative = flat); null without any. */
  meanCents: number | null;
  /** Standard deviation of the near frames in cents (how steady); null with fewer than 3. */
  spreadCents: number | null;
  /** Deviation of every near frame (cents), for the tendency. */
  nearCents: number[];
}

export interface ScoringOptions {
  toleranceCents: number;
  octaveAgnostic: boolean;
  /**
   * The octave the user sings this round in (semitones, a multiple of 12). When given, notes are
   * compared absolutely with target + offset, whatever `octaveAgnostic` says.
   */
  octaveOffset?: number;
  /** Time one frame stands for (ms); default FRAME_MS. */
  frameMs?: number;
}

/** Deviation of a sung pitch from a target as the scoring sees it (cents). */
export function scoredCents(
  sungMidi: number,
  targetMidi: number,
  options: Pick<ScoringOptions, 'octaveAgnostic' | 'octaveOffset'>,
): number {
  return options.octaveOffset !== undefined
    ? deviationCents(sungMidi, targetMidi + options.octaveOffset, false)
    : deviationCents(sungMidi, targetMidi, options.octaveAgnostic);
}

/** Octave offsets considered when the user's octave has to be guessed. */
export const OCTAVE_OFFSETS = [0, -12, 12, -24, 24] as const;

/**
 * The single octave offset under which most frames of a round are in tune (ties: the nearer to 0).
 * Used when the run could not see the user's octave while singing (see VoiceRun).
 */
export function bestOctaveOffset(
  frames: readonly VoiceFrame[],
  targets: readonly TimedTarget[],
  toleranceCents: number,
): number {
  let best = 0;
  let bestCount = -1;
  for (const offset of OCTAVE_OFFSETS) {
    let count = 0;
    for (const target of targets) {
      const from = target.start + graceMs(target);
      for (const f of frames) {
        if (
          f.midi !== null &&
          f.time > from &&
          f.time <= target.end &&
          classifyDeviation(
            deviationCents(f.midi, target.midi + offset, false),
            toleranceCents,
          ) === 'good'
        ) {
          count++;
        }
      }
    }
    if (count > bestCount) {
      best = offset;
      bestCount = count;
    }
  }
  return best;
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
    const cents = scoredCents(frame.midi, target.midi, options);
    if (classifyDeviation(cents, options.toleranceCents) === 'good') {
      inTuneFrames++;
    }
    if (Math.abs(cents) <= NEAR_CENTS) {
      near.push(cents);
    }
  }
  // time coverage: frames that went missing (the analysis stalled) cover nothing
  const frameMs = options.frameMs ?? FRAME_MS;
  const scoredMs = Math.max(1, target.end - from);
  const share = Math.min(1, (inTuneFrames * frameMs) / scoredMs);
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
    voicedMs: Math.min(scoredMs, clearFrames * frameMs),
    scoredMs,
    correct: share >= CORRECT_SHARE - 1e-9,
    nearFrames: near.length,
    meanCents,
    spreadCents,
    nearCents: near,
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

/**
 * 'scored': judged normally. 'silent': (almost) no voice was heard, probably the microphone or its
 * level; nothing is judged or recorded. 'slow-analysis': the device analysed too rarely to judge.
 */
export type RunVerdict = 'scored' | 'silent' | 'slow-analysis';

export interface RunSummary {
  verdict: RunVerdict;
  notes: NoteScore[];
  /** Average in-tune share of all notes, 0..100 */
  scorePercent: number;
  correctCount: number;
  /** Average deviation of all near frames; null without any. */
  meanCents: number | null;
  /** Spread of all near frames around their average; null with fewer than 3. */
  spreadCents: number | null;
  tendency: Tendency | null;
  /** The frame interval the run was scored with (ms). */
  frameMs: number;
}

/** Whether a run can be judged at all (see RunVerdict). */
export function runVerdict(
  notes: readonly NoteScore[],
  frameMs: number,
): RunVerdict {
  if (frameMs > VOICE_MAX_FRAME_MS) {
    return 'slow-analysis';
  }
  const voiced = notes.reduce((s, n) => s + n.voicedMs, 0);
  const total = notes.reduce((s, n) => s + n.scoredMs, 0);
  if (voiced < Math.min(MIN_HEARD_MS, total * MIN_HEARD_SHARE)) {
    return 'silent';
  }
  return 'scored';
}

/** Summary of a run from its scored notes, scored with frames `frameMs` apart. */
export function summarizeRun(
  notes: readonly NoteScore[],
  frameMs: number = FRAME_MS,
): RunSummary {
  const all: number[] = [];
  for (const note of notes) {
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
  // rounded down: "%70" must never be shown for a share that missed the 70% rule
  const scorePercent = notes.length
    ? Math.floor(
        (notes.reduce((s, n) => s + n.share, 0) / notes.length) * 100 + 1e-9,
      )
    : 0;
  return {
    verdict: runVerdict(notes, frameMs),
    notes: [...notes],
    scorePercent,
    correctCount: notes.filter((n) => n.correct).length,
    meanCents,
    spreadCents,
    tendency: tendencyOf(notes),
    frameMs,
  };
}
