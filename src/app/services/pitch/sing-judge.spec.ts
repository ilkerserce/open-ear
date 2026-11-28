import {
  SING_GUARD_MARGIN_MS,
  SING_HOLD_MS,
  SING_MAX_FRAME_MS,
  SING_QUIET_MS,
  SING_STUCK_WAITING_MS,
  SING_TIMEOUT_EXTENSION_MS,
  SING_TIMEOUT_MS,
  SING_TOLERANCE_CENTS,
  SingJudge,
  SingReading,
  SingResult,
  SingTolerance,
  semitonesFromPitchClass,
} from './sing-judge';

const FRAME_MS = 40;
const E = 4; // pitch class of E (Mi)

/** A clear reading of the given fractional MIDI pitch. */
function voiced(midi: number, confidence = 0.95, rms = 0.05): SingReading {
  return { exactMidi: midi, confidence, rms };
}

/**
 * Drives a judge with frames every 40 ms, like PitchDetectionService.rawReading$.
 * `audibleUntil` may depend on the time (to simulate playback).
 */
class Driver {
  time = 1000;
  /** Time between two frames (a slow phone analyses less often). */
  frameMs = FRAME_MS;
  results: SingResult[] = [];

  constructor(
    readonly judge: SingJudge,
    public audibleUntil: (t: number) => number = () => 0,
  ) {}

  /** Feeds frames for `ms` milliseconds. Returns the result if one was given meanwhile. */
  feed(ms: number, reading: (t: number, i: number) => SingReading | null) {
    const end = this.time + ms;
    let i = 0;
    while (this.time < end) {
      this.time += this.frameMs;
      const result = this.judge.push(
        { time: this.time, reading: reading(this.time, i++) },
        this.audibleUntil(this.time),
      );
      if (result) {
        this.results.push(result);
      }
    }
    return this.results[this.results.length - 1] ?? null;
  }

  silence(ms: number) {
    return this.feed(ms, () => null);
  }

  hold(midi: number, ms: number) {
    return this.feed(ms, () => voiced(midi));
  }
}

function newDriver(
  tolerance: SingTolerance = 'easy',
  targetPitchClass = E,
): Driver {
  return new Driver(
    new SingJudge({
      targetPitchClass,
      toleranceCents: SING_TOLERANCE_CENTS[tolerance],
    }),
  );
}

/** Judge that is past the initial silence ("Şimdi söyle!"). */
function readyDriver(tolerance: SingTolerance = 'easy', target = E): Driver {
  const driver = newDriver(tolerance, target);
  driver.silence(SING_QUIET_MS + 3 * FRAME_MS);
  expect(driver.judge.phase).toBe('ready');
  return driver;
}

describe('semitonesFromPitchClass', () => {
  it('is the signed distance to the nearest octave of the pitch class', () => {
    expect(semitonesFromPitchClass(64, E)).toBe(0); // E4
    expect(semitonesFromPitchClass(52.3, E)).toBeCloseTo(0.3); // E3, sharp
    expect(semitonesFromPitchClass(63.6, E)).toBeCloseTo(-0.4); // E♭4 + 60 cents
    expect(semitonesFromPitchClass(65, E)).toBe(1); // F
    expect(semitonesFromPitchClass(58, E)).toBe(6); // B♭: a tritone either way
    expect(semitonesFromPitchClass(59, E)).toBe(-5); // B
  });
});

describe('SingJudge', () => {
  describe('right note', () => {
    for (const [name, midi] of [
      ['E2 (a low male voice)', 40],
      ['E3', 52],
      ['E4', 64],
      ['E5 (a high female voice)', 76],
    ] as const) {
      it(`counts ${name} as right for the pitch class E (octave-agnostic)`, () => {
        const driver = readyDriver('hard');
        const result = driver.hold(midi, SING_HOLD_MS + 200);
        expect(result?.kind).toBe('correct');
        if (result?.kind === 'correct') {
          expect(result.sungMidi).toBe(midi);
          expect(result.sungPitchClass).toBe(E);
          expect(result.centsFromTarget).toBeCloseTo(0, 6);
        }
      });
    }

    it('decides as soon as the pitch was held for the hold time (≈0.5 s)', () => {
      const driver = readyDriver();
      expect(driver.hold(52, SING_HOLD_MS - 2 * FRAME_MS)).toBeNull();
      expect(driver.hold(52, 3 * FRAME_MS)?.kind).toBe('correct');
    });

    it('tolerates detector octave errors (frames an octave off are the same pitch class)', () => {
      const driver = readyDriver('hard');
      const result = driver.feed(800, (_t, i) => voiced(i % 3 === 0 ? 64 : 52));
      expect(result?.kind).toBe('correct');
    });

    it('tolerates a few dropouts while the note is held', () => {
      const driver = readyDriver('medium');
      const result = driver.feed(900, (_t, i) =>
        i % 6 === 5 ? null : voiced(52.1),
      );
      expect(result?.kind).toBe('correct');
    });

    for (const rate of [5, 6]) {
      it(`accepts ±30 cents vibrato at ${rate} Hz even on "Zor" (±15)`, () => {
        const driver = readyDriver('hard');
        const result = driver.feed(1200, (t) =>
          voiced(52 + 0.3 * Math.sin((2 * Math.PI * rate * t) / 1000)),
        );
        expect(result?.kind).toBe('correct');
        if (result?.kind === 'correct') {
          expect(Math.abs(result.centsFromTarget)).toBeLessThan(8);
        }
      });
    }
  });

  describe('tolerance boundaries', () => {
    const cases: { tolerance: SingTolerance; outside: SingResult['kind'] }[] = [
      { tolerance: 'easy', outside: 'wrong-note' }, // beyond ±50 the nearest note is another one
      { tolerance: 'medium', outside: 'off-pitch' },
      { tolerance: 'hard', outside: 'off-pitch' },
    ];
    for (const { tolerance, outside } of cases) {
      const limit = SING_TOLERANCE_CENTS[tolerance];
      for (const sign of [-1, 1]) {
        const word = sign < 0 ? 'flat' : 'sharp';
        it(`${tolerance} (±${limit}): exactly ${limit} cents ${word} is right`, () => {
          const driver = readyDriver(tolerance);
          const result = driver.hold(52 + (sign * limit) / 100, 1000);
          expect(result?.kind).toBe('correct');
        });

        it(`${tolerance} (±${limit}): ${limit - 1} cents ${word} is right`, () => {
          const result = readyDriver(tolerance).hold(
            52 + (sign * (limit - 1)) / 100,
            1000,
          );
          expect(result?.kind).toBe('correct');
        });

        it(`${tolerance} (±${limit}): ${limit + 1} cents ${word} is "${outside}"`, () => {
          const driver = readyDriver(tolerance);
          const result = driver.hold(52 + (sign * (limit + 1)) / 100, 3000);
          expect(result?.kind).toBe(outside);
          if (result && 'centsFromTarget' in result) {
            expect(result.centsFromTarget).toBeCloseTo(sign * (limit + 1), 6);
          }
        });
      }
    }

    it('reports how far off an off-pitch note is, with the direction', () => {
      const result = readyDriver('medium').hold(51.6, 3000); // E3 − 40 cents
      expect(result?.kind).toBe('off-pitch');
      if (result?.kind === 'off-pitch') {
        expect(result.centsFromTarget).toBeCloseTo(-40, 6);
        expect(result.sungPitchClass).toBe(E);
      }
    });
  });

  describe('wrong note', () => {
    it('reports the note that was sung', () => {
      const result = readyDriver().hold(53, 3000); // F3
      expect(result?.kind).toBe('wrong-note');
      if (result?.kind === 'wrong-note') {
        expect(result.sungPitchClass).toBe(5);
        expect(result.sungMidi).toBe(53);
        expect(result.centsFromTarget).toBeCloseTo(100, 6);
      }
    });

    it('waits a moment before saying "wrong" so the singer can still slide to the right note', () => {
      const driver = readyDriver();
      expect(driver.hold(53, 900)).toBeNull(); // F, steady for 0.9 s: not decided yet
      expect(driver.hold(52, 600)?.kind).toBe('correct');
    });

    it('decides when the voice ends', () => {
      const driver = readyDriver();
      expect(driver.hold(55, 700)).toBeNull(); // G
      expect(driver.silence(600)?.kind).toBe('wrong-note');
    });
  });

  describe('no judgement possible', () => {
    it('too short a hold is never "right", even on the right note', () => {
      const driver = readyDriver();
      expect(driver.hold(52, SING_HOLD_MS - 4 * FRAME_MS)).toBeNull();
      const result = driver.silence(1000);
      expect(result?.kind).toBe('too-short');
      expect(driver.results.map((r) => r.kind)).not.toContain('correct');
    });

    it('a wandering pitch (a glide through the right note) is not "right"', () => {
      const driver = readyDriver();
      // C3 → A♭3 at 3 semitones per second, passing through E3
      driver.feed(2600, (_t, i) => voiced(48 + (3 * i * FRAME_MS) / 1000));
      driver.silence(600);
      expect(driver.results.map((r) => r.kind)).toEqual(['unsteady']);
    });

    it('a pitch jumping around the right note is not "right"', () => {
      const driver = readyDriver();
      driver.feed(2000, (_t, i) =>
        voiced(52 + (Math.floor(i / 4) % 2 ? 0.8 : -0.8)),
      );
      driver.silence(600);
      expect(driver.results.map((r) => r.kind)).toEqual(['unsteady']);
    });

    it('silence ends in "silence" after the timeout', () => {
      const driver = readyDriver();
      expect(driver.silence(SING_TIMEOUT_MS - 200)).toBeNull();
      expect(driver.silence(400)?.kind).toBe('silence');
    });

    it('unclear frames (low confidence or very quiet) never count', () => {
      const driver = readyDriver();
      driver.feed(3000, (_t, i) =>
        i % 2 ? voiced(52, 0.7) : voiced(52, 0.95, 0.002),
      );
      expect(driver.results).toEqual([]);
      expect(driver.judge.phase).toBe('ready');
    });

    it('gives only one result per attempt; restart() starts another one', () => {
      const driver = readyDriver();
      expect(driver.hold(53, 3000)?.kind).toBe('wrong-note');
      driver.hold(52, 2000);
      expect(driver.results.length).toBe(1);
      expect(driver.judge.phase).toBe('done');

      driver.judge.restart();
      driver.silence(SING_QUIET_MS + 2 * FRAME_MS);
      expect(driver.hold(52, 700)?.kind).toBe('correct');
      expect(driver.results.map((r) => r.kind)).toEqual([
        'wrong-note',
        'correct',
      ]);
    });
  });

  describe("guard against the app's own sound", () => {
    /** The app plays the target note E3 from t0 for `durationMs`, then it releases for 1 s. */
    function playing(driver: Driver, t0: number, durationMs: number) {
      const end = t0 + durationMs + 1000;
      driver.audibleUntil = (t) => (t < t0 + durationMs ? Infinity : end);
      return end;
    }

    it('ignores everything while the app plays and until its sound has ended', () => {
      const driver = newDriver('hard');
      const end = playing(driver, driver.time, 1500);
      // the microphone hears the piano note, then its release
      driver.hold(52, end - driver.time + SING_GUARD_MARGIN_MS - FRAME_MS);
      expect(driver.time).toBeLessThanOrEqual(end + SING_GUARD_MARGIN_MS);
      expect(driver.judge.phase).toBe('blocked');
      expect(driver.results).toEqual([]);
    });

    it('a tail that keeps ringing after the guard time never becomes a result (no fresh onset)', () => {
      const driver = newDriver('easy');
      const end = playing(driver, driver.time, 1500);
      // a long room echo / an unreported output latency: the note is still heard 2 s after "end"
      driver.hold(52, end - driver.time + 2000);
      expect(driver.judge.phase).toBe('waiting-quiet');
      driver.silence(SING_TIMEOUT_MS + 1000);
      expect(driver.results.map((r) => r.kind)).toEqual(['silence']);
    });

    it('needs a silence first: a singer who starts too early is asked to stop for a moment', () => {
      const driver = newDriver('easy');
      const end = playing(driver, driver.time, 1500);
      driver.silence(1500);
      // the user starts singing (right note) during the release and does not stop
      driver.hold(52, end - driver.time + 3000);
      expect(driver.results).toEqual([]);
      expect(driver.judge.needsSilence).toBeTrue();
      // stops for a moment, then sings again: now it counts
      driver.silence(SING_QUIET_MS + 2 * FRAME_MS);
      expect(driver.judge.phase).toBe('ready');
      expect(driver.hold(52, 700)?.kind).toBe('correct');
    });

    it('a replay while the user sings discards the attempt', () => {
      const driver = readyDriver();
      driver.hold(52, 300);
      const end = playing(driver, driver.time, 1500);
      driver.hold(52, end - driver.time + 1000); // heard together with the replay and its tail
      expect(driver.results).toEqual([]);
      driver.silence(SING_QUIET_MS + 2 * FRAME_MS);
      expect(driver.hold(52, 700)?.kind).toBe('correct');
    });

    it('after the tail and a silence, the right note counts', () => {
      const driver = newDriver('medium');
      const end = playing(driver, driver.time, 1500);
      driver.hold(52, end - driver.time); // the piano itself
      driver.silence(SING_GUARD_MARGIN_MS + SING_QUIET_MS + 200);
      expect(driver.judge.phase).toBe('ready');
      expect(driver.hold(40, 700)?.kind).toBe('correct'); // E2
    });

    it('after the tail and a silence, a wrong note is wrong', () => {
      const driver = newDriver('medium');
      const end = playing(driver, driver.time, 1500);
      driver.hold(52, end - driver.time);
      driver.silence(SING_GUARD_MARGIN_MS + SING_QUIET_MS + 200);
      expect(driver.hold(55, 3000)?.kind).toBe('wrong-note');
    });
  });
  describe('frame spacing (slow phones analyse less often)', () => {
    for (const frameMs of [40, 60, 80, 100]) {
      it(`judges a steady note at ${frameMs} ms between frames`, () => {
        const driver = newDriver('hard');
        driver.frameMs = frameMs;
        driver.silence(SING_QUIET_MS + 3 * frameMs);
        expect(driver.judge.phase).toBe('ready');
        driver.hold(52, SING_HOLD_MS + 3 * frameMs);
        expect(driver.results.map((r) => r.kind)).toEqual(['correct']);
        expect(driver.judge.frameMs).toBe(frameMs);
      });

      it(`judges a vibrato note at ${frameMs} ms between frames`, () => {
        const driver = newDriver('medium');
        driver.frameMs = frameMs;
        driver.silence(SING_QUIET_MS + 3 * frameMs);
        driver.feed(1500, (t) =>
          voiced(52 + 0.3 * Math.sin((2 * Math.PI * 5.5 * t) / 1000)),
        );
        expect(driver.results.map((r) => r.kind)).toEqual(['correct']);
      });

      it(`still rejects a glide and a short note at ${frameMs} ms between frames`, () => {
        const glide = newDriver();
        glide.frameMs = frameMs;
        glide.silence(SING_QUIET_MS + 3 * frameMs);
        glide.feed(2600, (t) => voiced(48 + (3 * (t - 1000)) / 1000));
        glide.silence(600);
        expect(glide.results.map((r) => r.kind)).not.toContain('correct');

        const short = newDriver();
        short.frameMs = frameMs;
        short.silence(SING_QUIET_MS + 3 * frameMs);
        short.hold(52, SING_HOLD_MS - 2 * frameMs);
        short.silence(800);
        expect(short.results.map((r) => r.kind)).toEqual(['too-short']);
      });
    }
  });

  describe('a device that analyses too rarely', () => {
    for (const frameMs of [SING_MAX_FRAME_MS + 20, 170, 250]) {
      it(`refuses to judge at ${frameMs} ms between frames (too little of the voice is analysed)`, () => {
        const driver = newDriver();
        driver.frameMs = frameMs;
        driver.silence(1000);
        expect(driver.judge.isTooSlow).toBeTrue();
        driver.hold(52, 3000);
        driver.silence(2000);
        expect(driver.results).toEqual([]);
        expect(driver.judge.phase).toBe('blocked');
      });
    }

    it('judges again once the frames come often enough', () => {
      const driver = newDriver();
      driver.frameMs = 170;
      driver.silence(1000);
      expect(driver.judge.isTooSlow).toBeTrue();
      driver.frameMs = 40;
      driver.silence(1500);
      expect(driver.judge.isTooSlow).toBeFalse();
      expect(driver.hold(52, 700)?.kind).toBe('correct');
    });
  });

  describe('timeout', () => {
    it('does not cut off a voice that starts just before the timeout', () => {
      const driver = readyDriver();
      expect(driver.silence(SING_TIMEOUT_MS - 300)).toBeNull();
      expect(driver.hold(52, 700)?.kind).toBe('correct');
      expect(driver.results.length).toBe(1);
    });

    it('a wrong note started just before the timeout is still heard to the end', () => {
      const driver = readyDriver();
      driver.silence(SING_TIMEOUT_MS - 300);
      driver.hold(55, 3000);
      expect(driver.results.map((r) => r.kind)).toEqual(['wrong-note']);
    });

    it('a voice that never becomes steady ends the attempt a few seconds after the timeout', () => {
      const driver = readyDriver();
      driver.feed(SING_TIMEOUT_MS + SING_TIMEOUT_EXTENSION_MS + 400, (_t, i) =>
        voiced(52 + (Math.floor(i / 4) % 2 ? 0.8 : -0.8)),
      );
      expect(driver.results.map((r) => r.kind)).toEqual(['unsteady']);
    });
  });

  describe('a constant sound in the room ("Yine de dinle")', () => {
    /** A hum that keeps the judge waiting for silence until it offers to listen anyway. */
    function stuckOnHum(midi: number, rms = 0.05): Driver {
      const driver = newDriver('medium');
      driver.feed(SING_STUCK_WAITING_MS + 200, () => voiced(midi, 0.95, rms));
      expect(driver.judge.isStuckWaitingForQuiet).toBeTrue();
      expect(driver.judge.listenAnyway()).toBeTrue();
      return driver;
    }

    it('the hum itself is never judged, even 10 cents from the target', () => {
      const driver = stuckOnHum(52.1);
      driver.feed(SING_TIMEOUT_MS + 1000, () => voiced(52.1));
      expect(driver.results.map((r) => r.kind)).toEqual(['silence']);
    });

    it('a hum at a fifth from the target is not a wrong note', () => {
      const driver = stuckOnHum(59); // B against E
      driver.feed(SING_TIMEOUT_MS + 1000, (_t, i) =>
        voiced(59 + (i % 2 ? 0.05 : -0.05), 0.95, 0.05 * (i % 3 ? 1 : 1.3)),
      );
      expect(driver.results.map((r) => r.kind)).toEqual(['silence']);
    });

    it('the user singing the hummed note clearly louder is judged', () => {
      const driver = stuckOnHum(52.1);
      driver.feed(400, () => voiced(52.1));
      driver.feed(800, () => voiced(52, 0.95, 0.15)); // ~+10 dB
      expect(driver.results.map((r) => r.kind)).toEqual(['correct']);
    });

    it('after the hum stops, the user is judged as usual (also at the same level)', () => {
      const driver = stuckOnHum(52.1);
      driver.silence(500);
      driver.hold(52, 800);
      expect(driver.results.map((r) => r.kind)).toEqual(['correct']);
    });

    it('a different note sung over the hum is judged', () => {
      const driver = stuckOnHum(59);
      driver.hold(52, 800);
      expect(driver.results.map((r) => r.kind)).toEqual(['correct']);
    });

    it('waiting for silence that never comes is reported, and listening can start anyway', () => {
      const driver = newDriver();
      expect(driver.judge.listenAnyway()).toBeFalse(); // nothing heard yet
      driver.hold(43, SING_STUCK_WAITING_MS - 200); // a G2 hum
      expect(driver.judge.phase).toBe('waiting-quiet');
      expect(driver.judge.isStuckWaitingForQuiet).toBeFalse();
      driver.hold(43, 400);
      expect(driver.judge.isStuckWaitingForQuiet).toBeTrue();
      expect(driver.judge.listenAnyway()).toBeTrue();
      expect(driver.judge.phase).toBe('ready');
      driver.hold(52, 800); // the user sings E over (louder than) the hum
      expect(driver.results.map((r) => r.kind)).toEqual(['correct']);
    });

    it("cannot skip the app's own sound: not while it plays, and a new playback blocks again", () => {
      const driver = newDriver();
      driver.audibleUntil = () => Infinity;
      driver.hold(52, SING_STUCK_WAITING_MS + 1000);
      expect(driver.judge.phase).toBe('blocked');
      expect(driver.judge.isStuckWaitingForQuiet).toBeFalse();
      expect(driver.judge.listenAnyway()).toBeFalse();

      const end = driver.time;
      driver.audibleUntil = () => end;
      driver.hold(43, SING_GUARD_MARGIN_MS + SING_STUCK_WAITING_MS + 200);
      expect(driver.judge.listenAnyway()).toBeTrue();
      driver.audibleUntil = () => Infinity; // "Tekrar dinle"
      driver.hold(52, 2000);
      expect(driver.judge.phase).toBe('blocked');
      expect(driver.results).toEqual([]);
    });
  });
});
