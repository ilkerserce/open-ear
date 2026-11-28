import {
  ProgressData,
  StoredExerciseDay,
  addDays,
  calculateStreak,
  dailyStatsInRange,
  dayKeysInRange,
  emptyProgressData,
  exerciseStatsInRange,
  mergeProgress,
  parseStoredProgress,
  pruneOldDays,
  sanitizeProgressData,
  toDayKey,
} from './progress.model';

function day(
  questions: number,
  correctFirstTry = questions,
  extra: Partial<StoredExerciseDay> = {},
): StoredExerciseDay {
  return {
    questions,
    correctFirstTry,
    wrongAttempts: questions - correctFirstTry,
    practiceMs: 1000,
    lastPracticedAt: 0,
    ...extra,
  };
}

function dataWith(days: ProgressData['days']): ProgressData {
  return { version: 1, days };
}

describe('progress model', () => {
  describe('local day keys', () => {
    it('uses the local calendar day, not UTC', () => {
      expect(toDayKey(new Date(2024, 4, 9, 0, 0, 0))).toBe('2024-05-09');
      expect(toDayKey(new Date(2024, 4, 9, 23, 59, 59, 999))).toBe(
        '2024-05-09',
      );
      expect(toDayKey(new Date(2024, 4, 10, 0, 0, 0))).toBe('2024-05-10');
    });

    it('adds days across month, year and leap day boundaries', () => {
      expect(addDays('2024-01-31', 1)).toBe('2024-02-01');
      expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
      expect(addDays('2023-12-31', 1)).toBe('2024-01-01');
      expect(addDays('2024-01-01', -1)).toBe('2023-12-31');
    });

    it('lists every day of a range inclusively', () => {
      expect(dayKeysInRange('2024-02-27', '2024-03-02')).toEqual([
        '2024-02-27',
        '2024-02-28',
        '2024-02-29',
        '2024-03-01',
        '2024-03-02',
      ]);
      expect(dayKeysInRange('2024-02-27', '2024-02-27')).toEqual([
        '2024-02-27',
      ]);
      expect(dayKeysInRange('2024-02-28', '2024-02-27')).toEqual([]);
    });
  });

  describe('aggregation', () => {
    const data = dataWith({
      '2024-05-01': { a: day(10, 6), b: day(5, 5) },
      '2024-05-03': { a: day(4, 1, { lastPracticedAt: 300 }) },
    });

    it('sums all exercises per day and fills empty days with zeros', () => {
      const stats = dailyStatsInRange(data, '2024-05-01', '2024-05-03');
      expect(stats.map((s) => s.date)).toEqual([
        '2024-05-01',
        '2024-05-02',
        '2024-05-03',
      ]);
      expect(stats[0].questions).toBe(15);
      expect(stats[0].correctFirstTry).toBe(11);
      expect(stats[0].wrongAttempts).toBe(4);
      expect(stats[0].practiceMs).toBe(2000);
      expect(stats[0].accuracy).toBeCloseTo(11 / 15);
      expect(Object.keys(stats[0].exercises)).toEqual(['a', 'b']);
      expect(stats[1].questions).toBe(0);
      expect(stats[1].accuracy).toBeNull();
      expect(stats[2].accuracy).toBeCloseTo(0.25);
    });

    it('computes per-exercise totals within a range', () => {
      const all = exerciseStatsInRange(data, 'a', null, null);
      expect(all.questions).toBe(14);
      expect(all.correctFirstTry).toBe(7);
      expect(all.practiceDays).toBe(2);
      expect(all.lastPracticedAt).toEqual(new Date(300));

      const firstDayOnly = exerciseStatsInRange(
        data,
        'a',
        '2024-05-01',
        '2024-05-02',
      );
      expect(firstDayOnly.questions).toBe(10);
      expect(firstDayOnly.practiceDays).toBe(1);
      // last practiced is all-time, independent of the range
      expect(firstDayOnly.lastPracticedAt).toEqual(new Date(300));

      const none = exerciseStatsInRange(data, 'zzz', null, null);
      expect(none.questions).toBe(0);
      expect(none.accuracy).toBeNull();
      expect(none.lastPracticedAt).toBeNull();
    });
  });

  describe('streak', () => {
    const today = '2024-05-10';

    it('is 0 with no data', () => {
      expect(calculateStreak(emptyProgressData(), today)).toEqual({
        current: 0,
        longest: 0,
        practicedToday: false,
      });
    });

    it('counts consecutive days including today', () => {
      const data = dataWith({
        '2024-05-08': { a: day(1) },
        '2024-05-09': { a: day(1) },
        '2024-05-10': { a: day(1) },
      });
      expect(calculateStreak(data, today)).toEqual({
        current: 3,
        longest: 3,
        practicedToday: true,
      });
    });

    it('continues from yesterday when today has no practice yet', () => {
      const data = dataWith({
        '2024-05-08': { a: day(1) },
        '2024-05-09': { a: day(1) },
      });
      expect(calculateStreak(data, today)).toEqual({
        current: 2,
        longest: 2,
        practicedToday: false,
      });
    });

    it('is broken by a missing day', () => {
      const data = dataWith({
        '2024-05-05': { a: day(1) },
        '2024-05-06': { a: day(1) },
        '2024-05-07': { a: day(1) },
        '2024-05-08': { a: day(1) },
        // 05-09 missing
        '2024-05-10': { a: day(1) },
      });
      const streak = calculateStreak(data, today);
      expect(streak.current).toBe(1);
      expect(streak.longest).toBe(4);
    });

    it('is 0 when neither today nor yesterday were practiced', () => {
      const data = dataWith({
        '2024-05-07': { a: day(1) },
        '2024-05-08': { a: day(1) },
      });
      const streak = calculateStreak(data, today);
      expect(streak.current).toBe(0);
      expect(streak.longest).toBe(2);
    });

    it('does not count days with time but no answered questions', () => {
      const data = dataWith({
        '2024-05-09': { a: day(0, 0, { practiceMs: 30000 }) },
        '2024-05-10': { a: day(2) },
      });
      expect(calculateStreak(data, today).current).toBe(1);
    });

    it('works across month and year boundaries', () => {
      const data = dataWith({
        '2023-12-30': { a: day(1) },
        '2023-12-31': { a: day(1) },
        '2024-01-01': { a: day(1) },
      });
      expect(calculateStreak(data, '2024-01-01').current).toBe(3);
    });
  });

  describe('merge / parse', () => {
    it('adds counters and keeps the latest practice time', () => {
      const base = dataWith({
        '2024-05-01': { a: day(2, 1, { lastPracticedAt: 500, practiceMs: 10 }) },
      });
      mergeProgress(
        base,
        dataWith({
          '2024-05-01': {
            a: day(3, 3, { lastPracticedAt: 300, practiceMs: 5 }),
            b: day(1),
          },
          '2024-05-02': { a: day(1, 0, { lastPracticedAt: 900 }) },
        }),
      );
      expect(base.days['2024-05-01']['a']).toEqual({
        questions: 5,
        correctFirstTry: 4,
        wrongAttempts: 1,
        practiceMs: 15,
        lastPracticedAt: 500,
      });
      expect(base.days['2024-05-01']['b'].questions).toBe(1);
      expect(base.days['2024-05-02']['a'].lastPracticedAt).toBe(900);
    });

    it('tells apart missing, valid and unrecognized stored values', () => {
      expect(parseStoredProgress(undefined).kind).toBe('empty');
      expect(parseStoredProgress(null).kind).toBe('empty');
      expect(parseStoredProgress({ version: 1, days: {} }).kind).toBe('ok');
      expect(parseStoredProgress({ version: 2, days: {} }).kind).toBe('newer');
      expect(parseStoredProgress({ version: 7.5 }).kind).toBe('newer');
      expect(parseStoredProgress('garbage').kind).toBe('corrupt');
      expect(parseStoredProgress({ nonsense: true }).kind).toBe('corrupt');
      expect(parseStoredProgress({ version: '2' }).kind).toBe('corrupt');
      expect(parseStoredProgress({ version: 0, days: {} }).kind).toBe('corrupt');
      expect(parseStoredProgress({ version: 1 }).kind).toBe('corrupt');
      expect(parseStoredProgress({ version: 1, days: [] }).kind).toBe(
        'corrupt',
      );
    });
  });

  describe('sanitize / prune', () => {
    it('falls back to empty data for garbage', () => {
      expect(sanitizeProgressData(undefined)).toEqual(emptyProgressData());
      expect(sanitizeProgressData('x')).toEqual(emptyProgressData());
      expect(sanitizeProgressData({ version: 2, days: {} })).toEqual(
        emptyProgressData(),
      );
    });

    it('drops bad days and clamps bad numbers', () => {
      const result = sanitizeProgressData({
        version: 1,
        days: {
          'not-a-day': { a: day(1) },
          '2024-05-01': { a: { questions: 'x', correctFirstTry: -1 } },
        },
      });
      expect(Object.keys(result.days)).toEqual(['2024-05-01']);
      expect(result.days['2024-05-01']['a'].questions).toBe(0);
      expect(result.days['2024-05-01']['a'].correctFirstTry).toBe(0);
    });

    it('prunes very old days', () => {
      const data = dataWith({
        '2020-01-01': { a: day(1) },
        '2024-05-10': { a: day(1) },
      });
      pruneOldDays(data, '2024-05-10');
      expect(Object.keys(data.days)).toEqual(['2024-05-10']);
    });
  });
});
