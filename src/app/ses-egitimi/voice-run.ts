/**
 * One run of a scored voice-training exercise (pure state machine, no Angular, no audio).
 *
 * It is driven by the microphone's analysis frames (PitchDetectionService.rawReading$, ~25/s,
 * also null frames) and asks its host to play the reference through a hook. Every round:
 *
 *   listen      the app plays the reference ("Dinle…"); the guard blocks every frame
 *   get-ready   the app is quiet, waiting for 300 ms without a clear pitch ("Hazırlan…")
 *   count-in    3-2-1 on screen (no sound: a click would block the guard again)
 *   wait-onset  long note only: the hold starts when the user starts singing (a voice that lasts
 *               ONSET_CONFIRM_MS, not a cough), or after 6 s
 *   sing        targets scroll in; frames inside the targets are scored ("Şimdi sen söyle!")
 *
 * then the next round, and finally 'done' with a summary. Frames the guard keeps out (the app's own
 * piano and its tail) are never drawn and count as "no voice" if they fall into a target.
 *
 * Octaves ("Oktav fark etmesin"): one octave applies to the whole round, so the steps inside a
 * round (an octave jump, a fourth up versus a fifth down, the top note of a scale) are really
 * checked, while the user may sing the round in any octave.
 * - The SCORE uses the single octave that fits the round's frames best (bestOctaveOffset), decided
 *   at the end of the round: a few misread frames (pitch detectors often read the first frames of
 *   a note an octave off) can never zero a correct round.
 * - The LIVE feedback (colours, readout) compares only the pitch class until the octave is clear:
 *   OCTAVE_LOCK_VOTES frames near a target, OCTAVE_LOCK_AGREEMENT of them in the same octave. While
 *   the same note goes on, it moves to another octave when OCTAVE_RELOCK_SHARE of the latest
 *   OCTAVE_RELOCK_WINDOW such frames agree on it (a misread start corrects itself); on later notes
 *   it stays, so a wrong jump shows as wrong.
 */
import { SingFrame } from '../services/pitch/sing-judge';
import { classifyDeviation, deviationCents } from './pitch-graph.logic';
import {
  NoteScore,
  RunSummary,
  ScoringOptions,
  TimedTarget,
  VoiceFrame,
  bestOctaveOffset,
  effectiveFrameMs,
  medianFrameInterval,
  scoreTargets,
  summarizeRun,
} from './voice-scoring';
import { TraceClass, VoiceTrace } from './voice-trace';
import { VoiceMode } from './voice-training.model';

export interface ReferenceNote {
  midi: number;
  /** Seconds from the start of the reference. */
  startSec: number;
  durationSec: number;
}

/** A note to sing, relative to the start of singing (t0) of its round. */
export interface TargetSpec {
  midi: number;
  startMs: number;
  endMs: number;
}

export interface RoundPlan {
  reference: ReferenceNote[];
  targets: TargetSpec[];
  countInBeats: number;
  beatMs: number;
  /** Long note: singing starts when the user starts (instead of after a count-in). */
  startOnOnset: boolean;
}

export interface RunPlan {
  mode: VoiceMode;
  rounds: RoundPlan[];
  toleranceCents: number;
  octaveAgnostic: boolean;
  listenFirst: boolean;
}

export type RunPhase =
  | 'listen'
  | 'get-ready'
  | 'count-in'
  | 'wait-onset'
  | 'sing'
  | 'done';

export interface RunHooks {
  /**
   * Starts playing the round's reference. Must start synchronously enough that
   * PlayerService.getAudibleUntil() is Infinity for the next frame (playPart does).
   */
  playReference(round: RoundPlan, index: number): void;
  /** performance.now() */
  now(): number;
}

/** A long note starts by itself if the user has not started singing after this long. */
export const ONSET_WAIT_MS = 6000;
/** A long note starts only after a voice lasted this long (a cough or a click does not start it). */
export const ONSET_CONFIRM_MS = 150;
/** A round ends this long after its last target. */
export const ROUND_END_TAIL_MS = 200;
/** Tone.js hands notes to the audio system ~0.1 s ahead: where the reference blocks are drawn. */
export const REFERENCE_DRAW_LEAD_MS = 100;
/** A frame within this of a target's pitch class tells the octave the user sings in. */
export const OCTAVE_LOCK_CENTS = 100;
/** Live feedback fixes the octave after this many such frames … */
export const OCTAVE_LOCK_VOTES = 8;
/** … when at least this share of them agree. */
export const OCTAVE_LOCK_AGREEMENT = 0.75;
/** A fixed octave moves when this share of the latest OCTAVE_RELOCK_WINDOW frames agree on another. */
export const OCTAVE_RELOCK_WINDOW = 10;
export const OCTAVE_RELOCK_SHARE = 0.7;
/** The frame interval is measured over the latest this many frames. */
const FRAME_TIMES_KEPT = 50;

export interface DrawnNote {
  midi: number;
  start: number;
  end: number;
}

export class VoiceRun {
  readonly trace = new VoiceTrace();
  private _phase: RunPhase = 'get-ready';
  private _roundIndex = -1;
  private _t0: number | null = null;
  private _waitStartedAt: number | null = null;
  private _onsetFrames: VoiceFrame[] = [];
  private _targets: TimedTarget[] = [];
  private _referenceBlocks: DrawnNote[] = [];
  private _referenceRequested = false;
  private _roundFrames: VoiceFrame[] = [];
  private _octaveOffset: number | null = null;
  private _octaveVotes: number[] = [];
  private _recentVotes: number[] = [];
  private _lockTargetIndex = -1;
  private readonly _frameTimes: number[] = [];
  private readonly _scores: NoteScore[] = [];
  private _summary: RunSummary | null = null;
  private _started = false;
  private _endedAt: number | null = null;
  private _lastSingSpan: { start: number; end: number } | null = null;

  constructor(
    readonly plan: RunPlan,
    private readonly _hooks: RunHooks,
  ) {}

  get phase(): RunPhase {
    return this._phase;
  }
  get roundIndex(): number {
    return this._roundIndex;
  }
  get round(): RoundPlan | null {
    return this.plan.rounds[this._roundIndex] ?? null;
  }
  /** Start of singing in the current round (absolute ms), once known. */
  get t0(): number | null {
    return this._t0;
  }
  /** Targets of the current round in absolute time (empty until its start is known). */
  get targets(): readonly TimedTarget[] {
    return this._targets;
  }
  /** The reference notes being played (for drawing them apart from the voice). */
  get referenceBlocks(): readonly DrawnNote[] {
    return this._referenceBlocks;
  }
  get scores(): readonly NoteScore[] {
    return this._scores;
  }
  get summary(): RunSummary | null {
    return this._summary;
  }
  get needsSilence(): boolean {
    return this.trace.guard.needsSilence;
  }
  /**
   * The octave (semitones) the live feedback compares in this round once clear; 0 for strict runs;
   * null while unclear (octave-agnostic run). The score decides its octave on its own.
   */
  get octaveOffset(): number | null {
    return this.plan.octaveAgnostic ? this._octaveOffset : 0;
  }
  /** Measured time between frames (ms), null until measured. */
  get measuredFrameMs(): number | null {
    return medianFrameInterval(this._frameTimes);
  }
  /** Time of the frame that ended the run (results are drawn as of then). */
  get endedAt(): number | null {
    return this._endedAt;
  }
  /** Start and end of the singing part of the last round that was sung. */
  get lastSingSpan(): { start: number; end: number } | null {
    return this._lastSingSpan;
  }

  start(): void {
    if (this._started) {
      return;
    }
    this._started = true;
    this._beginRound(0);
  }

  /** The target being sung at `time`, if any. */
  activeTargetAt(time: number): TimedTarget | null {
    return this._targets.find((t) => time >= t.start && time < t.end) ?? null;
  }

  /** The target to compare the voice with now: the active one, else the next one (count-in). */
  focusTargetAt(time: number): TimedTarget | null {
    const active = this.activeTargetAt(time);
    if (active) {
      return active;
    }
    if (this._phase === 'wait-onset' || this._phase === 'get-ready') {
      const spec = this.round?.targets[0];
      return spec && this._phase === 'wait-onset'
        ? { midi: spec.midi, start: time, end: Infinity }
        : null;
    }
    return this._targets.find((t) => t.start > time) ?? null;
  }

  /**
   * The targets to draw at `now`. While a long note waits for the user to start, its band stands at
   * the "now" line with the length of the hold, so the user sees where to aim before singing.
   */
  displayTargetsAt(now: number): readonly TimedTarget[] {
    if (this._phase === 'wait-onset') {
      const spec = this.round?.targets[0];
      if (spec) {
        return [
          { midi: spec.midi, start: now, end: now + spec.endMs - spec.startMs },
        ];
      }
    }
    return this._targets;
  }

  /** Deviation (cents) of a sung pitch from a target, with the octave rule of this round. */
  centsFor(midi: number, targetMidi: number): number {
    const offset = this.octaveOffset;
    return offset !== null
      ? deviationCents(midi, targetMidi + offset, false)
      : deviationCents(midi, targetMidi, true);
  }

  /** Beats left in the count-in (3, 2, 1) at `now`, else null. */
  countInBeatsLeft(now: number): number | null {
    const round = this.round;
    if (this._phase !== 'count-in' || this._t0 === null || !round) {
      return null;
    }
    return Math.max(1, Math.ceil((this._t0 - now) / round.beatMs));
  }

  /** Long note: 0..1 of the hold done at `now` (0 before the start). */
  holdProgress(now: number): number {
    const target = this._targets[0];
    if (!target || this._phase !== 'sing') {
      return this._phase === 'done' ? 1 : 0;
    }
    return Math.min(
      1,
      Math.max(0, (now - target.start) / (target.end - target.start)),
    );
  }

  push(frame: SingFrame, audibleUntil: number): void {
    if (this._phase === 'done' || !this._started) {
      return;
    }
    const t = frame.time;
    this._frameTimes.push(t);
    if (this._frameTimes.length > FRAME_TIMES_KEPT) {
      this._frameTimes.shift();
    }
    const voice = this.trace.push(frame, audibleUntil, (time, midi) =>
      this._classify(time, midi),
    );
    if (voice?.midi != null) {
      this._voteOctave(t, voice.midi);
    }
    const guard = this.trace.guard;

    if (this._phase === 'listen' || this._phase === 'get-ready') {
      if (guard.state !== 'open') {
        this._phase =
          guard.state === 'blocked' && this._referenceRequested
            ? 'listen'
            : 'get-ready';
        return;
      }
      const round = this.round!;
      if (round.startOnOnset) {
        this._phase = 'wait-onset';
        this._waitStartedAt = t;
        this._onsetFrames = [];
      } else {
        this._setStart(t + round.countInBeats * round.beatMs);
        this._phase = round.countInBeats > 0 ? 'count-in' : 'sing';
      }
    }

    if (this._phase === 'wait-onset') {
      if (voice?.midi != null) {
        this._onsetFrames.push(voice);
      } else {
        this._onsetFrames = []; // a cough or a click: not a start
      }
      const onset = this._onsetFrames[0];
      if (onset && t - onset.time >= ONSET_CONFIRM_MS) {
        // the hold starts where the voice started; its first frames count
        this._setStart(onset.time);
        this._roundFrames.push(...this._onsetFrames.slice(0, -1));
        this._onsetFrames = [];
        this._phase = 'sing';
      } else if (t - this._waitStartedAt! >= ONSET_WAIT_MS) {
        this._setStart(t);
        this._onsetFrames = [];
        this._phase = 'sing';
      } else {
        return;
      }
    }

    if (this._phase === 'count-in') {
      if (t < this._t0!) {
        return;
      }
      this._phase = 'sing';
    }

    // 'sing'
    const end = this._targets[this._targets.length - 1]?.end ?? this._t0!;
    if (t >= this._t0! && t <= end) {
      // a frame the guard kept out counts as "no voice"
      this._roundFrames.push(voice ?? { time: t, midi: null });
    }
    if (t > end + ROUND_END_TAIL_MS) {
      this._finishRound(t);
    }
  }

  /** Stops without a result (the user stopped, or the microphone went away). */
  abort(): void {
    this._phase = 'done';
  }

  private _voteOctave(time: number, midi: number): void {
    if (!this.plan.octaveAgnostic) {
      return;
    }
    // which note of the round is being sung (0 while a long note waits for the voice)
    const active = this.activeTargetAt(time);
    const targetIndex =
      this._phase === 'wait-onset'
        ? 0
        : active
          ? this._targets.indexOf(active)
          : -1;
    const targetMidi = this.round?.targets[targetIndex]?.midi;
    if (targetMidi === undefined) {
      return;
    }
    const pitchClassCents = deviationCents(midi, targetMidi, true);
    if (Math.abs(pitchClassCents) > OCTAVE_LOCK_CENTS) {
      return;
    }
    const vote =
      Math.round((midi - targetMidi - pitchClassCents / 100) / 12) * 12;
    if (this._octaveOffset === null) {
      this._octaveVotes.push(vote);
      if (this._octaveVotes.length > OCTAVE_LOCK_VOTES) {
        this._octaveVotes.shift();
      }
      const votes = this._octaveVotes;
      if (votes.length >= OCTAVE_LOCK_VOTES) {
        const { value, count } = mostCommon(votes);
        if (count >= votes.length * OCTAVE_LOCK_AGREEMENT - 1e-9) {
          this._octaveOffset = value;
          this._lockTargetIndex = targetIndex;
          this._recentVotes = [];
        }
      }
      return;
    }
    // a lock may be corrected only on the note it was decided on: on a later note another
    // octave is a wrong jump (shown as such), not a reason to move the comparison
    if (targetIndex !== this._lockTargetIndex) {
      return;
    }
    this._recentVotes.push(vote);
    if (this._recentVotes.length > OCTAVE_RELOCK_WINDOW) {
      this._recentVotes.shift();
    }
    if (this._recentVotes.length >= OCTAVE_RELOCK_WINDOW) {
      const { value, count } = mostCommon(this._recentVotes);
      if (
        value !== this._octaveOffset &&
        count >= OCTAVE_RELOCK_WINDOW * OCTAVE_RELOCK_SHARE - 1e-9
      ) {
        this._octaveOffset = value;
        this._recentVotes = [];
      }
    }
  }

  private _classify(time: number, midi: number): TraceClass {
    if (this._phase === 'wait-onset') {
      const spec = this.round?.targets[0];
      return spec ? this._classOf(midi, spec.midi) : 'free';
    }
    const target = this.activeTargetAt(time);
    return target ? this._classOf(midi, target.midi) : 'free';
  }

  private _classOf(midi: number, targetMidi: number): TraceClass {
    return classifyDeviation(
      this.centsFor(midi, targetMidi),
      this.plan.toleranceCents,
    );
  }

  private _setStart(t0: number): void {
    this._t0 = t0;
    this._targets = this.round!.targets.map((spec) => ({
      midi: spec.midi,
      start: t0 + spec.startMs,
      end: t0 + spec.endMs,
    }));
  }

  private _beginRound(index: number): void {
    this._roundIndex = index;
    this._t0 = null;
    this._waitStartedAt = null;
    this._onsetFrames = [];
    this._targets = [];
    this._roundFrames = [];
    this._referenceBlocks = [];
    this._octaveOffset = null;
    this._octaveVotes = [];
    this._recentVotes = [];
    this._lockTargetIndex = -1;
    const round = this.plan.rounds[index];
    this._referenceRequested =
      this.plan.listenFirst && round.reference.length > 0;
    this._phase = this._referenceRequested ? 'listen' : 'get-ready';
    if (this._referenceRequested) {
      const startsAt = this._hooks.now() + REFERENCE_DRAW_LEAD_MS;
      this._referenceBlocks = round.reference.map((note) => ({
        midi: note.midi,
        start: startsAt + note.startSec * 1000,
        end: startsAt + (note.startSec + note.durationSec) * 1000,
      }));
      this._hooks.playReference(round, index);
    }
  }

  private _roundScoringOptions(frameMs: number): ScoringOptions {
    const options: ScoringOptions = {
      toleranceCents: this.plan.toleranceCents,
      octaveAgnostic: this.plan.octaveAgnostic,
      frameMs,
    };
    if (this.plan.octaveAgnostic) {
      // one octave for the whole round: the one that fits its frames best (never the live lock)
      options.octaveOffset = bestOctaveOffset(
        this._roundFrames,
        this._targets,
        this.plan.toleranceCents,
      );
    }
    return options;
  }

  private _finishRound(t: number): void {
    const frameMs = effectiveFrameMs(this.measuredFrameMs);
    const scores = scoreTargets(
      this._roundFrames,
      this._targets,
      this._roundScoringOptions(frameMs),
    );
    this._scores.push(...scores);
    this._lastSingSpan = {
      start: this._t0!,
      end: this._targets[this._targets.length - 1]?.end ?? this._t0!,
    };
    if (this._roundIndex + 1 < this.plan.rounds.length) {
      this._beginRound(this._roundIndex + 1);
      return;
    }
    this._summary = summarizeRun(this._scores, frameMs);
    this._endedAt = t;
    this._phase = 'done';
  }
}

function mostCommon(values: readonly number[]): {
  value: number;
  count: number;
} {
  const counts = new Map<number, number>();
  let best = values[0];
  for (const v of values) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > counts.get(best)!) {
      best = v;
    }
  }
  return { value: best, count: counts.get(best) ?? 0 };
}
