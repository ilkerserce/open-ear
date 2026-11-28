import { frequencyToNoteInfo } from './note-naming';
import { PitchSmoother, median } from './pitch-smoother';

const reading = (frequency: number, clarity = 0.95) => ({
  frequency,
  clarity,
  rms: 0.1,
});

describe('PitchSmoother', () => {
  it('passes a steady pitch through unchanged', () => {
    const smoother = new PitchSmoother();
    let out: ReturnType<PitchSmoother['push']> = null;
    for (let i = 0; i < 10; i++) {
      out = smoother.push(reading(440));
    }
    expect(out!.frequency).toBeCloseTo(440, 6);
  });

  it('removes a single-frame octave glitch', () => {
    const smoother = new PitchSmoother();
    for (let i = 0; i < 5; i++) smoother.push(reading(220));
    const glitch = smoother.push(reading(440));
    expect(frequencyToNoteInfo(glitch!.frequency).letterName).toBe('A3');
  });

  it('switches to a new note after 3 frames (window 5)', () => {
    const smoother = new PitchSmoother();
    for (let i = 0; i < 5; i++) smoother.push(reading(261.63));
    expect(
      frequencyToNoteInfo(smoother.push(reading(392))!.frequency).letterName,
    ).toBe('C4');
    expect(
      frequencyToNoteInfo(smoother.push(reading(392))!.frequency).letterName,
    ).toBe('C4');
    expect(
      frequencyToNoteInfo(smoother.push(reading(392))!.frequency).letterName,
    ).toBe('G4');
  });

  it('never averages two notes into a third one', () => {
    const smoother = new PitchSmoother();
    smoother.push(reading(261.63)); // C4
    const out = smoother.push(reading(329.63)); // E4
    expect(['C4', 'E4']).toContain(
      frequencyToNoteInfo(out!.frequency).letterName,
    );
  });

  it('bridges short dropouts, then reports silence', () => {
    const smoother = new PitchSmoother({ holdFrames: 2 });
    smoother.push(reading(440));
    expect(smoother.push(null)!.frequency).toBeCloseTo(440, 6);
    expect(smoother.push(null)!.frequency).toBeCloseTo(440, 6);
    expect(smoother.push(null)).toBeNull();
    // after silence it starts fresh (no memory of the old note)
    expect(smoother.push(reading(330))!.frequency).toBeCloseTo(330, 6);
  });

  it('median returns an actual input value', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 4])).toBe(1);
    expect(median([5])).toBe(5);
    expect(median([])).toBeNaN();
  });
});
