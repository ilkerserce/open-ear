/** Deterministic synthetic test signals for pitch detection specs. */

/** Small seeded PRNG (mulberry32) so noise tests are reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sum of harmonics: amplitudes[0] is the fundamental, amplitudes[1] the 2nd harmonic, ... */
export function harmonicTone(
  frequency: number,
  sampleRate: number,
  length: number,
  amplitudes: readonly number[],
  phaseSeed: number = 1,
): Float32Array {
  const random = seededRandom(phaseSeed);
  const phases = amplitudes.map(() => random() * 2 * Math.PI);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let v = 0;
    for (let k = 0; k < amplitudes.length; k++) {
      const harmonicFrequency = frequency * (k + 1);
      if (amplitudes[k] === 0 || harmonicFrequency >= sampleRate / 2) {
        continue;
      }
      v +=
        amplitudes[k] *
        Math.sin(
          (2 * Math.PI * harmonicFrequency * i) / sampleRate + phases[k],
        );
    }
    out[i] = v;
  }
  return out;
}

export function sine(
  frequency: number,
  sampleRate: number,
  length: number,
  amplitude: number = 0.5,
  phase: number = 0,
): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] =
      amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate + phase);
  }
  return out;
}

/** Approximately Gaussian white noise (sum of uniforms), unit variance before scaling. */
export function whiteNoise(
  length: number,
  amplitudeRms: number,
  seed: number,
): Float32Array {
  const random = seededRandom(seed);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    // Irwin–Hall with 4 samples: mean 2, variance 1/3
    const s = random() + random() + random() + random() - 2;
    out[i] = s * Math.sqrt(3) * amplitudeRms;
  }
  return out;
}

/** Low-pass filtered ("rumble"-like) noise. */
export function lowPassNoise(
  length: number,
  amplitudeRms: number,
  seed: number,
  smoothing: number = 0.95,
): Float32Array {
  const white = whiteNoise(length, 1, seed);
  const out = new Float32Array(length);
  let y = 0;
  let energy = 0;
  for (let i = 0; i < length; i++) {
    y = smoothing * y + (1 - smoothing) * white[i];
    out[i] = y;
    energy += y * y;
  }
  const scale = amplitudeRms / Math.sqrt(energy / length);
  for (let i = 0; i < length; i++) {
    out[i] *= scale;
  }
  return out;
}

export function rms(signal: ArrayLike<number>): number {
  let e = 0;
  for (let i = 0; i < signal.length; i++) {
    e += signal[i] * signal[i];
  }
  return Math.sqrt(e / signal.length);
}

/** Adds white noise at the given signal-to-noise ratio (in dB). */
export function withNoise(
  signal: Float32Array,
  snrDb: number,
  seed: number,
): Float32Array {
  const noise = whiteNoise(
    signal.length,
    rms(signal) / Math.pow(10, snrDb / 20),
    seed,
  );
  return signal.map((v, i) => v + noise[i]);
}

export function centsBetween(measured: number, expected: number): number {
  return 1200 * Math.log2(measured / expected);
}
