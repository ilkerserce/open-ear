import { InjectionToken } from '@angular/core';
import * as Tone from 'tone';
import { midiToFrequency } from '../services/pitch/note-naming';

/**
 * A soft, steady tone at the target pitch while the user sings. ONLY used when the user said
 * headphones are plugged in ("Kulaklık takılı"): through a loudspeaker the microphone would hear
 * it and take it for the user's voice. It is synthesized (no files) and quiet.
 */
export interface GuideTone {
  /** Sounds `midi` (glides there if already sounding); null = silence. */
  set(midi: number | null): void;
  dispose(): void;
}

export const GUIDE_TONE_VOLUME_DB = -24;

class ToneGuideTone implements GuideTone {
  private readonly _synth = new Tone.Synth({
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.08, decay: 0, sustain: 1, release: 0.15 },
    volume: GUIDE_TONE_VOLUME_DB,
  }).toDestination();
  private _current: number | null = null;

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

export const GUIDE_TONE_FACTORY = new InjectionToken<() => GuideTone>(
  'GUIDE_TONE_FACTORY',
  {
    providedIn: 'root',
    factory: () => () => new ToneGuideTone(),
  },
);
