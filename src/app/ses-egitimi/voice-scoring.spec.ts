import { scalePlan } from './voice-exercises';
import {
  CORRECT_SHARE,
  TimedTarget,
  VoiceFrame,
  scoreNote,
  scoreTargets,
  stabilityText,
  summarizeRun,
  tendencyOf,
  tendencyText,
} from './voice-scoring';
import { DEFAULT_VOICE_SETTINGS } from './voice-training.model';

/** Frames every 40 ms in [from, to): pitch(t) gives the sung MIDI (null = no clear pitch). */
export function stream(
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

const vibrato =
  (centre: number, cents: number, hz: number, start = 0) =>
  (t: number) =>
    centre +
    (cents / 100) * Math.sin(2 * Math.PI * hz * ((t - start) / 1000) + 0.3);

const easy = { toleranceCents: 50, octaveAgnostic: true };
const medium = { toleranceCents: 30, octaveAgnostic: true };
const hard = { toleranceCents: 15, octaveAgnostic: true };

describe('voice scoring', () => {
  const E3 = 52;
  const note: TimedTarget = { midi: E3, start: 1000, end: 4000 };

  it('steady on the target: 100%, right, no offset, no spread', () => {
    const score = scoreNote(
      stream(0, 5000, () => E3),
      note,
      hard,
    );
    expect(score.share).toBe(1);
    expect(score.correct).toBeTrue();
    expect(score.meanCents).toBeCloseTo(0, 6);
    expect(score.spreadCents).toBeCloseTo(0, 6);
  });

  it('vibrato ±30 cents at 5.5 Hz: right on Kolay and Orta, mostly outside on Zor', () => {
    const frames = stream(0, 5000, vibrato(E3, 30, 5.5));
    expect(scoreNote(frames, note, easy).share).toBe(1);
    expect(scoreNote(frames, note, medium).share).toBeGreaterThan(0.95);
    const onHard = scoreNote(frames, note, hard);
    // |30 sin| ≤ 15 one third of the time
    expect(onHard.share).toBeGreaterThan(0.2);
    expect(onHard.share).toBeLessThan(0.5);
    expect(onHard.correct).toBeFalse();
    expect(Math.abs(onHard.meanCents!)).toBeLessThan(5);
    expect(onHard.spreadCents!).toBeCloseTo(30 / Math.sqrt(2), -1);
  });

  it('vibrato ±30 cents at 6 Hz around a pitch 10 cents flat: right on Kolay, and the offset is measured', () => {
    const frames = stream(0, 5000, vibrato(E3 - 0.1, 30, 6));
    const score = scoreNote(frames, note, easy);
    expect(score.share).toBe(1);
    expect(score.meanCents!).toBeGreaterThan(-14);
    expect(score.meanCents!).toBeLessThan(-6);
  });

  it('a slow drift through the target is only partly in tune', () => {
    // −80 → +80 cents over the note
    const frames = stream(
      0,
      5000,
      (t) => E3 + (-0.8 + (1.6 * (t - 1000)) / 3000),
    );
    const score = scoreNote(frames, note, medium);
    expect(score.share).toBeGreaterThan(0.3);
    expect(score.share).toBeLessThan(0.45);
    expect(score.correct).toBeFalse();
  });

  it('an octave lower counts when octave-agnostic, not otherwise', () => {
    const frames = stream(0, 5000, () => E3 - 12 + 0.05);
    const agnostic = scoreNote(frames, note, medium);
    expect(agnostic.correct).toBeTrue();
    expect(agnostic.meanCents!).toBeCloseTo(5, 6);
    const strict = scoreNote(frames, note, {
      ...medium,
      octaveAgnostic: false,
    });
    expect(strict.share).toBe(0);
    expect(strict.meanCents).toBeNull(); // nothing near the target
  });

  it('gaps (no clear pitch) count as not in tune', () => {
    // a gap of 600 ms in a 3 s note: ~80% in tune → right
    const short = stream(0, 5000, (t) => (t >= 2000 && t < 2600 ? null : E3));
    expect(scoreNote(short, note, medium).share).toBeCloseTo(0.79, 1);
    expect(scoreNote(short, note, medium).correct).toBeTrue();
    // gaps of 1.2 s: ~59% → not right
    const long = stream(0, 5000, (t) => (t >= 2000 && t < 3200 ? null : E3));
    expect(scoreNote(long, note, medium).correct).toBeFalse();
  });

  it('a missing stretch of frames (analysis stalled) does not make the note look better', () => {
    const frames = stream(0, 5000, () => E3).filter(
      (f) => f.time < 2000 || f.time > 3500,
    );
    expect(scoreNote(frames, note, medium).share).toBeLessThan(CORRECT_SHARE);
  });

  it('starting late lowers the score, but the first 150 ms of a note are free', () => {
    const late = (delay: number) =>
      scoreNote(
        stream(0, 5000, (t) => (t < note.start + delay ? null : E3)),
        note,
        medium,
      );
    expect(late(140).share).toBe(1);
    expect(late(1200).share).toBeCloseTo((3000 - 1200) / (3000 - 150), 1);
    expect(late(1200).correct).toBeFalse();
  });

  it('noise before and after the note does not count', () => {
    const frames = stream(0, 5000, (t) =>
      t < note.start || t > note.end ? E3 + 5 : E3,
    );
    expect(scoreNote(frames, note, hard).share).toBe(1);
  });

  describe('segmentation into the notes of a scale', () => {
    const plan = scalePlan(48, 'five', {
      ...DEFAULT_VOICE_SETTINGS,
      tempo: 'medium',
    });
    const t0 = 10_000;
    const targets = plan.rounds[0].targets.map((t) => ({
      midi: t.midi,
      start: t0 + t.startMs,
      end: t0 + t.endMs,
    }));

    it('has the pattern Do Re Mi Fa Sol Fa Mi Re Do, one beat each (the last two)', () => {
      expect(targets.map((t) => t.midi - 48)).toEqual([
        0, 2, 4, 5, 7, 5, 4, 2, 0,
      ]);
      expect(targets[1].start - targets[0].start).toBe(750);
      expect(targets[8].end - targets[8].start).toBe(1500);
      for (let i = 1; i < targets.length; i++) {
        expect(targets[i].start).toBe(targets[i - 1].end);
      }
    });

    it('scores every note from its own time: one wrong note is found', () => {
      // sings every note in time, with a little vibrato and 80 ms reaction delay, but the
      // 4th note (Fa) a semitone too low (Mi again)
      const frames = stream(t0 - 500, targets[8].end + 300, (t) => {
        const target = targets.find((x) => t - 80 >= x.start && t - 80 < x.end);
        if (!target) return null;
        const midi = target === targets[3] ? target.midi - 1 : target.midi;
        return vibrato(midi, 15, 5.5)(t);
      });
      const scores = scoreTargets(frames, targets, medium);
      expect(scores.map((s) => s.correct)).toEqual([
        true,
        true,
        true,
        false,
        true,
        true,
        true,
        true,
        true,
      ]);
      const summary = summarizeRun(scores, frames, medium);
      expect(summary.correctCount).toBe(8);
      expect(summary.scorePercent).toBeGreaterThan(80);
      expect(summary.scorePercent).toBeLessThan(92);
    });
  });

  describe('tendency (only when consistent)', () => {
    const targets: TimedTarget[] = [0, 1, 2, 3].map((i) => ({
      midi: 50 + i * 2,
      start: 1000 + i * 1000,
      end: 2000 + i * 1000,
    }));
    const sing = (offset: (i: number, t: number) => number) =>
      stream(1000, 5000, (t) => {
        const i = Math.floor((t - 1000) / 1000);
        return targets[i].midi + offset(i, t) / 100;
      });
    const summary = (frames: VoiceFrame[]) =>
      summarizeRun(scoreTargets(frames, targets, easy), frames, easy);

    it('every note ~20 cents flat: "Genelde biraz pes söylüyorsun"', () => {
      const result = summary(sing((_, t) => -20 + 8 * Math.sin(t / 50)));
      expect(result.tendency?.direction).toBe('flat');
      expect(tendencyText(result.tendency!)).toContain(
        'Genelde biraz pes söylüyorsun',
      );
      expect(tendencyText(result.tendency!)).toContain('20 sent');
    });

    it('every note ~15 cents sharp: "biraz tiz"', () => {
      const result = summary(sing(() => 15));
      expect(result.tendency?.direction).toBe('sharp');
      expect(tendencyText(result.tendency!)).toContain(
        'Genelde biraz tiz söylüyorsun',
      );
    });

    it('nothing for vibrato around the target', () => {
      const frames = stream(1000, 5000, (t) => {
        const i = Math.floor((t - 1000) / 1000);
        return vibrato(targets[i].midi, 30, 5.5)(t);
      });
      expect(summary(frames).tendency).toBeNull();
    });

    it('nothing for a drift through the target', () => {
      expect(
        summary(sing((_, t) => -40 + (80 * ((t - 1000) % 1000)) / 1000))
          .tendency,
      ).toBeNull();
    });

    it('nothing when the notes lean different ways', () => {
      expect(summary(sing((i) => (i % 2 ? 25 : -25))).tendency).toBeNull();
      // 2 of 4 flat, 2 sharp but more flat overall
      expect(summary(sing((i) => (i < 2 ? -40 : 15))).tendency).toBeNull();
    });

    it('nothing for a small offset', () => {
      expect(summary(sing(() => -6)).tendency).toBeNull();
    });

    it('nothing based on too little (under a second of near frames)', () => {
      expect(
        tendencyOf([{ meanCents: -30, nearCents: new Array(20).fill(-30) }]),
      ).toBeNull();
      expect(
        tendencyOf([{ meanCents: -30, nearCents: new Array(30).fill(-30) }])
          ?.direction,
      ).toBe('flat');
    });
  });

  it('describes steadiness in words', () => {
    expect(stabilityText(5)).toBe('Çok sabit');
    expect(stabilityText(21)).toBe('Sabit');
    expect(stabilityText(35)).toBe('Biraz dalgalı');
    expect(stabilityText(60)).toBe('Dalgalı');
  });
});
