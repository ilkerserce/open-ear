/**
 * Yerel ilerleme istatistiklerinin veri modeli ve saf (yan etkisiz) hesaplama
 * fonksiyonları. Tüm "gün" kavramı CİHAZIN YEREL takvim günüdür (UTC değil).
 */

export const PROGRESS_STORAGE_KEY = 'progressStats';

/**
 * Açıkça bozuk bir değer ezilmeden önce buraya kopyalanır. Tek sabit anahtar:
 * zaten bir yedek varsa üzerine yazılmaz.
 */
export const PROGRESS_BACKUP_KEY = 'progressStatsBackup';

/**
 * `reset()` her çağrıldığında artan, KALICI ve ayrı bir işaret (progressStats biçimi
 * değişmez). Diğer özellikler (örn. günlük plan) sıfırlamayı yalnızca bu işaretin
 * değişmesinden anlar; toplamlardan çıkarım yapmaz.
 */
export const PROGRESS_RESET_MARKER_KEY = 'progressResetMarker';

export interface ResetMarker {
  /** Şimdiye kadarki sıfırlama sayısı. */
  count: number;
  /** Son sıfırlamanın zamanı (epoch ms). */
  at: number;
}

/** Diskten okunan ham işareti doğrular; yoksa ya da bozuksa null. */
export function parseResetMarker(raw: unknown): ResetMarker | null {
  const m = raw as ResetMarker | null;
  if (
    m &&
    typeof m === 'object' &&
    typeof m.count === 'number' &&
    isFinite(m.count) &&
    m.count >= 0
  ) {
    return { count: Math.floor(m.count), at: typeof m.at === 'number' ? m.at : 0 };
  }
  return null;
}

/** Yazmalar bu süre içinde toplanıp diske tek seferde yazılır. */
export const FLUSH_DELAY_MS = 1500;

/** Yazma başarısız olursa bu süre sonra yeniden denenir. */
export const FLUSH_RETRY_MS = 10_000;

/** Etkileşimler arası boşluk bu süreyi aşarsa fazlası "boşta" sayılır ve eklenmez. */
export const IDLE_GAP_CAP_MS = 60_000;

/** Bu kadar günden eski kayıtlar silinir (depolama küçük kalsın). */
export const RETENTION_DAYS = 800;

/** Bir alıştırmanın tek bir gündeki sayaçları. */
export interface ExerciseCounters {
  /** Cevaplanan soru (parça) sayısı. */
  questions: number;
  /** İlk denemede doğru cevaplanan soru sayısı. */
  correctFirstTry: number;
  /** Toplam yanlış deneme sayısı. */
  wrongAttempts: number;
  /** Yaklaşık aktif çalışma süresi (ms). */
  practiceMs: number;
}

/** Diskte saklanan, bir alıştırmanın tek günlük toplamı. */
export interface StoredExerciseDay extends ExerciseCounters {
  /** O gün bu alıştırmada son etkileşimin zamanı (epoch ms). */
  lastPracticedAt: number;
}

export interface ProgressData {
  version: 1;
  /** 'YYYY-MM-DD' (yerel gün) -> alıştırma id -> günlük toplam */
  days: { [dayKey: string]: { [exerciseId: string]: StoredExerciseDay } };
}

/** Sorgu API'sinin döndürdüğü günlük özet (tüm alıştırmalar toplamı). */
export interface DailyStats extends ExerciseCounters {
  /** Yerel gün, 'YYYY-MM-DD'. */
  date: string;
  /** İlk denemede doğru oranı (0..1); soru yoksa null. */
  accuracy: number | null;
  /** Alıştırma id -> o günkü sayaçlar (yalnızca o gün çalışılanlar). */
  exercises: { [exerciseId: string]: ExerciseCounters };
}

/** Bir alıştırmanın seçilen aralıktaki toplamı. */
export interface ExerciseStats extends ExerciseCounters {
  exerciseId: string;
  /** İlk denemede doğru oranı (0..1); soru yoksa null. */
  accuracy: number | null;
  /** Aralıkta bu alıştırmanın çalışıldığı gün sayısı. */
  practiceDays: number;
  /** Son çalışma zamanı (tüm zamanlar, aralıktan bağımsız); hiç yoksa null. */
  lastPracticedAt: Date | null;
}

export interface Streak {
  /** Güncel seri (gün). Bugün çalışılmadıysa dünden geriye sayılır. */
  current: number;
  /** Kayıtlı en uzun seri (gün). */
  longest: number;
  practicedToday: boolean;
}

export function emptyProgressData(): ProgressData {
  return { version: 1, days: {} };
}

export function emptyCounters(): ExerciseCounters {
  return { questions: 0, correctFirstTry: 0, wrongAttempts: 0, practiceMs: 0 };
}

// ---------- Yerel gün yardımcıları ----------

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/** Bir anı YEREL takvim gününe çevirir: 'YYYY-MM-DD'. */
export function toDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 'YYYY-MM-DD' -> o günün yerel gece yarısı. */
export function fromDayKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Yerel takvimde gün ekler/çıkarır (yaz saati değişimlerinden etkilenmez). */
export function addDays(key: string, days: number): string {
  const d = fromDayKey(key);
  return toDayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
}

/** İki gün anahtarı arasındaki (dahil) tüm günler, artan sırada. */
export function dayKeysInRange(fromKey: string, toKey: string): string[] {
  const keys: string[] = [];
  // Güvenlik: kontrolsüz büyük aralıkları engelle
  for (let key = fromKey, i = 0; key <= toKey && i < 5000; i++) {
    keys.push(key);
    key = addDays(key, 1);
  }
  return keys;
}

// ---------- Toplama ----------

export function accuracyOf(counters: ExerciseCounters): number | null {
  return counters.questions > 0
    ? counters.correctFirstTry / counters.questions
    : null;
}

export function addCounters(
  target: ExerciseCounters,
  add: ExerciseCounters,
): ExerciseCounters {
  target.questions += add.questions;
  target.correctFirstTry += add.correctFirstTry;
  target.wrongAttempts += add.wrongAttempts;
  target.practiceMs += add.practiceMs;
  return target;
}

function countersOf(stored: StoredExerciseDay): ExerciseCounters {
  return {
    questions: stored.questions,
    correctFirstTry: stored.correctFirstTry,
    wrongAttempts: stored.wrongAttempts,
    practiceMs: stored.practiceMs,
  };
}

export function dailyStatsOf(data: ProgressData, dayKey: string): DailyStats {
  const total = emptyCounters();
  const exercises: DailyStats['exercises'] = {};
  for (const [id, stored] of Object.entries(data.days[dayKey] ?? {})) {
    exercises[id] = countersOf(stored);
    addCounters(total, stored);
  }
  return { date: dayKey, ...total, accuracy: accuracyOf(total), exercises };
}

export function dailyStatsInRange(
  data: ProgressData,
  fromKey: string,
  toKey: string,
): DailyStats[] {
  return dayKeysInRange(fromKey, toKey).map((key) => dailyStatsOf(data, key));
}

export function exerciseStatsInRange(
  data: ProgressData,
  exerciseId: string,
  fromKey: string | null,
  toKey: string | null,
): ExerciseStats {
  const total = emptyCounters();
  let practiceDays = 0;
  let last = 0;
  for (const [key, day] of Object.entries(data.days)) {
    const stored = day[exerciseId];
    if (!stored) {
      continue;
    }
    last = Math.max(last, stored.lastPracticedAt ?? 0);
    if ((fromKey && key < fromKey) || (toKey && key > toKey)) {
      continue;
    }
    if (stored.questions > 0) {
      practiceDays++;
    }
    addCounters(total, stored);
  }
  return {
    exerciseId,
    ...total,
    accuracy: accuracyOf(total),
    practiceDays,
    lastPracticedAt: last ? new Date(last) : null,
  };
}

/** "Çalışılmış gün": en az bir soru cevaplanmış gün. */
function hasPractice(data: ProgressData, dayKey: string): boolean {
  return Object.values(data.days[dayKey] ?? {}).some((s) => s.questions > 0);
}

export function calculateStreak(data: ProgressData, todayKey: string): Streak {
  const practicedToday = hasPractice(data, todayKey);

  // Güncel seri: bugün çalışıldıysa bugünden, değilse dünden geriye say.
  let current = 0;
  let key = practicedToday ? todayKey : addDays(todayKey, -1);
  while (hasPractice(data, key)) {
    current++;
    key = addDays(key, -1);
  }

  // En uzun seri: çalışılmış günleri sıralayıp ardışık olanları say.
  const practicedKeys = Object.keys(data.days)
    .filter((k) => hasPractice(data, k))
    .sort();
  let longest = 0;
  let run = 0;
  let previous: string | null = null;
  for (const k of practicedKeys) {
    run = previous !== null && addDays(previous, 1) === k ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = k;
  }

  return { current, longest: Math.max(longest, current), practicedToday };
}

/** Eski kayıtları siler (yerinde değiştirir). */
export function pruneOldDays(data: ProgressData, todayKey: string): void {
  const oldest = addDays(todayKey, -RETENTION_DAYS);
  for (const key of Object.keys(data.days)) {
    if (key < oldest) {
      delete data.days[key];
    }
  }
}

/** `delta` içindeki sayaçları `base` üzerine ekler (yerinde değiştirir). */
export function mergeProgress(
  base: ProgressData,
  delta: ProgressData,
): ProgressData {
  for (const [dayKey, day] of Object.entries(delta.days)) {
    for (const [id, add] of Object.entries(day)) {
      const target = ((base.days[dayKey] ??= {})[id] ??= {
        ...emptyCounters(),
        lastPracticedAt: 0,
      });
      addCounters(target, add);
      target.lastPracticedAt = Math.max(
        target.lastPracticedAt,
        add.lastPracticedAt,
      );
    }
  }
  return base;
}

export function isProgressEmpty(data: ProgressData): boolean {
  return Object.keys(data.days).length === 0;
}

/** Diskteki ham değerin türü. */
export type ParsedStored =
  | { kind: 'empty'; data: ProgressData }
  | { kind: 'ok'; data: ProgressData }
  /** Daha yeni bir sürümün yazdığı veri (sayısal version > 1). Üzerine ASLA yazılmaz. */
  | { kind: 'newer' }
  /** Açıkça bozuk (nesne değil, version yok/geçersiz ya da biçimi bozuk). Yedeklenip ezilebilir. */
  | { kind: 'corrupt' };

export function parseStoredProgress(raw: unknown): ParsedStored {
  if (raw === null || raw === undefined) {
    return { kind: 'empty', data: emptyProgressData() };
  }
  const candidate = raw as ProgressData;
  if (
    typeof raw === 'object' &&
    typeof candidate.version === 'number' &&
    candidate.version > 1
  ) {
    return { kind: 'newer' };
  }
  if (
    typeof raw === 'object' &&
    candidate.version === 1 &&
    candidate.days &&
    typeof candidate.days === 'object' &&
    !Array.isArray(candidate.days)
  ) {
    return { kind: 'ok', data: sanitizeProgressData(raw) };
  }
  return { kind: 'corrupt' };
}

/** Diskten okunan değeri doğrular; bozuksa boş veri döndürür. */
export function sanitizeProgressData(raw: unknown): ProgressData {
  const result = emptyProgressData();
  if (
    !raw ||
    typeof raw !== 'object' ||
    (raw as ProgressData).version !== 1 ||
    !(raw as ProgressData).days ||
    typeof (raw as ProgressData).days !== 'object'
  ) {
    return result;
  }
  const num = (v: unknown) =>
    typeof v === 'number' && isFinite(v) && v >= 0 ? v : 0;
  for (const [dayKey, day] of Object.entries((raw as ProgressData).days)) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dayKey) ||
      !day ||
      typeof day !== 'object'
    ) {
      continue;
    }
    for (const [id, s] of Object.entries(day)) {
      if (!s || typeof s !== 'object') {
        continue;
      }
      (result.days[dayKey] ??= {})[id] = {
        questions: num(s.questions),
        correctFirstTry: num(s.correctFirstTry),
        wrongAttempts: num(s.wrongAttempts),
        practiceMs: num(s.practiceMs),
        lastPracticedAt: num(s.lastPracticedAt),
      };
    }
  }
  return result;
}
