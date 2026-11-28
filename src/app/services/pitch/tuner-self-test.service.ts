import { Injectable, inject, signal } from '@angular/core';
import { PlayerService } from '../player.service';
import { NoteInfo, midiToNoteInfo, noteNameToMidi } from './note-naming';
import { PitchDetectionService, PitchReading } from './pitch-detection.service';
import { median } from './pitch-smoother';

/** Mid-range notes: small phone speakers play them well (no deep bass needed). */
export const SELF_TEST_NOTES = ['C4', 'E4', 'G4', 'C5'] as const;
export const SELF_TEST_NOTE_SECONDS = 1.6;
/** Pause between notes so the previous note's release has faded. */
export const SELF_TEST_GAP_MS = 700;
/** Frames with a lower confidence are ignored when judging. */
export const SELF_TEST_MIN_CONFIDENCE = 0.8;
/** At least this many clear frames (~25 per second) are needed to count as "heard". */
export const SELF_TEST_MIN_FRAMES = 5;

export type SelfTestOutcome = 'correct' | 'wrong' | 'not-heard';

export interface SelfTestNoteResult {
  expected: NoteInfo;
  outcome: SelfTestOutcome;
  /** Most frequently heard note (null if nothing was heard clearly). */
  heard: NoteInfo | null;
  /** Median deviation of the heard note in cents (null if nothing was heard). */
  cents: number | null;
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
  if (clear.length < SELF_TEST_MIN_FRAMES) {
    return {
      expected,
      outcome: 'not-heard',
      heard: null,
      cents: null,
      frames: clear.length,
    };
  }
  const votes = new Map<number, PitchReading[]>();
  for (const reading of clear) {
    votes.set(reading.midi, [...(votes.get(reading.midi) ?? []), reading]);
  }
  const [winnerMidi, winnerReadings] = [...votes.entries()].sort(
    (a, b) => b[1].length - a[1].length,
  )[0];
  return {
    expected,
    outcome: winnerMidi === expectedMidi ? 'correct' : 'wrong',
    heard: midiToNoteInfo(winnerMidi),
    cents: median(winnerReadings.map((r) => r.cents)),
    frames: clear.length,
  };
}

export type SelfTestState = 'idle' | 'running' | 'done' | 'mic-error';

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
  private readonly _results = signal<SelfTestNoteResult[]>([]);
  /** Index of the note being played, or -1. */
  private readonly _currentIndex = signal(-1);
  private _runId = 0;
  private _stopMicWhenDone = false;

  readonly state = this._state.asReadonly();
  readonly results = this._results.asReadonly();
  readonly currentIndex = this._currentIndex.asReadonly();
  readonly notes = SELF_TEST_NOTES.map((n) =>
    midiToNoteInfo(noteNameToMidi(n)!),
  );

  /** Must be called from a tap/click (starts the microphone and unlocks audio). */
  async run(): Promise<SelfTestNoteResult[] | null> {
    const runId = ++this._runId;
    this._stopMicWhenDone = !this._pitch.isListening();
    // both synchronously inside the user gesture
    const micStarted = this._pitch.start();
    this._player.init();

    this._state.set('running');
    this._results.set([]);
    this._currentIndex.set(-1);

    if (!(await micStarted)) {
      if (runId === this._runId) {
        this._state.set('mic-error');
      }
      return null;
    }

    const results: SelfTestNoteResult[] = [];
    try {
      for (let i = 0; i < this.notes.length; i++) {
        if (runId !== this._runId) return null;
        const note = this.notes[i];
        this._currentIndex.set(i);
        const readings: (PitchReading | null)[] = [];
        const subscription = this._pitch.rawReading$.subscribe((r) =>
          readings.push(r),
        );
        try {
          await this._player.playPart([
            {
              notes: note.scientificName as any,
              duration: SELF_TEST_NOTE_SECONDS,
              velocity: 0.9,
            },
          ]);
        } finally {
          subscription.unsubscribe();
        }
        if (runId !== this._runId) return null;
        results.push(evaluateSelfTestNote(note.midi, readings));
        this._results.set([...results]);
        await new Promise((resolve) => setTimeout(resolve, SELF_TEST_GAP_MS));
      }
    } finally {
      if (runId === this._runId) {
        this._currentIndex.set(-1);
        if (this._stopMicWhenDone) {
          this._pitch.stop();
        }
      }
    }
    if (runId !== this._runId) return null;
    this._state.set('done');
    return results;
  }

  /** Stops a running test (e.g. when leaving the page). */
  cancel(): void {
    if (this._state() === 'running') {
      this._runId++;
      this._player.stopAndClearQueue();
      if (this._stopMicWhenDone) {
        this._pitch.stop();
      }
      this._currentIndex.set(-1);
      this._state.set('idle');
    }
  }

  reset(): void {
    this.cancel();
    this._results.set([]);
    this._state.set('idle');
  }
}
