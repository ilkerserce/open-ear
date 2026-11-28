import { TestBed } from '@angular/core/testing';
import { IonicModule } from '@ionic/angular';
import { ExerciseService } from '../exercise/exercise.service';
import { InMemoryStorage } from '../progress/in-memory-storage.testing';
import { PROGRESS_STORAGE_KEY } from '../progress/progress.model';
import {
  PROGRESS_LOCK,
  PROGRESS_NOW,
  ProgressService,
} from '../progress/progress.service';
import { StorageService } from '../storage/storage.service';
import { CURRICULUM } from './curriculum';
import { DailyPlanService } from './daily-plan.service';
import { PLAN_STORAGE_KEY, StoredPlanState } from './plan.model';

describe(DailyPlanService.name, () => {
  let storage: InMemoryStorage;
  let nowMs: number;
  let progress: ProgressService;
  let service: DailyPlanService;

  function setNow(month: number, day: number, h = 12, m = 0) {
    nowMs = new Date(2024, month - 1, day, h, m, 0).getTime();
  }

  /** (Re)creates all services on the same storage: like reloading the app. */
  function boot() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [IonicModule.forRoot()],
      providers: [
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
        {
          provide: PROGRESS_LOCK,
          useValue: <T>(fn: () => Promise<T>) => fn(),
        },
      ],
    });
    progress = TestBed.inject(ProgressService);
    service = TestBed.inject(DailyPlanService);
  }

  function answer(exerciseId: string, count: number, firstTry = true) {
    for (let i = 0; i < count; i++) {
      progress.recordQuestionAnswered(exerciseId, firstTry);
    }
  }

  function storedState(): StoredPlanState {
    return JSON.parse(storage.map.get(PLAN_STORAGE_KEY)!);
  }

  beforeEach(() => {
    storage = new InMemoryStorage();
    setNow(6, 10);
    boot();
  });

  afterEach(async () => {
    await progress.flush();
  });

  it('only recommends exercises that exist in the app', () => {
    const appIds = TestBed.inject(ExerciseService)
      .getExerciseList()
      .map((e) => e.id);
    for (const step of CURRICULUM) {
      expect(appIds).toContain(step.exerciseId);
    }
  });

  it('creates a starter plan on first load and stores it under its own key', async () => {
    const view = await service.getTodayPlan();
    expect(view.plan.day).toBe('2024-06-10');
    expect(view.plan.blocks[0].exerciseId).toBe('noteInKey');
    expect(view.plan.blocks.length).toBeGreaterThanOrEqual(3);
    expect(view.completedBlocks).toBe(0);
    expect(view.allDone).toBeFalse();
    expect(storedState().plan?.day).toBe('2024-06-10');
    expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeFalse();
  });

  it('never writes the progress data', async () => {
    const before = JSON.stringify([...storage.map]);
    await service.getTodayPlan();
    await service.regeneratePlan();
    await service.setTargetMinutes(20);
    const after = [...storage.map].filter(([k]) => k !== PLAN_STORAGE_KEY);
    expect(JSON.stringify(after)).toBe(before);
  });

  describe('persistence', () => {
    it('returns the same plan after a reload on the same day', async () => {
      const first = await service.getTodayPlan();
      setNow(6, 10, 18, 30);
      boot();
      const second = await service.getTodayPlan();
      expect(second.plan).toEqual(first.plan);
    });

    it('keeps the plan even when progress changes during the day', async () => {
      const first = await service.getTodayPlan();
      answer('noteInKey', 60);
      await progress.flush();
      boot();
      const second = await service.getTodayPlan();
      expect(second.plan).toEqual(first.plan);
    });

    it('creates a new plan on the next local day', async () => {
      const first = await service.getTodayPlan();
      setNow(6, 11, 8, 0);
      boot();
      const second = await service.getTodayPlan();
      expect(second.plan.day).toBe('2024-06-11');
      expect(second.plan.createdAt).toBe(nowMs);
      expect(second.plan.createdAt).not.toBe(first.plan.createdAt);
      expect(storedState().plan?.day).toBe('2024-06-11');
    });

    it('switches to a new plan at local midnight, not before', async () => {
      setNow(6, 10, 23, 59);
      boot();
      const late = await service.getTodayPlan();
      setNow(6, 11, 0, 1);
      const early = await service.getTodayPlan();
      expect(late.plan.day).toBe('2024-06-10');
      expect(early.plan.day).toBe('2024-06-11');
    });

    it('survives corrupt stored data by building a fresh plan', async () => {
      await storage.set(PLAN_STORAGE_KEY, { version: 1, plan: 'nonsense' });
      boot();
      const view = await service.getTodayPlan();
      expect(view.plan.blocks.length).toBeGreaterThanOrEqual(3);

      await storage.set(PLAN_STORAGE_KEY, 'garbage');
      boot();
      expect((await service.getTodayPlan()).plan.blocks.length).toBeGreaterThan(0);
    });

    it('remembers unlocked steps across days', async () => {
      // 7 solid days on the first step
      answer('noteInKey', 50);
      await progress.flush();
      setNow(6, 11);
      boot();
      const day2 = await service.getTodayPlan();
      expect(day2.plan.blocks[0].exerciseId).toBe('interval');

      // a month later, with no recent practice, the next step stays unlocked
      setNow(7, 20);
      boot();
      const later = await service.getTodayPlan();
      expect(later.plan.blocks[0].exerciseId).toBe('interval');
      expect(storedState().passedIds).toContain('noteInKey');
    });
  });

  describe('block completion', () => {
    it('counts only the questions answered after the plan was created', async () => {
      answer('noteInKey', 10); // before the plan exists, same day
      const view = await service.getTodayPlan();
      const main = view.plan.blocks[0];
      expect(main.baseline).toBe(10);
      expect(view.blocks[0].progress).toEqual({ done: 0, complete: false });

      answer('noteInKey', 4);
      const after = await service.getTodayPlan();
      expect(after.blocks[0].progress.done).toBe(4);
      expect(after.blocks[0].progress.complete).toBeFalse();
    });

    it('marks a block complete at the target and the plan done when all are', async () => {
      const view = await service.getTodayPlan();
      for (const { block } of view.blocks) {
        answer(block.exerciseId, block.questions);
      }
      const done = await service.getTodayPlan();
      expect(done.blocks.every((b) => b.progress.complete)).toBeTrue();
      expect(done.completedBlocks).toBe(done.blocks.length);
      expect(done.allDone).toBeTrue();
    });

    it('does not count practice of other exercises towards a block', async () => {
      const view = await service.getTodayPlan();
      answer('triadInversions', 100);
      const after = await service.getTodayPlan();
      expect(after.completedBlocks).toBe(0);
      expect(view.plan.blocks.map((b) => b.exerciseId)).not.toContain(
        'triadInversions',
      );
    });

    it('keeps counting correctly after a reload', async () => {
      await service.getTodayPlan();
      answer('noteInKey', 6);
      await progress.flush();
      boot();
      const view = await service.getTodayPlan();
      expect(view.blocks[0].progress.done).toBe(6);
    });
  });

  describe('regenerate and target minutes', () => {
    it('"Planı yenile" builds a new plan with a fresh baseline', async () => {
      const first = await service.getTodayPlan();
      answer('noteInKey', 7);
      const second = await service.regeneratePlan();
      expect(second.plan.variation).toBe(first.plan.variation + 1);
      expect(second.plan.createdAt).toBe(nowMs);
      expect(second.plan.blocks[0].baseline).toBe(7);
      expect(second.blocks[0].progress.done).toBe(0);
      // persisted
      boot();
      expect((await service.getTodayPlan()).plan).toEqual(second.plan);
    });

    it('defaults to 15 minutes and persists a different target', async () => {
      expect((await service.getTodayPlan()).targetMinutes).toBe(15);
      const view = await service.setTargetMinutes(20);
      expect(view.targetMinutes).toBe(20);
      expect(view.plan.targetMinutes).toBe(20);
      boot();
      const reloaded = await service.getTodayPlan();
      expect(reloaded.targetMinutes).toBe(20);
      expect(reloaded.plan).toEqual(view.plan);
      // the setting also applies to the next day
      setNow(6, 11);
      boot();
      expect((await service.getTodayPlan()).plan.targetMinutes).toBe(20);
    });

    it('more minutes means more questions', async () => {
      const ten = await service.setTargetMinutes(10);
      const twenty = await service.setTargetMinutes(20);
      const total = (v: typeof ten) =>
        v.plan.blocks.reduce((sum, b) => sum + b.questions, 0);
      expect(total(twenty)).toBeGreaterThan(total(ten));
    });
  });
});
