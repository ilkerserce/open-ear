/**
 * The user's voice as drawn on the pitch graph: guarded frames only (see PlaybackGuard), with gaps
 * where there is no clear pitch or where the app's own sound may be audible.
 */
import { SingFrame } from '../services/pitch/sing-judge';
import { DeviationClass } from './pitch-graph.logic';
import { PlaybackGuard } from './playback-guard';
import { VoiceFrame, toVoiceFrame } from './voice-scoring';

/** 'free': no target to compare with (drawn in a neutral colour). */
export type TraceClass = DeviationClass | 'free';

export interface TracePoint {
  time: number;
  /** null: a gap (no clear pitch, or a frame that may be the app's own sound). */
  midi: number | null;
  cls: TraceClass;
}

/**
 * Points older than this are dropped (the live graph shows ~4 s of the past; the results show the
 * whole last round, up to RESULT_MAX_SECONDS).
 */
export const TRACE_KEEP_MS = 20000;

export class VoiceTrace {
  readonly guard = new PlaybackGuard();
  private _points: TracePoint[] = [];

  get points(): readonly TracePoint[] {
    return this._points;
  }

  /** The newest point if it has a pitch (null right after a gap). */
  get latest(): TracePoint | null {
    const last = this._points[this._points.length - 1];
    return last && last.midi !== null ? last : null;
  }

  clear(): void {
    this._points = [];
  }

  /**
   * Feeds a frame. Returns the frame as the user's voice (null pitch for a gap) if it counts, or
   * null if the guard keeps it out (the app's own sound may be audible).
   */
  push(
    frame: SingFrame,
    audibleUntil: number,
    classify: (time: number, midi: number) => TraceClass,
  ): VoiceFrame | null {
    const counts = this.guard.push(frame, audibleUntil);
    const voice = toVoiceFrame(frame);
    if (counts && voice.midi !== null) {
      this._add({
        time: voice.time,
        midi: voice.midi,
        cls: classify(voice.time, voice.midi),
      });
    } else {
      this._addGap(frame.time);
    }
    return counts ? voice : null;
  }

  private _add(point: TracePoint): void {
    this._points.push(point);
    this._prune(point.time);
  }

  private _addGap(time: number): void {
    const last = this._points[this._points.length - 1];
    if (last && last.midi === null) {
      return; // one gap marker is enough
    }
    this._add({ time, midi: null, cls: 'free' });
  }

  private _prune(now: number): void {
    let drop = 0;
    while (
      drop < this._points.length &&
      this._points[drop].time < now - TRACE_KEEP_MS
    ) {
      drop++;
    }
    if (drop) {
      this._points.splice(0, drop);
    }
  }
}
