import {
  Injectable,
  InjectionToken,
  NgZone,
  OnDestroy,
  inject,
} from '@angular/core';
import { StorageService } from '../storage/storage.service';
import {
  DailyStats,
  ExerciseStats,
  FLUSH_DELAY_MS,
  FLUSH_RETRY_MS,
  IDLE_GAP_CAP_MS,
  PROGRESS_BACKUP_KEY,
  PROGRESS_RESET_MARKER_KEY,
  PROGRESS_STORAGE_KEY,
  ProgressData,
  ResetMarker,
  StoredExerciseDay,
  Streak,
  addDays,
  calculateStreak,
  dailyStatsInRange,
  emptyProgressData,
  exerciseStatsInRange,
  isProgressEmpty,
  mergeProgress,
  parseResetMarker,
  parseStoredProgress,
  pruneOldDays,
  toDayKey,
} from './progress.model';

/** Şimdiki zaman kaynağı (testlerde sahte saat verilebilsin diye). */
export const PROGRESS_NOW = new InjectionToken<() => Date>('PROGRESS_NOW', {
  providedIn: 'root',
  factory: () => () => new Date(),
});

/**
 * Aynı anda açık birden çok sekmenin okuma-değiştirme-yazma işlemlerini
 * birbirinden ayırmak için kilit. Varsayılan: Web Locks API (yoksa kilitsiz).
 */
export type ProgressLock = <T>(fn: () => Promise<T>) => Promise<T>;
export const PROGRESS_LOCK = new InjectionToken<ProgressLock>('PROGRESS_LOCK', {
  providedIn: 'root',
  factory:
    () =>
    <T>(fn: () => Promise<T>): Promise<T> => {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
      return locks?.request
        ? locks.request('open-ear-progress', fn)
        : fn();
    },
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
 * recordQuestionAnswered, restartTiming, leaveExercise, flush.
 * Okuma (sorgu API'si): getDailyStats, getRecentDailyStats, getExerciseStats,
 * getAllExerciseStats, getExerciseTrend, getStreak, getLastPracticedAt,
 * getLastPracticedMap, hasAnyData.
 *
 * "Soru" burada egzersiz ekranındaki sayaçla aynıdır: cevaplanan her parça (segment).
 *
 * Saklama tasarımı (veri kaybını önlemek için):
 * - Kayıtlar önce bellekteki "bekleyen fark" (`_pending`) içine eklenir; disk
 *   değil yalnızca bu fark değişir. Sorgular diskteki veri + bekleyen farkı birleştirir.
 * - Fark, kısa bir gecikmeyle (ve sekme gizlenirken/kapanırken) diske yazılır:
 *   kilit altında diski YENİDEN okur, farkı üstüne ekler, geri yazar. Böylece
 *   başka sekmelerin yazdıkları ezilmez ve hiçbir artış kaybolmaz.
 * - Diskte daha yeni bir sürümün verisi (version > 1) varsa hiç yazılmaz; açıkça
 *   bozuk bir değer ezilmeden önce 'progressStatsBackup' anahtarına yedeklenir.
 *   Okuma/yazma hatasında fark bellekte tutulur ve sonra yeniden denenir.
 */
@Injectable({
  providedIn: 'root',
})
export class ProgressService implements OnDestroy {
  private readonly _storage = inject(StorageService);
  private readonly _now = inject(PROGRESS_NOW);
  private readonly _lock = inject(PROGRESS_LOCK);
  private readonly _zone = inject(NgZone);

  /** Henüz diske yazılmamış artışlar. */
  private _pending: ProgressData = emptyProgressData();
  private _flushTimer: ReturnType<typeof setTimeout> | null = null;
  private _queue: Promise<unknown> = Promise.resolve();
  /** Her sıfırlamada artar; süren bir yazma başarısız olursa eski farkı geri koymasın diye. */
  private _resetGeneration = 0;
  private _loggedNewerFormat = false;
  private _readFailures = 0;

  // Etkileşim zamanı takibi (yalnızca bellekte)
  private _lastInteractionAt: number | null = null;
  private _lastInteractionExerciseId: string | null = null;

  private readonly _onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      this.flush();
    }
  };
  private readonly _onPageHide = () => {
    this.flush();
  };

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
      window.addEventListener('pagehide', this._onPageHide);
    }
  }

  ngOnDestroy(): void {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
      window.removeEventListener('pagehide', this._onPageHide);
    }
    this._clearTimer();
  }

  // ---------------------------------------------------------------
  // Yazma API'si (eşzamanlı; belleği hemen günceller, yazma gecikmeli yapılır)
  // ---------------------------------------------------------------

  /**
   * Kullanıcı bir alıştırmada etkileşime girdi (örn. yeni soru istendi).
   * Yalnızca çalışma süresini günceller; soru sayısını değiştirmez.
   */
  recordActivity(exerciseId: string): void {
    this._record(exerciseId, {}, false);
  }

  /** Bir yanlış deneme yapıldı. */
  recordWrongAttempt(exerciseId: string): void {
    this._record(exerciseId, { wrongAttempts: 1 }, true);
  }

  /**
   * Bir soru (parça) cevaplandı.
   * @param firstTryCorrect ilk denemede doğru mu (yanlış deneme olmadan)
   */
  recordQuestionAnswered(exerciseId: string, firstTryCorrect: boolean): void {
    this._record(
      exerciseId,
      { questions: 1, correctFirstTry: firstTryCorrect ? 1 : 0 },
      true,
    );
  }

  /**
   * Süre ölçümünü sıfırlar: sonraki etkileşim, öncesindeki boşluk için süre
   * eklemez. Alıştırma açılırken ve ayar/sıfırlama gibi araya giren işlemlerden
   * sonra çağrılır (başka sayfada/ayar penceresinde geçen süre sayılmasın).
   */
  restartTiming(): void {
    this._lastInteractionAt = null;
    this._lastInteractionExerciseId = null;
  }

  /** Alıştırmadan çıkıldı: süre ölçümünü sıfırlar ve bekleyen kayıtları yazar. */
  leaveExercise(): Promise<void> {
    this.restartTiming();
    return this.flush();
  }

  /** Bekleyen kayıtları hemen diske yazar. */
  flush(): Promise<void> {
    return this._run(() => this._flushNow());
  }

  /**
   * Sorgularda diskteki veri okunamadığı (hata) ya da güvenilmez olduğu (daha yeni
   * sürüm / bozuk) için boş sayıldığı kaç kez oldu. Başka özellikler, bir dizi sorgudan
   * önce ve sonra bu sayıyı karşılaştırıp "okuma sağlıklı mıydı" sonucuna varır;
   * sağlıksız bir okumadan çıkarım yapmamalıdır.
   */
  get readFailureCount(): number {
    return this._readFailures;
  }

  /** Tüm kayıtları siler (bekleyenler dahil) ve kalıcı sıfırlama işaretini artırır. */
  reset(): Promise<void> {
    this.restartTiming();
    this._clearTimer();
    this._resetGeneration++;
    this._pending = emptyProgressData();
    return this._run(() =>
      this._lock(async () => {
        // Önce işaret: veri silinirken yarıda kalırsa sıfırlama kaçırılmaz.
        const previous = parseResetMarker(
          await this._storage.get(PROGRESS_RESET_MARKER_KEY),
        );
        const marker: ResetMarker = {
          count: (previous?.count ?? 0) + 1,
          at: this._now().getTime(),
        };
        await this._storage.set(PROGRESS_RESET_MARKER_KEY, marker);
        await this._storage.set(PROGRESS_STORAGE_KEY, emptyProgressData());
      }),
    );
  }

  // ---------------------------------------------------------------
  // Sorgu API'si (hepsi Promise döndürür; henüz yazılmamış kayıtları da yansıtır)
  // ---------------------------------------------------------------

  /**
   * Son `reset()` işareti; hiç sıfırlanmadıysa (ya da okunamadıysa) null.
   * Okunamazsa `readFailureCount` artar.
   */
  getResetMarker(): Promise<ResetMarker | null> {
    return this._run(async () => {
      try {
        return parseResetMarker(
          await this._storage.get(PROGRESS_RESET_MARKER_KEY),
        );
      } catch (e) {
        this._readFailures++;
        console.error('İlerleme sıfırlama işareti okunamadı', e);
        return null;
      }
    });
  }

  /** En az bir soru cevaplanmış kayıt var mı? */
  hasAnyData(): Promise<boolean> {
    return this._query((data) =>
      Object.values(data.days).some((day) =>
        Object.values(day).some((s) => s.questions > 0),
      ),
    );
  }

  /**
   * [from, to] aralığındaki (ikisi de dahil) HER yerel gün için bir kayıt,
   * artan tarih sırasıyla. Çalışılmayan günler sıfır değerlidir.
   */
  getDailyStats(from: DayInput, to: DayInput): Promise<DailyStats[]> {
    return this._query((data) =>
      dailyStatsInRange(data, this._key(from), this._key(to)),
    );
  }

  /** Bugün dahil son `days` gün (varsayılan 7). */
  getRecentDailyStats(days: number = 7): Promise<DailyStats[]> {
    return this._query((data) => {
      const today = toDayKey(this._now());
      return dailyStatsInRange(data, addDays(today, -(days - 1)), today);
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
    return this._query((data) =>
      exerciseStatsInRange(
        data,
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
    return this._query((data) => {
      const ids = new Set<string>();
      for (const day of Object.values(data.days)) {
        for (const [id, s] of Object.entries(day)) {
          if (s.questions > 0) {
            ids.add(id);
          }
        }
      }
      return [...ids]
        .map((id) =>
          exerciseStatsInRange(
            data,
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
    return this._query((data) => {
      const today = toDayKey(this._now());
      const recentFrom = addDays(today, -(days - 1));
      const previousTo = addDays(recentFrom, -1);
      const previousFrom = addDays(previousTo, -(days - 1));
      const recent = exerciseStatsInRange(data, exerciseId, recentFrom, today);
      const previous = exerciseStatsInRange(
        data,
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
    return this._query((data) =>
      calculateStreak(data, toDayKey(this._now())),
    );
  }

  /** Bir alıştırmanın son çalışma zamanı; hiç çalışılmadıysa null. */
  getLastPracticedAt(exerciseId: string): Promise<Date | null> {
    return this._query(
      (data) =>
        exerciseStatsInRange(data, exerciseId, null, null).lastPracticedAt,
    );
  }

  /** Alıştırma id -> son çalışma zamanı (yalnızca çalışılmış olanlar). */
  getLastPracticedMap(): Promise<{ [exerciseId: string]: Date }> {
    return this._query((data) => {
      const last: { [exerciseId: string]: number } = {};
      for (const day of Object.values(data.days)) {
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

  /** Diskle ilgili işlemleri sıraya dizer; bir işlem hata verse bile sıra durmaz. */
  private _run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this._queue.then(fn);
    this._queue = result.catch(() => undefined);
    return result;
  }

  /** Disk + bekleyen farkın birleşimi üzerinde bir sorgu çalıştırır. */
  private _query<T>(fn: (data: ProgressData) => T): Promise<T> {
    return this._run(async () => {
      let base = emptyProgressData();
      try {
        const parsed = parseStoredProgress(
          await this._storage.get(PROGRESS_STORAGE_KEY),
        );
        if (parsed.kind === 'ok' || parsed.kind === 'empty') {
          base = parsed.data;
        } else {
          this._readFailures++;
        }
      } catch (e) {
        this._readFailures++;
        console.error('İlerleme verisi okunamadı', e);
      }
      return fn(mergeProgress(base, this._pending));
    });
  }

  private _clearTimer(): void {
    if (this._flushTimer !== null) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
  }

  private _scheduleFlush(delayMs: number): void {
    if (this._flushTimer !== null) {
      return;
    }
    // Zamanlayıcı Angular değişiklik algılamayı tetiklemesin
    this._zone.runOutsideAngular(() => {
      this._flushTimer = setTimeout(() => {
        this._flushTimer = null;
        this.flush();
      }, delayMs);
    });
  }

  /** Bekleyen farkı, diski yeniden okuyup üstüne ekleyerek yazar. */
  private async _flushNow(): Promise<void> {
    this._clearTimer();
    if (isProgressEmpty(this._pending)) {
      return;
    }
    const delta = this._pending;
    const generation = this._resetGeneration;
    this._pending = emptyProgressData();
    // Başarısızlıkta fark geri konur; ama arada sıfırlama yapıldıysa atılır.
    const restoreDelta = () => {
      if (generation === this._resetGeneration) {
        mergeProgress(this._pending, delta);
      }
    };
    try {
      const written = await this._lock(async () => {
        const raw = await this._storage.get(PROGRESS_STORAGE_KEY);
        const parsed = parseStoredProgress(raw);
        let base: ProgressData;
        if (parsed.kind === 'newer') {
          // Daha yeni bir sürümün verisi: asla ezme, yazma.
          return false;
        } else if (parsed.kind === 'corrupt') {
          // Açıkça bozuk değer: tek sabit anahtara yedekle (var olan yedeğin
          // üzerine yazma), sonra değiştir. Yedek yazılamazsa hiçbir şey ezilmez.
          const existingBackup = await this._storage.get(PROGRESS_BACKUP_KEY);
          if (existingBackup === null || existingBackup === undefined) {
            await this._storage.set(PROGRESS_BACKUP_KEY, raw);
          }
          base = emptyProgressData();
        } else {
          base = parsed.data;
        }
        mergeProgress(base, delta);
        pruneOldDays(base, toDayKey(this._now()));
        await this._storage.set(PROGRESS_STORAGE_KEY, base);
        return true;
      });
      if (!written) {
        // Kayıtlar bellekte kalır; sürekli yeniden deneme yok (bir sonraki
        // kayıtta/sekme gizlenince yeniden bakılır).
        restoreDelta();
        if (!this._loggedNewerFormat) {
          this._loggedNewerFormat = true;
          console.warn(
            'İlerleme verisi daha yeni bir sürümün biçiminde; üzerine yazılmıyor.',
          );
        }
      }
    } catch (e) {
      console.error('İlerleme kaydedilemedi', e);
      restoreDelta();
      if (generation === this._resetGeneration) {
        this._scheduleFlush(FLUSH_RETRY_MS);
      }
    }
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
    delta: Partial<
      Pick<
        StoredExerciseDay,
        'questions' | 'correctFirstTry' | 'wrongAttempts'
      >
    >,
    touchLastPracticed: boolean,
  ): void {
    const now = this._now();
    const nowMs = now.getTime();
    const creditMs = this._creditMs(exerciseId, nowMs);
    if (creditMs === 0 && Object.keys(delta).length === 0) {
      return;
    }
    const dayKey = toDayKey(now);
    const day = (this._pending.days[dayKey] ??= {});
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
    this._scheduleFlush(FLUSH_DELAY_MS);
  }
}
