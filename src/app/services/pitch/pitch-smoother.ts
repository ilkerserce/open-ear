import { frequencyToMidi, midiToFrequency } from './note-naming';
import { PitchDetectionResult } from './pitch-detector';

export interface PitchSmootherOptions {
  /** Number of recent readings the median is taken over. */
  windowSize: number;
  /** How many consecutive "no pitch" frames are bridged (as held readings) before reporting silence. */
  holdFrames: number;
  /** A reading is only reported once this many recent frames agree (within 50 cents) with it. */
  minAgreeingFrames: number;
}

export const DEFAULT_PITCH_SMOOTHER_OPTIONS: Readonly<PitchSmootherOptions> = {
  windowSize: 5,
  holdFrames: 3,
  minAgreeingFrames: 2,
};

export interface SmoothedPitch extends PitchDetectionResult {
  /** Capture time of the newest frame that contributed to this value. */
  timestamp: number;
  /**
   * True when this frame had no clear pitch and the previous value is being held over a short
   * dropout. A held value keeps the timestamp of the frame it came from.
   */
  held: boolean;
}

/**
 * Light smoothing for a live display: median (in the log-frequency domain) of the last few
 * readings.
 * - single-frame glitches (e.g. an octave jump) are removed,
 * - a single noise blip after silence is not shown (needs `minAgreeingFrames` agreeing frames),
 * - a new note takes over after ceil(windowSize / 2) frames,
 * - short dropouts are bridged and marked as `held`.
 */
export class PitchSmoother {
  readonly options: Readonly<PitchSmootherOptions>;
  private _midis: number[] = [];
  private _clarities: number[] = [];
  private _missed = 0;
  private _unconfirmed = 0;
  private _last: SmoothedPitch | null = null;

  constructor(options: Partial<PitchSmootherOptions> = {}) {
    this.options = { ...DEFAULT_PITCH_SMOOTHER_OPTIONS, ...options };
  }

  push(
    result: PitchDetectionResult | null,
    timestamp: number = 0,
  ): SmoothedPitch | null {
    if (!result) {
      this._missed++;
      if (this._missed > this.options.holdFrames) {
        this.reset();
      }
      return this._last ? { ...this._last, held: true } : null;
    }
    this._missed = 0;
    this._midis.push(frequencyToMidi(result.frequency));
    this._clarities.push(result.clarity);
    if (this._midis.length > this.options.windowSize) {
      this._midis.shift();
      this._clarities.shift();
    }
    const midi = median(this._midis);
    const agreeing = this._midis.filter((m) => Math.abs(m - midi) <= 0.5);
    if (agreeing.length < this.options.minAgreeingFrames) {
      // not confirmed yet: briefly keep showing the previous confirmed value (if any) as held
      this._unconfirmed++;
      if (this._unconfirmed > this.options.holdFrames) {
        this._last = null;
      }
      return this._last ? { ...this._last, held: true } : null;
    }
    this._unconfirmed = 0;
    this._last = {
      frequency: midiToFrequency(midi),
      clarity: median(this._clarities),
      rms: result.rms,
      timestamp,
      held: false,
    };
    return this._last;
  }

  reset(): void {
    this._midis = [];
    this._clarities = [];
    this._missed = 0;
    this._unconfirmed = 0;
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
