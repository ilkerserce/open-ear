import { CURRICULUM, CurriculumStep } from './curriculum';
import {
  ExerciseSnapshot,
  LONG_GAP_DAYS,
  MIN_BLOCKS,
  PlanInputs,
  UNLOCK_MIN_ACCURACY,
  UNLOCK_MIN_QUESTIONS,
  WEAK_MIN_QUESTIONS,
  blockProgress,
  findCurriculumPosition,
  generatePlan,
  isSolid,
  isWeak,
} from './plan.logic';
import { PlanBlock } from './plan.model';

const NOW = new Date(2024, 5, 10, 12, 0, 0);
const DAY = 86_400_000;

const ALL_IDS = CURRICULUM.map((s) => s.exerciseId);

/** Snapshot helper: questions/accuracy in the last 7 and 14 days, last practised N days ago. */
function snap(opts: {
  q7?: number;
  acc7?: number;
  q14?: number;
  acc14?: number;
  daysAgo?: number | null;
}): ExerciseSnapshot {
  const q7 = opts.q7 ?? 0;
  const acc7 = opts.acc7 ?? 0.7;
  const q14 = opts.q14 ?? q7;
  const acc14 = opts.acc14 ?? acc7;
  const daysAgo = opts.daysAgo === undefined ? 0 : opts.daysAgo;
  return {
    last7: { questions: q7, accuracy: q7 > 0 ? acc7 : null },
    last14: { questions: q14, accuracy: q14 > 0 ? acc14 : null },
    lastPracticedAt: daysAgo === null ? null : NOW.getTime() - daysAgo * DAY,
  };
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

    it('unlocks the next step at exactly the required questions and accuracy', () => {
      expect(
        mainFor(snap({ q7: UNLOCK_MIN_QUESTIONS, acc7: UNLOCK_MIN_ACCURACY })),
      ).toBe('interval');
    });

    it('does not unlock one question short', () => {
      expect(mainFor(snap({ q7: UNLOCK_MIN_QUESTIONS - 1, acc7: 0.95 }))).toBe(
        'noteInKey',
      );
    });

    it('does not unlock just below the accuracy threshold', () => {
      expect(mainFor(snap({ q7: 100, acc7: 0.79 }))).toBe('noteInKey');
    });

    it('only looks at the last 7 days for unlocking (older data is ignored)', () => {
      expect(
        mainFor(snap({ q7: 10, acc7: 1, q14: 200, acc14: 0.95 })),
      ).toBe('noteInKey');
    });

    it('unlocks strictly in order: a solid later step does not skip an unsolid earlier one', () => {
      const result = generatePlan(
        inputs({
          snapshots: {
            noteInKey: snap({ q7: 30, acc7: 0.9 }),
            interval: snap({ q7: 60, acc7: 0.95 }),
            chordInKey: snap({ q7: 60, acc7: 0.95 }),
          },
        }),
      );
      expect(result.plan.blocks[0].exerciseId).toBe('noteInKey');
    });

    it('can unlock several steps at once and remembers them', () => {
      const result = generatePlan(
        inputs({
          snapshots: {
            noteInKey: snap({ q7: 50, acc7: 0.9 }),
            interval: snap({ q7: 50, acc7: 0.85 }),
          },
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
      ALL_IDS.forEach((id, i) => {
        snapshots[id] = snap({ q7: 50, acc7: 0.9, daysAgo: i === 5 ? 9 : 1 });
      });
      const { plan } = generatePlan(inputs({ snapshots }));
      expect(plan.blocks[0].exerciseId).toBe(ALL_IDS[5]);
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
      const input = inputs({ snapshots: { noteInKey: snap({ q7: 50, acc7: 0.9 }) } });
      const copy = JSON.parse(JSON.stringify(input));
      generatePlan(input);
      expect(JSON.parse(JSON.stringify(input))).toEqual(copy);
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
});
