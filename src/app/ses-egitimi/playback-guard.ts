/**
 * Keeps the app's own sound out of the user's trace and score (pure, no Angular).
 *
 * The same two rules as the "Söyle" judge (src/app/services/pitch/sing-judge.ts):
 * 1. "blocked": every frame captured before `audibleUntil + SING_GUARD_MARGIN_MS` (400 ms) is
 *    ignored, and any new playback (audibleUntil changes, e.g. to Infinity while playing) blocks
 *    again at once.
 * 2. "waiting-quiet": after that, nothing counts until the microphone heard no clear pitch for
 *    SING_QUIET_MS (300 ms) in a row. A piano tail that keeps ringing (louder room, later than the
 *    schedule says) keeps the guard here, so the first frame that counts always belongs to a sound
 *    that started after the app went quiet (a fresh onset).
 * 3. "open": every frame counts until the next playback.
 *
 * `audibleUntil` comes from PlayerService.getAudibleUntil(): Infinity while anything is playing,
 * afterwards the end of the last note + its release + the reported output latency.
 */
import {
  SING_GUARD_MARGIN_MS,
  SING_NOISY_HINT_MS,
  SING_QUIET_MS,
  SingFrame,
  isClearFrame,
} from '../services/pitch/sing-judge';

export type GuardState = 'blocked' | 'waiting-quiet' | 'open';

export class PlaybackGuard {
  private _state: GuardState = 'blocked';
  private _lastAudibleUntil: number | null = null;
  private _quietSince: number | null = null;
  private _noisySince: number | null = null;
  private _lastClearAt: number | null = null;
  private _openedAt: number | null = null;

  get state(): GuardState {
    return this._state;
  }

  /** When the guard opened (time of the frame that completed the silence); null unless open. */
  get openedAt(): number | null {
    return this._openedAt;
  }

  /** True while waiting for silence although pitched sound keeps coming in (e.g. the user sings too early). */
  get needsSilence(): boolean {
    return (
      this._state === 'waiting-quiet' &&
      this._noisySince !== null &&
      this._lastClearAt !== null &&
      this._lastClearAt - this._noisySince >= SING_NOISY_HINT_MS
    );
  }

  /**
   * How long pitched sound has kept the guard waiting for silence (ms; 0 unless waiting). A long
   * value means a constant sound in the room (TV, music, a hum): there is no way around it, the
   * user is told to switch it off or to wear headphones.
   */
  get noisyMs(): number {
    return this._state === 'waiting-quiet' &&
      this._noisySince !== null &&
      this._lastClearAt !== null
      ? this._lastClearAt - this._noisySince
      : 0;
  }

  /** Back to "blocked" (e.g. a new round starts). */
  reset(): void {
    this._state = 'blocked';
    this._quietSince = null;
    this._noisySince = null;
    this._lastClearAt = null;
    this._openedAt = null;
  }

  /** Feeds one frame; returns true if it belongs to the user (counts and may be drawn). */
  push(frame: SingFrame, audibleUntil: number): boolean {
    const t = frame.time;
    if (audibleUntil !== this._lastAudibleUntil) {
      // the app played something: block again (the very first value only sets the baseline)
      const first = this._lastAudibleUntil === null;
      this._lastAudibleUntil = audibleUntil;
      if (!first) {
        this.reset();
      }
    }
    if (!(t > audibleUntil + SING_GUARD_MARGIN_MS)) {
      if (this._state !== 'blocked') {
        this.reset();
      }
      return false;
    }
    if (this._state === 'open') {
      return true;
    }
    const clear = isClearFrame(frame.reading);
    this._state = 'waiting-quiet';
    if (clear) {
      this._quietSince = null;
      this._noisySince ??= t;
      this._lastClearAt = t;
      return false;
    }
    this._quietSince ??= t;
    if (this._lastClearAt !== null && t - this._lastClearAt > SING_QUIET_MS) {
      this._noisySince = null;
    }
    if (t - this._quietSince >= SING_QUIET_MS) {
      this._state = 'open';
      this._openedAt = t;
      this._noisySince = null;
      this._lastClearAt = null;
    }
    // the frame that completes the silence has no clear pitch anyway
    return false;
  }
}
