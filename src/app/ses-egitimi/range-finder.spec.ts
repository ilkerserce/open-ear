import {
  RangeHoldFinder,
  checkMeasuredRange,
  holdIssueText,
  rangeCheckText,
  steadyNoteOf,
} from './range-finder';
import { VoiceFrame } from './voice-scoring';

function stream(
  from: number,
  to: number,
  pitch: (t: number) => number | null,
): VoiceFrame[] {
  const frames: VoiceFrame[] = [];
  for (let t = from; t < to; t += 40) {
    frames.push({ time: t, midi: pitch(t) });
  }
  return frames;
}

function feed(finder: RangeHoldFinder, frames: VoiceFrame[]): RangeHoldFinder {
  for (const frame of frames) {
    finder.push(frame);
  }
  return finder;
}

const vibrato = (centre: number) => (t: number) =>
  centre + 0.3 * Math.sin((2 * Math.PI * 5.5 * t) / 1000);

describe('range finder', () => {
  it('finds a note held steadily for 2 s (with vibrato), also in a low octave', () => {
    const finder = feed(
      new RangeHoldFinder('low'),
      stream(0, 3500, (t) => (t < 500 || t > 2600 ? null : vibrato(43)(t))),
    );
    expect(finder.candidate).toBe(43);
    expect(finder.issue).toBeNull();
  });

  it('keeps the lowest of several holds for "low" and the highest for "high"', () => {
    const frames = stream(0, 7000, (t) =>
      t > 500 && t < 2500 ? 48 : t > 3500 && t < 5500 ? 46 : null,
    );
    expect(feed(new RangeHoldFinder('low'), frames).candidate).toBe(46);
    expect(feed(new RangeHoldFinder('high'), frames).candidate).toBe(48);
  });

  it('rejects a hold that is too short and says so', () => {
    const finder = feed(
      new RangeHoldFinder('high'),
      stream(0, 2500, (t) => (t > 500 && t < 1500 ? 67 : null)),
    );
    expect(finder.candidate).toBeNull();
    expect(finder.issue).toBe('too-short');
    expect(holdIssueText('too-short')).toContain('en az 2 saniye');
  });

  it('rejects an unclear voice (mostly no clear pitch) and a slide', () => {
    // every other frame unclear for 2.5 s
    const unclear = feed(
      new RangeHoldFinder('low'),
      stream(0, 4000, (t) =>
        t > 500 && t < 3000 && Math.round(t / 40) % 2 ? 45 : null,
      ),
    );
    expect(unclear.candidate).toBeNull();
    expect(unclear.issue).not.toBeNull();
    // a slide down by 4 semitones in 2.5 s
    const slide = feed(
      new RangeHoldFinder('low'),
      stream(0, 4000, (t) =>
        t > 500 && t < 3000 ? 50 - (4 * (t - 500)) / 2500 : null,
      ),
    );
    expect(slide.candidate).toBeNull();
    expect(slide.issue).toBe('unsteady');
    expect(holdIssueText('unsteady')).toContain('düz');
  });

  it('ignores a cough-like blip', () => {
    const finder = feed(
      new RangeHoldFinder('low'),
      stream(0, 1500, (t) => (t > 500 && t < 640 ? 40 : null)),
    );
    expect(finder.candidate).toBeNull();
    expect(finder.issue).toBeNull();
  });

  it('shows progress while holding; reset forgets the note', () => {
    const finder = new RangeHoldFinder('low');
    feed(
      finder,
      stream(0, 1260, (t) => (t >= 500 ? 50 : null)),
    );
    expect(finder.progress).toBeGreaterThan(0.4);
    expect(finder.progress).toBeLessThan(0.6);
    feed(
      finder,
      stream(1260, 2500, () => 50),
    );
    expect(finder.candidate).toBe(50);
    finder.reset();
    expect(finder.candidate).toBeNull();
    expect(finder.progress).toBe(0);
  });

  it('steadyNoteOf needs enough clear frames within one semitone', () => {
    expect(steadyNoteOf(stream(0, 1500, () => 52.2))).toBe(52);
    expect(
      steadyNoteOf(stream(0, 1500, (t) => (t < 700 ? 52 : 54))),
    ).toBeNull();
    expect(steadyNoteOf(stream(0, 500, () => 52))).toBeNull();
  });

  it('checks the measured range', () => {
    expect(checkMeasuredRange(45, 64)).toEqual({
      ok: true,
      range: { low: 45, high: 64 },
    });
    expect(checkMeasuredRange(30, 90)).toEqual({
      ok: true,
      range: { low: 36, high: 84 },
    });
    expect(checkMeasuredRange(55, 58)).toEqual({
      ok: false,
      reason: 'too-narrow',
    });
    expect(checkMeasuredRange(60, 50)).toEqual({
      ok: false,
      reason: 'reversed',
    });
    expect(rangeCheckText('reversed')).toContain('tekrar');
    expect(rangeCheckText('too-narrow')).toContain('hazır');
  });

  describe('frame interval (measured, not assumed)', () => {
    const every = (finder: RangeHoldFinder, stepMs: number) => {
      for (let t = 0; t < 3500; t += stepMs) {
        finder.push({ time: t, midi: t >= 500 && t < 2800 ? 45 : null });
      }
      return finder;
    };
    for (const stepMs of [40, 60, 80]) {
      it(`accepts a steady 2 s hold analysed every ${stepMs} ms`, () => {
        const finder = every(new RangeHoldFinder('low'), stepMs);
        expect(finder.frameMs).toBe(stepMs);
        expect(finder.candidate).toBe(45);
        expect(finder.issue).toBeNull();
      });
    }
    it('every 120 ms: accepts nothing and says why', () => {
      const finder = every(new RangeHoldFinder('low'), 120);
      expect(finder.candidate).toBeNull();
      expect(finder.issue).toBe('slow-analysis');
      expect(holdIssueText('slow-analysis')).toContain(
        'Cihaz sesi yeterince sık analiz edemiyor',
      );
    });
  });
});
