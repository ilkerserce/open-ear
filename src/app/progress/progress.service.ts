import { Injectable, InjectionToken, inject } from '@angular/core';
import { StorageService } from '../storage/storage.service';
import {
  DailyStats,
  ExerciseCounters,
  ExerciseStats,
  IDLE_GAP_CAP_MS,
  PROGRESS_STORAGE_KEY,
  ProgressData,
  Streak,
  addDays,
  calculateStreak,
  dailyStatsInRange,
  emptyProgressData,
  exerciseStatsInRange,
  pruneOldDays,
  sanitizeProgressData,
  toDayKey,
} from './progress.model';

/** Şimdiki zaman kaynağı (testlerde sahte saat verilebilsin diye). */
export const PROGRESS_NOW = new InjectionToken<() => Date>('PROGRESS_NOW', {
  providedIn: 'root',
  factory: () => () => new Date(),
});

/** Gün veya Date; gün için yerel 'YYYY-MM-DD' kullanılır. */
export type DayInput = Date | string;

export interface ExerciseTrend {
  /** Son `days` gün. */
  recent: ExerciseStats;
  /** Ondan önceki `days` gün. */
  previous: ExerciseStats;
  /**
   * recent.accuracy - previous.accuracy (0..1 ölçeğinde, örn. 0.12 = +12 puan).
   * İki dönemde de en az `minQuestions` soru yoksa null.
   */
  accuracyDelta: number | null;
}

/**
 * YEREL ilerleme/istatistik servisi. Hiçbir veri cihazdan dışarı gönderilmez;
 * günlük toplamlar Ionic Storage içinde 'progressStats' anahtarında tutulur.
 *
 * Yazma (egzersiz akışı tarafından çağrılır): recordActivity, recordWrongAttempt,
 * recordQuestionAnswered. Okuma (sorgu API'si): getDailyStats, getRecentDailyStats,
 * getExerciseStats, getAllExerciseStats, getExerciseTrend, getStreak,
 * getLastPracticedAt, getLastPracticedMap, hasAnyData.
 *
 * "Soru" burada egzersiz ekranındaki sayaçla aynıdır: cevaplanan her parça (segment).
 */
@Injectable({
  providedIn: 'root',
})
export class ProgressService {
  private readonly _storage = inject(StorageService);
  private readonly _now = inject(PROGRESS_NOW);

  private _data: ProgressData | null = null;
  private _queue: Promise<unknown> = Promise.resolve();

  // Etkileşim zamanı takibi (yalnızca bellekte)
  private _lastInteractionAt: number | null = null;
  private _lastInteractionExerciseId: string | null = null;

  // ---------------------------------------------------------------
  // Yazma API'si
  // ---------------------------------------------------------------

  /**
   * Kullanıcı bir alıştırmada etkileşime girdi (örn. yeni soru istendi).
   * Yalnızca çalışma süresini günceller; soru sayısını değiştirmez.
   */
  recordActivity(exerciseId: string): Promise<void> {
    return this._record(exerciseId, {}, false);
  }

  /** Bir yanlış deneme yapıldı. */
  recordWrongAttempt(exerciseId: string): Promise<void> {
    return this._record(exerciseId, { wrongAttempts: 1 }, true);
  }

  /**
   * Bir soru (parça) cevaplandı.
   * @param firstTryCorrect ilk denemede doğru mu (yanlış deneme olmadan)
   */
  recordQuestionAnswered(
    exerciseId: string,
    firstTryCorrect: boolean,
  ): Promise<void> {
    return this._record(
      exerciseId,
      { questions: 1, correctFirstTry: firstTryCorrect ? 1 : 0 },
      true,
    );
  }

  /** Tüm kayıtları siler. */
  reset(): Promise<void> {
    this._lastInteractionAt = null;
    this._lastInteractionExerciseId = null;
    return this._run(async () => {
      this._data = emptyProgressData();
      await this._save();
    });
  }

  // ---------------------------------------------------------------
  // Sorgu API'si (hepsi Promise döndürür; bekleyen yazmalar bittikten sonra okur)
  // ---------------------------------------------------------------

  /** En az bir soru cevaplanmış kayıt var mı? */
  hasAnyData(): Promise<boolean> {
    return this._run(() =>
      Object.values(this._data!.days).some((day) =>
        Object.values(day).some((s) => s.questions > 0),
      ),
    );
  }

  /**
   * [from, to] aralığındaki (ikisi de dahil) HER yerel gün için bir kayıt,
   * artan tarih sırasıyla. Çalışılmayan günler sıfır değerlidir.
   */
  getDailyStats(from: DayInput, to: DayInput): Promise<DailyStats[]> {
    return this._run(() =>
      dailyStatsInRange(this._data!, this._key(from), this._key(to)),
    );
  }

  /** Bugün dahil son `days` gün (varsayılan 7). */
  getRecentDailyStats(days: number = 7): Promise<DailyStats[]> {
    return this._run(() => {
      const today = toDayKey(this._now());
      return dailyStatsInRange(this._data!, addDays(today, -(days - 1)), today);
    });
  }

  /**
   * Bir alıştırmanın toplamları. Aralık verilmezse tüm zamanlar.
   * `lastPracticedAt` her zaman tüm zamanlar içindir.
   */
  getExerciseStats(
    exerciseId: string,
    range?: { from?: DayInput; to?: DayInput },
  ): Promise<ExerciseStats> {
    return this._run(() =>
      exerciseStatsInRange(
        this._data!,
        exerciseId,
        range?.from ? this._key(range.from) : null,
        range?.to ? this._key(range.to) : null,
      ),
    );
  }

  /** Kaydı olan tüm alıştırmaların toplamları (yalnızca soru çözülmüş olanlar). */
  getAllExerciseStats(range?: {
    from?: DayInput;
    to?: DayInput;
  }): Promise<ExerciseStats[]> {
    return this._run(() => {
      const ids = new Set<string>();
      for (const day of Object.values(this._data!.days)) {
        for (const [id, s] of Object.entries(day)) {
          if (s.questions > 0) {
            ids.add(id);
          }
        }
      }
      return [...ids]
        .map((id) =>
          exerciseStatsInRange(
            this._data!,
            id,
            range?.from ? this._key(range.from) : null,
            range?.to ? this._key(range.to) : null,
          ),
        )
        .filter((s) => s.questions > 0);
    });
  }

  /** Son `days` gün ile ondan önceki `days` günün karşılaştırması. */
  getExerciseTrend(
    exerciseId: string,
    days: number = 7,
    minQuestions: number = 5,
  ): Promise<ExerciseTrend> {
    return this._run(() => {
      const today = toDayKey(this._now());
      const recentFrom = addDays(today, -(days - 1));
      const previousTo = addDays(recentFrom, -1);
      const previousFrom = addDays(previousTo, -(days - 1));
      const recent = exerciseStatsInRange(
        this._data!,
        exerciseId,
        recentFrom,
        today,
      );
      const previous = exerciseStatsInRange(
        this._data!,
        exerciseId,
        previousFrom,
        previousTo,
      );
      const accuracyDelta =
        recent.accuracy !== null &&
        previous.accuracy !== null &&
        recent.questions >= minQuestions &&
        previous.questions >= minQuestions
          ? recent.accuracy - previous.accuracy
          : null;
      return { recent, previous, accuracyDelta };
    });
  }

  /** Güncel/en uzun seri. Bugün çalışılmadıysa seri dünden devam eder. */
  getStreak(): Promise<Streak> {
    return this._run(() =>
      calculateStreak(this._data!, toDayKey(this._now())),
    );
  }

  /** Bir alıştırmanın son çalışma zamanı; hiç çalışılmadıysa null. */
  getLastPracticedAt(exerciseId: string): Promise<Date | null> {
    return this._run(
      () =>
        exerciseStatsInRange(this._data!, exerciseId, null, null)
          .lastPracticedAt,
    );
  }

  /** Alıştırma id -> son çalışma zamanı (yalnızca çalışılmış olanlar). */
  getLastPracticedMap(): Promise<{ [exerciseId: string]: Date }> {
    return this._run(() => {
      const last: { [exerciseId: string]: number } = {};
      for (const day of Object.values(this._data!.days)) {
        for (const [id, s] of Object.entries(day)) {
          if (s.lastPracticedAt > (last[id] ?? 0)) {
            last[id] = s.lastPracticedAt;
          }
        }
      }
      const result: { [exerciseId: string]: Date } = {};
      for (const [id, t] of Object.entries(last)) {
        result[id] = new Date(t);
      }
      return result;
    });
  }

  // ---------------------------------------------------------------
  // İç işleyiş
  // ---------------------------------------------------------------

  private _key(day: DayInput): string {
    return typeof day === 'string' ? day : toDayKey(day);
  }

  /** Yazma/okuma işlemlerini sıraya dizer; veri ilk kullanımda yüklenir. */
  private _run<T>(fn: () => T | Promise<T>): Promise<T> {
    const result = this._queue.then(async () => {
      if (!this._data) {
        this._data = await this._load();
      }
      return fn();
    });
    // Bir işlem hata verse bile sıra durmasın
    this._queue = result.catch(() => undefined);
    return result;
  }

  private async _load(): Promise<ProgressData> {
    try {
      return sanitizeProgressData(await this._storage.get(PROGRESS_STORAGE_KEY));
    } catch (e) {
      console.error('İlerleme verisi okunamadı', e);
      return emptyProgressData();
    }
  }

  private async _save(): Promise<void> {
    pruneOldDays(this._data!, toDayKey(this._now()));
    await this._storage.set(PROGRESS_STORAGE_KEY, this._data);
  }

  /** Önceki etkileşimden bu yana geçen süre (en fazla IDLE_GAP_CAP_MS). */
  private _creditMs(exerciseId: string, nowMs: number): number {
    let credit = 0;
    if (
      this._lastInteractionAt !== null &&
      this._lastInteractionExerciseId === exerciseId &&
      nowMs > this._lastInteractionAt
    ) {
      credit = Math.min(nowMs - this._lastInteractionAt, IDLE_GAP_CAP_MS);
    }
    this._lastInteractionAt = nowMs;
    this._lastInteractionExerciseId = exerciseId;
    return credit;
  }

  private _record(
    exerciseId: string,
    delta: Partial<ExerciseCounters>,
    touchLastPracticed: boolean,
  ): Promise<void> {
    // Zaman damgası ve süre hesabı çağrı anında (eşzamanlı) yapılır.
    const now = this._now();
    const nowMs = now.getTime();
    const creditMs = this._creditMs(exerciseId, nowMs);
    if (creditMs === 0 && Object.keys(delta).length === 0) {
      return Promise.resolve();
    }
    return this._run(async () => {
      const dayKey = toDayKey(now);
      const day = (this._data!.days[dayKey] ??= {});
      const entry = (day[exerciseId] ??= {
        questions: 0,
        correctFirstTry: 0,
        wrongAttempts: 0,
        practiceMs: 0,
        lastPracticedAt: 0,
      });
      entry.questions += delta.questions ?? 0;
      entry.correctFirstTry += delta.correctFirstTry ?? 0;
      entry.wrongAttempts += delta.wrongAttempts ?? 0;
      entry.practiceMs += creditMs;
      if (touchLastPracticed) {
        entry.lastPracticedAt = Math.max(entry.lastPracticedAt, nowMs);
      }
      await this._save();
    }).catch((e) => {
      // İstatistik yazılamasa da alıştırma akışı bozulmasın.
      console.error('İlerleme kaydedilemedi', e);
    });
  }
}
