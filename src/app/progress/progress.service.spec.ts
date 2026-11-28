import { TestBed } from '@angular/core/testing';
import { StorageService } from '../storage/storage.service';
import { InMemoryStorage } from './in-memory-storage.testing';
import { IDLE_GAP_CAP_MS, PROGRESS_STORAGE_KEY } from './progress.model';
import { PROGRESS_NOW, ProgressService } from './progress.service';

describe(ProgressService.name, () => {
  let storage: InMemoryStorage;
  let nowMs: number;

  function create(): ProgressService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
      ],
    });
    return TestBed.inject(ProgressService);
  }

  function setNow(year: number, month: number, day: number, h = 12, m = 0, s = 0) {
    nowMs = new Date(year, month - 1, day, h, m, s).getTime();
  }

  let service: ProgressService;

  beforeEach(() => {
    storage = new InMemoryStorage();
    setNow(2024, 5, 10, 12);
    service = create();
  });

  it('starts empty', async () => {
    expect(await service.hasAnyData()).toBeFalse();
    expect((await service.getStreak()).current).toBe(0);
    expect(await service.getLastPracticedAt('a')).toBeNull();
    expect(await service.getAllExerciseStats()).toEqual([]);
  });

  describe('first-try correctness', () => {
    it('counts a question answered without mistakes as first-try correct', async () => {
      await service.recordQuestionAnswered('a', true);
      const [today] = await service.getDailyStats(
        new Date(nowMs),
        new Date(nowMs),
      );
      expect(today.questions).toBe(1);
      expect(today.correctFirstTry).toBe(1);
      expect(today.wrongAttempts).toBe(0);
      expect(today.accuracy).toBe(1);
    });

    it('does not count first-try correctness after a wrong attempt', async () => {
      await service.recordWrongAttempt('a');
      await service.recordWrongAttempt('a');
      await service.recordQuestionAnswered('a', false);
      await service.recordQuestionAnswered('a', true);
      const stats = await service.getExerciseStats('a');
      expect(stats.questions).toBe(2);
      expect(stats.correctFirstTry).toBe(1);
      expect(stats.wrongAttempts).toBe(2);
      expect(stats.accuracy).toBe(0.5);
    });

    it('keeps exercises separate', async () => {
      await service.recordQuestionAnswered('a', true);
      await service.recordQuestionAnswered('b', false);
      expect((await service.getExerciseStats('a')).accuracy).toBe(1);
      expect((await service.getExerciseStats('b')).accuracy).toBe(0);
      expect((await service.getAllExerciseStats()).length).toBe(2);
    });
  });

  describe('local day boundaries', () => {
    it('puts 23:59:59 and 00:00:01 into different local days', async () => {
      setNow(2024, 5, 10, 23, 59, 59);
      await service.recordQuestionAnswered('a', true);
      setNow(2024, 5, 11, 0, 0, 1);
      await service.recordQuestionAnswered('a', true);
      await service.recordQuestionAnswered('a', true);

      const days = await service.getDailyStats('2024-05-10', '2024-05-11');
      expect(days.map((d) => [d.date, d.questions])).toEqual([
        ['2024-05-10', 1],
        ['2024-05-11', 2],
      ]);
    });

    it('resolves "today" for recent stats and trend with the local clock', async () => {
      setNow(2024, 5, 10, 23, 59, 59);
      await service.recordQuestionAnswered('a', true);
      setNow(2024, 5, 11, 0, 0, 5);
      const recent = await service.getRecentDailyStats(2);
      expect(recent.map((d) => [d.date, d.questions])).toEqual([
        ['2024-05-10', 1],
        ['2024-05-11', 0],
      ]);
      expect((await service.getStreak()).practicedToday).toBeFalse();
      expect((await service.getStreak()).current).toBe(1);
    });
  });

  describe('streak', () => {
    it('breaks on a gap and continues from yesterday', async () => {
      for (const day of [5, 6, 8, 9]) {
        setNow(2024, 5, day);
        await service.recordQuestionAnswered('a', true);
      }
      setNow(2024, 5, 10);
      expect(await service.getStreak()).toEqual({
        current: 2,
        longest: 2,
        practicedToday: false,
      });
      await service.recordQuestionAnswered('a', true);
      expect((await service.getStreak()).current).toBe(3);
      setNow(2024, 5, 12);
      expect((await service.getStreak()).current).toBe(0);
    });
  });

  describe('practice time and idle cap', () => {
    it('adds the time between interactions', async () => {
      await service.recordActivity('a');
      nowMs += 20_000;
      await service.recordQuestionAnswered('a', true);
      nowMs += 15_000;
      await service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(35_000);
    });

    it('caps long gaps at the idle limit', async () => {
      await service.recordActivity('a');
      nowMs += 10 * 60_000; // 10 minutes idle
      await service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(
        IDLE_GAP_CAP_MS,
      );
      expect(IDLE_GAP_CAP_MS).toBe(60_000);
    });

    it('credits nothing for the first interaction or for switching exercise', async () => {
      await service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(0);
      nowMs += 30_000;
      await service.recordActivity('b');
      expect((await service.getExerciseStats('b')).practiceMs).toBe(0);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(0);
    });

    it('does not credit negative gaps when the clock goes backwards', async () => {
      await service.recordActivity('a');
      nowMs -= 5_000;
      await service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(0);
    });

    it('recordActivity alone does not create practice days or last practiced', async () => {
      await service.recordActivity('a');
      nowMs += 20_000;
      await service.recordActivity('a');
      expect(await service.hasAnyData()).toBeFalse();
      expect(await service.getLastPracticedAt('a')).toBeNull();
      expect((await service.getStreak()).current).toBe(0);
    });
  });

  describe('last practiced', () => {
    it('returns the latest interaction time per exercise', async () => {
      setNow(2024, 5, 8, 9);
      await service.recordQuestionAnswered('a', true);
      const aTime = nowMs;
      setNow(2024, 5, 10, 18, 30);
      await service.recordWrongAttempt('b');
      const bTime = nowMs;
      expect(await service.getLastPracticedAt('a')).toEqual(new Date(aTime));
      expect(await service.getLastPracticedAt('b')).toEqual(new Date(bTime));
      expect(await service.getLastPracticedMap()).toEqual({
        a: new Date(aTime),
        b: new Date(bTime),
      });
    });
  });

  describe('trend', () => {
    it('compares the last 7 days with the 7 days before', async () => {
      // previous week: 10 questions, 5 correct
      setNow(2024, 5, 1);
      for (let i = 0; i < 10; i++) {
        await service.recordQuestionAnswered('a', i < 5);
      }
      // this week: 10 questions, 8 correct
      setNow(2024, 5, 9);
      for (let i = 0; i < 10; i++) {
        await service.recordQuestionAnswered('a', i < 8);
      }
      setNow(2024, 5, 10);
      const trend = await service.getExerciseTrend('a');
      expect(trend.recent.questions).toBe(10);
      expect(trend.previous.questions).toBe(10);
      expect(trend.accuracyDelta).toBeCloseTo(0.3);
    });

    it('is null when there is not enough data', async () => {
      await service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseTrend('a')).accuracyDelta).toBeNull();
    });
  });

  describe('persistence', () => {
    it('survives a reload (new service instance on the same storage)', async () => {
      await service.recordActivity('a');
      nowMs += 12_000;
      await service.recordWrongAttempt('a');
      await service.recordQuestionAnswered('a', false);

      expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeTrue();

      const reloaded = create();
      const stats = await reloaded.getExerciseStats('a');
      expect(stats.questions).toBe(1);
      expect(stats.wrongAttempts).toBe(1);
      expect(stats.practiceMs).toBe(12_000);
      expect((await reloaded.getStreak()).current).toBe(1);
      expect(await reloaded.getLastPracticedAt('a')).toEqual(new Date(nowMs));

      // and keeps accumulating on top of loaded data
      await reloaded.recordQuestionAnswered('a', true);
      expect((await reloaded.getExerciseStats('a')).questions).toBe(2);
      expect((await create().getExerciseStats('a')).questions).toBe(2);
    });

    it('stores only compact daily aggregates', async () => {
      for (let i = 0; i < 50; i++) {
        await service.recordQuestionAnswered('a', i % 2 === 0);
      }
      const stored = JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!);
      expect(Object.keys(stored.days)).toEqual(['2024-05-10']);
      expect(Object.keys(stored.days['2024-05-10'])).toEqual(['a']);
      expect(storage.map.get(PROGRESS_STORAGE_KEY)!.length).toBeLessThan(300);
    });

    it('ignores corrupt stored data', async () => {
      await storage.set(PROGRESS_STORAGE_KEY, { nonsense: true });
      expect(await create().hasAnyData()).toBeFalse();
    });

    it('still works when storage fails', async () => {
      spyOn(console, 'error');
      spyOn(storage, 'set').and.rejectWith(new Error('disk full'));
      await service.recordQuestionAnswered('a', true);
      // later queries still resolve
      expect(await service.hasAnyData()).toBeTrue();
    });
  });

  describe('reset', () => {
    it('removes everything, also from storage', async () => {
      await service.recordQuestionAnswered('a', true);
      await service.reset();
      expect(await service.hasAnyData()).toBeFalse();
      expect((await service.getStreak()).current).toBe(0);
      expect(await create().hasAnyData()).toBeFalse();
    });
  });

  it('does not lose records from calls made without awaiting', async () => {
    service.recordQuestionAnswered('a', true);
    service.recordQuestionAnswered('a', true);
    service.recordWrongAttempt('a');
    const stats = await service.getExerciseStats('a');
    expect(stats.questions).toBe(2);
    expect(stats.wrongAttempts).toBe(1);
  });
});
