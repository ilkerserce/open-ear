import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { StorageService } from '../storage/storage.service';
import { InMemoryStorage } from './in-memory-storage.testing';
import {
  FLUSH_DELAY_MS,
  FLUSH_RETRY_MS,
  IDLE_GAP_CAP_MS,
  PROGRESS_BACKUP_KEY_PREFIX,
  PROGRESS_STORAGE_KEY,
} from './progress.model';
import {
  PROGRESS_LOCK,
  PROGRESS_NOW,
  ProgressLock,
  ProgressService,
} from './progress.service';

/** Simple in-process mutex standing in for Web Locks, shared by all "tabs" of a test. */
function createMutex(): ProgressLock {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>) => {
    const result = tail.then(fn);
    tail = result.catch(() => undefined);
    return result;
  };
}

describe(ProgressService.name, () => {
  let storage: InMemoryStorage;
  let nowMs: number;
  let lock: ProgressLock;

  function create(): ProgressService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
        { provide: PROGRESS_LOCK, useValue: lock },
      ],
    });
    return TestBed.inject(ProgressService);
  }

  /** A second service instance on the same storage (= a second browser tab). */
  function createSecondTab(): ProgressService {
    return TestBed.runInInjectionContext(() => new ProgressService());
  }

  function setNow(year: number, month: number, day: number, h = 12, m = 0, s = 0) {
    nowMs = new Date(year, month - 1, day, h, m, s).getTime();
  }

  let service: ProgressService;

  beforeEach(() => {
    storage = new InMemoryStorage();
    lock = createMutex();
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
      service.recordQuestionAnswered('a', true);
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
      service.recordWrongAttempt('a');
      service.recordWrongAttempt('a');
      service.recordQuestionAnswered('a', false);
      service.recordQuestionAnswered('a', true);
      const stats = await service.getExerciseStats('a');
      expect(stats.questions).toBe(2);
      expect(stats.correctFirstTry).toBe(1);
      expect(stats.wrongAttempts).toBe(2);
      expect(stats.accuracy).toBe(0.5);
    });

    it('keeps exercises separate', async () => {
      service.recordQuestionAnswered('a', true);
      service.recordQuestionAnswered('b', false);
      expect((await service.getExerciseStats('a')).accuracy).toBe(1);
      expect((await service.getExerciseStats('b')).accuracy).toBe(0);
      expect((await service.getAllExerciseStats()).length).toBe(2);
    });
  });

  describe('local day boundaries', () => {
    it('puts 23:59:59 and 00:00:01 into different local days', async () => {
      setNow(2024, 5, 10, 23, 59, 59);
      service.recordQuestionAnswered('a', true);
      setNow(2024, 5, 11, 0, 0, 1);
      service.recordQuestionAnswered('a', true);
      service.recordQuestionAnswered('a', true);

      const days = await service.getDailyStats('2024-05-10', '2024-05-11');
      expect(days.map((d) => [d.date, d.questions])).toEqual([
        ['2024-05-10', 1],
        ['2024-05-11', 2],
      ]);
    });

    it('resolves "today" for recent stats and streak with the local clock', async () => {
      setNow(2024, 5, 10, 23, 59, 59);
      service.recordQuestionAnswered('a', true);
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
        service.recordQuestionAnswered('a', true);
      }
      setNow(2024, 5, 10);
      expect(await service.getStreak()).toEqual({
        current: 2,
        longest: 2,
        practicedToday: false,
      });
      service.recordQuestionAnswered('a', true);
      expect((await service.getStreak()).current).toBe(3);
      setNow(2024, 5, 12);
      expect((await service.getStreak()).current).toBe(0);
    });
  });

  describe('practice time and idle cap', () => {
    it('adds the time between interactions', async () => {
      service.recordActivity('a');
      nowMs += 20_000;
      service.recordQuestionAnswered('a', true);
      nowMs += 15_000;
      service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(35_000);
    });

    it('caps long gaps at the idle limit', async () => {
      service.recordActivity('a');
      nowMs += 10 * 60_000; // 10 minutes idle
      service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(
        IDLE_GAP_CAP_MS,
      );
      expect(IDLE_GAP_CAP_MS).toBe(60_000);
    });

    it('credits nothing for the first interaction or for switching exercise', async () => {
      service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(0);
      nowMs += 30_000;
      service.recordActivity('b');
      expect((await service.getExerciseStats('b')).practiceMs).toBe(0);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(0);
    });

    it('does not credit negative gaps when the clock goes backwards', async () => {
      service.recordActivity('a');
      nowMs -= 5_000;
      service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(0);
    });

    it('recordActivity alone does not create practice days or last practiced', async () => {
      service.recordActivity('a');
      nowMs += 20_000;
      service.recordActivity('a');
      expect(await service.hasAnyData()).toBeFalse();
      expect(await service.getLastPracticedAt('a')).toBeNull();
      expect((await service.getStreak()).current).toBe(0);
    });

    it('restartTiming stops time outside the exercise from being credited', async () => {
      service.recordQuestionAnswered('a', true);
      nowMs += 40_000; // e.g. in the settings modal or on another page
      service.restartTiming();
      service.recordActivity('a');
      nowMs += 10_000;
      service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(10_000);
    });

    it('leaving the exercise resets timing and flushes', async () => {
      service.recordQuestionAnswered('a', true);
      await service.leaveExercise();
      expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeTrue();
      nowMs += 30_000;
      service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseStats('a')).practiceMs).toBe(0);
    });
  });

  describe('last practiced', () => {
    it('returns the latest interaction time per exercise', async () => {
      setNow(2024, 5, 8, 9);
      service.recordQuestionAnswered('a', true);
      const aTime = nowMs;
      setNow(2024, 5, 10, 18, 30);
      service.recordWrongAttempt('b');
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
        service.recordQuestionAnswered('a', i < 5);
      }
      // this week: 10 questions, 8 correct
      setNow(2024, 5, 9);
      for (let i = 0; i < 10; i++) {
        service.recordQuestionAnswered('a', i < 8);
      }
      setNow(2024, 5, 10);
      const trend = await service.getExerciseTrend('a');
      expect(trend.recent.questions).toBe(10);
      expect(trend.previous.questions).toBe(10);
      expect(trend.accuracyDelta).toBeCloseTo(0.3);
    });

    it('is null when there is not enough data', async () => {
      service.recordQuestionAnswered('a', true);
      expect((await service.getExerciseTrend('a')).accuracyDelta).toBeNull();
    });
  });

  describe('persistence', () => {
    it('survives a reload (new service instance on the same storage)', async () => {
      service.recordActivity('a');
      nowMs += 12_000;
      service.recordWrongAttempt('a');
      service.recordQuestionAnswered('a', false);
      await service.flush();

      expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeTrue();

      const reloaded = create();
      const stats = await reloaded.getExerciseStats('a');
      expect(stats.questions).toBe(1);
      expect(stats.wrongAttempts).toBe(1);
      expect(stats.practiceMs).toBe(12_000);
      expect((await reloaded.getStreak()).current).toBe(1);
      expect(await reloaded.getLastPracticedAt('a')).toEqual(new Date(nowMs));

      // and keeps accumulating on top of loaded data
      reloaded.recordQuestionAnswered('a', true);
      await reloaded.flush();
      expect((await create().getExerciseStats('a')).questions).toBe(2);
    });

    it('works with the default (Web Locks) lock', async () => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          { provide: StorageService, useValue: storage },
          { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
        ],
      });
      const real = TestBed.inject(ProgressService);
      real.recordQuestionAnswered('a', true);
      await real.flush();
      expect(JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!).version).toBe(
        1,
      );
    });

    it('stores only compact daily aggregates', async () => {
      for (let i = 0; i < 50; i++) {
        service.recordQuestionAnswered('a', i % 2 === 0);
      }
      await service.flush();
      const stored = JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!);
      expect(Object.keys(stored.days)).toEqual(['2024-05-10']);
      expect(Object.keys(stored.days['2024-05-10'])).toEqual(['a']);
      expect(storage.map.get(PROGRESS_STORAGE_KEY)!.length).toBeLessThan(300);
    });

    it('does not lose records from calls made without awaiting', async () => {
      service.recordQuestionAnswered('a', true);
      service.recordQuestionAnswered('a', true);
      service.recordWrongAttempt('a');
      service.flush();
      service.recordQuestionAnswered('a', true); // recorded while the flush runs
      const stats = await service.getExerciseStats('a');
      expect(stats.questions).toBe(3);
      expect(stats.wrongAttempts).toBe(1);
      await service.flush();
      expect((await create().getExerciseStats('a')).questions).toBe(3);
    });
  });

  describe('debounced writing', () => {
    it('does not write on every click, but after a short delay', fakeAsync(() => {
      const setSpy = spyOn(storage, 'set').and.callThrough();
      service.recordQuestionAnswered('a', true);
      service.recordQuestionAnswered('a', true);
      service.recordQuestionAnswered('a', true);
      tick(FLUSH_DELAY_MS - 1);
      expect(setSpy).not.toHaveBeenCalled();
      tick(1);
      flushMicrotasks();
      expect(setSpy).toHaveBeenCalledTimes(1);
      expect(
        JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!).days['2024-05-10'][
          'a'
        ].questions,
      ).toBe(3);
    }));

    it('queries include records that are not written yet', fakeAsync(() => {
      service.recordQuestionAnswered('a', true);
      let questions = -1;
      service.getExerciseStats('a').then((s) => (questions = s.questions));
      flushMicrotasks();
      expect(questions).toBe(1);
      expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeFalse();
      tick(FLUSH_DELAY_MS);
      flushMicrotasks();
    }));

    it('flushes when the page becomes hidden', async () => {
      service.recordQuestionAnswered('a', true);
      spyOnProperty(document, 'visibilityState').and.returnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      // the flush is queued; any following query waits for it
      await service.hasAnyData();
      expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeTrue();
    });

    it('does not flush when the page becomes visible', async () => {
      service.recordQuestionAnswered('a', true);
      spyOnProperty(document, 'visibilityState').and.returnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      await service.hasAnyData();
      expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeFalse();
    });

    it('flushes on pagehide', async () => {
      service.recordQuestionAnswered('a', true);
      window.dispatchEvent(new Event('pagehide'));
      await service.hasAnyData();
      expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeTrue();
    });
  });

  describe('two tabs sharing one storage', () => {
    it('does not lose either tab\'s records', async () => {
      const tabA = service;
      const tabB = createSecondTab();

      for (let i = 0; i < 10; i++) {
        tabA.recordQuestionAnswered('a', true);
      }
      await tabA.flush();
      // tab B loaded nothing before; it answers one question afterwards
      tabB.recordQuestionAnswered('a', true);
      await tabB.flush();

      expect((await tabA.getExerciseStats('a')).questions).toBe(11);
      expect((await tabB.getExerciseStats('a')).questions).toBe(11);
      expect(
        JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!).days['2024-05-10'][
          'a'
        ].questions,
      ).toBe(11);
    });

    it('does not lose records when both tabs flush at the same time', async () => {
      const tabA = service;
      const tabB = createSecondTab();
      for (let i = 0; i < 5; i++) {
        tabA.recordQuestionAnswered('a', true);
        tabB.recordWrongAttempt('a');
      }
      await Promise.all([tabA.flush(), tabB.flush()]);
      const stats = await tabA.getExerciseStats('a');
      expect(stats.questions).toBe(5);
      expect(stats.wrongAttempts).toBe(5);
    });

    it('shows the other tab\'s flushed data in queries', async () => {
      const tabB = createSecondTab();
      tabB.recordQuestionAnswered('b', true);
      await tabB.flush();
      expect((await service.getExerciseStats('b')).questions).toBe(1);
    });
  });

  describe('never overwriting data it cannot read', () => {
    it('backs up an unrecognized (e.g. newer version) value before replacing it', async () => {
      const future = { version: 2, days: { x: 1 }, extra: 'new format' };
      await storage.set(PROGRESS_STORAGE_KEY, future);
      service.recordQuestionAnswered('a', true);
      // queries treat it as empty plus the new records, without writing anything
      expect((await service.getExerciseStats('a')).questions).toBe(1);
      expect(JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!)).toEqual(
        future,
      );

      await service.flush();

      const backupKeys = [...storage.map.keys()].filter((k) =>
        k.startsWith(PROGRESS_BACKUP_KEY_PREFIX),
      );
      expect(backupKeys.length).toBe(1);
      expect(JSON.parse(storage.map.get(backupKeys[0])!)).toEqual(future);
      expect(JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!).version).toBe(
        1,
      );
    });

    it('leaves the unrecognized value untouched if the backup cannot be written', async () => {
      spyOn(console, 'error');
      const future = { version: 2, days: {} };
      await storage.set(PROGRESS_STORAGE_KEY, future);
      const originalSet = storage.set.bind(storage);
      spyOn(storage, 'set').and.callFake((key: string, value: any) =>
        key.startsWith(PROGRESS_BACKUP_KEY_PREFIX)
          ? Promise.reject(new Error('quota'))
          : originalSet(key, value),
      );
      service.recordQuestionAnswered('a', true);
      await service.flush();
      expect(JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!)).toEqual(
        future,
      );
      // the record is kept in memory
      expect((await service.getExerciseStats('a')).questions).toBe(1);
    });

    it('does not overwrite history when reading fails, and retries later', fakeAsync(() => {
      spyOn(console, 'error');
      storage.map.set(
        PROGRESS_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          days: {
            '2024-05-09': {
              a: {
                questions: 7,
                correctFirstTry: 7,
                wrongAttempts: 0,
                practiceMs: 0,
                lastPracticedAt: 1,
              },
            },
          },
        }),
      );
      const getSpy = spyOn(storage, 'get').and.rejectWith(new Error('boom'));
      const setSpy = spyOn(storage, 'set').and.callThrough();

      service.recordQuestionAnswered('a', true);
      tick(FLUSH_DELAY_MS);
      flushMicrotasks();
      expect(setSpy).not.toHaveBeenCalled();

      // storage recovers; the retry merges the pending record into the old history
      getSpy.and.callThrough();
      tick(FLUSH_RETRY_MS);
      flushMicrotasks();
      const stored = JSON.parse(storage.map.get(PROGRESS_STORAGE_KEY)!);
      expect(stored.days['2024-05-09']['a'].questions).toBe(7);
      expect(stored.days['2024-05-10']['a'].questions).toBe(1);
    }));

    it('keeps records in memory when writing fails', async () => {
      spyOn(console, 'error');
      spyOn(storage, 'set').and.rejectWith(new Error('disk full'));
      service.recordQuestionAnswered('a', true);
      await service.flush();
      expect(await service.hasAnyData()).toBeTrue();
    });

    it('treats a missing value as empty and writable', async () => {
      service.recordQuestionAnswered('a', true);
      await service.flush();
      expect(
        [...storage.map.keys()].filter((k) =>
          k.startsWith(PROGRESS_BACKUP_KEY_PREFIX),
        ),
      ).toEqual([]);
      expect(await create().hasAnyData()).toBeTrue();
    });

    it('ignores corrupt stored data in queries', async () => {
      await storage.set(PROGRESS_STORAGE_KEY, { nonsense: true });
      expect(await create().hasAnyData()).toBeFalse();
    });
  });

  describe('reset', () => {
    it('removes everything, also from storage and pending records', async () => {
      service.recordQuestionAnswered('a', true);
      await service.flush();
      service.recordQuestionAnswered('a', true); // still pending
      await service.reset();
      expect(await service.hasAnyData()).toBeFalse();
      expect((await service.getStreak()).current).toBe(0);
      expect(await create().hasAnyData()).toBeFalse();
    });
  });
});
