/**
 * One run of a scored voice-training exercise (pure state machine, no Angular, no audio).
 *
 * It is driven by the microphone's analysis frames (PitchDetectionService.rawReading$, ~25/s,
 * also null frames) and asks its host to play the reference through a hook. Every round:
 *
 *   listen      the app plays the reference ("Dinle…"); the guard blocks every frame
 *   get-ready   the app is quiet, waiting for 300 ms without a clear pitch ("Hazırlan…")
 *   count-in    3-2-1 on screen (no sound: a click would block the guard again)
 *   wait-onset  long note only: the hold starts when the user starts singing (or after 6 s)
 *   sing        targets scroll in; frames inside the targets are scored ("Şimdi sen söyle!")
 *
 * then the next round, and finally 'done' with a summary. Frames the guard keeps out (the app's own
 * piano and its tail) are never drawn and count as "no voice" if they fall into a target.
 */
import { SingFrame } from '../services/pitch/sing-judge';
import { classifyDeviation, deviationCents } from './pitch-graph.logic';
import { VoiceMode } from './voice-training.model';
import {
  NoteScore,
  RunSummary,
  ScoringOptions,
  TimedTarget,
  VoiceFrame,
  scoreTargets,
  summarizeRun,
} from './voice-scoring';
import { TraceClass, VoiceTrace } from './voice-trace';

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
/** A round ends this long after its last target. */
export const ROUND_END_TAIL_MS = 200;
/** Tone.js hands notes to the audio system ~0.1 s ahead: where the reference blocks are drawn. */
export const REFERENCE_DRAW_LEAD_MS = 100;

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
  private _targets: TimedTarget[] = [];
  private _referenceBlocks: DrawnNote[] = [];
  private _referenceRequested = false;
  private _roundFrames: VoiceFrame[] = [];
  private readonly _scores: NoteScore[] = [];
  private readonly _scoredFrames: VoiceFrame[] = [];
  private _summary: RunSummary | null = null;
  private _started = false;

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
  get scoringOptions(): ScoringOptions {
    return {
      toleranceCents: this.plan.toleranceCents,
      octaveAgnostic: this.plan.octaveAgnostic,
    };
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
    const voice = this.trace.push(frame, audibleUntil, (time, midi) =>
      this._classify(time, midi),
    );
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
      } else {
        this._setStart(t + round.countInBeats * round.beatMs);
        this._phase = round.countInBeats > 0 ? 'count-in' : 'sing';
      }
    }

    if (this._phase === 'wait-onset') {
      if (voice?.midi != null) {
        this._setStart(t);
        this._phase = 'sing';
      } else if (t - this._waitStartedAt! >= ONSET_WAIT_MS) {
        this._setStart(t);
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
      this._finishRound();
    }
  }

  /** Stops without a result (the user stopped, or the microphone went away). */
  abort(): void {
    this._phase = 'done';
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
      deviationCents(midi, targetMidi, this.plan.octaveAgnostic),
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
    this._targets = [];
    this._roundFrames = [];
    this._referenceBlocks = [];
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

  private _finishRound(): void {
    const scores = scoreTargets(
      this._roundFrames,
      this._targets,
      this.scoringOptions,
    );
    this._scores.push(...scores);
    this._scoredFrames.push(...this._roundFrames);
    if (this._roundIndex + 1 < this.plan.rounds.length) {
      this._beginRound(this._roundIndex + 1);
      return;
    }
    this._summary = summarizeRun(
      this._scores,
      this._scoredFrames,
      this.scoringOptions,
    );
    this._phase = 'done';
  }
}
