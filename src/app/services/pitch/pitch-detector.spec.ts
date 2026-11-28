import { frequencyToNoteInfo } from './note-naming';
import { YinPitchDetector, detectPitch } from './pitch-detector';
import {
  centsBetween,
  harmonicTone,
  lowPassNoise,
  sine,
  whiteNoise,
  withNoise,
} from './testing/test-signals';

const SAMPLE_RATES = [44100, 48000];
const BUFFER_SIZES = [2048, 4096];
const REFERENCE_NOTES: [string, number][] = [
  ['E2', 82.41],
  ['A2', 110],
  ['C4', 261.63],
  ['A4', 440],
  ['A5', 880],
  ['C6', 1046.5],
];

function semitoneSweep(): number[] {
  const out: number[] = [];
  // MIDI 36 (C2, 65.4 Hz) .. 90 (F#6, 1480 Hz)
  for (let midi = 36; midi <= 90; midi++) {
    out.push(440 * Math.pow(2, (midi - 69) / 12));
  }
  return out;
}

describe('YinPitchDetector', () => {
  const worstCents: { [label: string]: number } = {};
  const track = (label: string, cents: number) => {
    worstCents[label] = Math.max(worstCents[label] ?? 0, Math.abs(cents));
  };

  afterAll(() => {
    const summary = Object.entries(worstCents)
      .map(([label, cents]) => `${label}: ${cents.toFixed(3)}`)
      .join(' | ');
    console.log(`[pitch-detector] worst |cents| error -> ${summary}`);
  });

  describe('pure sine waves', () => {
    for (const sampleRate of SAMPLE_RATES) {
      for (const bufferSize of BUFFER_SIZES) {
        for (const [name, frequency] of REFERENCE_NOTES) {
          it(`${name} ${frequency} Hz @ ${sampleRate} Hz, buffer ${bufferSize}: within ±2 cents`, () => {
            const detector = new YinPitchDetector();
            for (const phase of [0, 1.1, 2.7]) {
              const result = detector.detect(
                sine(frequency, sampleRate, bufferSize, 0.5, phase),
                sampleRate,
              );
              expect(result).not.toBeNull();
              const cents = centsBetween(result!.frequency, frequency);
              track('sine reference notes', cents);
              expect(Math.abs(cents)).toBeLessThan(2);
              expect(result!.clarity).toBeGreaterThan(0.95);
            }
          });
        }
      }

      it(`semitone sweep 65–1480 Hz @ ${sampleRate} Hz: every note within ±2 cents`, () => {
        const detector = new YinPitchDetector();
        for (const frequency of semitoneSweep()) {
          // also test off-centre pitches, as a real voice is rarely exactly on a note
          for (const detuneCents of [-37, 0, 23]) {
            const f = frequency * Math.pow(2, detuneCents / 1200);
            const result = detector.detect(
              sine(f, sampleRate, 4096),
              sampleRate,
            );
            expect(result).withContext(`${f} Hz`).not.toBeNull();
            const cents = centsBetween(result!.frequency, f);
            track('sine sweep', cents);
            expect(Math.abs(cents)).withContext(`${f} Hz`).toBeLessThan(2);
          }
        }
      });
    }

    it('works at the edges of the range (60 Hz and 1500 Hz)', () => {
      for (const sampleRate of SAMPLE_RATES) {
        for (const frequency of [61, 1490]) {
          const result = detectPitch(
            sine(frequency, sampleRate, 4096),
            sampleRate,
          );
          expect(result)
            .withContext(`${frequency}@${sampleRate}`)
            .not.toBeNull();
          expect(
            Math.abs(centsBetween(result!.frequency, frequency)),
          ).toBeLessThan(2);
        }
      }
    });

    it('ignores amplitude (quiet and loud signals give the same pitch)', () => {
      for (const amplitude of [0.01, 0.1, 0.9]) {
        const result = detectPitch(sine(440, 48000, 4096, amplitude), 48000);
        expect(Math.abs(centsBetween(result!.frequency, 440))).toBeLessThan(2);
      }
    });

    it('ignores a DC offset', () => {
      const signal = sine(220, 44100, 4096, 0.3).map((v) => v + 0.2);
      const result = detectPitch(signal, 44100);
      expect(Math.abs(centsBetween(result!.frequency, 220))).toBeLessThan(2);
    });
  });

  describe('harmonic-rich tones (octave errors)', () => {
    const timbres: [string, number[]][] = [
      ['weak fundamental, strong 2nd + 3rd', [0.1, 1, 0.8, 0.3]],
      ['missing fundamental', [0, 1, 0.8, 0.5, 0.3]],
      ['strong 2nd, weak odd harmonics', [0.15, 1, 0.2, 0.5]],
      ['very weak fundamental, dominant 3rd', [0.05, 0.6, 1, 0.4, 0.2]],
      [
        'sawtooth-like (1/k, 12 harmonics)',
        Array.from({ length: 12 }, (_, k) => 1 / (k + 1)),
      ],
      [
        'square-like (odd only)',
        Array.from({ length: 12 }, (_, k) => ((k + 1) % 2 ? 1 / (k + 1) : 0)),
      ],
      ['voice-like formant bump', [0.3, 0.5, 1, 0.9, 0.4, 0.3, 0.2, 0.1]],
    ];
    for (const sampleRate of SAMPLE_RATES) {
      for (const [timbreName, amplitudes] of timbres) {
        it(`${timbreName} @ ${sampleRate} Hz: right note, right octave, within ±2 cents`, () => {
          const detector = new YinPitchDetector();
          for (const [noteName, frequency] of REFERENCE_NOTES) {
            for (const seed of [1, 2, 3]) {
              const result = detector.detect(
                harmonicTone(frequency, sampleRate, 4096, amplitudes, seed),
                sampleRate,
              );
              expect(result)
                .withContext(`${noteName} seed ${seed}`)
                .not.toBeNull();
              expect(frequencyToNoteInfo(result!.frequency).letterName)
                .withContext(`${noteName} seed ${seed}`)
                .toEqual(frequencyToNoteInfo(frequency).letterName);
              const cents = centsBetween(result!.frequency, frequency);
              track('harmonic tones', cents);
              expect(Math.abs(cents))
                .withContext(`${noteName} seed ${seed}`)
                .toBeLessThan(2);
            }
          }
        });
      }
    }
  });

  describe('note onsets and endings (part of the window is silent)', () => {
    it('never reports a confident wrong note', () => {
      const detector = new YinPitchDetector();
      const wrong: string[] = [];
      let checked = 0;
      for (const sampleRate of SAMPLE_RATES) {
        for (const frequency of [
          82.41, 110, 196, 261.63, 440, 659.26, 987.77,
        ]) {
          for (const amplitudes of [[1], [1, 0.6], [1, 0.6, 0.4, 0.3, 0.2]]) {
            const tone = harmonicTone(
              frequency,
              sampleRate,
              2048,
              amplitudes,
              3,
            );
            for (let edge = 64; edge < 2048; edge += 64) {
              for (const kind of ['onset', 'ending'] as const) {
                const buffer = Float32Array.from(tone, (v, i) =>
                  (kind === 'onset' ? i >= edge : i < edge) ? 0.3 * v : 0,
                );
                const result = detector.detect(buffer, sampleRate);
                checked++;
                if (
                  result &&
                  Math.abs(centsBetween(result.frequency, frequency)) > 50
                ) {
                  wrong.push(
                    `${kind} ${frequency} Hz @${sampleRate} edge ${edge}: ${result.frequency.toFixed(1)} Hz c=${result.clarity.toFixed(2)}`,
                  );
                }
              }
            }
          }
        }
      }
      expect(checked).toBeGreaterThan(1000);
      expect(wrong.length).withContext(wrong.slice(0, 12).join(' | ')).toBe(0);
    });
  });

  describe('top of the range (short periods, few samples per period)', () => {
    const fullBandSaw = Array.from({ length: 30 }, (_, k) => 1 / (k + 1));
    const timbres: [string, number[]][] = [
      ['sine', [1]],
      ['harmonic-rich', [1, 0.6, 0.4, 0.3, 0.2, 0.15, 0.1]],
      ['strong 2nd harmonic', [0.3, 1, 0.2]],
      ['full-band sawtooth', fullBandSaw],
    ];

    it('regressions from review: 1492 Hz rich @44.1k, 1242 Hz strong 2nd', () => {
      const rich = detectPitch(
        harmonicTone(1492, 44100, 2048, timbres[1][1], 1),
        44100,
      );
      expect(Math.abs(centsBetween(rich!.frequency, 1492))).toBeLessThan(3);
      for (const sampleRate of SAMPLE_RATES) {
        const second = detectPitch(
          harmonicTone(1242, sampleRate, 2048, timbres[2][1], 1),
          sampleRate,
        );
        expect(Math.abs(centsBetween(second!.frequency, 1242))).toBeLessThan(3);
      }
    });

    for (const sampleRate of SAMPLE_RATES) {
      for (const [timbreName, amplitudes] of timbres) {
        it(`${timbreName} @ ${sampleRate} Hz, 1000–1500 Hz in 7-cent steps: right octave, within ±3 cents (±4 full-band saw)`, () => {
          const detector = new YinPitchDetector();
          for (let f = 1000; f <= 1500; f *= Math.pow(2, 7 / 1200)) {
            for (const bufferSize of BUFFER_SIZES) {
              for (const seed of [1, 2]) {
                const result = detector.detect(
                  harmonicTone(f, sampleRate, bufferSize, amplitudes, seed),
                  sampleRate,
                );
                const ctx = `${f.toFixed(1)} Hz, buffer ${bufferSize}, seed ${seed}`;
                expect(result).withContext(ctx).not.toBeNull();
                if (!result) continue;
                const cents = centsBetween(result.frequency, f);
                track(`top of range (${timbreName})`, cents);
                // a sawtooth with energy all the way up to Nyquist has very sharp dips at ~30
                // samples per period, so the sub-sample fit is a little less exact there
                expect(Math.abs(cents))
                  .withContext(ctx)
                  .toBeLessThan(amplitudes === fullBandSaw ? 4 : 3);
              }
            }
          }
        });

        it(`${timbreName} @ ${sampleRate} Hz above the range (1510–2600 Hz): null or the true pitch, never an octave below`, () => {
          const detector = new YinPitchDetector();
          for (let f = 1510; f <= 2600; f *= Math.pow(2, 11 / 1200)) {
            for (const seed of [1, 2]) {
              const result = detector.detect(
                harmonicTone(f, sampleRate, 2048, amplitudes, seed),
                sampleRate,
              );
              if (result) {
                expect(Math.abs(centsBetween(result.frequency, f)))
                  .withContext(
                    `${f.toFixed(1)} Hz -> ${result.frequency.toFixed(1)} Hz`,
                  )
                  .toBeLessThan(5);
              }
            }
          }
        });
      }
    }

    it('regression from review: 1529 Hz @48k is not reported as 765 Hz', () => {
      for (const amplitudes of timbres.map((t) => t[1])) {
        const result = detectPitch(
          harmonicTone(1529, 48000, 2048, amplitudes, 1),
          48000,
        );
        if (result) {
          expect(Math.abs(centsBetween(result.frequency, 1529))).toBeLessThan(
            5,
          );
        }
      }
    });
  });

  describe('noise and silence', () => {
    it('is still correct with moderate added noise (SNR 20, 12 and 6 dB)', () => {
      const detector = new YinPitchDetector();
      for (const sampleRate of SAMPLE_RATES) {
        for (const bufferSize of BUFFER_SIZES) {
          for (const [noteName, frequency] of REFERENCE_NOTES) {
            for (const snrDb of [20, 12, 6]) {
              for (const seed of [11, 12]) {
                const clean = harmonicTone(
                  frequency,
                  sampleRate,
                  bufferSize,
                  [1, 0.6, 0.4, 0.2],
                  seed,
                );
                const result = detector.detect(
                  withNoise(clean, snrDb, seed),
                  sampleRate,
                );
                const ctx = `${noteName} SNR ${snrDb} @ ${sampleRate}, buffer ${bufferSize}`;
                expect(result).withContext(ctx).not.toBeNull();
                expect(frequencyToNoteInfo(result!.frequency).midi)
                  .withContext(ctx)
                  .toEqual(frequencyToNoteInfo(frequency).midi);
                const cents = centsBetween(result!.frequency, frequency);
                track(`noisy SNR ${snrDb} dB`, cents);
                expect(Math.abs(cents))
                  .withContext(ctx)
                  .toBeLessThan(snrDb >= 12 ? 3 : 10);
              }
            }
          }
        }
      }
    });

    it('returns null for silence', () => {
      for (const sampleRate of SAMPLE_RATES) {
        expect(detectPitch(new Float32Array(4096), sampleRate)).toBeNull();
        // a very quiet tone is treated as silence
        expect(
          detectPitch(sine(440, sampleRate, 4096, 0.001), sampleRate),
        ).toBeNull();
      }
    });

    it('returns null for pure white noise', () => {
      for (const sampleRate of SAMPLE_RATES) {
        for (let seed = 1; seed <= 20; seed++) {
          for (const level of [0.02, 0.3]) {
            expect(detectPitch(whiteNoise(4096, level, seed), sampleRate))
              .withContext(`seed ${seed} level ${level}`)
              .toBeNull();
          }
        }
      }
    });

    it('returns null for low-frequency rumble noise', () => {
      for (const sampleRate of SAMPLE_RATES) {
        for (let seed = 1; seed <= 10; seed++) {
          for (const smoothing of [0.5, 0.9, 0.99]) {
            expect(
              detectPitch(lowPassNoise(4096, 0.2, seed, smoothing), sampleRate),
            )
              .withContext(`seed ${seed} smoothing ${smoothing}`)
              .toBeNull();
          }
        }
      }
    });

    it('returns null for pitches outside the range instead of guessing a wrong octave', () => {
      for (const sampleRate of SAMPLE_RATES) {
        expect(detectPitch(sine(40, sampleRate, 4096), sampleRate)).toBeNull();
        expect(
          detectPitch(sine(2500, sampleRate, 4096), sampleRate),
        ).toBeNull();
        expect(
          detectPitch(sine(3200, sampleRate, 4096), sampleRate),
        ).toBeNull();
      }
    });

    it('returns null for invalid input', () => {
      expect(detectPitch(new Float32Array(4), 44100)).toBeNull();
      expect(detectPitch(sine(440, 44100, 4096), 0)).toBeNull();
      expect(detectPitch(new Float32Array(4096).fill(NaN), 44100)).toBeNull();
    });
  });

  it('is fast enough for ~25 analyses per second on a phone', () => {
    const detector = new YinPitchDetector();
    const timings: string[] = [];
    for (const bufferSize of BUFFER_SIZES) {
      const signal = harmonicTone(196, 48000, bufferSize, [1, 0.5, 0.3], 5);
      detector.detect(signal, 48000); // warm-up
      const runs = 40;
      const start = performance.now();
      for (let i = 0; i < runs; i++) {
        detector.detect(signal, 48000);
      }
      const msPerAnalysis = (performance.now() - start) / runs;
      timings.push(`${bufferSize}: ${msPerAnalysis.toFixed(2)} ms`);
      // desktop budget; phones are roughly 3-6x slower
      // generous bounds so a busy CI machine does not fail; typical: ~1.5 ms / ~3.7 ms
      expect(msPerAnalysis).toBeLessThan(bufferSize === 2048 ? 10 : 25);
    }
    console.log(
      `[pitch-detector] time per analysis @ 48 kHz -> ${timings.join(' | ')}`,
    );
  });
});
