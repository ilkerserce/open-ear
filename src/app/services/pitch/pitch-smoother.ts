import { frequencyToMidi, midiToFrequency } from './note-naming';
import { PitchDetectionResult } from './pitch-detector';

export interface PitchSmootherOptions {
  /** Number of recent readings the median is taken over. */
  windowSize: number;
  /** How many consecutive "no pitch" frames are bridged before reporting silence. */
  holdFrames: number;
}

export const DEFAULT_PITCH_SMOOTHER_OPTIONS: Readonly<PitchSmootherOptions> = {
  windowSize: 5,
  holdFrames: 3,
};

/**
 * Light smoothing for a live display: median (in the log-frequency domain) of the last few
 * readings. Single-frame glitches (e.g. an octave jump) are removed, a new note takes over after
 * ceil(windowSize / 2) frames, and short dropouts are bridged.
 */
export class PitchSmoother {
  readonly options: Readonly<PitchSmootherOptions>;
  private _midis: number[] = [];
  private _clarities: number[] = [];
  private _missed = 0;
  private _last: PitchDetectionResult | null = null;

  constructor(options: Partial<PitchSmootherOptions> = {}) {
    this.options = { ...DEFAULT_PITCH_SMOOTHER_OPTIONS, ...options };
  }

  push(result: PitchDetectionResult | null): PitchDetectionResult | null {
    if (!result) {
      this._missed++;
      if (this._missed > this.options.holdFrames) {
        this.reset();
      }
      return this._last;
    }
    this._missed = 0;
    this._midis.push(frequencyToMidi(result.frequency));
    this._clarities.push(result.clarity);
    if (this._midis.length > this.options.windowSize) {
      this._midis.shift();
      this._clarities.shift();
    }
    this._last = {
      frequency: midiToFrequency(median(this._midis)),
      clarity: median(this._clarities),
      rms: result.rms,
    };
    return this._last;
  }

  reset(): void {
    this._midis = [];
    this._clarities = [];
    this._missed = 0;
    this._last = null;
  }
}

/**
 * Median that always returns one of the input values (the lower middle one for even counts), so two
 * different notes are never averaged into a third note that was not actually heard.
 */
export function median(values: readonly number[]): number {
  if (!values.length) {
    return NaN;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[(sorted.length - 1) >> 1];
}
