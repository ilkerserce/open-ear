/**
 * Pure pitch detection (no DOM, no Web Audio).
 *
 * Algorithm: YIN (de Cheveigné & Kawahara, 2002) with
 * - DC removal and an RMS silence gate,
 * - the cumulative-mean-normalized difference function (CMND),
 * - "first dip below an absolute threshold" selection (avoids picking a multiple of the period,
 *   i.e. reporting an octave too low),
 * - an extra check against the opposite octave error (a tone with strong even harmonics can make
 *   half the period look periodic, i.e. reporting an octave too high),
 * - parabolic interpolation on the raw difference function for sub-sample accuracy.
 */

export interface PitchDetectorOptions {
  /** Lowest detectable frequency in Hz. */
  minFrequency: number;
  /** Highest detectable frequency in Hz. */
  maxFrequency: number;
  /** YIN absolute threshold on the CMND. Lower = stricter. */
  threshold: number;
  /** If the best CMND dip is above this, the sound is treated as noise and null is returned. */
  maxAperiodicity: number;
  /** Buffers whose RMS (after DC removal) is below this are treated as silence. */
  minRms: number;
}

export const DEFAULT_PITCH_DETECTOR_OPTIONS: Readonly<PitchDetectorOptions> = {
  minFrequency: 60,
  maxFrequency: 1500,
  threshold: 0.15,
  maxAperiodicity: 0.4,
  minRms: 0.003,
};

export interface PitchDetectionResult {
  /** Detected fundamental frequency in Hz. */
  frequency: number;
  /** 0..1. 1 means perfectly periodic; values below ~0.6 are unreliable. */
  clarity: number;
  /** RMS level of the analysed buffer (after DC removal), 0..1 for normalized audio. */
  rms: number;
}

/** Minimum energy ratio between the start and the end of the buffer (0.2 ≈ a 7 dB level change). */
const MAX_LEVEL_CHANGE_RATIO = 0.2;

export class YinPitchDetector {
  readonly options: Readonly<PitchDetectorOptions>;
  private _x = new Float64Array(0);
  private _diff = new Float64Array(0);
  private _cmnd = new Float64Array(0);

  constructor(options: Partial<PitchDetectorOptions> = {}) {
    this.options = { ...DEFAULT_PITCH_DETECTOR_OPTIONS, ...options };
  }

  /**
   * Smallest buffer length that can detect `minFrequency` at the given sample rate.
   * (The analysis window must hold at least two periods of the lowest note.)
   */
  minBufferLength(sampleRate: number): number {
    return 2 * (Math.ceil(sampleRate / this.options.minFrequency) + 2);
  }

  detect(
    input: ArrayLike<number>,
    sampleRate: number,
  ): PitchDetectionResult | null {
    const n = input.length;
    const { minFrequency, maxFrequency, threshold, maxAperiodicity, minRms } =
      this.options;
    if (!(sampleRate > 0) || n < 8) {
      return null;
    }

    const tauMin = Math.max(2, Math.floor(sampleRate / maxFrequency));
    const tauMax = Math.min(
      Math.ceil(sampleRate / minFrequency) + 2,
      Math.floor(n / 2),
    );
    if (tauMax <= tauMin + 2) {
      return null;
    }
    const w = n - tauMax; // integration window, always >= n / 2

    this._ensureCapacity(n, tauMax + 1);
    const x = this._x;
    const d = this._diff;
    const cmnd = this._cmnd;

    // DC removal + silence gate
    let mean = 0;
    for (let i = 0; i < n; i++) {
      mean += input[i];
    }
    mean /= n;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const v = input[i] - mean;
      x[i] = v;
      energy += v * v;
    }
    const rms = Math.sqrt(energy / n);
    if (!(rms >= minRms)) {
      // also catches NaN
      return null;
    }

    // Difference function: d(τ) = Σ_{j<w} (x_j − x_{j+τ})² = e0 + eτ − 2·r(τ)
    let e0 = 0;
    for (let j = 0; j < w; j++) {
      e0 += x[j] * x[j];
    }
    // Transient gate: if the level changes a lot within the buffer (a note starting or ending,
    // or the all-zero buffer before the first microphone data), the reference window and the
    // lagged windows hold different signals and the difference function is meaningless - with a
    // silent first half it is ~0 at every lag, which would look "perfectly periodic".
    let eEnd = 0;
    for (let j = n - w; j < n; j++) {
      eEnd += x[j] * x[j];
    }
    if (Math.min(e0, eEnd) < MAX_LEVEL_CHANGE_RATIO * Math.max(e0, eEnd)) {
      return null;
    }
    let eTau = e0;
    d[0] = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      const leaving = x[tau - 1];
      const entering = x[tau + w - 1];
      eTau += entering * entering - leaving * leaving;
      let r = 0;
      for (let j = 0; j < w; j++) {
        r += x[j] * x[j + tau];
      }
      const value = e0 + eTau - 2 * r;
      d[tau] = value > 0 ? value : 0;
    }

    // Cumulative mean normalized difference
    cmnd[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      runningSum += d[tau];
      cmnd[tau] = runningSum > 0 ? (d[tau] * tau) / runningSum : 1;
    }

    const isLocalMin = (tau: number) =>
      cmnd[tau] <= cmnd[tau - 1] && cmnd[tau] < cmnd[tau + 1];
    /**
     * Depth of the dip around a local minimum, interpolated between the integer lags (vertex of
     * the parabola through τ−1, τ, τ+1). At short periods (high notes) the true period falls between
     * two integer lags and the integer value can be much shallower than the real dip, while a
     * multiple of the period may happen to land on an integer - comparing integer values then
     * prefers the wrong octave.
     */
    const depth = (tau: number) => {
      const a = cmnd[tau - 1];
      const b = cmnd[tau];
      const c = cmnd[tau + 1];
      const curvature = a - 2 * b + c;
      if (!(curvature > 0)) {
        return b;
      }
      const vertex = b - ((a - c) * (a - c)) / (8 * curvature);
      return vertex < 0 ? 0 : vertex;
    };

    // 1. First region below the absolute threshold; take its deepest local minimum.
    let best = -1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      const narrowDip = isLocalMin(tau) && depth(tau) < threshold;
      if (cmnd[tau] >= threshold && !narrowDip) {
        continue;
      }
      let regionBest = -1;
      do {
        if (
          isLocalMin(tau) &&
          (regionBest < 0 || depth(tau) < depth(regionBest))
        ) {
          regionBest = tau;
        }
        tau++;
      } while (tau < tauMax && cmnd[tau] < threshold);
      // A region without an interior minimum is the tail of a dip below tauMin (too high to detect)
      if (regionBest >= 0) {
        best = regionBest;
        break;
      }
    }

    // 2. Nothing clearly periodic: take the earliest local minimum that is about as deep as the deepest
    if (best < 0) {
      let globalMin = Infinity;
      for (let tau = tauMin; tau < tauMax; tau++) {
        if (isLocalMin(tau) && depth(tau) < globalMin) {
          globalMin = depth(tau);
        }
      }
      if (!(globalMin <= maxAperiodicity)) {
        return null;
      }
      const tolerance = globalMin * 1.15 + 0.02;
      for (let tau = tauMin; tau < tauMax; tau++) {
        if (isLocalMin(tau) && depth(tau) <= tolerance) {
          best = tau;
          break;
        }
      }
    }
    if (best < 0) {
      return null;
    }

    // 3. Guard against "octave too high": if twice the period is much more periodic, the true period
    // is the longer one (happens when even harmonics dominate and odd ones are weak).
    while (depth(best) > 0.02 && 2 * best + 2 < tauMax) {
      let doubled = -1;
      for (let tau = 2 * best - 2; tau <= 2 * best + 2; tau++) {
        if (isLocalMin(tau) && (doubled < 0 || depth(tau) < depth(doubled))) {
          doubled = tau;
        }
      }
      if (doubled >= 0 && depth(doubled) < depth(best) * 0.2) {
        best = doubled;
      } else {
        break;
      }
    }

    const bestDepth = depth(best);
    if (bestDepth > maxAperiodicity) {
      return null;
    }

    // A tone above maxFrequency shows up as a dip at a multiple of its (too short) period.
    // If an integer fraction of the chosen lag below tauMin is just as periodic, the real pitch is
    // out of range: report nothing rather than a wrong octave. (A merely "fairly periodic" short lag
    // is normal for tones with a strong 2nd harmonic and must not be rejected.)
    const asPeriodic = Math.max(bestDepth * 2, bestDepth + 0.05);
    for (let divisor = 2; best / divisor >= 2; divisor++) {
      const candidate = Math.round(best / divisor);
      if (candidate - 1 >= tauMin) {
        continue;
      }
      const last = Math.min(candidate + 1, tauMin - 1);
      for (let tau = Math.max(2, candidate - 1); tau <= last; tau++) {
        if (isLocalMin(tau) && depth(tau) < asPeriodic) {
          return null;
        }
      }
    }

    // 4. Sub-sample refinement: least-squares parabola through the raw difference function around
    // the minimum (its true minimum is exactly at the period). For long periods the dip is wide,
    // so for noisy input a wider fit averages the noise out; clean input uses the classic 3-point fit.
    let k = bestDepth < 0.05 ? 1 : Math.max(1, Math.floor(best / 20));
    k = Math.min(k, best - 1, tauMax - best);
    let sumY = 0;
    let sumTY = 0;
    let sumT2Y = 0;
    let s2 = 0;
    let s4 = 0;
    for (let t = -k; t <= k; t++) {
      const y = d[best + t];
      sumY += y;
      sumTY += t * y;
      sumT2Y += t * t * y;
      s2 += t * t;
      s4 += t * t * t * t;
    }
    const s0 = 2 * k + 1;
    const b1 = sumTY / s2;
    const b2 = (s0 * sumT2Y - s2 * sumY) / (s0 * s4 - s2 * s2);
    let shift = b2 > 0 ? -b1 / (2 * b2) : 0;
    if (shift > k) shift = k;
    if (shift < -k) shift = -k;
    const period = best + shift;
    const frequency = sampleRate / period;
    if (
      !(frequency >= minFrequency * 0.97 && frequency <= maxFrequency * 1.03)
    ) {
      return null;
    }

    const clarity = Math.min(1, Math.max(0, 1 - bestDepth));
    return { frequency, clarity, rms };
  }

  private _ensureCapacity(n: number, lags: number): void {
    if (this._x.length < n) {
      this._x = new Float64Array(n);
    }
    if (this._diff.length < lags + 1) {
      this._diff = new Float64Array(lags + 1);
      this._cmnd = new Float64Array(lags + 1);
    }
  }
}

/** Convenience one-shot API. For repeated analysis prefer a long-lived {@link YinPitchDetector}. */
export function detectPitch(
  samples: ArrayLike<number>,
  sampleRate: number,
  options?: Partial<PitchDetectorOptions>,
): PitchDetectionResult | null {
  return new YinPitchDetector(options).detect(samples, sampleRate);
}
