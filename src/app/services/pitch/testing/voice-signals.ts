/**
 * Deterministic voice-like and room-like test audio for the "Söyle" judge specs, and a frame
 * analysis that does what PitchDetectionService does (2048-sample window every 40 ms).
 */
import { frequencyToNoteInfo, midiToFrequency } from '../note-naming';
import { YinPitchDetector } from '../pitch-detector';
import { SingFrame } from '../sing-judge';
import { rms, seededRandom, whiteNoise } from './test-signals';

export interface VoiceOptions {
  /** Pitch (fractional MIDI), constant or as a function of the time in seconds. */
  midi: number | ((seconds: number) => number);
  seconds: number;
  sampleRate: number;
  /** Peak vibrato depth in cents (default 30). */
  vibratoCents?: number;
  /** Vibrato rate in Hz (default 5.5). */
  vibratoHz?: number;
  /** Peak amplitude of the voiced part (default 0.15). */
  amplitude?: number;
  /** Breath noise relative to the voiced part, in dB SNR (default 20). */
  breathSnrDb?: number;
  seed?: number;
}

/**
 * A sung "aaa": harmonics with a vowel-like spectral envelope, vibrato, slight random pitch
 * jitter and amplitude shimmer, soft attack and release, and breath noise.
 */
export function synthVoice(options: VoiceOptions): Float32Array {
  const {
    seconds,
    sampleRate,
    vibratoCents = 30,
    vibratoHz = 5.5,
    amplitude = 0.15,
    breathSnrDb = 20,
    seed = 7,
  } = options;
  const midiAt =
    typeof options.midi === 'number'
      ? () => options.midi as number
      : options.midi;
  const n = Math.round(seconds * sampleRate);
  const random = seededRandom(seed);
  // "a"-like: strong 2nd–4th harmonics, falling off above
  const harmonics = [0.8, 1, 0.75, 0.55, 0.35, 0.25, 0.18, 0.12, 0.08, 0.05];
  const phases = harmonics.map(() => random() * 2 * Math.PI);
  const vibratoPhase = random() * 2 * Math.PI;
  const out = new Float32Array(n);
  const attack = 0.06 * sampleRate;
  const release = 0.06 * sampleRate;
  let jitter = 0;
  let shimmer = 0;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    // slowly varying randomness (standard deviation ≈ 3 cents of jitter, ≈ 5% of shimmer)
    jitter = 0.9995 * jitter + (random() - 0.5) * 0.33;
    shimmer = 0.9995 * shimmer + (random() - 0.5) * 0.0055;
    const cents =
      vibratoCents * Math.sin(2 * Math.PI * vibratoHz * t + vibratoPhase) +
      jitter;
    const f0 = midiToFrequency(midiAt(t) + cents / 100);
    phase += (2 * Math.PI * f0) / sampleRate;
    let v = 0;
    for (let k = 0; k < harmonics.length; k++) {
      if (f0 * (k + 1) < sampleRate / 2) {
        v += harmonics[k] * Math.sin((k + 1) * phase + phases[k]);
      }
    }
    const envelope = Math.min(1, i / attack, (n - i) / release) * (1 + shimmer);
    out[i] = (v / 3) * amplitude * envelope;
  }
  // breath: noise that follows the voice's loudness
  const voiceRms = rms(out);
  const breath = whiteNoise(
    n,
    voiceRms / Math.pow(10, breathSnrDb / 20),
    seed + 1,
  );
  for (let i = 0; i < n; i++) {
    const envelope = Math.min(1, i / attack, (n - i) / release);
    out[i] += breath[i] * envelope;
  }
  return out;
}

/** Adds `part` into `target` starting at `atSeconds`. */
export function mixInto(
  target: Float32Array,
  part: ArrayLike<number>,
  atSeconds: number,
  sampleRate: number,
  gain = 1,
): void {
  const offset = Math.round(atSeconds * sampleRate);
  for (let i = 0; i < part.length && offset + i < target.length; i++) {
    target[offset + i] += gain * part[i];
  }
}

/**
 * Small-room reverb (three feedback comb filters, Schroeder style): the sound the microphone
 * keeps hearing for a while after the loudspeaker stopped.
 */
export function withRoomEcho(
  dry: Float32Array,
  sampleRate: number,
  rt60Seconds = 0.6,
  wet = 0.35,
): Float32Array {
  const out = Float32Array.from(dry);
  for (const delayMs of [29.7, 37.1, 41.1]) {
    const delay = Math.round((delayMs / 1000) * sampleRate);
    const feedback = Math.pow(10, (-3 * delayMs) / 1000 / rt60Seconds);
    const comb = new Float32Array(dry.length);
    for (let i = 0; i < dry.length; i++) {
      comb[i] = dry[i] + (i >= delay ? feedback * comb[i - delay] : 0);
    }
    for (let i = 0; i < dry.length; i++) {
      out[i] += (wet / 3) * (comb[i] - dry[i]);
    }
  }
  return out;
}

/** A quiet room: −60 dBFS of noise. */
export function roomNoise(
  seconds: number,
  sampleRate: number,
  seed = 99,
): Float32Array {
  return whiteNoise(Math.round(seconds * sampleRate), 0.001, seed);
}

/**
 * What PitchDetectionService would emit for this microphone signal: one frame per 40 ms analysing
 * the 2048 samples that end at that moment (null = no clear pitch). Frame times are
 * `startTimeMs` + the time of the last analysed sample.
 */
export function analyseLikeTheService(
  signal: Float32Array,
  sampleRate: number,
  startTimeMs: number,
): SingFrame[] {
  const detector = new YinPitchDetector();
  const window = 2048;
  const hop = (40 / 1000) * sampleRate;
  const frames: SingFrame[] = [];
  for (let k = 1; Math.round(k * hop) <= signal.length; k++) {
    const end = Math.round(k * hop);
    const time = startTimeMs + (end / sampleRate) * 1000;
    if (end < window) {
      frames.push({ time, reading: null });
      continue;
    }
    const result = detector.detect(
      signal.subarray(end - window, end),
      sampleRate,
    );
    frames.push({
      time,
      reading: result
        ? {
            exactMidi: frequencyToNoteInfo(result.frequency).exactMidi,
            confidence: result.clarity,
            rms: result.rms,
          }
        : null,
    });
  }
  return frames;
}
