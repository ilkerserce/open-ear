/**
 * "Ses aralığını bul": finds a note the user holds steadily (pure, no Angular).
 *
 * The user is asked to hold their lowest (then their highest) comfortable note for about two
 * seconds. A hold counts when, for RANGE_HOLD_MS, at least 80% of the frames have a clear pitch and
 * those pitches stay within one semitone (vibrato is fine, a slide is not). Octaves matter here.
 * A voice that ends before that is reported as too short or unsteady, so the user can try again.
 * Durations are measured in time (frames x the measured frame interval), so a device that analyses
 * every 60-80 ms works too; above VOICE_MAX_FRAME_MS nothing is accepted and the user is told why.
 */
import {
  FRAME_MS,
  VOICE_MAX_FRAME_MS,
  VoiceFrame,
  effectiveFrameMs,
  medianFrameInterval,
} from './voice-scoring';
import {
  MIN_RANGE_SPAN,
  RANGE_LIMITS,
  VoiceRange,
} from './voice-training.model';

export const RANGE_HOLD_MS = 1500;
/** The voice counts as ended after this long without a clear pitch. */
export const RANGE_END_SILENCE_MS = 400;
/** Sounds shorter than this (a cough, a click) are ignored. */
export const RANGE_IGNORE_SHORTER_MS = 250;
export const RANGE_MIN_CLEAR_SHARE = 0.8;
/** 10th to 90th percentile of the held pitch must lie within this (semitones). */
export const RANGE_MAX_SPREAD = 1;

export type HoldIssue = 'too-short' | 'unsteady' | 'slow-analysis';
export type HoldKind = 'low' | 'high';

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

/**
 * The held note of a window of frames (each standing for `frameMs`), or null if it was not clear
 * and steady enough.
 */
export function steadyNoteOf(
  frames: readonly VoiceFrame[],
  windowMs = RANGE_HOLD_MS,
  frameMs = FRAME_MS,
): number | null {
  const clear = frames
    .filter((f) => f.midi !== null)
    .map((f) => f.midi!)
    .sort((a, b) => a - b);
  if (
    clear.length < 3 ||
    clear.length * frameMs < windowMs * RANGE_MIN_CLEAR_SHARE - 1e-6
  ) {
    return null;
  }
  if (clear.length < frames.length * RANGE_MIN_CLEAR_SHARE) {
    return null;
  }
  if (percentile(clear, 0.9) - percentile(clear, 0.1) > RANGE_MAX_SPREAD) {
    return null;
  }
  return Math.round(percentile(clear, 0.5));
}

export class RangeHoldFinder {
  private _candidate: number | null = null;
  private _issue: HoldIssue | null = null;
  private _progress = 0;
  private _utterance: VoiceFrame[] = [];
  private _utteranceStart: number | null = null;
  private _lastClearAt: number | null = null;
  private _utteranceHadHold = false;
  private readonly _frameTimes: number[] = [];

  constructor(readonly kind: HoldKind) {}

  /** The time one frame stands for (measured). */
  get frameMs(): number {
    return effectiveFrameMs(medianFrameInterval(this._frameTimes));
  }

  /** The lowest ('low') or highest ('high') steadily held note so far. */
  get candidate(): number | null {
    return this._candidate;
  }

  /** Why the last voice did not count (cleared by the next valid hold). */
  get issue(): HoldIssue | null {
    return this._issue;
  }

  /** 0..1: how long the current steady voice has been held, relative to RANGE_HOLD_MS. */
  get progress(): number {
    return this._progress;
  }

  reset(): void {
    this._candidate = null;
    this._issue = null;
    this._progress = 0;
    this._endUtterance(false);
  }

  /** Feeds one guarded frame (the user's voice; null pitch = no clear pitch). */
  push(frame: VoiceFrame): void {
    const t = frame.time;
    this._frameTimes.push(t);
    if (this._frameTimes.length > 50) {
      this._frameTimes.shift();
    }
    const frameMs = this.frameMs;
    if (frameMs > VOICE_MAX_FRAME_MS) {
      // the device analyses too rarely: nothing can be judged
      this._issue = 'slow-analysis';
      this._endUtterance(false);
      return;
    }
    if (this._issue === 'slow-analysis') {
      this._issue = null;
    }
    if (frame.midi === null) {
      if (this._utteranceStart === null) {
        return;
      }
      this._utterance.push(frame);
      if (t - this._lastClearAt! >= RANGE_END_SILENCE_MS) {
        this._endUtterance(true);
      }
      return;
    }
    if (this._utteranceStart === null) {
      this._utteranceStart = t;
    }
    this._lastClearAt = t;
    this._utterance.push(frame);
    // only the last RANGE_HOLD_MS matter
    while (
      this._utterance.length &&
      this._utterance[0].time <= t - RANGE_HOLD_MS
    ) {
      this._utterance.shift();
    }
    const heldMs = t - this._utteranceStart + frameMs;
    if (heldMs >= RANGE_HOLD_MS) {
      const note = steadyNoteOf(this._utterance, RANGE_HOLD_MS, frameMs);
      if (note !== null) {
        this._utteranceHadHold = true;
        this._issue = null;
        this._progress = 1;
        if (
          this._candidate === null ||
          (this.kind === 'low'
            ? note < this._candidate
            : note > this._candidate)
        ) {
          this._candidate = note;
        }
      } else {
        this._progress = 0;
      }
    } else {
      // growing: steady so far?
      const clear = this._utterance
        .filter((f) => f.midi !== null)
        .map((f) => f.midi!)
        .sort((a, b) => a - b);
      const steady =
        clear.length < 3 ||
        percentile(clear, 0.9) - percentile(clear, 0.1) <= RANGE_MAX_SPREAD;
      this._progress = steady ? heldMs / RANGE_HOLD_MS : 0;
    }
  }

  private _endUtterance(judge: boolean): void {
    if (judge && this._utteranceStart !== null && !this._utteranceHadHold) {
      const lengthMs = this._lastClearAt! - this._utteranceStart + this.frameMs;
      if (lengthMs >= RANGE_IGNORE_SHORTER_MS) {
        this._issue = lengthMs < RANGE_HOLD_MS ? 'too-short' : 'unsteady';
      }
    }
    this._utterance = [];
    this._utteranceStart = null;
    this._lastClearAt = null;
    this._utteranceHadHold = false;
    this._progress = 0;
  }
}

export type RangeCheck =
  | { ok: true; range: Pick<VoiceRange, 'low' | 'high'> }
  | { ok: false; reason: 'reversed' | 'too-narrow' };

/** Checks a measured lowest and highest note and limits them to C2…C6. */
export function checkMeasuredRange(low: number, high: number): RangeCheck {
  if (high < low) {
    return { ok: false, reason: 'reversed' };
  }
  const range = {
    low: Math.max(RANGE_LIMITS.low, Math.round(low)),
    high: Math.min(RANGE_LIMITS.high, Math.round(high)),
  };
  if (range.high - range.low < MIN_RANGE_SPAN) {
    return { ok: false, reason: 'too-narrow' };
  }
  return { ok: true, range };
}

export function rangeCheckText(reason: 'reversed' | 'too-narrow'): string {
  return reason === 'reversed'
    ? 'En ince sesin, en kalın sesinden daha pes ölçüldü. Ölçümü baştan tekrar dene.'
    : 'İki ses birbirine çok yakın çıktı. En kalın sesinde biraz daha aşağı, en ince sesinde biraz daha yukarı çıkmayı dene ya da hazır seçeneklerden birini seç.';
}

export function holdIssueText(issue: HoldIssue): string {
  switch (issue) {
    case 'too-short':
      return 'Ses çok kısa duyuldu. Aynı sesi en az 2 saniye tut.';
    case 'unsteady':
      return 'Ses dalgalandı. Tek bir sesi düz ve sakin tut.';
    case 'slow-analysis':
      return 'Cihaz sesi yeterince sık analiz edemiyor, bu yüzden ölçüm yapılamıyor. Hazır seçeneklerden birini seç.';
  }
}
