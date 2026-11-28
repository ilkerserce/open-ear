import {
  CURRICULUM,
  CurriculumStep,
  DEFAULT_UNLOCK_RULE,
  STRICT_UNLOCK_RULE,
  routeForExercise,
  routeOf,
} from './curriculum';
import {
  ExerciseSnapshot,
  LONG_GAP_DAYS,
  MAX_BLOCKS,
  MIN_BLOCKS,
  PlanInputs,
  UNLOCK_MIN_ACCURACY,
  UNLOCK_MIN_QUESTIONS,
  WEAK_MIN_QUESTIONS,
  blockProgress,
  carryOverBaselines,
  findCurriculumPosition,
  generatePlan,
  clampBaselines,
  hasInvalidBaseline,
  haveSameExercises,
  isResetMarkerChanged,
  isSolid,
  isWeak,
} from './plan.logic';
import { DailyPlan, PlanBlock } from './plan.model';

const NOW = new Date(2024, 5, 10, 12, 0, 0);
const DAY = 86_400_000;

const ALL_IDS = CURRICULUM.map((s) => s.exerciseId);

/** Snapshot helper: questions/accuracy in the last 7 and 14 days, last practised N days ago. */
function snap(opts: {
  q7?: number;
  acc7?: number;
  q14?: number;
  acc14?: number;
  /** Distinct practised days (default: 5 / 6 when there are questions). */
  d7?: number;
  d14?: number;
  daysAgo?: number | null;
}): ExerciseSnapshot {
  const q7 = opts.q7 ?? 0;
  const acc7 = opts.acc7 ?? 0.7;
  const q14 = opts.q14 ?? q7;
  const acc14 = opts.acc14 ?? acc7;
  const daysAgo = opts.daysAgo === undefined ? 0 : opts.daysAgo;
  return {
    last7: {
      questions: q7,
      accuracy: q7 > 0 ? acc7 : null,
      practiceDays: opts.d7 ?? (q7 > 0 ? 5 : 0),
    },
    last14: {
      questions: q14,
      accuracy: q14 > 0 ? acc14 : null,
      practiceDays: opts.d14 ?? (q14 > 0 ? 6 : 0),
    },
    lastPracticedAt: daysAgo === null ? null : NOW.getTime() - daysAgo * DAY,
  };
}

/** Meets every unlock rule (default and strict). */
function solid(daysAgo = 1): ExerciseSnapshot {
  return snap({ q7: 60, acc7: 0.9, q14: 120, acc14: 0.9, daysAgo });
}

function inputs(overrides: Partial<PlanInputs> = {}): PlanInputs {
  return {
    today: '2024-06-10',
    nowMs: NOW.getTime(),
    targetMinutes: 15,
    snapshots: {},
    todayQuestions: {},
    hasAnyData: true,
    passedIds: [],
    availableIds: ALL_IDS,
    variation: 0,
    ...overrides,
  };
}

function ids(blocks: PlanBlock[]): string[] {
  return blocks.map((b) => b.exerciseId);
}

function kinds(blocks: PlanBlock[]): string[] {
  return blocks.map((b) => b.kind);
}

describe('daily plan generation', () => {
  describe('curriculum data', () => {
    it('has unique ids and Turkish why-texts for every step', () => {
      expect(new Set(ALL_IDS).size).toBe(ALL_IDS.length);
      for (const step of CURRICULUM) {
        expect(step.why.length).toBeGreaterThan(10);
        expect(step.secondsPerQuestion).toBeGreaterThan(0);
      }
    });

    it('starts with Dizi Dereceleri, then Aralıklar, Akor Fonksiyonları, Ritim', () => {
      expect(ALL_IDS.slice(0, 4)).toEqual([
        'noteInKey',
        'interval',
        'chordInKey',
        'rhythm',
      ]);
    });
  });

  describe('no data yet (starter plan)', () => {
    const { plan } = generatePlan(inputs({ hasAnyData: false }));

    it('starts with Dizi Dereceleri, a rhythm block and a peek at the next topic', () => {
      expect(ids(plan.blocks)).toEqual(['noteInKey', 'rhythm', 'interval']);
      expect(kinds(plan.blocks)).toEqual(['main', 'variety', 'preview']);
    });

    it('is a friendly starter with a settings hint', () => {
      expect(plan.blocks[0].reason).toContain('Kolay bir başlangıç');
      expect(plan.blocks[0].hint).toContain('Do, Re, Mi');
    });

    it('ignores stale passed steps when there is no data any more', () => {
      const result = generatePlan(
        inputs({ hasAnyData: false, passedIds: ['noteInKey', 'interval'] }),
      );
      expect(result.plan.blocks[0].exerciseId).toBe('noteInKey');
      expect(result.passedIds).toEqual([]);
    });
  });

  describe('a beginner mid-way', () => {
    const result = generatePlan(
      inputs({
        snapshots: { noteInKey: snap({ q7: 25, acc7: 0.7, daysAgo: 0 }) },
      }),
    );

    it('continues the current step, adds rhythm and a preview', () => {
      expect(ids(result.plan.blocks)).toEqual(['noteInKey', 'rhythm', 'interval']);
      expect(result.plan.blocks[0].reason).toBe(CURRICULUM[0].why);
    });

    it('does not unlock anything yet', () => {
      expect(result.passedIds).toEqual([]);
    });

    it('gives each block a positive multiple-of-5 question count', () => {
      for (const block of result.plan.blocks) {
        expect(block.questions).toBeGreaterThanOrEqual(5);
        expect(block.questions % 5).toBe(0);
      }
    });

    it('records how many questions were already answered today as the baseline', () => {
      const withBaseline = generatePlan(
        inputs({
          snapshots: { noteInKey: snap({ q7: 25 }) },
          todayQuestions: { noteInKey: 12, rhythm: 3 },
        }),
      );
      expect(withBaseline.plan.blocks.map((b) => b.baseline)).toEqual([12, 3, 0]);
    });
  });

  describe('unlock thresholds', () => {
    function mainFor(snapshot: ExerciseSnapshot) {
      return generatePlan(inputs({ snapshots: { noteInKey: snapshot } })).plan
        .blocks[0].exerciseId;
    }

    /** Steps that start with a narrow settings hint use the strict rule. */
    describe('strict rule (noteInKey starts with only Do, Re, Mi)', () => {
      const rule = STRICT_UNLOCK_RULE;
      const exactly = {
        q7: 20,
        acc7: 0.9,
        q14: rule.minQuestions,
        acc14: rule.minAccuracy,
        d14: rule.minPracticeDays,
      };

      it('is stricter than the default rule', () => {
        expect(rule.minQuestions).toBeGreaterThan(DEFAULT_UNLOCK_RULE.minQuestions);
        expect(rule.minAccuracy).toBeGreaterThan(DEFAULT_UNLOCK_RULE.minAccuracy);
        expect(rule.windowDays).toBeGreaterThan(DEFAULT_UNLOCK_RULE.windowDays);
        expect(CURRICULUM[0].unlock).toBe(STRICT_UNLOCK_RULE);
      });

      it('unlocks at exactly the required questions, accuracy and days', () => {
        expect(mainFor(snap(exactly))).toBe('interval');
      });

      it('does not unlock one question short', () => {
        expect(mainFor(snap({ ...exactly, q14: rule.minQuestions - 1 }))).toBe(
          'noteInKey',
        );
      });

      it('does not unlock just below the accuracy threshold', () => {
        expect(mainFor(snap({ ...exactly, acc14: rule.minAccuracy - 0.01 }))).toBe(
          'noteInKey',
        );
      });

      it('does not unlock when it was all crammed into too few days', () => {
        expect(mainFor(snap({ ...exactly, d14: rule.minPracticeDays - 1 }))).toBe(
          'noteInKey',
        );
      });

      it('the old easy bar (40 questions at 80% in a week) no longer unlocks it', () => {
        expect(
          mainFor(snap({ q7: 40, acc7: 0.8, q14: 40, acc14: 0.8, d7: 3 })),
        ).toBe('noteInKey');
      });

      it('suggests widening the settings when doing very well but not unlocked', () => {
        const { plan } = generatePlan(
          inputs({
            snapshots: {
              noteInKey: snap({ q7: 30, acc7: 0.95, q14: 60, acc14: 0.95 }),
            },
          }),
        );
        expect(plan.blocks[0].exerciseId).toBe('noteInKey');
        expect(plan.blocks[0].reason).toContain('Ayarlardan yeni seçenekler');
        expect(plan.blocks[0].hint).toContain('rahatlayınca');
      });
    });

    describe('default rule (e.g. Akor Türleri)', () => {
      // (the optional sing steps in between are not needed)
      const passedIds = ['noteInKey', 'interval', 'chordInKey', 'rhythm'];
      function mainForChordType(snapshot: ExerciseSnapshot) {
        return generatePlan(
          inputs({ passedIds, snapshots: { chordTypeInKey: snapshot } }),
        ).plan.blocks[0].exerciseId;
      }

      it('unlocks at exactly the required questions and accuracy in 7 days', () => {
        expect(
          mainForChordType(
            snap({ q7: UNLOCK_MIN_QUESTIONS, acc7: UNLOCK_MIN_ACCURACY }),
          ),
        ).toBe('commonChordProgression');
      });

      it('does not unlock one question short', () => {
        expect(
          mainForChordType(snap({ q7: UNLOCK_MIN_QUESTIONS - 1, acc7: 0.95 })),
        ).toBe('chordTypeInKey');
      });

      it('does not unlock just below the accuracy threshold', () => {
        expect(mainForChordType(snap({ q7: 100, acc7: 0.79 }))).toBe(
          'chordTypeInKey',
        );
      });

      it('only looks at the last 7 days (older data is ignored)', () => {
        expect(
          mainForChordType(snap({ q7: 10, acc7: 1, q14: 200, acc14: 0.95 })),
        ).toBe('chordTypeInKey');
      });
    });

    it('unlocks strictly in order: a solid later step does not skip an unsolid earlier one', () => {
      const result = generatePlan(
        inputs({
          snapshots: {
            noteInKey: snap({ q7: 30, acc7: 0.9 }),
            interval: solid(),
            chordInKey: solid(),
          },
        }),
      );
      expect(result.plan.blocks[0].exerciseId).toBe('noteInKey');
    });

    it('can unlock several steps at once and remembers them', () => {
      const result = generatePlan(
        inputs({
          snapshots: { noteInKey: solid(), interval: solid() },
        }),
      );
      expect(result.plan.blocks[0].exerciseId).toBe('chordInKey');
      expect(result.passedIds).toEqual(['noteInKey', 'interval']);
    });

    it('never moves back once a step has been passed', () => {
      const result = generatePlan(
        inputs({
          passedIds: ['noteInKey'],
          // no recent practice at all on the passed step
          snapshots: { noteInKey: snap({ q7: 0, daysAgo: 20 }) },
        }),
      );
      expect(result.plan.blocks[0].exerciseId).toBe('interval');
      expect(result.passedIds).toEqual(['noteInKey']);
    });

    it('isSolid / isWeak use the documented thresholds', () => {
      expect(isSolid(snap({ q7: 40, acc7: 0.8 }))).toBeTrue();
      expect(isSolid(snap({ q7: 0 }))).toBeFalse();
      expect(isSolid(snap({ q7: 40, acc7: 0.8, d7: 0 }))).toBeFalse();
      expect(isWeak(snap({ q14: WEAK_MIN_QUESTIONS, acc14: 0.64 }))).toBeTrue();
      expect(isWeak(snap({ q14: WEAK_MIN_QUESTIONS, acc14: 0.65 }))).toBeFalse();
      expect(isWeak(snap({ q14: WEAK_MIN_QUESTIONS - 1, acc14: 0.1 }))).toBeFalse();
    });
  });

  describe('a weak exercise', () => {
    const base = {
      passedIds: ['noteInKey'],
      snapshots: {
        noteInKey: snap({ q7: 5, acc7: 0.5, q14: 30, acc14: 0.5, daysAgo: 1 }),
        interval: snap({ q7: 12, acc7: 0.8, daysAgo: 0 }),
      },
    };

    it('reviews an earlier exercise with low first-try accuracy and enough data', () => {
      const { plan } = generatePlan(inputs(base));
      expect(plan.blocks[0].exerciseId).toBe('interval');
      expect(plan.blocks[1]).toEqual(
        jasmine.objectContaining({ exerciseId: 'noteInKey', kind: 'weak' }),
      );
      expect(plan.blocks[1].reason).toContain('%50');
    });

    it('ignores low accuracy when there is too little data', () => {
      const { plan } = generatePlan(
        inputs({
          ...base,
          snapshots: {
            ...base.snapshots,
            noteInKey: snap({ q14: 19, acc14: 0.2, q7: 0, daysAgo: 1 }),
          },
        }),
      );
      expect(kinds(plan.blocks)).not.toContain('weak');
    });

    it('picks the weakest of several weak exercises', () => {
      const { plan } = generatePlan(
        inputs({
          passedIds: ['noteInKey', 'interval'],
          snapshots: {
            noteInKey: snap({ q14: 30, acc14: 0.6, daysAgo: 1 }),
            interval: snap({ q14: 30, acc14: 0.4, daysAgo: 1 }),
            chordInKey: snap({ q14: 10, acc14: 0.7, daysAgo: 0 }),
          },
        }),
      );
      const weak = plan.blocks.filter((b) => b.kind === 'weak');
      expect(weak.map((b) => b.exerciseId)).toEqual(['interval']);
    });

    it('does not recommend a weak exercise the user has not unlocked yet', () => {
      const { plan } = generatePlan(
        inputs({
          snapshots: {
            noteInKey: snap({ q7: 10, acc7: 0.7 }),
            chordInKey: snap({ q14: 50, acc14: 0.2 }),
          },
        }),
      );
      expect(ids(plan.blocks)).not.toContain('chordInKey');
    });

    it('softens the main block text when the main exercise itself is weak', () => {
      const { plan } = generatePlan(
        inputs({
          snapshots: { noteInKey: snap({ q7: 25, acc7: 0.5, daysAgo: 0 }) },
        }),
      );
      expect(plan.blocks[0].kind).toBe('main');
      expect(plan.blocks[0].reason).toContain('zorlanıyorsun');
      expect(kinds(plan.blocks)).not.toContain('weak');
    });
  });

  describe('long gaps and spaced review', () => {
    it('adds a review block for a passed exercise not practised for 3+ days', () => {
      const { plan } = generatePlan(
        inputs({
          passedIds: ['noteInKey'],
          snapshots: {
            noteInKey: snap({ q7: 0, daysAgo: 5 }),
            interval: snap({ q7: 10, daysAgo: 0 }),
          },
        }),
      );
      expect(plan.blocks[1]).toEqual(
        jasmine.objectContaining({ exerciseId: 'noteInKey', kind: 'review' }),
      );
      expect(plan.blocks[1].reason).toContain('5 gündür');
    });

    it('does not review something practised 2 days ago', () => {
      const { plan } = generatePlan(
        inputs({
          passedIds: ['noteInKey'],
          snapshots: {
            noteInKey: snap({ q7: 0, daysAgo: 2 }),
            interval: snap({ q7: 10, daysAgo: 0 }),
          },
        }),
      );
      expect(kinds(plan.blocks)).not.toContain('review');
    });

    it('starts gently after a long break on the current step', () => {
      const { plan } = generatePlan(
        inputs({
          snapshots: { noteInKey: snap({ q7: 0, q14: 0, daysAgo: LONG_GAP_DAYS + 3 }) },
        }),
      );
      expect(plan.blocks[0].exerciseId).toBe('noteInKey');
      expect(plan.blocks[0].reason).toContain('10 gündür çalışmadın');
      expect(plan.blocks[0].reason).toContain('Kolay başla');
    });

    it('reviews the stalest exercise first and rotates with the variation', () => {
      const snapshots = {
        noteInKey: snap({ daysAgo: 10 }),
        interval: snap({ daysAgo: 6 }),
        chordInKey: snap({ q7: 5, daysAgo: 0 }),
      };
      const passedIds = ['noteInKey', 'interval'];
      const first = generatePlan(inputs({ snapshots, passedIds, variation: 0 }));
      const second = generatePlan(inputs({ snapshots, passedIds, variation: 1 }));
      const review = (r: ReturnType<typeof generatePlan>) =>
        r.plan.blocks.find((b) => b.kind === 'review')?.exerciseId;
      expect(review(first)).toBe('noteInKey');
      expect(review(second)).toBe('interval');
    });
  });

  describe('everything solid', () => {
    it('refreshes the least recently practised exercise', () => {
      const snapshots: Record<string, ExerciseSnapshot> = {};
      // (an optional step is never the main block: pick a mandatory one)
      const stale = ALL_IDS.filter(
        (id) => !CURRICULUM.find((s) => s.exerciseId === id)!.optional,
      )[4];
      ALL_IDS.forEach((id) => {
        snapshots[id] = solid(id === stale ? 9 : 1);
      });
      const { plan } = generatePlan(inputs({ snapshots }));
      expect(plan.blocks[0].exerciseId).toBe(stale);
      expect(plan.blocks[0].reason).toContain('sağlamsın');
      expect(plan.blocks.length).toBeGreaterThanOrEqual(MIN_BLOCKS);
    });
  });

  describe('plan shape', () => {
    const scenarios: Array<[string, Partial<PlanInputs>]> = [
      ['no data', { hasAnyData: false }],
      [
        'mid-way',
        { snapshots: { noteInKey: snap({ q7: 20, acc7: 0.7 }) } },
      ],
      [
        'advanced with weak and stale',
        {
          passedIds: ['noteInKey', 'interval', 'chordInKey'],
          snapshots: {
            noteInKey: snap({ q14: 30, acc14: 0.3, daysAgo: 8 }),
            interval: snap({ daysAgo: 6 }),
            chordInKey: snap({ daysAgo: 4 }),
            rhythm: snap({ q7: 5, daysAgo: 4 }),
          },
        },
      ],
    ];

    for (const [name, overrides] of scenarios) {
      it(`${name}: 3 or 4 blocks, unique exercises, available ids only`, () => {
        const { plan } = generatePlan(inputs(overrides));
        expect(plan.blocks.length).toBeGreaterThanOrEqual(3);
        expect(plan.blocks.length).toBeLessThanOrEqual(4);
        expect(new Set(ids(plan.blocks)).size).toBe(plan.blocks.length);
        for (const block of plan.blocks) {
          expect(ALL_IDS).toContain(block.exerciseId);
          expect(block.reason.length).toBeGreaterThan(0);
        }
        expect(plan.blocks[0].kind).toBe('main');
      });
    }

    it('scales the question counts with the daily target', () => {
      const total = (minutes: 10 | 15 | 20) =>
        generatePlan(inputs({ targetMinutes: minutes, hasAnyData: false }))
          .plan.blocks.reduce((sum, b) => sum + b.questions, 0);
      expect(total(10)).toBeLessThan(total(15));
      expect(total(15)).toBeLessThan(total(20));
    });

    it('roughly fills the target time', () => {
      for (const minutes of [10, 15, 20] as const) {
        const { plan } = generatePlan(
          inputs({
            targetMinutes: minutes,
            snapshots: { noteInKey: snap({ q7: 20 }) },
          }),
        );
        const seconds = plan.blocks.reduce((sum, b) => {
          const step = CURRICULUM.find((s) => s.exerciseId === b.exerciseId)!;
          return sum + b.questions * step.secondsPerQuestion;
        }, 0);
        expect(seconds / 60).toBeGreaterThan(minutes * 0.7);
        expect(seconds / 60).toBeLessThan(minutes * 1.35);
      }
    });
  });

  describe('availability and extensibility', () => {
    it('skips curriculum steps whose exercise does not exist on this platform', () => {
      const { plan } = generatePlan(
        inputs({
          hasAnyData: false,
          availableIds: ['interval', 'rhythm', 'chordInKey'],
        }),
      );
      expect(plan.blocks[0].exerciseId).toBe('interval');
      expect(ids(plan.blocks)).not.toContain('noteInKey');
    });

    it('returns an empty plan when nothing in the curriculum is available', () => {
      const { plan } = generatePlan(inputs({ availableIds: [] }));
      expect(plan.blocks).toEqual([]);
    });

    it('picks up a new curriculum step added in the middle without other changes', () => {
      const newStep: CurriculumStep = {
        exerciseId: 'soyle',
        why: 'Notayı sesinle söylemeyi öğretir.',
        secondsPerQuestion: 20,
      };
      const curriculum = [CURRICULUM[0], newStep, ...CURRICULUM.slice(1)];
      const result = generatePlan(
        inputs({
          curriculum,
          availableIds: [...ALL_IDS, 'soyle'],
          // user already passed the first step before the new one existed
          passedIds: ['noteInKey'],
          snapshots: { noteInKey: snap({ q7: 0, daysAgo: 1 }) },
        }),
      );
      expect(result.plan.blocks[0].exerciseId).toBe('soyle');
      expect(findCurriculumPosition(inputs({ curriculum, availableIds: ALL_IDS })).steps
        .length).toBe(CURRICULUM.length);
    });
  });

  describe('determinism', () => {
    it('produces the identical plan for identical inputs', () => {
      const make = () =>
        inputs({
          passedIds: ['noteInKey'],
          todayQuestions: { interval: 4 },
          snapshots: {
            noteInKey: snap({ q14: 30, acc14: 0.5, daysAgo: 4 }),
            interval: snap({ q7: 12, daysAgo: 0 }),
            rhythm: snap({ q7: 3, daysAgo: 5 }),
          },
        });
      expect(generatePlan(make())).toEqual(generatePlan(make()));
    });

    it('does not mutate its inputs', () => {
      const input = inputs({ snapshots: { noteInKey: solid() } });
      const copy = JSON.parse(JSON.stringify(input));
      generatePlan(input);
      expect(JSON.parse(JSON.stringify(input))).toEqual(copy);
    });
  });

  describe('hints', () => {
    it('are progressive: narrow start plus a prompt to widen later', () => {
      for (const step of CURRICULUM.filter((s) => s.hint)) {
        expect(step.hint).toContain('rahatlayınca');
      }
    });

    it('every step with a narrow-start hint uses the strict unlock rule', () => {
      for (const step of CURRICULUM.filter((s) => s.hint)) {
        expect(step.unlock).toBe(STRICT_UNLOCK_RULE);
      }
    });
  });

  describe('routes', () => {
    it('defaults to /exercise/<id> and honours a custom route', () => {
      const step: CurriculumStep = {
        exerciseId: 'soyle',
        why: 'x',
        secondsPerQuestion: 10,
        route: '/soyle',
        title: 'Söyle',
      };
      expect(routeOf(CURRICULUM[0])).toBe('/exercise/noteInKey');
      expect(routeOf(step)).toBe('/soyle');
      expect(routeForExercise('soyle', [step])).toBe('/soyle');
      expect(routeForExercise('interval')).toBe('/exercise/interval');
      expect(routeForExercise('unknown')).toBe('/exercise/unknown');
    });
  });

  describe('progress reset detection (explicit marker only)', () => {
    it('is not a reset when no marker was stored yet (old plan state): adopt the current one', () => {
      expect(isResetMarkerChanged(null, 0)).toBeFalse();
      expect(isResetMarkerChanged(null, 3)).toBeFalse();
    });

    it('is not a reset while the marker is unchanged', () => {
      expect(isResetMarkerChanged(0, 0)).toBeFalse();
      expect(isResetMarkerChanged(2, 2)).toBeFalse();
    });

    it('is a reset when the marker changed', () => {
      expect(isResetMarkerChanged(0, 1)).toBeTrue();
      expect(isResetMarkerChanged(2, 3)).toBeTrue();
    });
  });

  describe('display safeguard for baselines', () => {
    const plan = {
      day: '2024-06-10',
      createdAt: 1,
      targetMinutes: 15,
      variation: 0,
      blocks: [
        { exerciseId: 'a', kind: 'main', questions: 25, reason: 'x', baseline: 30 },
        { exerciseId: 'b', kind: 'variety', questions: 10, reason: 'x', baseline: 4 },
      ],
    } as DailyPlan;

    it('detects a block whose count today is below its baseline', () => {
      expect(hasInvalidBaseline(plan, { a: 0, b: 4 })).toBeTrue();
      expect(hasInvalidBaseline(plan, { a: 30, b: 4 })).toBeFalse();
    });

    it('uses baseline 0 only for the affected block and leaves the rest alone', () => {
      const fixed = clampBaselines(plan, { a: 10, b: 6 });
      expect(fixed.blocks.map((b) => b.baseline)).toEqual([0, 4]);
      expect(fixed.blocks.map((b) => b.questions)).toEqual([25, 10]);
    });

    it('returns the very same plan when nothing needs fixing', () => {
      expect(clampBaselines(plan, { a: 30, b: 4 })).toBe(plan);
    });
  });

  describe('regenerating on the same day', () => {
    const block = (
      exerciseId: string,
      questions: number,
      baseline: number,
    ): PlanBlock => ({ exerciseId, kind: 'main', questions, reason: 'x', baseline });
    const plan = (...blocks: PlanBlock[]): DailyPlan => ({
      day: '2024-06-10',
      createdAt: 1,
      targetMinutes: 15,
      variation: 0,
      blocks,
    });

    it('keeps the old baseline for exercises that were already in the plan', () => {
      const previous = plan(block('a', 25, 10), block('b', 20, 0));
      const next = plan(block('a', 30, 99), block('c', 5, 7));
      const result = carryOverBaselines(next, previous, { a: 15, b: 0, c: 7 });
      expect(result.blocks.map((b) => b.baseline)).toEqual([10, 7]);
    });

    it('keeps the old question count of a block that was already complete', () => {
      const previous = plan(block('a', 25, 10), block('b', 20, 0));
      const next = plan(block('a', 30, 99), block('b', 25, 99));
      // a: 40 - 10 = 30 >= 25 complete; b: 5 of 20 not complete
      const result = carryOverBaselines(next, previous, { a: 40, b: 5 });
      expect(result.blocks.map((b) => b.questions)).toEqual([25, 25]);
    });

    it('compares plans by their set of exercises', () => {
      expect(haveSameExercises(plan(block('a', 1, 0), block('b', 1, 0)), plan(block('b', 9, 0), block('a', 9, 0)))).toBeTrue();
      expect(haveSameExercises(plan(block('a', 1, 0)), plan(block('b', 1, 0)))).toBeFalse();
    });
  });

  describe('block progress', () => {
    const block: PlanBlock = {
      exerciseId: 'interval',
      kind: 'main',
      questions: 15,
      reason: 'x',
      baseline: 10,
    };

    it('counts only questions answered after the plan was created', () => {
      expect(blockProgress(block, 10)).toEqual({ done: 0, complete: false });
      expect(blockProgress(block, 17)).toEqual({ done: 7, complete: false });
    });

    it('is complete exactly at the target and caps the count', () => {
      expect(blockProgress(block, 25)).toEqual({ done: 15, complete: true });
      expect(blockProgress(block, 80)).toEqual({ done: 15, complete: true });
    });

    it('never goes negative (e.g. progress data was reset)', () => {
      expect(blockProgress(block, 0)).toEqual({ done: 0, complete: false });
    });
  });
  describe('optional steps (e.g. the "Söyle" exercises, which need the microphone)', () => {
    const OPTIONAL_IDS = CURRICULUM.filter((s) => s.optional).map(
      (s) => s.exerciseId,
    );
    const MANDATORY_IDS = ALL_IDS.filter((id) => !OPTIONAL_IDS.includes(id));
    const snapshotsOf = (
      exerciseIds: string[],
      make: (id: string) => ExerciseSnapshot,
    ) =>
      exerciseIds.reduce<{ [id: string]: ExerciseSnapshot }>(
        (all, id) => ({ ...all, [id]: make(id) }),
        {},
      );

    it('the sing exercises (and Ses Eğitimi) are optional steps', () => {
      expect(OPTIONAL_IDS).toEqual(['singBack', 'voiceTraining', 'singDegree']);
    });

    it('a user who never sings still unlocks Akor Türleri and everything after it', () => {
      // every mandatory step solid, the sing steps never practised
      const snapshots = snapshotsOf(MANDATORY_IDS, () => solid());
      const position = findCurriculumPosition(inputs({ snapshots }));
      expect(position.allSolid).toBeTrue();
      expect(position.passedIds).toEqual(MANDATORY_IDS);

      // step by step: rhythm solid → Akor Türleri is next (Duyduğunu Söyle is skipped)
      const upToRhythm = snapshotsOf(
        ['noteInKey', 'interval', 'chordInKey', 'rhythm'],
        () => solid(),
      );
      const plan = generatePlan(inputs({ snapshots: upToRhythm })).plan;
      expect(plan.blocks[0].exerciseId).toBe('chordTypeInKey');
      expect(plan.blocks[0].kind).toBe('main');
      // Akor Türleri solid → Ortak Akor Dizileri (Dereceyi Söyle is skipped)
      const next = generatePlan(
        inputs({
          snapshots: { ...upToRhythm, chordTypeInKey: solid() },
        }),
      ).plan;
      expect(next.blocks[0].exerciseId).toBe('commonChordProgression');
    });

    it('appears as an optional side block once the mandatory steps before it are passed, never earlier', () => {
      const before = generatePlan(
        inputs({
          snapshots: {
            noteInKey: solid(),
            interval: solid(),
            chordInKey: snap({ q7: 10, daysAgo: 0 }),
          },
        }),
      ).plan;
      expect(ids(before.blocks)).not.toContain('singBack');
      expect(ids(before.blocks)).not.toContain('singDegree');

      const reached = generatePlan(
        inputs({
          passedIds: ['noteInKey', 'interval', 'chordInKey', 'rhythm'],
          snapshots: { chordTypeInKey: snap({ q7: 10, daysAgo: 0 }) },
        }),
      ).plan;
      const side = reached.blocks.find((b) => b.exerciseId === 'singBack')!;
      expect(side).toBeDefined();
      expect(side.kind).toBe('side');
      expect(side.optional).toBeTrue();
      expect(side.reason).toContain('İsteğe bağlı');
      expect(reached.blocks.length).toBeLessThanOrEqual(MAX_BLOCKS);
      expect(reached.blocks.length).toBeGreaterThanOrEqual(MIN_BLOCKS);
      expect(ids(reached.blocks)).not.toContain('singDegree'); // not reached yet
    });

    it('never becomes the main block, not even when everything is solid or it is weak', () => {
      const allSolid = snapshotsOf(ALL_IDS, (id) =>
        solid(OPTIONAL_IDS.includes(id) ? 30 : 1),
      );
      const cases = [
        inputs({ snapshots: allSolid }),
        inputs({
          passedIds: ['noteInKey', 'interval', 'chordInKey', 'rhythm'],
          snapshots: {
            singBack: snap({ q7: 40, acc7: 0.3, q14: 40, acc14: 0.3 }),
          },
        }),
        inputs({ hasAnyData: false }),
      ];
      for (const input of cases) {
        for (let variation = 0; variation < 5; variation++) {
          const { plan } = generatePlan({ ...input, variation });
          const main = plan.blocks.find((b) => b.kind === 'main')!;
          expect(OPTIONAL_IDS).not.toContain(main.exerciseId);
          for (const block of plan.blocks) {
            if (OPTIONAL_IDS.includes(block.exerciseId)) {
              expect(block.kind).toBe('side');
            }
          }
        }
      }
    });

    it('does not crowd out the weak and review blocks (added only when there is room)', () => {
      const plan = generatePlan(
        inputs({
          passedIds: ['noteInKey', 'interval', 'chordInKey', 'rhythm'],
          snapshots: {
            chordTypeInKey: snap({ q7: 10, daysAgo: 0 }),
            interval: snap({ q7: 30, acc7: 0.5, q14: 30, acc14: 0.5, daysAgo: 1 }),
            noteInKey: solid(5),
            rhythm: solid(0),
          },
        }),
      ).plan;
      expect(kinds(plan.blocks)).toEqual(['main', 'weak', 'review', 'variety']);
      expect(ids(plan.blocks)).not.toContain('singBack');
    });

    it('is deterministic: the same inputs give the same plan', () => {
      const input = inputs({
        passedIds: ['noteInKey', 'interval', 'chordInKey', 'rhythm', 'chordTypeInKey'],
        snapshots: {
          commonChordProgression: snap({ q7: 10, daysAgo: 0 }),
          singBack: snap({ q7: 10, daysAgo: 4 }),
        },
      });
      for (let variation = 0; variation < 4; variation++) {
        const a = generatePlan({ ...input, variation });
        const b = generatePlan(
          JSON.parse(JSON.stringify({ ...input, variation })),
        );
        expect(b).toEqual(a);
      }
      // all three optional steps are reached: "Planı yenile" can alternate between them
      const sides = new Set(
        [0, 1, 2].map(
          (variation) =>
            generatePlan({ ...input, variation }).plan.blocks.find(
              (b) => b.kind === 'side',
            )?.exerciseId,
        ),
      );
      expect(sides).toEqual(
        new Set(['singBack', 'voiceTraining', 'singDegree']),
      );
    });

    it('its own solid status is remembered, but never needed', () => {
      const position = findCurriculumPosition(
        inputs({ snapshots: { noteInKey: solid(), singBack: solid() } }),
      );
      expect(position.passedIds).toEqual(['noteInKey', 'singBack']);
      expect(position.steps[position.currentIndex].exerciseId).toBe('interval');
    });
  });
});
