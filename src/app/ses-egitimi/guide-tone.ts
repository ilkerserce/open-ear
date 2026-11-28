import { InjectionToken } from '@angular/core';
import * as Tone from 'tone';
import { midiToFrequency } from '../services/pitch/note-naming';
import { SingReading, isClearFrame } from '../services/pitch/sing-judge';
import { UNREPORTED_OUTPUT_LATENCY_SECONDS } from '../services/player.service';
import { deviationCents } from './pitch-graph.logic';

/**
 * A soft, steady tone at the target pitch while the user sings. ONLY used when the user said
 * headphones are plugged in ("Kulaklık takılı"): through a loudspeaker the microphone would hear
 * it and take it for the user's voice. It is synthesized (no files) and quiet.
 *
 * The playback guard cannot tell it from the voice (it sounds WHILE the user sings), so:
 * - the switch is not stored: it is off on every visit;
 * - switching it on runs GuideLeakTest: the tone plays briefly while the microphone listens, and if
 *   the microphone hears it, the switch goes off again with an explanation;
 * - runs with the guide tone are practice only: they are not recorded in the progress statistics.
 */
export interface GuideTone {
  /** Sounds `midi` (glides there if already sounding); null = silence. */
  set(midi: number | null): void;
  dispose(): void;
  /** Time from `set` until the tone reaches the speakers (output latency), ms. */
  readonly outputLatencyMs?: number;
}

/** Output latency of an audio context (as PlayerService assumes it when it is not reported). */
export function outputLatencyMs(
  context: Pick<Partial<AudioContext>, 'outputLatency' | 'baseLatency'>,
): number {
  const seconds =
    typeof context.outputLatency === 'number'
      ? context.outputLatency || context.baseLatency || 0
      : (context.baseLatency || 0) + UNREPORTED_OUTPUT_LATENCY_SECONDS;
  return seconds * 1000;
}

export const GUIDE_TONE_VOLUME_DB = -24;

class ToneGuideTone implements GuideTone {
  private readonly _synth = new Tone.Synth({
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.08, decay: 0, sustain: 1, release: 0.15 },
    volume: GUIDE_TONE_VOLUME_DB,
  }).toDestination();
  private _current: number | null = null;
  readonly outputLatencyMs = outputLatencyMs(
    Tone.getContext().rawContext as unknown as AudioContext,
  );

  set(midi: number | null): void {
    if (midi === this._current) {
      return;
    }
    const previous = this._current;
    this._current = midi;
    if (midi === null) {
      this._synth.triggerRelease();
    } else if (previous === null) {
      this._synth.triggerAttack(midiToFrequency(midi));
    } else {
      this._synth.frequency.rampTo(midiToFrequency(midi), 0.05);
    }
  }

  dispose(): void {
    try {
      this._synth.triggerRelease();
    } catch {
      // already released
    }
    this._synth.dispose();
  }
}

/** How long the leak test listens (the tone needs ~0.1 s to reach full volume). */
export const GUIDE_LEAK_TEST_MS = 600;
/** This many clear frames at the tone's pitch class mean the microphone hears the tone. */
export const GUIDE_LEAK_MIN_FRAMES = 3;
/** "At the tone's pitch": within this of its pitch class (the detector may hear another octave). */
const GUIDE_LEAK_CENTS = 60;

export type GuideLeakResult = 'leak' | 'clean';

/** Decides from the microphone's frames whether a sounding guide tone leaks into the microphone. */
export class GuideLeakTest {
  private _startedAt: number | null = null;
  private _hits = 0;
  private _result: GuideLeakResult | null = null;

  /** `latencyMs`: the tone's output latency; the test listens that much longer. */
  constructor(
    readonly midi: number,
    readonly latencyMs = 0,
  ) {}

  get result(): GuideLeakResult | null {
    return this._result;
  }

  /** Feeds one frame (taken while the tone sounds); returns the result once known. */
  push(reading: SingReading | null, time: number): GuideLeakResult | null {
    if (this._result) {
      return this._result;
    }
    this._startedAt ??= time;
    if (
      isClearFrame(reading) &&
      Math.abs(deviationCents(reading!.exactMidi, this.midi, true)) <=
        GUIDE_LEAK_CENTS
    ) {
      this._hits++;
    }
    if (this._hits >= GUIDE_LEAK_MIN_FRAMES) {
      this._result = 'leak';
    } else if (time - this._startedAt >= GUIDE_LEAK_TEST_MS + this.latencyMs) {
      this._result = 'clean';
    }
    return this._result;
  }
}

export const GUIDE_LEAK_TEXT =
  'Kılavuz sesi mikrofon duyuyor: ses hoparlörden geliyor olmalı. Kulaklık takıp yeniden aç; o zamana kadar kılavuz ses kapalı kalır.';

export const GUIDE_TONE_FACTORY = new InjectionToken<() => GuideTone>(
  'GUIDE_TONE_FACTORY',
  {
    providedIn: 'root',
    factory: () => () => new ToneGuideTone(),
  },
);
