import {
  frequencyToNoteInfo,
  midiToFrequency,
  noteNameToMidi,
} from './note-naming';
import { YinPitchDetector } from './pitch-detector';
import { centsBetween, rms } from './testing/test-signals';

/** −40 dBFS: below this the sample has mostly died away. */
const AUDIBLE_RMS = 0.01;

/**
 * Runs the detector on the app's own piano samples (src/samples/piano, the ones PlayerService
 * plays). Karma serves them under samples/piano/ (see angular.json "test" assets).
 */
const NOTES = [
  'C2',
  'E2',
  'A2',
  'C3',
  'F#3',
  'A3',
  'C4',
  'E4',
  'G4',
  'A4',
  'C5',
  'D#5',
  'A5',
  'C6',
  'F#6',
];

function sampleUrl(note: string): string {
  return new URL(
    `samples/piano/${note.replace('#', 's')}.mp3`,
    document.baseURI,
  ).href;
}

async function decode(note: string, sampleRate: number): Promise<Float32Array> {
  const response = await fetch(sampleUrl(note));
  if (!response.ok) {
    throw new Error(`Could not load ${note}: HTTP ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, sampleRate);
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
  return audioBuffer.getChannelData(0);
}

describe('YinPitchDetector on the app piano samples', () => {
  const report: string[] = [];
  let worst = 0;

  afterAll(() => {
    console.log(
      `[piano-samples] worst |cents| ${worst.toFixed(2)}; per note (cents): ${report.join(', ')}`,
    );
  });

  for (const sampleRate of [44100, 48000]) {
    for (const note of NOTES) {
      it(`${note} @ ${sampleRate} Hz: right note within ±10 cents`, async () => {
        const expectedMidi = noteNameToMidi(note)!;
        const expectedFrequency = midiToFrequency(expectedMidi);
        const samples = await decode(note, sampleRate);
        const detector = new YinPitchDetector();
        const centsList: number[] = [];
        // analyse several moments of the note: during the attack, sustain and decay
        for (const seconds of [0.05, 0.1, 0.3, 0.6, 1.0]) {
          for (const bufferSize of [2048, 4096]) {
            const start = Math.round(seconds * sampleRate);
            const window = samples.subarray(start, start + bufferSize);
            expect(window.length).toBe(bufferSize);
            const level = rms(window);
            const result = detector.detect(window, sampleRate);
            const ctx = `${note} at ${seconds}s, buffer ${bufferSize}, rms ${level.toFixed(4)}`;
            if (level < AUDIBLE_RMS) {
              // the note has died away; reporting nothing is fine, a wrong note is not
              if (result) {
                expect(frequencyToNoteInfo(result.frequency).midi)
                  .withContext(ctx)
                  .toBe(expectedMidi);
              }
              continue;
            }
            expect(result).withContext(ctx).not.toBeNull();
            if (!result) continue;
            expect(frequencyToNoteInfo(result.frequency).midi)
              .withContext(`${ctx}: got ${result.frequency.toFixed(2)} Hz`)
              .toBe(expectedMidi);
            const cents = centsBetween(result.frequency, expectedFrequency);
            centsList.push(cents);
            expect(Math.abs(cents)).withContext(ctx).toBeLessThan(10);
          }
        }
        expect(centsList.length).toBeGreaterThanOrEqual(4);
        const maxAbs = Math.max(...centsList.map(Math.abs));
        worst = Math.max(worst, maxAbs);
        if (sampleRate === 48000) {
          const mean = centsList.reduce((a, b) => a + b, 0) / centsList.length;
          report.push(`${note} ${mean >= 0 ? '+' : ''}${mean.toFixed(1)}`);
        }
      });
    }
  }

  /**
   * Cross-check against an independent measurement: the peak of the fundamental in the spectrum.
   * - The top notes (A5, F♯6) are nearly pure sines, so both methods must agree tightly. This shows
   *   that their +2..+9 cents come from the recording (pianos are "stretch tuned"), not the detector.
   * - Mid-range notes have strong upper partials that a piano string makes slightly sharp
   *   (inharmonicity). A period-based detector hears that as a few cents sharper than the
   *   fundamental alone; the bound documents that this stays small.
   */
  describe('agrees with an independent spectral measurement', () => {
    const cases: [string, number][] = [
      ['A5', 2],
      ['F#6', 2],
      ['A4', 6],
      ['C5', 6],
      ['C6', 6],
    ];
    for (const [note, tolerance] of cases) {
      it(`${note}: YIN vs. spectral peak of the fundamental within ±${tolerance} cents`, async () => {
        const sampleRate = 48000;
        const samples = await decode(note, sampleRate);
        const nominal = midiToFrequency(noteNameToMidi(note)!);
        const start = Math.round(0.15 * sampleRate);
        const window = samples.subarray(start, start + 8192);
        const yin = new YinPitchDetector().detect(window, sampleRate)!;
        const spectral = spectralPeak(window, sampleRate, nominal);
        const diff = centsBetween(yin.frequency, spectral);
        console.log(
          `[piano-samples] ${note}: YIN ${centsBetween(yin.frequency, nominal).toFixed(2)} cents, spectral peak ${centsBetween(spectral, nominal).toFixed(2)} cents (vs nominal)`,
        );
        expect(Math.abs(diff)).toBeLessThan(tolerance);
      });
    }
  });
});

/** Frequency of the strongest spectral component within ±60 cents of `around` (Hann window, fine search). */
function spectralPeak(
  x: Float32Array,
  sampleRate: number,
  around: number,
): number {
  const n = x.length;
  const windowed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    windowed[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  const magnitude = (f: number) => {
    let re = 0;
    let im = 0;
    const w = (2 * Math.PI * f) / sampleRate;
    for (let i = 0; i < n; i++) {
      re += windowed[i] * Math.cos(w * i);
      im -= windowed[i] * Math.sin(w * i);
    }
    return re * re + im * im;
  };
  let bestCents = 0;
  let step = 4;
  let low = -60;
  let high = 60;
  while (step >= 0.05) {
    let best = -1;
    for (let c = low; c <= high; c += step) {
      const m = magnitude(around * Math.pow(2, c / 1200));
      if (m > best) {
        best = m;
        bestCents = c;
      }
    }
    low = bestCents - step;
    high = bestCents + step;
    step /= 4;
  }
  return around * Math.pow(2, bestCents / 1200);
}
