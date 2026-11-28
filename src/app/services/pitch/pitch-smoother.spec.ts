import { frequencyToNoteInfo } from './note-naming';
import { PitchSmoother, median } from './pitch-smoother';

const reading = (frequency: number, clarity = 0.95) => ({
  frequency,
  clarity,
  rms: 0.1,
});

const letter = (out: { frequency: number } | null) =>
  out ? frequencyToNoteInfo(out.frequency).letterName : null;

describe('PitchSmoother', () => {
  it('passes a steady pitch through unchanged', () => {
    const smoother = new PitchSmoother();
    let out: ReturnType<PitchSmoother['push']> = null;
    for (let i = 0; i < 10; i++) {
      out = smoother.push(reading(440), i);
    }
    expect(out!.frequency).toBeCloseTo(440, 6);
    expect(out!.held).toBeFalse();
    expect(out!.timestamp).toBe(9);
  });

  it('does not show a single noise blip after silence (needs 2 agreeing frames)', () => {
    const smoother = new PitchSmoother();
    expect(smoother.push(reading(440), 1)).toBeNull();
    for (let i = 2; i < 10; i++) {
      expect(smoother.push(null, i)).toBeNull();
    }
    // two unrelated blips do not confirm each other either
    expect(smoother.push(reading(440), 10)).toBeNull();
    expect(smoother.push(reading(300), 11)).toBeNull();
  });

  it('shows a note once two frames agree', () => {
    const smoother = new PitchSmoother();
    expect(smoother.push(reading(440), 1)).toBeNull();
    const out = smoother.push(reading(441), 2);
    expect(letter(out)).toBe('A4');
    expect(out!.timestamp).toBe(2);
  });

  it('removes a single-frame octave glitch', () => {
    const smoother = new PitchSmoother();
    for (let i = 0; i < 5; i++) smoother.push(reading(220));
    expect(letter(smoother.push(reading(440)))).toBe('A3');
  });

  it('switches to a new note after 3 frames (window 5)', () => {
    const smoother = new PitchSmoother();
    for (let i = 0; i < 5; i++) smoother.push(reading(261.63));
    expect(letter(smoother.push(reading(392)))).toBe('C4');
    expect(letter(smoother.push(reading(392)))).toBe('C4');
    expect(letter(smoother.push(reading(392)))).toBe('G4');
  });

  it('never averages two notes into a third one', () => {
    const smoother = new PitchSmoother();
    smoother.push(reading(261.63)); // C4
    smoother.push(reading(261.63)); // C4
    smoother.push(reading(329.63)); // E4
    const out = smoother.push(reading(329.63)); // E4
    expect(['C4', 'E4']).toContain(letter(out)!);
  });

  it('bridges short dropouts as held readings with the original timestamp, then reports silence', () => {
    const smoother = new PitchSmoother({ holdFrames: 2 });
    smoother.push(reading(440), 10);
    smoother.push(reading(440), 11);
    const held1 = smoother.push(null, 12);
    expect(held1!.frequency).toBeCloseTo(440, 6);
    expect(held1!.held).toBeTrue();
    expect(held1!.timestamp).toBe(11);
    expect(smoother.push(null, 13)!.held).toBeTrue();
    expect(smoother.push(null, 14)).toBeNull();
    // after silence it starts fresh (no memory of the old note)
    smoother.push(reading(330), 15);
    expect(smoother.push(reading(330), 16)!.frequency).toBeCloseTo(330, 6);
  });

  it('median returns an actual input value', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 4])).toBe(1);
    expect(median([5])).toBe(5);
    expect(median([])).toBeNaN();
  });
});
