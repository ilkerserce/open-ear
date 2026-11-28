import { TestBed } from '@angular/core/testing';
import { PitchDetectionService } from './pitch-detection.service';
import { SING_TOLERANCE_CENTS, SingJudge, SingResult } from './sing-judge';

/**
 * End-to-end test with the REAL navigator.mediaDevices.getUserMedia. Only runs in the dedicated
 * launcher, where Chrome's fake capture device loops a generated WAV (see karma.conf.js):
 * a piano-like A3 that fades out (0.5–3.0 s), a pause, a sung-like A2 with vibrato (3.8–5.8 s).
 *
 *   ng test --browsers=ChromeHeadlessSoyleMic --watch=false \
 *     --include='src/app/services/pitch/sing.fake-mic.spec.ts'
 *
 * The piano part stands for the app's own note. Where the loop starts is up to Chrome, so the
 * test finds the piano onset in the signal (the first A3) and reports the playback to the judges
 * the way PlayerService would: "playing" before that, then the end of the note plus its release.
 */
const soyleFakeMicEnabled =
  (window as any).__karma__?.config?.soyleFakeMic === true;

const A = 9;
/** Piano onset → end of the note + release in the WAV */
const PIANO_AUDIBLE_MS = 2500;

if (soyleFakeMicEnabled) {
  describe('Söyle with a fake microphone (getUserMedia → detector → judge)', () => {
    it('judges the sung A2 after the piano A3, never the piano itself', async () => {
      TestBed.resetTestingModule();
      const pitch = TestBed.inject(PitchDetectionService);
      expect(await pitch.start()).toBeTrue();

      let pianoOnset: number | null = null;
      const judges = {
        // what the app reports
        guarded: new SingJudge({
          targetPitchClass: A,
          toleranceCents: SING_TOLERANCE_CENTS.medium,
        }),
        // as if the app had reported its sound ending 0.3 s after the onset: only the
        // "fresh onset" rule protects
        guardEndsEarly: new SingJudge({
          targetPitchClass: A,
          toleranceCents: SING_TOLERANCE_CENTS.medium,
        }),
      };
      const results: Record<string, { result: SingResult; at: number }[]> = {
        guarded: [],
        guardEndsEarly: [],
      };
      const heard: string[] = [];

      const listeningSince = performance.now();
      let lastA3 = listeningSince;
      const subscription = pitch.rawReading$.subscribe((reading) => {
        const time = reading?.timestamp ?? performance.now();
        if (reading && reading.confidence >= 0.8) {
          heard.push(reading.letterName);
          if (reading.midi === 57) {
            // an A3 after at least a second without one: the "app's note" starts
            // (if listening started in the middle of the note, wait for the next loop)
            if (pianoOnset === null && time - lastA3 > 1000) {
              pianoOnset = time;
            }
            lastA3 = time;
          }
        }
        const audibleUntil = (extraMs: number) =>
          pianoOnset === null || time < pianoOnset + extraMs
            ? Infinity
            : pianoOnset + extraMs;
        for (const [name, judge] of Object.entries(judges)) {
          const result = judge.push(
            { time, reading },
            audibleUntil(name === 'guarded' ? PIANO_AUDIBLE_MS : 300),
          );
          if (result) {
            results[name].push({ result, at: time - (pianoOnset ?? time) });
          }
        }
      });

      // up to one loop (7 s) until the piano starts, then 6 s more: the voice ends 5.3 s after it
      while (
        performance.now() - listeningSince < 20000 &&
        !(pianoOnset !== null && performance.now() - pianoOnset > 6000)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      subscription.unsubscribe();
      pitch.stop();

      const summary = (name: string) =>
        results[name]
          .map(
            ({ result, at }) =>
              `${result.kind}${'sungMidi' in result ? ` (MIDI ${result.sungMidi}, ${result.centsFromTarget.toFixed(1)} cents)` : ''} at +${Math.round(at)} ms`,
          )
          .join(', ');
      console.log(
        `[soyle fake-mic] piano onset found: ${pianoOnset !== null}; A3 frames: ${heard.filter((n) => n === 'A3').length}, A2 frames: ${heard.filter((n) => n === 'A2').length}; guarded: ${summary('guarded')}; guard ending early: ${summary('guardEndsEarly')}`,
      );

      expect(pianoOnset).not.toBeNull();
      expect(heard.filter((n) => n === 'A3').length).toBeGreaterThan(10);
      for (const name of Object.keys(judges)) {
        expect(results[name].map((r) => r.result.kind))
          .withContext(name)
          .toEqual(['correct']);
        const { result, at } = results[name][0];
        if (result.kind === 'correct') {
          expect(result.sungMidi).withContext(name).toBe(45); // the voice (A2), not the piano (A3)
        }
        // the voice starts 3.3 s after the piano onset, and must be held for 0.5 s
        expect(at)
          .withContext(name)
          .toBeGreaterThan(3300 + 450);
      }
    }, 40000);
  });
}
