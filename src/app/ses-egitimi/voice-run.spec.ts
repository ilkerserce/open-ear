import { SingFrame } from '../services/pitch/sing-judge';
import { NOTE_RELEASE_SECONDS } from '../services/player.service';
import { PlaybackGuard } from './playback-guard';
import { jumpsPlan, longNotePlan, scalePlan } from './voice-exercises';
import {
  ONSET_WAIT_MS,
  RoundPlan,
  RunPhase,
  RunPlan,
  VoiceRun,
} from './voice-run';
import { DEFAULT_VOICE_SETTINGS, VoiceSettings } from './voice-training.model';

const settings: VoiceSettings = {
  ...DEFAULT_VOICE_SETTINGS,
  tolerance: 'medium',
};

function clear(midi: number | null): SingFrame['reading'] {
  return midi === null
    ? null
    : { exactMidi: midi, confidence: 0.95, rms: 0.05 };
}

/**
 * Simulates the page: a player that reports its sound like PlayerService (Infinity while playing,
 * then end + release), a microphone that hears the piano (and a tail `tailMs` longer than reported)
 * plus whatever `voice(t, run)` sings.
 */
function simulate(
  plan: RunPlan,
  voice: (t: number, run: VoiceRun) => number | null,
  options: { tailMs?: number; maxMs?: number; stepMs?: number } = {},
) {
  const tailMs = options.tailMs ?? 300;
  let now = 0;
  let playing: { start: number; end: number; round: RoundPlan } | null = null;
  const plays: number[] = [];
  const phases: RunPhase[] = [];
  const drawnWhilePianoAudible: number[] = [];
  const run = new VoiceRun(plan, {
    now: () => now,
    playReference: (round, index) => {
      plays.push(index);
      const seconds = Math.max(
        ...round.reference.map((r) => r.startSec + r.durationSec),
      );
      playing = { start: now + 100, end: now + 100 + seconds * 1000, round };
    },
  });
  const audibleUntil = (t: number) =>
    playing && t < playing.end
      ? Infinity
      : playing
        ? playing.end + NOTE_RELEASE_SECONDS * 1000
        : 0;
  /** The piano as the microphone hears it: its notes, and the last one ringing on. */
  const piano = (t: number): number | null => {
    if (!playing || t < playing.start) return null;
    const ringsUntil = playing.end + NOTE_RELEASE_SECONDS * 1000 + tailMs;
    if (t > ringsUntil) return null;
    const notes = playing.round.reference;
    const rel = (t - playing.start) / 1000;
    const sounding = [...notes].reverse().find((n) => rel >= n.startSec);
    return sounding ? sounding.midi + 0.02 : null;
  };
  run.start();
  for (
    now = 0;
    now < (options.maxMs ?? 60000) && run.phase !== 'done';
    now += options.stepMs ?? 40
  ) {
    const sung = voice(now, run);
    const heard = sung ?? piano(now);
    run.push({ time: now, reading: clear(heard) }, audibleUntil(now));
    if (phases[phases.length - 1] !== run.phase) phases.push(run.phase);
    const last = run.trace.points[run.trace.points.length - 1];
    if (
      sung === null &&
      heard !== null &&
      last?.time === now &&
      last.midi !== null
    ) {
      drawnWhilePianoAudible.push(now);
    }
  }
  return { run, plays, phases, drawnWhilePianoAudible, end: now };
}

/** A singer who sings the active target (after a reaction time), a little sharp, with vibrato. */
const goodSinger =
  (reactionMs = 60, offsetCents = 5) =>
  (t: number, run: VoiceRun) => {
    if (run.phase !== 'sing') return null;
    const target = run.activeTargetAt(t - reactionMs);
    return target
      ? target.midi +
          offsetCents / 100 +
          0.15 * Math.sin((2 * Math.PI * 5.5 * t) / 1000)
      : null;
  };

describe('VoiceRun', () => {
  describe('long note', () => {
    it('listen → get ready → sing → done; the piano is never drawn; the voice scores high', () => {
      const plan = longNotePlan(52, { ...settings, holdSeconds: 3 });
      let onset: number | null = null;
      const { run, plays, phases, drawnWhilePianoAudible } = simulate(
        plan,
        (t, r) => {
          if (r.phase === 'wait-onset' && onset === null) onset = t + 400;
          return onset !== null && t >= onset && t < onset + 3500
            ? 52.05
            : null;
        },
      );
      expect(plays).toEqual([0]);
      expect(phases).toEqual([
        'listen',
        'get-ready',
        'wait-onset',
        'sing',
        'done',
      ]);
      expect(drawnWhilePianoAudible).toEqual([]);
      // the hold started at the voice
      expect(run.summary!.notes[0].target.start).toBe(onset!);
      expect(run.summary!.scorePercent).toBeGreaterThanOrEqual(95);
      expect(run.summary!.notes[0].correct).toBeTrue();
      // the trace holds the voice only
      const drawn = run.trace.points.filter((p) => p.midi !== null);
      expect(drawn.length).toBeGreaterThan(50);
      const end = run.summary!.notes[0].target.end;
      expect(drawn.every((p) => p.time >= onset!)).toBeTrue();
      expect(
        drawn.filter((p) => p.time < end).every((p) => p.cls === 'good'),
      ).toBeTrue();
    });

    it('the piano and its tail alone (nobody sings) give no trace and a score of 0', () => {
      const plan = longNotePlan(52, { ...settings, holdSeconds: 3 });
      const { run, drawnWhilePianoAudible } = simulate(plan, () => null, {
        tailMs: 800, // rings 0.8 s longer than PlayerService reports
      });
      expect(drawnWhilePianoAudible).toEqual([]);
      expect(run.trace.points.filter((p) => p.midi !== null)).toEqual([]);
      expect(run.summary!.scorePercent).toBe(0);
      expect(run.summary!.verdict).toBe('silent'); // not judged, not recorded
      expect(run.summary!.notes[0].clearFrames).toBe(0);
    });

    it('starts the hold by itself after a while when the user does not sing', () => {
      const plan = longNotePlan(52, {
        ...settings,
        holdSeconds: 3,
        listenFirst: false,
      });
      const { run, plays, end } = simulate(plan, () => null);
      expect(plays).toEqual([]); // "Önce dinle" off
      expect(end).toBeGreaterThan(ONSET_WAIT_MS + 3000);
      expect(run.summary!.scorePercent).toBe(0);
    });

    it('singing along with the piano (no pause) is not drawn until a pause, then it is', () => {
      const plan = longNotePlan(52, { ...settings, holdSeconds: 3 });
      // sings from the start of the piano for 4.5 s without stopping, then again after 0.5 s
      const { run, drawnWhilePianoAudible } = simulate(plan, (t) =>
        (t >= 100 && t < 4600) || (t >= 5100 && t < 9000) ? 52 : null,
      );
      expect(drawnWhilePianoAudible).toEqual([]);
      const drawn = run.trace.points.filter((p) => p.midi !== null);
      expect(drawn.length).toBeGreaterThan(0);
      expect(Math.min(...drawn.map((p) => p.time))).toBeGreaterThanOrEqual(
        5100,
      );
      expect(run.summary!.scorePercent).toBeGreaterThan(90);
    });
  });

  describe('scale', () => {
    it('counts in 3-2-1 after the reference, then scores each note', () => {
      const plan = scalePlan(48, 'five', { ...settings, tempo: 'medium' });
      const countIns: number[] = [];
      const { run, phases, drawnWhilePianoAudible } = simulate(plan, (t, r) => {
        const beats = r.countInBeatsLeft(t);
        if (beats !== null && countIns[countIns.length - 1] !== beats)
          countIns.push(beats);
        return goodSinger()(t, r);
      });
      expect(phases).toEqual([
        'listen',
        'get-ready',
        'count-in',
        'sing',
        'done',
      ]);
      expect(countIns).toEqual([3, 2, 1]);
      expect(drawnWhilePianoAudible).toEqual([]);
      expect(run.summary!.notes.length).toBe(9);
      expect(run.summary!.notes.every((n) => n.correct)).toBeTrue();
      expect(run.summary!.scorePercent).toBeGreaterThan(90);
      expect(run.summary!.tendency).toBeNull(); // 5 cents: too small to mention
    });

    it('the targets enter from the right: known (in the future) during the count-in', () => {
      const plan = scalePlan(48, 'three', { ...settings, tempo: 'slow' });
      let seenDuringCountIn = 0;
      simulate(plan, (t, r) => {
        if (r.phase === 'count-in') {
          seenDuringCountIn = r.targets.length;
          expect(r.targets[0].start).toBeGreaterThanOrEqual(t);
        }
        return goodSinger()(t, r);
      });
      expect(seenDuringCountIn).toBe(5);
    });

    it('starting a note late, singing one wrong note: found per note; a consistent lean is named', () => {
      const plan = scalePlan(48, 'five', { ...settings, tempo: 'slow' });
      const { run } = simulate(plan, (t, r) => {
        if (r.phase !== 'sing') return null;
        const target = r.activeTargetAt(t);
        if (!target) return null;
        const index = r.targets.indexOf(target);
        if (index === 0) return null; // too late for the first note
        return target.midi + (index === 4 ? 1 : -0.22); // Sol too high, all others 22 cents flat
      });
      expect(run.summary!.notes.map((n) => n.correct)).toEqual([
        false,
        true,
        true,
        true,
        false,
        true,
        true,
        true,
        true,
      ]);
      expect(run.summary!.tendency?.direction).toBe('flat');
    });
  });

  describe('jumps', () => {
    it('plays and blocks again before every pair', () => {
      const plan = jumpsPlan(
        [
          { from: 50, to: 52 },
          { from: 55, to: 54 },
          { from: 48, to: 50 },
        ],
        { ...settings, tempo: 'fast' },
      );
      const { run, plays, phases, drawnWhilePianoAudible } = simulate(
        plan,
        goodSinger(),
      );
      expect(plays).toEqual([0, 1, 2]);
      expect(phases.filter((p) => p === 'listen').length).toBe(3);
      expect(drawnWhilePianoAudible).toEqual([]);
      expect(run.summary!.notes.map((n) => n.target.midi)).toEqual([
        50, 52, 55, 54, 48, 50,
      ]);
      expect(run.summary!.notes.every((n) => n.correct)).toBeTrue();
    });

    it('without "Önce dinle": no playback, only a count-in between pairs', () => {
      const plan = jumpsPlan(
        [
          { from: 50, to: 52 },
          { from: 55, to: 54 },
        ],
        { ...settings, listenFirst: false },
      );
      const { run, plays, phases } = simulate(plan, goodSinger());
      expect(plays).toEqual([]);
      expect(phases).not.toContain('listen');
      expect(run.summary!.correctCount).toBe(4);
    });
  });

  describe('octaves ("Oktav fark etmesin" fixes one octave per round)', () => {
    /** Sings `pitch(target)` for the active target, in time. */
    const singer =
      (pitch: (target: number, index: number) => number) =>
      (t: number, run: VoiceRun) => {
        if (run.phase !== 'sing') return null;
        const target = run.activeTargetAt(t - 60);
        return target ? pitch(target.midi, run.targets.indexOf(target)) : null;
      };

    it('an octave jump sung as the same note twice is wrong on the second note', () => {
      const plan = jumpsPlan([{ from: 48, to: 60 }], settings);
      const { run } = simulate(
        plan,
        singer(() => 48),
      );
      // one octave for the round: either note can fit, never both
      expect(run.summary!.correctCount).toBe(1);
      expect(run.summary!.notes[0].correct).toBeTrue(); // (a tie keeps the plain octave)
      // and the live trace shows it: red on the second note (the octave stays as on the first)
      const second = run.summary!.notes[1].target;
      const drawn = run.trace.points.filter(
        (p) =>
          p.midi !== null &&
          p.time >= second.start + 150 &&
          p.time < second.end,
      );
      expect(drawn.length).toBeGreaterThan(5);
      expect(drawn.every((p) => p.cls === 'off')).toBeTrue();
    });

    it('the whole jump an octave lower is right', () => {
      const plan = jumpsPlan([{ from: 48, to: 60 }], settings);
      const { run } = simulate(
        plan,
        singer((m) => m - 12),
      );
      expect(run.summary!.notes.every((n) => n.correct)).toBeTrue();
      expect(run.octaveOffset).toBe(-12);
    });

    it('"Dörtlü ve beşli": a fifth down is not a fourth up', () => {
      const plan = jumpsPlan([{ from: 50, to: 55 }], settings);
      const { run } = simulate(
        plan,
        singer((m, i) => (i === 0 ? m : m - 12)),
      );
      expect(run.summary!.correctCount).toBe(1);
    });

    it('the top note of the octave scale must really be an octave up', () => {
      const plan = scalePlan(48, 'octave', { ...settings, tempo: 'fast' });
      const steps = plan.rounds[0].targets.map((t) => t.midi);
      const top = steps.indexOf(60);
      const { run } = simulate(
        plan,
        singer((m, i) => (i === top ? 48 : m)),
      );
      const correct = run.summary!.notes.map((n) => n.correct);
      expect(correct[top]).toBeFalse();
      expect(correct.filter((c) => !c).length).toBe(1);
    });

    describe('misread octaves at the start of a note (pitch detectors do that)', () => {
      /** A perfect hold of `midi`, whose first frames are read as `misread`. */
      const hold =
        (midi: number, misread: number, misreadFrames: number) =>
        (t: number, run: VoiceRun) => {
          if (run.phase === 'wait-onset' || run.phase === 'sing') {
            holdStart ??= t + 200;
          }
          if (holdStart === null || t < holdStart || t >= holdStart + 5400) {
            return null;
          }
          return t < holdStart + misreadFrames * 40 ? misread : midi + 0.02;
        };
      let holdStart: number | null = null;
      beforeEach(() => (holdStart = null));

      for (const [misread, frames] of [
        [48, 3],
        [72, 2],
        [48, 2],
      ] as const) {
        it(`${frames} frames read as ${misread} before a perfect 5 s hold of 60: high score, green trace`, () => {
          const plan = longNotePlan(60, { ...settings, holdSeconds: 5 });
          const { run } = simulate(plan, hold(60, misread, frames));
          expect(run.summary!.verdict).toBe('scored');
          expect(run.summary!.scorePercent).toBeGreaterThanOrEqual(90);
          expect(run.summary!.notes[0].correct).toBeTrue();
          expect(run.octaveOffset).toBe(0);
          const target = run.summary!.notes[0].target;
          const after = run.trace.points.filter(
            (p) =>
              p.midi !== null &&
              p.time >= target.start + 600 &&
              p.time < target.end,
          );
          expect(after.length).toBeGreaterThan(50);
          expect(after.every((p) => p.cls === 'good')).toBeTrue();
        });
      }

      it('even a wrong early lock (8 misread frames) corrects itself on the same note', () => {
        const plan = longNotePlan(60, { ...settings, holdSeconds: 5 });
        const { run } = simulate(plan, hold(60, 48, 8));
        expect(run.summary!.notes[0].correct).toBeTrue();
        expect(run.octaveOffset).toBe(0);
        const target = run.summary!.notes[0].target;
        const late = run.trace.points.filter(
          (p) =>
            p.midi !== null &&
            p.time >= target.start + 1200 &&
            p.time < target.end,
        );
        expect(late.every((p) => p.cls === 'good')).toBeTrue();
      });
    });

    it('strict octaves ("Oktav fark etmesin" off) never shift', () => {
      const plan = jumpsPlan([{ from: 48, to: 60 }], {
        ...settings,
        octaveAgnostic: false,
      });
      const { run } = simulate(
        plan,
        singer((m) => m - 12),
      );
      expect(run.octaveOffset).toBe(0);
      expect(run.summary!.correctCount).toBe(0);
    });
  });

  describe('long note start and silence', () => {
    it('shows the target band at the "now" line while waiting for the voice', () => {
      const plan = longNotePlan(52, {
        ...settings,
        holdSeconds: 5,
        listenFirst: false,
      });
      let band: readonly { midi: number; start: number; end: number }[] = [];
      simulate(plan, (t, r) => {
        if (r.phase === 'wait-onset' && !band.length) {
          band = r.displayTargetsAt(t);
          expect(r.targets).toEqual([]);
        }
        return null;
      });
      expect(band.length).toBe(1);
      expect(band[0].midi).toBe(52);
      expect(band[0].end - band[0].start).toBe(5000);
    });

    it('a cough does not start the hold; a real voice starts it where it began', () => {
      const plan = longNotePlan(52, {
        ...settings,
        holdSeconds: 3,
        listenFirst: false,
      });
      let waitStart: number | null = null;
      const { run } = simulate(plan, (t, r) => {
        if (r.phase === 'wait-onset' && waitStart === null) waitStart = t;
        if (waitStart === null) return null;
        const rel = t - waitStart;
        if (rel >= 400 && rel < 480) return 45; // a short cough-like sound (80 ms)
        return rel >= 1000 && rel < 4600 ? 52 : null;
      });
      expect(run.summary!.notes[0].target.start).toBe(waitStart! + 1000);
      expect(run.summary!.notes[0].correct).toBeTrue();
    });

    it('nobody sings: "silent", nothing to judge', () => {
      const plan = longNotePlan(52, { ...settings, holdSeconds: 3 });
      const { run } = simulate(plan, () => null, { tailMs: 800 });
      expect(run.summary!.verdict).toBe('silent');
    });
  });

  describe('frame interval', () => {
    for (const stepMs of [40, 60, 80]) {
      it(`a good long note analysed every ${stepMs} ms scores high`, () => {
        const plan = longNotePlan(52, { ...settings, holdSeconds: 5 });
        let onset: number | null = null;
        const { run } = simulate(
          plan,
          (t, r) => {
            if (r.phase === 'wait-onset' && onset === null) onset = t + 300;
            return onset !== null && t >= onset && t < onset + 6000
              ? 52.05
              : null;
          },
          { stepMs },
        );
        expect(run.measuredFrameMs).toBe(stepMs);
        expect(run.summary!.verdict).toBe('scored');
        expect(run.summary!.scorePercent).toBeGreaterThanOrEqual(95);
      });
    }

    it('every 120 ms: not judged ("slow-analysis")', () => {
      const plan = longNotePlan(52, { ...settings, holdSeconds: 3 });
      let onset: number | null = null;
      const { run } = simulate(
        plan,
        (t, r) => {
          if (r.phase === 'wait-onset' && onset === null) onset = t + 360;
          return onset !== null && t >= onset ? 52 : null;
        },
        { stepMs: 120 },
      );
      expect(run.summary!.verdict).toBe('slow-analysis');
    });
  });

  it('abort ends without a result', () => {
    const run = new VoiceRun(longNotePlan(52, settings), {
      now: () => 0,
      playReference: () => undefined,
    });
    run.start();
    run.abort();
    expect(run.phase).toBe('done');
    expect(run.summary).toBeNull();
  });
});

describe('PlaybackGuard', () => {
  const frame = (time: number, midi: number | null): SingFrame => ({
    time,
    reading: clear(midi),
  });

  it('blocks while playing and for 400 ms after, then needs 300 ms of quiet', () => {
    const guard = new PlaybackGuard();
    expect(guard.push(frame(0, 52), Infinity)).toBeFalse();
    expect(guard.state).toBe('blocked');
    const end = 1000;
    expect(guard.push(frame(1300, null), end)).toBeFalse();
    expect(guard.state).toBe('blocked');
    expect(guard.push(frame(1440, null), end)).toBeFalse();
    expect(guard.state).toBe('waiting-quiet');
    expect(guard.push(frame(1700, null), end)).toBeFalse();
    expect(guard.push(frame(1740, null), end)).toBeFalse();
    expect(guard.state).toBe('open');
    expect(guard.push(frame(1780, 52), end)).toBeTrue();
  });

  it('a tail ringing past the reported end keeps it closed until it stops', () => {
    const guard = new PlaybackGuard();
    guard.push(frame(0, 52), Infinity);
    for (let t = 1440; t < 3000; t += 40) {
      expect(guard.push(frame(t, 52), 1000)).toBeFalse();
    }
    expect(guard.state).toBe('waiting-quiet');
    expect(guard.needsSilence).toBeTrue(); // "Önce bir an sus"
  });

  it('a new playback closes it at once', () => {
    const guard = new PlaybackGuard();
    guard.push(frame(0, null), 0);
    for (let t = 440; t < 800; t += 40) guard.push(frame(t, null), 0);
    expect(guard.state).toBe('open');
    expect(guard.push(frame(840, 52), Infinity)).toBeFalse();
    expect(guard.state).toBe('blocked');
  });

  it('tells how long a constant sound has kept it waiting (no way around it)', () => {
    const guard = new PlaybackGuard();
    guard.push(frame(0, null), 0);
    for (let t = 440; t <= 6000; t += 40) guard.push(frame(t, 52), 0);
    expect(guard.state).toBe('waiting-quiet');
    expect(guard.noisyMs).toBeGreaterThanOrEqual(5000);
    for (let t = 6040; t <= 6400; t += 40) guard.push(frame(t, null), 0);
    expect(guard.state).toBe('open');
    expect(guard.noisyMs).toBe(0);
  });
});
