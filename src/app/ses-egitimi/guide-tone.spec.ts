import { SingReading } from '../services/pitch/sing-judge';
import {
  GUIDE_LEAK_MIN_FRAMES,
  GUIDE_LEAK_TEST_MS,
  GuideLeakTest,
  outputLatencyMs,
} from './guide-tone';

const clear = (midi: number | null): SingReading | null =>
  midi === null ? null : { exactMidi: midi, confidence: 0.95, rms: 0.05 };

function run(test: GuideLeakTest, heard: (t: number) => number | null) {
  for (let t = 1000; t < 1000 + GUIDE_LEAK_TEST_MS + 200; t += 40) {
    const result = test.push(clear(heard(t)), t);
    if (result) {
      return { result, at: t - 1000 };
    }
  }
  return { result: null, at: null };
}

describe('GuideLeakTest ("Kulaklık takılı" check)', () => {
  it('the microphone hears the tone (loudspeaker): leak, found quickly', () => {
    const { result, at } = run(new GuideLeakTest(57), (t) =>
      t >= 1120 ? 57.02 : null,
    );
    expect(result).toBe('leak');
    expect(at!).toBeLessThan(GUIDE_LEAK_TEST_MS);
  });

  it('heard an octave off (the detector may halve or double): still a leak', () => {
    expect(run(new GuideLeakTest(57), () => 45.1).result).toBe('leak');
  });

  it('silence (headphones): clean after the listening time', () => {
    const { result, at } = run(new GuideLeakTest(57), () => null);
    expect(result).toBe('clean');
    expect(at!).toBeGreaterThanOrEqual(GUIDE_LEAK_TEST_MS);
  });

  it('listens longer by the output latency (0.25 s more when it is not reported)', () => {
    const late = (latencyMs: number) => {
      const test = new GuideLeakTest(57, latencyMs);
      // the tone reaches the microphone only 700 ms after it was started
      for (let t = 0; t < 2000; t += 40) {
        const result = test.push(clear(t >= 700 ? 57 : null), t);
        if (result) return result;
      }
      return null;
    };
    expect(late(0)).toBe('clean'); // would have missed it
    expect(late(outputLatencyMs({ outputLatency: undefined }))).toBe('leak');
    expect(outputLatencyMs({ outputLatency: undefined })).toBe(250);
    expect(outputLatencyMs({ outputLatency: 0.04 })).toBeCloseTo(40);
  });

  it('other sounds (the user talking, a different pitch) are not the tone', () => {
    expect(run(new GuideLeakTest(57), () => 52).result).toBe('clean');
  });

  it('one or two stray frames are not enough', () => {
    let n = 0;
    const { result } = run(new GuideLeakTest(57), () =>
      n++ < GUIDE_LEAK_MIN_FRAMES - 1 ? 57 : null,
    );
    expect(result).toBe('clean');
  });
});
