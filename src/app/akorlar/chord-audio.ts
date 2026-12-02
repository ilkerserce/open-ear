import { InjectionToken } from '@angular/core';
import * as Tone from 'tone';
import { Voicing, soundingMidi } from './chord-theory';

export type PlayMode = 'strum' | 'arpeggio';

/** Time between strings when strumming (a real strum takes ~30-40 ms per string). */
export const STRUM_GAP_SECONDS = 0.035;
/** Time between strings in "Tek tek çal". */
export const ARPEGGIO_GAP_SECONDS = 0.4;

export interface PluckEvent {
  /** 0 = 6th string … 5 = 1st string */
  readonly string: number;
  readonly midi: number;
  /** Seconds after the start of the strum. */
  readonly offset: number;
}

/**
 * The notes of a voicing at their real pitch (standard tuning, fret n = n semitones up), from the
 * low 6th string to the high 1st string; strings that are not played are skipped.
 */
export function pluckEvents(voicing: Voicing, mode: PlayMode): PluckEvent[] {
  const gap = mode === 'strum' ? STRUM_GAP_SECONDS : ARPEGGIO_GAP_SECONDS;
  const events: PluckEvent[] = [];
  soundingMidi(voicing.frets).forEach((midi, string) => {
    if (midi !== null) {
      events.push({ string, midi, offset: events.length * gap });
    }
  });
  return events;
}

/** How long a strum/arpeggio rings, seconds (for the "playing" state). */
export function playDurationSeconds(events: readonly PluckEvent[]): number {
  return events.length ? events[events.length - 1].offset + RING_SECONDS : 0;
}

const RING_SECONDS = 1.6;

/** A plucked-string instrument: one voice per guitar string. */
export interface GuitarSynth {
  /** Unlocks audio; must be called from the user's tap. */
  start(): Promise<void>;
  /** Current audio time, seconds. */
  now(): number;
  pluck(string: number, midi: number, time: number): void;
  /** Silences every string at once. */
  stop(): void;
  dispose(): void;
}

const midiToHz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** Six strings sound together: leave headroom so a full strum does not clip. */
export const PLUCK_VOLUME_DB = -12;

/** Karplus-Strong strings (Tone.PluckSynth), synthesized: no samples, nothing downloaded. */
export class TonePluckGuitar implements GuitarSynth {
  private _nodes: {
    output: Tone.Volume;
    filter: Tone.Filter;
    strings: Tone.PluckSynth[];
  } | null = null;

  start(): Promise<void> {
    return Tone.start();
  }

  now(): number {
    return Tone.now();
  }

  pluck(string: number, midi: number, time: number): void {
    this._getNodes().strings[string].triggerAttack(midiToHz(midi), time);
  }

  stop(): void {
    if (!this._nodes) {
      return;
    }
    const now = Tone.now();
    for (const s of this._nodes.strings) {
      try {
        s.triggerRelease(now);
      } catch {
        // nothing sounding
      }
    }
  }

  dispose(): void {
    if (!this._nodes) {
      return;
    }
    const { output, filter, strings } = this._nodes;
    this._nodes = null;
    for (const s of strings) {
      s.dispose();
    }
    filter.dispose();
    output.dispose();
  }

  /** Built on the first pluck, i.e. after Tone.start() (no "context suspended" warnings). */
  private _getNodes() {
    if (!this._nodes) {
      const output = new Tone.Volume(PLUCK_VOLUME_DB).toDestination();
      const filter = new Tone.Filter(3200, 'lowpass').connect(output);
      const strings = Array.from({ length: 6 }, () =>
        new Tone.PluckSynth({
          attackNoise: 1.2,
          dampening: 3800,
          resonance: 0.96,
          release: 0.6,
        }).connect(filter),
      );
      this._nodes = { output, filter, strings };
    }
    return this._nodes;
  }
}

export const GUITAR_SYNTH_FACTORY = new InjectionToken<() => GuitarSynth>(
  'GUITAR_SYNTH_FACTORY',
  {
    providedIn: 'root',
    factory: () => () => new TonePluckGuitar(),
  },
);

/** Small lead time so the first string is not cut off when audio just woke up. */
const START_DELAY_SECONDS = 0.05;

/**
 * Plays chords on a lazily created GuitarSynth. Only starts from a user tap; `release()` stops
 * and disposes everything (on leaving the page).
 */
export class ChordPlayer {
  private _synth: GuitarSynth | null = null;
  private _token = 0;

  constructor(private readonly _factory: () => GuitarSynth) {}

  /** Starts a strum/arpeggio. Resolves with its duration (seconds), or null if superseded. */
  async play(voicing: Voicing, mode: PlayMode): Promise<number | null> {
    const token = ++this._token;
    this._synth ??= this._factory();
    const synth = this._synth;
    // stop whatever still rings before the new strum
    synth.stop();
    await synth.start();
    if (token !== this._token || synth !== this._synth) {
      return null; // released or replaced while audio was starting
    }
    const events = pluckEvents(voicing, mode);
    const start = synth.now() + START_DELAY_SECONDS;
    for (const e of events) {
      synth.pluck(e.string, e.midi, start + e.offset);
    }
    return playDurationSeconds(events);
  }

  stop(): void {
    this._token++;
    this._synth?.stop();
  }

  /** Stops and frees the synth; a later play() creates a new one. */
  release(): void {
    this._token++;
    if (this._synth) {
      const synth = this._synth;
      this._synth = null;
      try {
        synth.stop();
      } finally {
        synth.dispose();
      }
    }
  }
}
