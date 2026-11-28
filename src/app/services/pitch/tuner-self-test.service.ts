import { Injectable, inject, signal } from '@angular/core';
import { PlayerService } from '../player.service';
import { NoteInfo, midiToNoteInfo, noteNameToMidi } from './note-naming';
import {
  PitchDetectionService,
  PitchReading,
  RECOMMENDED_MIN_CONFIDENCE,
} from './pitch-detection.service';
import { median } from './pitch-smoother';

/** Mid-range notes: small phone speakers play them well (no deep bass needed). */
export const SELF_TEST_NOTES = ['C4', 'E4', 'G4', 'C5'] as const;
export const SELF_TEST_NOTE_SECONDS = 1.6;
/** Pause between notes so the previous note's release has faded. */
export const SELF_TEST_GAP_MS = 700;
/** Ignore the start of each note: Tone.js schedules ~100 ms ahead, then the attack settles. */
export const SELF_TEST_ONSET_SKIP_MS = 250;
/** Frames with a lower confidence are ignored when judging. */
export const SELF_TEST_MIN_CONFIDENCE = RECOMMENDED_MIN_CONFIDENCE;
/** At least this many clear frames (~25 per second) are needed to count as "heard". */
export const SELF_TEST_MIN_FRAMES = 5;
/** The winning note needs at least this share of the clear frames, otherwise it is unclear. */
export const SELF_TEST_MIN_WINNER_SHARE = 0.5;
/**
 * Maximum |median deviation| for "correct". The app's piano samples measure −3…+10 cents (high
 * notes are stretch-tuned sharp; the self-test notes C4–C5 measure +1…+6), so a healthy device
 * stays far inside this, while e.g. a sample-rate mix-up (≥ +30 cents) fails.
 */
export const SELF_TEST_MAX_ABS_CENTS = 20;
/** Maximum interquartile range of the winning frames' cents (a steady piano note: a few cents). */
export const SELF_TEST_MAX_CENTS_SPREAD = 20;
/** Watchdogs, so the test can never hang in "running". */
export const SELF_TEST_LOAD_TIMEOUT_MS = 120_000;
export const SELF_TEST_NOTE_TIMEOUT_MS = (SELF_TEST_NOTE_SECONDS + 5) * 1000;

export type SelfTestOutcome = 'correct' | 'wrong' | 'not-heard';
export type SelfTestWrongReason =
  /** A different note (or octave) was heard. */
  | 'wrong-note'
  /** The right note, but too far off (more than ±20 cents). */
  | 'off-pitch'
  /** The right note on average, but the readings jumped around. */
  | 'unsteady'
  /** No note clearly dominated. */
  | 'unclear';

export interface SelfTestNoteResult {
  expected: NoteInfo;
  outcome: SelfTestOutcome;
  /** Set when outcome is 'wrong'. */
  reason: SelfTestWrongReason | null;
  /** Most frequently heard note (null if nothing was heard clearly). */
  heard: NoteInfo | null;
  /** Median deviation of the heard note in cents (null if nothing was heard clearly). */
  cents: number | null;
  /** Interquartile range of the heard note's cents. */
  spread: number | null;
  /** Number of clear frames the judgement is based on. */
  frames: number;
}

/** Majority vote over the clear frames collected while the note played. */
export function evaluateSelfTestNote(
  expectedMidi: number,
  readings: readonly (PitchReading | null)[],
): SelfTestNoteResult {
  const expected = midiToNoteInfo(expectedMidi);
  const clear = readings.filter(
    (r): r is PitchReading => !!r && r.confidence >= SELF_TEST_MIN_CONFIDENCE,
  );
  const result = (
    outcome: SelfTestOutcome,
    reason: SelfTestWrongReason | null,
    heard: PitchReading[] | null,
  ): SelfTestNoteResult => {
    const cents = heard
      ? heard.map((r) => r.cents).sort((a, b) => a - b)
      : null;
    return {
      expected,
      outcome,
      reason,
      heard: heard ? midiToNoteInfo(heard[0].midi) : null,
      cents: cents ? median(cents) : null,
      spread: cents
        ? cents[Math.floor((cents.length - 1) * 0.75)] -
          cents[Math.floor((cents.length - 1) * 0.25)]
        : null,
      frames: clear.length,
    };
  };

  if (clear.length < SELF_TEST_MIN_FRAMES) {
    return result('not-heard', null, null);
  }
  const votes = new Map<number, PitchReading[]>();
  for (const reading of clear) {
    votes.set(reading.midi, [...(votes.get(reading.midi) ?? []), reading]);
  }
  const ranked = [...votes.values()].sort((a, b) => b.length - a.length);
  const winner = ranked[0];
  if (
    (ranked.length > 1 && ranked[1].length === winner.length) ||
    winner.length < clear.length * SELF_TEST_MIN_WINNER_SHARE
  ) {
    return result('wrong', 'unclear', null);
  }
  const judged = result('correct', null, winner);
  if (winner[0].midi !== expectedMidi) {
    return { ...judged, outcome: 'wrong', reason: 'wrong-note' };
  }
  if (Math.abs(judged.cents!) > SELF_TEST_MAX_ABS_CENTS) {
    return { ...judged, outcome: 'wrong', reason: 'off-pitch' };
  }
  if (judged.spread! > SELF_TEST_MAX_CENTS_SPREAD) {
    return { ...judged, outcome: 'wrong', reason: 'unsteady' };
  }
  return judged;
}

export type SelfTestState =
  | 'idle'
  | 'running'
  | 'done'
  /** The microphone could not be started (see PitchDetectionService.error()). */
  | 'mic-error'
  /** The microphone stopped during the test (app left, mic unplugged, audio interrupted). */
  | 'mic-lost'
  /** The piano could not be loaded or played (network error, audio system stuck). */
  | 'error';

export type SelfTestPhase = 'starting' | 'loading' | 'playing';

class SelfTestAborted extends Error {}
class SelfTestMicLost extends Error {}
class SelfTestTimeout extends Error {}

/**
 * "Kendini test et": plays a few known notes on the app's piano while listening, and checks that
 * the tuner hears each one. Proves the whole speaker -> air -> microphone -> detector path on the
 * user's own device without needing any musical knowledge.
 */
@Injectable({
  providedIn: 'root',
})
export class TunerSelfTestService {
  private readonly _pitch = inject(PitchDetectionService);
  private readonly _player = inject(PlayerService);

  private readonly _state = signal<SelfTestState>('idle');
  private readonly _phase = signal<SelfTestPhase | null>(null);
  private readonly _results = signal<SelfTestNoteResult[]>([]);
  /** Index of the note being played, or -1. */
  private readonly _currentIndex = signal(-1);
  private _runId = 0;
  /** True if this test started the microphone (and must therefore stop it again). */
  private _ownsMic = false;

  readonly state = this._state.asReadonly();
  readonly phase = this._phase.asReadonly();
  readonly results = this._results.asReadonly();
  readonly currentIndex = this._currentIndex.asReadonly();
  readonly notes = SELF_TEST_NOTES.map((n) =>
    midiToNoteInfo(noteNameToMidi(n)!),
  );

  /** Must be called from a tap/click (starts the microphone and unlocks audio). */
  async run(): Promise<SelfTestNoteResult[] | null> {
    const runId = ++this._runId;
    const micStatus = this._pitch.status();
    // the user's own (possibly still starting) session is left running afterwards
    this._ownsMic = micStatus === 'idle' || micStatus === 'error';
    // both synchronously inside the user gesture
    const micStarted = this._pitch.start();
    const audioUnlocked = this._player.init();
    audioUnlocked.catch(() => undefined); // handled below; avoids an "unhandled rejection" log meanwhile

    this._state.set('running');
    this._phase.set('starting');
    this._results.set([]);
    this._currentIndex.set(-1);

    try {
      const started = await micStarted;
      this._throwIfAborted(runId);
      if (!started) {
        // an error (shown by the page) - or stop() was pressed meanwhile
        this._state.set(this._pitch.error() ? 'mic-error' : 'idle');
        return null;
      }

      this._phase.set('loading');
      await this._guard(
        runId,
        Promise.all([this._player.loadInstrument('piano'), audioUnlocked]),
        SELF_TEST_LOAD_TIMEOUT_MS,
      );

      this._phase.set('playing');
      const results: SelfTestNoteResult[] = [];
      for (let i = 0; i < this.notes.length; i++) {
        this._throwIfAborted(runId);
        const note = this.notes[i];
        this._currentIndex.set(i);
        const readings: PitchReading[] = [];
        const subscription = this._pitch.rawReading$.subscribe((r) => {
          if (r) readings.push(r);
        });
        const startedAt = performance.now();
        try {
          await this._guard(
            runId,
            this._player.playPart([
              {
                notes: note.scientificName as any,
                duration: SELF_TEST_NOTE_SECONDS,
                velocity: 0.9,
              },
            ]),
            SELF_TEST_NOTE_TIMEOUT_MS,
          );
        } finally {
          subscription.unsubscribe();
        }
        // only the steady part of the note: after the onset, until its scheduled end
        const windowStart = startedAt + SELF_TEST_ONSET_SKIP_MS;
        const windowEnd = startedAt + SELF_TEST_NOTE_SECONDS * 1000;
        results.push(
          evaluateSelfTestNote(
            note.midi,
            readings.filter(
              (r) => r.timestamp >= windowStart && r.timestamp <= windowEnd,
            ),
          ),
        );
        this._results.set([...results]);
        await this._guard(
          runId,
          delay(SELF_TEST_GAP_MS),
          SELF_TEST_GAP_MS + 5000,
        );
      }
      this._state.set('done');
      return results;
    } catch (e) {
      if (e instanceof SelfTestAborted) {
        return null; // cancel() already reset the state
      }
      this._player.stopAndClearQueue();
      if (e instanceof SelfTestMicLost) {
        this._state.set('mic-lost');
      } else {
        console.error('Self-test failed', e);
        this._state.set('error');
      }
      return null;
    } finally {
      if (runId === this._runId) {
        this._currentIndex.set(-1);
        this._phase.set(null);
        if (this._ownsMic && this._pitch.isListening()) {
          this._pitch.stop();
        }
      }
    }
  }

  /** Stops a running test (e.g. when leaving the page). */
  cancel(): void {
    if (this._state() !== 'running') {
      return;
    }
    this._runId++;
    this._player.stopAndClearQueue();
    if (this._ownsMic) {
      this._pitch.stop();
    }
    this._currentIndex.set(-1);
    this._phase.set(null);
    this._state.set('idle');
  }

  reset(): void {
    this.cancel();
    this._results.set([]);
    this._state.set('idle');
  }

  private _throwIfAborted(runId: number): void {
    if (runId !== this._runId) {
      throw new SelfTestAborted();
    }
  }

  /**
   * Awaits `promise`, but rejects as soon as the test is cancelled, the microphone stops, or
   * `timeoutMs` passes.
   */
  private _guard<T>(
    runId: number,
    promise: Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const startedAt = Date.now();
      const check = () => {
        if (runId !== this._runId) {
          return new SelfTestAborted();
        }
        if (!this._pitch.isListening()) {
          return new SelfTestMicLost();
        }
        if (Date.now() - startedAt > timeoutMs) {
          return new SelfTestTimeout(`Timed out after ${timeoutMs} ms`);
        }
        return null;
      };
      const intervalId = setInterval(() => {
        const error = check();
        if (error) {
          clearInterval(intervalId);
          reject(error);
        }
      }, 100);
      promise.then(
        (value) => {
          clearInterval(intervalId);
          const error = check();
          error && !(error instanceof SelfTestTimeout)
            ? reject(error)
            : resolve(value);
        },
        (error) => {
          clearInterval(intervalId);
          reject(error);
        },
      );
    });
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
