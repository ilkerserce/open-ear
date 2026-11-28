/**
 * Decides whether the user sang a target pitch class ("Söyle" exercises).
 *
 * Pure logic (no DOM, no Web Audio, no Angular): it is fed one analysis frame at a time from
 * {@link PitchDetectionService.rawReading$} together with the time until which the app's own sound
 * may still be audible ({@link PlayerService.getAudibleUntil}), and returns a result once it is sure.
 *
 * Guard against judging the app's own sound (the piano note and its release tail reach the
 * microphone when no headphones are used):
 * 1. "blocked": every frame captured before `audibleUntil + GUARD_MARGIN_MS` is thrown away, and any
 *    new playback (audibleUntil moving forward) throws away everything collected so far.
 * 2. "waiting-quiet": after that, nothing counts until the microphone has heard no clear pitch for
 *    QUIET_MS in a row. A tail that is still ringing (or a user who is already singing) keeps it here.
 * 3. "ready" ("Şimdi söyle!"): only frames after that silence are collected, so a result always
 *    comes from a sound that started after the app went quiet (a fresh onset).
 * A result also needs HOLD_MS of steady, clear pitch, so stray frames can never produce one.
 *
 * Judging is octave-agnostic: only the pitch class matters (men and women sing in different octaves).
 */

/** Minimal reading the judge needs (a {@link PitchReading} fits). */
export interface SingReading {
  /** Fractional MIDI number, e.g. 64.2 */
  exactMidi: number;
  /** 0..1, how clearly periodic the sound was. */
  confidence: number;
  /** Input level (RMS), 0..1. */
  rms: number;
}

export interface SingFrame {
  /** performance.now() (ms) at which the analysed audio was captured. */
  time: number;
  /** null: no clear pitch in this frame. */
  reading: SingReading | null;
}

export type SingTolerance = 'easy' | 'medium' | 'hard';

/** How far (in cents) from the target pitch still counts as right. 100 cents = one semitone. */
export const SING_TOLERANCE_CENTS: Record<SingTolerance, number> = {
  easy: 50,
  medium: 30,
  hard: 15,
};

/** Frames below this confidence are treated as "no clear pitch". */
export const SING_MIN_CONFIDENCE = 0.8;
/** Frames quieter than this (≈ −46 dBFS) are treated as "no clear pitch". */
export const SING_MIN_RMS = 0.005;
/**
 * Extra time after the app's own sound has (by the schedule) ended. Covers the analysis window
 * (~43 ms of audio before each frame's timestamp), microphone input latency, room echo and output
 * latency that the browser does not report.
 */
export const SING_GUARD_MARGIN_MS = 400;
/** This long without any clear pitch is needed before listening starts (the "drop" before the onset). */
export const SING_QUIET_MS = 300;
/** A pitch must be held steadily this long to be judged. */
export const SING_HOLD_MS = 500;
/** Share of the frames in the hold window that must be clear and agree with the window's pitch. */
export const SING_MIN_AGREEING_SHARE = 0.75;
/** Frames within this distance (in semitones) from the window's median pitch agree with it. */
export const SING_AGREE_SEMITONES = 0.5;
/**
 * Maximum difference (in semitones) between the average pitch of the first and second half of the
 * hold window. Vibrato (±30 cents at 5–6 Hz) averages out over each half; a glide does not.
 */
export const SING_MAX_DRIFT_SEMITONES = 0.25;
/** A steady but wrong pitch is reported after being held this long (the user may still correct it). */
export const SING_WRONG_DECIDE_MS = 1200;
/** The voice counts as ended after this long without a clear pitch. */
export const SING_END_SILENCE_MS = 400;
/** Gives up this long after "Şimdi söyle!" (but not while the user is singing, see below). */
export const SING_TIMEOUT_MS = 8000;
/**
 * A voice that is still going at SING_TIMEOUT_MS gets this much longer to end or become steady
 * (so an attempt started at 7.7 s is not cut off), then the attempt ends anyway.
 */
export const SING_TIMEOUT_EXTENSION_MS = 4000;
/** Hint the user to be quiet first after hearing pitched sound this long while waiting for silence. */
export const SING_NOISY_HINT_MS = 800;
/**
 * Waiting this long for silence (e.g. a constant hum in the room) offers to listen anyway
 * ({@link SingJudge.isStuckWaitingForQuiet}, {@link SingJudge.listenAnyway}).
 */
export const SING_STUCK_WAITING_MS = 5000;
/**
 * Nominal time between two analyses (PitchDetectionService.ANALYSIS_INTERVAL_MS). The judge measures
 * the actual spacing of the frames it gets (slow phones, busy pages) and uses that instead.
 */
const FRAME_MS = 40;
/** The measured frame spacing is clamped to at least this (ms). */
const MIN_FRAME_MS = 10;
/**
 * Above this frame spacing (ms) too little of the voice is analysed to judge it safely (each frame
 * covers only ~43 ms of audio): the judge refuses to judge ({@link SingJudge.isTooSlow}).
 */
export const SING_MAX_FRAME_MS = 100;
/** A steady pitch needs at least this many agreeing frames, however slow the device. */
const MIN_STABLE_FRAMES = 4;
/**
 * "Yine de dinle": frames within this distance (in semitones, any octave) of the ambient tone that
 * was sounding at the tap are that tone, not the user...
 */
const AMBIENT_PITCH_SEMITONES = 1;
/** ...unless they are at least this much louder (2× RMS = +6 dB). */
const AMBIENT_LOUDER_FACTOR = 2;
/** How much of the sound before the tap is used to measure the ambient tone (ms). */
const AMBIENT_MEASURE_MS = 1000;
/** Gaps longer than this are pauses (e.g. a hidden page), not the frame spacing. */
const MAX_GAP_MS = 1000;
/** Number of recent frame gaps the spacing is measured from. */
const GAP_SAMPLES = 15;

export type SingPhase =
  /** The app's own sound may still be audible: nothing is judged. */
  | 'blocked'
  /** Waiting until the microphone hears nothing clear for SING_QUIET_MS. */
  | 'waiting-quiet'
  /** Listening, nothing heard yet ("Şimdi söyle!"). */
  | 'ready'
  /** Hearing the user's voice. */
  | 'hearing'
  /** A result was given; call {@link SingJudge.restart} for another attempt. */
  | 'done';

export interface SingMeasurement {
  /** Measured pitch as a fractional MIDI number (in the octave it was sung). */
  midi: number;
  /** Nearest note that was sung, e.g. 52 = E3. */
  sungMidi: number;
  /** Pitch class of the nearest note sung (0 = C … 11 = B). */
  sungPitchClass: number;
  /** Signed distance to the nearest target pitch (any octave), in cents. Negative = flat. */
  centsFromTarget: number;
  /** Signed distance to the nearest note that was sung, in cents (−50..+50). */
  centsFromSungNote: number;
}

export type SingResult =
  | ({ kind: 'correct' } & SingMeasurement)
  /** The right note, but further away than the tolerance allows. */
  | ({ kind: 'off-pitch' } & SingMeasurement)
  /** A different note. */
  | ({ kind: 'wrong-note' } & SingMeasurement)
  /** A voice was heard, but shorter than SING_HOLD_MS. */
  | { kind: 'too-short' }
  /** A voice was heard, but its pitch never stayed steady. */
  | { kind: 'unsteady' }
  /** Nothing was heard before the timeout. */
  | { kind: 'silence' };

export type SingResultKind = SingResult['kind'];

export interface SingJudgeOptions {
  /** 0 = C … 11 = B */
  targetPitchClass: number;
  toleranceCents: number;
}

interface CollectedFrame {
  time: number;
  /** Fractional MIDI number of a clear frame, null for a frame without a clear pitch. */
  midi: number | null;
}

export function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** Signed distance in semitones from `midi` to the nearest `pitchClass` (any octave), in (−6, 6]. */
export function semitonesFromPitchClass(
  midi: number,
  pitchClass: number,
): number {
  const d = mod(midi - pitchClass, 12);
  return d > 6 ? d - 12 : d;
}

export function isClearFrame(reading: SingReading | null): boolean {
  return (
    !!reading &&
    reading.confidence >= SING_MIN_CONFIDENCE &&
    reading.rms >= SING_MIN_RMS &&
    Number.isFinite(reading.exactMidi)
  );
}

export class SingJudge {
  private _phase: SingPhase = 'blocked';
  private _result: SingResult | null = null;
  private _quietSince: number | null = null;
  private _noisySince: number | null = null;
  private _readyAt: number | null = null;
  private _frames: CollectedFrame[] = [];
  private _heardSince: number | null = null;
  private _lastClearAt: number | null = null;
  private _longestUtteranceMs = 0;
  private _lastStable: SingMeasurement | null = null;
  private _stableWrongSince: number | null = null;
  private _lastAudibleUntil = -Infinity;
  private _waitingSince: number | null = null;
  private _lastFrameTime: number | null = null;
  private _gaps: number[] = [];
  /** Clear frames heard while waiting for silence (to measure an ambient tone). */
  private _recentClear: { time: number; midi: number; rms: number }[] = [];
  /** The constant tone that was sounding when listening started anyway ("Yine de dinle"). */
  private _ambient: { midi: number; rms: number } | null = null;
  private _ambientGapSince: number | null = null;

  constructor(readonly options: SingJudgeOptions) {}

  /**
   * The time between two frames (ms): the median of the recent gaps, the nominal 40 ms until a few
   * frames came in.
   */
  get frameMs(): number {
    return Math.min(SING_MAX_FRAME_MS, this._measuredFrameMs());
  }

  /**
   * True while the frames come in too rarely (more than SING_MAX_FRAME_MS apart, e.g. a very slow
   * or overloaded device) to judge safely: nothing is judged then.
   */
  get isTooSlow(): boolean {
    return this._measuredFrameMs() > SING_MAX_FRAME_MS;
  }

  private _measuredFrameMs(): number {
    if (this._gaps.length < 3) {
      return FRAME_MS;
    }
    const sorted = [...this._gaps].sort((a, b) => a - b);
    return Math.max(MIN_FRAME_MS, sorted[Math.floor(sorted.length / 2)]);
  }

  /**
   * True after waiting SING_STUCK_WAITING_MS for a moment of silence that never came (a constant
   * sound in the room). {@link listenAnyway} can then skip the silence.
   */
  get isStuckWaitingForQuiet(): boolean {
    return (
      this._phase === 'waiting-quiet' &&
      this._waitingSince !== null &&
      this._lastFrameTime !== null &&
      this._lastFrameTime - this._waitingSince >= SING_STUCK_WAITING_MS
    );
  }

  /**
   * Starts listening without the moment of silence ("Yine de dinle"). Only possible while waiting
   * for silence, i.e. when the app's own sound already ended (with the margin); a new playback still
   * blocks judging as usual. Returns whether it started listening.
   *
   * The constant tone that kept it waiting is measured, and frames of that tone (same pitch class,
   * not clearly louder) are ignored, so only a new sound (the user) can be judged. Once that tone
   * stops (SING_QUIET_MS without any clear pitch), listening goes on as usual.
   */
  listenAnyway(): boolean {
    if (this._phase !== 'waiting-quiet' || this._lastFrameTime === null) {
      return false;
    }
    this._ambient = this._measureAmbient();
    this._ambientGapSince = null;
    this._phase = 'ready';
    this._readyAt = this._lastFrameTime;
    this._noisySince = null;
    this._lastClearAt = null;
    this._waitingSince = null;
    return true;
  }

  get phase(): SingPhase {
    return this._phase;
  }

  get result(): SingResult | null {
    return this._result;
  }

  /** True while waiting for silence although pitched sound keeps coming in (e.g. the user sings too early). */
  get needsSilence(): boolean {
    return (
      this._phase === 'waiting-quiet' &&
      this._noisySince !== null &&
      this._lastClearAt !== null &&
      this._lastClearAt - this._noisySince >= SING_NOISY_HINT_MS
    );
  }

  /** Starts a new attempt (after a result, or to discard the current one). */
  restart(): void {
    this._phase = 'blocked';
    this._result = null;
    this._resetCollection();
  }

  /**
   * Feeds one analysis frame. `audibleUntil` is the performance.now() time until which the app's
   * own sound may be audible (Infinity while playing). Returns the result once decided (only once).
   */
  push(frame: SingFrame, audibleUntil: number): SingResult | null {
    if (this._phase === 'done') {
      return null;
    }
    const t = frame.time;
    this._measureFrameSpacing(t);

    if (audibleUntil !== this._lastAudibleUntil) {
      // the app played something: whatever was collected may have been (or overlapped) its sound
      this._lastAudibleUntil = audibleUntil;
      if (this._phase !== 'blocked') {
        this._phase = 'blocked';
        this._resetCollection();
      }
    }
    if (!(t > audibleUntil + SING_GUARD_MARGIN_MS)) {
      if (this._phase !== 'blocked') {
        this._phase = 'blocked';
        this._resetCollection();
      }
      return null;
    }

    if (this.isTooSlow) {
      // too little of the voice would be analysed: judge nothing (start over when it is faster)
      if (this._phase !== 'blocked') {
        this._phase = 'blocked';
        this._resetCollection();
      }
      return null;
    }

    let clear = isClearFrame(frame.reading);

    if (this._phase === 'blocked' || this._phase === 'waiting-quiet') {
      if (this._phase === 'blocked') {
        this._waitingSince = t;
      }
      this._phase = 'waiting-quiet';
      if (clear) {
        this._recentClear.push({
          time: t,
          midi: frame.reading!.exactMidi,
          rms: frame.reading!.rms,
        });
        while (this._recentClear[0].time < t - AMBIENT_MEASURE_MS) {
          this._recentClear.shift();
        }
        this._quietSince = null;
        this._noisySince ??= t;
        this._lastClearAt = t;
        return null;
      }
      this._quietSince ??= t;
      if (this._lastClearAt !== null && t - this._lastClearAt > SING_QUIET_MS) {
        this._noisySince = null;
      }
      if (t - this._quietSince >= SING_QUIET_MS) {
        this._phase = 'ready';
        this._readyAt = t;
        this._noisySince = null;
        this._lastClearAt = null;
        this._waitingSince = null;
      }
      return null;
    }

    // 'ready' or 'hearing': collect
    if (this._ambient) {
      if (!clear) {
        this._ambientGapSince ??= t;
        if (t - this._ambientGapSince >= SING_QUIET_MS) {
          this._ambient = null; // the constant tone stopped
        }
      } else {
        this._ambientGapSince = null;
        if (this._isAmbient(frame.reading!)) {
          clear = false; // the tone that was there before, not the user
        }
      }
    }
    const readyAt = this._readyAt!;
    const frameMs = this.frameMs;
    this._frames.push({
      time: t,
      midi: clear ? frame.reading!.exactMidi : null,
    });
    while (this._frames.length && this._frames[0].time <= t - SING_HOLD_MS) {
      this._frames.shift();
    }

    if (clear) {
      this._phase = 'hearing';
      if (
        this._heardSince === null ||
        (this._lastClearAt !== null &&
          t - this._lastClearAt >= SING_END_SILENCE_MS)
      ) {
        this._heardSince = t; // a new utterance starts
      }
      this._lastClearAt = t;
      // the first frame of an utterance already holds ~1 frame of audio
      this._longestUtteranceMs = Math.max(
        this._longestUtteranceMs,
        t - this._heardSince + frameMs,
      );

      // judged only once the voice itself has lasted the whole hold time
      const stable =
        t - readyAt >= SING_HOLD_MS &&
        t - this._heardSince + frameMs >= SING_HOLD_MS
          ? this._measureStableWindow(t, frameMs)
          : null;
      if (stable) {
        if (this._isWithinTolerance(stable)) {
          return this._finish(this._judged(stable));
        }
        this._lastStable = stable;
        this._stableWrongSince ??= t;
        if (t - this._stableWrongSince >= SING_WRONG_DECIDE_MS) {
          return this._finish(this._judged(stable));
        }
      }
    } else if (
      this._lastClearAt !== null &&
      t - this._lastClearAt >= SING_END_SILENCE_MS
    ) {
      // the voice ended
      if (this._lastStable) {
        return this._finish(this._judged(this._lastStable));
      }
      return this._finish({
        kind:
          this._longestUtteranceMs < SING_HOLD_MS ? 'too-short' : 'unsteady',
      });
    }

    const stillSinging =
      this._lastClearAt !== null && t - this._lastClearAt < SING_END_SILENCE_MS;
    if (
      t - readyAt >= SING_TIMEOUT_MS &&
      (!stillSinging ||
        t - readyAt >= SING_TIMEOUT_MS + SING_TIMEOUT_EXTENSION_MS)
    ) {
      if (this._lastStable) {
        return this._finish(this._judged(this._lastStable));
      }
      if (this._heardSince === null) {
        return this._finish({ kind: 'silence' });
      }
      return this._finish({
        kind:
          this._longestUtteranceMs < SING_HOLD_MS ? 'too-short' : 'unsteady',
      });
    }
    return null;
  }

  private _isWithinTolerance(measurement: SingMeasurement): boolean {
    // (the epsilon only absorbs floating point noise, e.g. 52.3 - 52 = 0.29999999999999716)
    return (
      Math.abs(measurement.centsFromTarget) <=
      this.options.toleranceCents + 1e-6
    );
  }

  private _judged(measurement: SingMeasurement): SingResult {
    if (this._isWithinTolerance(measurement)) {
      return { kind: 'correct', ...this._asTargetNote(measurement) };
    }
    return Math.abs(measurement.centsFromTarget) <= 50 + 1e-6
      ? { kind: 'off-pitch', ...this._asTargetNote(measurement) }
      : { kind: 'wrong-note', ...measurement };
  }

  /** Right pitch class (within ±50 cents): the sung note is the target, even exactly 50 cents away. */
  private _asTargetNote(measurement: SingMeasurement): SingMeasurement {
    const sungMidi = Math.round(
      measurement.midi - measurement.centsFromTarget / 100,
    );
    return {
      ...measurement,
      sungMidi,
      sungPitchClass: this.options.targetPitchClass,
      centsFromSungNote: measurement.centsFromTarget,
    };
  }

  private _finish(result: SingResult): SingResult {
    this._phase = 'done';
    this._result = result;
    return result;
  }

  private _resetCollection(): void {
    this._quietSince = null;
    this._noisySince = null;
    this._readyAt = null;
    this._frames = [];
    this._heardSince = null;
    this._lastClearAt = null;
    this._longestUtteranceMs = 0;
    this._lastStable = null;
    this._stableWrongSince = null;
    this._waitingSince = null;
    this._recentClear = [];
    this._ambient = null;
    this._ambientGapSince = null;
  }

  /** The tone heard just before "Yine de dinle" (median pitch and level), if any. */
  private _measureAmbient(): { midi: number; rms: number } | null {
    const frames = this._recentClear;
    if (!frames.length) {
      return null;
    }
    const reference = frames[frames.length - 1].midi;
    const median = (values: number[]) =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    return {
      midi: median(
        frames.map(
          (f) => reference + semitonesFromPitchClass(f.midi, reference),
        ),
      ),
      rms: median(frames.map((f) => f.rms)),
    };
  }

  private _isAmbient(reading: SingReading): boolean {
    const ambient = this._ambient!;
    return (
      Math.abs(semitonesFromPitchClass(reading.exactMidi, ambient.midi)) <=
        AMBIENT_PITCH_SEMITONES &&
      reading.rms < ambient.rms * AMBIENT_LOUDER_FACTOR
    );
  }

  private _measureFrameSpacing(t: number): void {
    if (this._lastFrameTime !== null) {
      const gap = t - this._lastFrameTime;
      if (gap > 0 && gap <= MAX_GAP_MS) {
        this._gaps.push(gap);
        if (this._gaps.length > GAP_SAMPLES) {
          this._gaps.shift();
        }
      }
    }
    this._lastFrameTime = t;
  }

  /** The steady pitch of the last SING_HOLD_MS, or null if the voice was not steady enough. */
  private _measureStableWindow(
    t: number,
    frameMs: number,
  ): SingMeasurement | null {
    const frames = this._frames;
    // enough agreeing frames to cover 75% of the hold time at the actual frame spacing
    const minFrames = Math.max(
      MIN_STABLE_FRAMES,
      Math.floor((SING_HOLD_MS / frameMs) * SING_MIN_AGREEING_SHARE),
    );
    // each half of the window needs a few frames for the drift check (3 at 40 ms, 1 at 80+ ms)
    const minFramesPerHalf = Math.max(
      1,
      Math.min(3, Math.floor((SING_HOLD_MS / 2 / frameMs) * 0.6)),
    );
    const clear = frames.filter((f) => f.midi !== null);
    if (clear.length < minFrames) {
      return null;
    }
    // unwrap every value to within ±6 semitones of the latest one: octave errors of the detector
    // (and octave changes) become the same pitch class
    const reference = clear[clear.length - 1].midi!;
    const unwrapped = clear.map((f) => ({
      time: f.time,
      midi: reference + semitonesFromPitchClass(f.midi!, reference),
    }));
    const sorted = unwrapped.map((f) => f.midi).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const agreeing = unwrapped.filter(
      (f) => Math.abs(f.midi - median) <= SING_AGREE_SEMITONES,
    );
    if (
      agreeing.length < minFrames ||
      agreeing.length < frames.length * SING_MIN_AGREEING_SHARE
    ) {
      return null;
    }
    const halfTime = t - SING_HOLD_MS / 2;
    const first = agreeing.filter((f) => f.time <= halfTime);
    const second = agreeing.filter((f) => f.time > halfTime);
    if (first.length < minFramesPerHalf || second.length < minFramesPerHalf) {
      return null;
    }
    const mean = (list: { midi: number }[]) =>
      list.reduce((sum, f) => sum + f.midi, 0) / list.length;
    if (Math.abs(mean(second) - mean(first)) > SING_MAX_DRIFT_SEMITONES) {
      return null;
    }
    // in the octave of the latest frame (the octave actually sung, barring a detector octave error)
    const midi = mean(agreeing);
    const sungMidi = Math.round(midi);
    return {
      midi,
      sungMidi,
      sungPitchClass: mod(sungMidi, 12),
      centsFromTarget:
        semitonesFromPitchClass(midi, this.options.targetPitchClass) * 100,
      centsFromSungNote: (midi - sungMidi) * 100,
    };
  }
}
