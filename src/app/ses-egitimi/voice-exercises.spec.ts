import { seededRandom } from '../services/pitch/testing/test-signals';
import {
  SCALE_PATTERNS,
  comfortableNotes,
  fittingPattern,
  jumpPairs,
  jumpsPlan,
  longNotePlan,
  nextScaleTonic,
  pickLongNoteTarget,
  scalePlan,
  scaleTonics,
} from './voice-exercises';
import {
  DEFAULT_VOICE_SETTINGS,
  RANGE_PRESETS,
  sanitizeVoiceRange,
  sanitizeVoiceSettings,
} from './voice-training.model';

describe('voice exercises', () => {
  const range = { low: 45, high: 62 }; // "Kalın ses"

  it('long note: targets stay inside the comfortable middle of the range and change each time', () => {
    const random = seededRandom(3);
    let previous: number | null = null;
    for (let i = 0; i < 200; i++) {
      const target = pickLongNoteTarget(range, random, previous);
      expect(target).toBeGreaterThanOrEqual(47);
      expect(target).toBeLessThanOrEqual(60);
      expect(target).not.toBe(previous!);
      previous = target;
    }
    expect(comfortableNotes({ low: 50, high: 55 })).toEqual([
      50, 51, 52, 53, 54, 55,
    ]);
  });

  it('long note plan: the reference, then one target as long as the hold setting, started by the voice', () => {
    const plan = longNotePlan(52, {
      ...DEFAULT_VOICE_SETTINGS,
      holdSeconds: 8,
    });
    expect(plan.rounds.length).toBe(1);
    expect(plan.rounds[0].reference).toEqual([
      { midi: 52, startSec: 0, durationSec: 1.5 },
    ]);
    expect(plan.rounds[0].targets).toEqual([
      { midi: 52, startMs: 0, endMs: 8000 },
    ]);
    expect(plan.rounds[0].startOnOnset).toBeTrue();
    expect(plan.toleranceCents).toBe(50); // beginner default: Kolay
    expect(plan.octaveAgnostic).toBeTrue();
  });

  it('scales stay inside the range; "Sonraki" goes up a semitone and wraps around', () => {
    const pattern = SCALE_PATTERNS.five;
    const tonics = scaleTonics(range, pattern);
    expect(tonics[0]).toBe(45);
    expect(tonics[tonics.length - 1]).toBe(62 - 7);
    let tonic = nextScaleTonic(range, pattern, null);
    expect(tonic).toBe(tonics[Math.floor((tonics.length - 1) / 3)]);
    const seen = [tonic];
    for (let i = 0; i < tonics.length; i++) {
      tonic = nextScaleTonic(range, pattern, tonic);
      seen.push(tonic);
    }
    expect(seen[1]).toBe(seen[0] + 1);
    expect(new Set(seen).size).toBe(tonics.length);
    for (const t of seen) {
      for (const step of pattern.steps) {
        expect(t + step).toBeGreaterThanOrEqual(range.low);
        expect(t + step).toBeLessThanOrEqual(range.high);
      }
    }
  });

  it('a pattern too long for a narrow range falls back to a shorter one', () => {
    expect(fittingPattern({ low: 50, high: 58 }, 'octave')).toBe('five');
    expect(fittingPattern({ low: 50, high: 55 }, 'five')).toBe('three');
    expect(fittingPattern({ low: 50, high: 62 }, 'octave')).toBe('octave');
    expect(fittingPattern({ low: 50, high: 62 }, 'three')).toBe('three');
  });

  it('scale plan: reference and targets in time with the tempo, after a 3-beat count-in', () => {
    const plan = scalePlan(50, 'three', {
      ...DEFAULT_VOICE_SETTINGS,
      tempo: 'slow',
    });
    const round = plan.rounds[0];
    expect(round.countInBeats).toBe(3);
    expect(round.beatMs).toBe(1000);
    expect(round.targets.map((t) => [t.midi, t.startMs, t.endMs])).toEqual([
      [50, 0, 1000],
      [52, 1000, 2000],
      [54, 2000, 3000],
      [52, 3000, 4000],
      [50, 4000, 6000],
    ]);
    expect(round.reference.map((r) => [r.midi, r.startSec])).toEqual([
      [50, 0],
      [52, 1],
      [54, 2],
      [52, 3],
      [50, 4],
    ]);
  });

  it('jumps: chosen intervals only, both notes inside the range, up and down', () => {
    const random = seededRandom(11);
    const ups = new Set<boolean>();
    for (let i = 0; i < 100; i++) {
      for (const pair of jumpPairs(range, ['thirds'], random)) {
        expect([3, 4]).toContain(Math.abs(pair.to - pair.from));
        for (const note of [pair.from, pair.to]) {
          expect(note).toBeGreaterThanOrEqual(range.low);
          expect(note).toBeLessThanOrEqual(range.high);
        }
        ups.add(pair.to > pair.from);
      }
    }
    expect(ups.size).toBe(2);
    // the beginner default: small steps
    expect(DEFAULT_VOICE_SETTINGS.intervalGroups).toEqual(['steps']);
    for (const pair of jumpPairs(
      range,
      DEFAULT_VOICE_SETTINGS.intervalGroups,
      random,
    )) {
      expect([1, 2]).toContain(Math.abs(pair.to - pair.from));
    }
  });

  it('an octave jump does not fit a narrow range: small steps instead', () => {
    const pairs = jumpPairs({ low: 50, high: 57 }, ['octave'], seededRandom(2));
    expect(pairs.length).toBe(4);
    for (const pair of pairs) {
      expect(Math.abs(pair.to - pair.from)).toBeLessThanOrEqual(2);
    }
  });

  it('jumps plan: one round per pair, two notes of two beats each', () => {
    const plan = jumpsPlan(
      [
        { from: 50, to: 52 },
        { from: 55, to: 54 },
      ],
      { ...DEFAULT_VOICE_SETTINGS, tempo: 'fast' },
    );
    expect(plan.rounds.length).toBe(2);
    expect(plan.rounds[1].targets).toEqual([
      { midi: 55, startMs: 0, endMs: 1200 },
      { midi: 54, startMs: 1200, endMs: 2400 },
    ]);
    expect(plan.rounds[1].reference.map((r) => r.midi)).toEqual([55, 54]);
    expect(plan.rounds[0].countInBeats).toBe(2);
  });

  it('settings and range are sanitized when read back', () => {
    expect(sanitizeVoiceSettings(null)).toEqual(DEFAULT_VOICE_SETTINGS);
    expect(
      sanitizeVoiceSettings({
        tolerance: 'hard',
        holdSeconds: 4,
        intervalGroups: ['x', 'octave'],
      }),
    ).toEqual({
      ...DEFAULT_VOICE_SETTINGS,
      tolerance: 'hard',
      intervalGroups: ['octave'],
    });
    expect('headphones' in DEFAULT_VOICE_SETTINGS).toBeFalse(); // never stored
    expect(DEFAULT_VOICE_SETTINGS.listenFirst).toBeTrue();
    expect(
      sanitizeVoiceRange({ low: 45, high: 62, source: 'measured', savedAt: 1 }),
    ).toEqual({
      low: 45,
      high: 62,
      source: 'measured',
      savedAt: 1,
    });
    expect(sanitizeVoiceRange({ low: 45, high: 48 })).toBeNull(); // too narrow
    expect(sanitizeVoiceRange({ low: 20, high: 60 })).toBeNull();
    expect(sanitizeVoiceRange('x')).toBeNull();
    for (const preset of Object.values(RANGE_PRESETS)) {
      expect(
        sanitizeVoiceRange({ ...preset, source: 'preset-low' }),
      ).not.toBeNull();
    }
  });
});
