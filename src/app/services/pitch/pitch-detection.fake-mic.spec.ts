import { TestBed } from '@angular/core/testing';
import { PitchDetectionService } from './pitch-detection.service';

/**
 * End-to-end test with the REAL navigator.mediaDevices.getUserMedia and the default (Tone.js)
 * AudioContext. Only runs in the dedicated launcher, where Chrome's fake capture device plays a
 * generated WAV (A3 = 220 Hz with harmonics, see karma.conf.js):
 *
 *   ng test --browsers=ChromeHeadlessFakeMic --watch=false \
 *     --include='src/app/services/pitch/pitch-detection.fake-mic.spec.ts'
 */
const fakeMicEnabled = (window as any).__karma__?.config?.akortFakeMic === true;

if (fakeMicEnabled) {
  describe('PitchDetectionService with a fake microphone (getUserMedia e2e)', () => {
    it('hears A3 from the fake WAV through the real getUserMedia path', async () => {
      TestBed.resetTestingModule();
      const service = TestBed.inject(PitchDetectionService);
      expect(service.isSupported()).toBeTrue();
      expect(await service.start()).toBeTrue();
      expect(service.status()).toBe('listening');

      const readings: string[] = [];
      const sub = service.rawReading$.subscribe((r) => {
        if (r) readings.push(r.letterName);
      });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const reading = service.reading();
      sub.unsubscribe();
      console.log(
        `[fake-mic] ${readings.length} pitched frames in 2 s, current reading: ${reading?.letterName} ${reading?.frequency.toFixed(2)} Hz ${reading?.cents.toFixed(2)} cents`,
      );
      expect(readings.length).toBeGreaterThan(30);
      expect(readings.filter((n) => n === 'A3').length).toBeGreaterThan(
        readings.length * 0.9,
      );
      expect(reading?.letterName).toBe('A3');
      expect(Math.abs(reading!.cents)).toBeLessThan(3);

      service.stop();
      expect(service.status()).toBe('idle');
    }, 10000);
  });
}
