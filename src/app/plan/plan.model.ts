/**
 * "Bugünün antrenmanı" veri modeli ve ayar sabitleri.
 * Saklama anahtarı 'progressStats'tan TAMAMEN ayrıdır; ilerleme verisine dokunulmaz.
 */

export const PLAN_STORAGE_KEY = 'dailyPlan';

export const TARGET_MINUTE_OPTIONS = [10, 15, 20] as const;
export type TargetMinutes = (typeof TARGET_MINUTE_OPTIONS)[number];
export const DEFAULT_TARGET_MINUTES: TargetMinutes = 15;

/** Bir bölümün (blok) neden planda olduğu. */
export type PlanBlockKind =
  /** Müfredattaki güncel konuya devam. */
  | 'main'
  /** Son günlerde zorlanılan konu. */
  | 'weak'
  /** Bir süredir çalışılmayan, daha önce öğrenilmiş konu (aralıklı tekrar). */
  | 'review'
  /** Çeşitlilik için kısa ritim bölümü. */
  | 'variety'
  /** Plan 3 bölüme ulaşsın diye: bir süredir çalışılmayan açık konu. */
  | 'extra'
  /** Plan 3 bölüme ulaşsın diye: sıradaki (henüz açılmamış) konuya kısa bakış. */
  | 'preview';

export interface PlanBlock {
  exerciseId: string;
  kind: PlanBlockKind;
  /** Hedef soru sayısı (egzersiz ekranındaki sayaçla aynı: cevaplanan her parça). */
  questions: number;
  /** Kullanıcıya gösterilen kısa "neden" metni (Türkçe). */
  reason: string;
  /** Önerilen ayar için kısa ipucu (Türkçe). Ayarlar ASLA otomatik değiştirilmez. */
  hint?: string;
  /**
   * Plan oluşturulduğunda bu alıştırmada BUGÜN zaten cevaplanmış soru sayısı.
   * Tamamlanma = şu anki bugünkü sayı - baseline.
   */
  baseline: number;
}

export interface DailyPlan {
  /** Planın ait olduğu YEREL gün, 'YYYY-MM-DD'. */
  day: string;
  /** Oluşturulma zamanı (epoch ms). */
  createdAt: number;
  targetMinutes: TargetMinutes;
  /** "Planı yenile" her basıldığında artar; adaylar arasındaki seçimi döndürür. */
  variation: number;
  blocks: PlanBlock[];
}

/**
 * İlerleme verisinin "parmak izi": tüm zamanların soru toplamı ve en eski çalışılmış gün.
 * Toplam düşerse ya da en eski gün ileri kayarsa ilerleme sıfırlanmıştır.
 */
export interface ProgressFingerprint {
  totalQuestions: number;
  /** En az bir soru çözülmüş en eski gün ('YYYY-MM-DD'); hiç yoksa null. */
  earliestDay: string | null;
}

/** Diskte saklanan her şey. */
export interface StoredPlanState {
  version: 1;
  targetMinutes: TargetMinutes;
  /** Sağlam bulunup geçilmiş müfredat adımları (alıştırma id'leri). Asla geri alınmaz. */
  passedIds: string[];
  variation: number;
  plan: DailyPlan | null;
  /** Plan en son üretilirken / yüklenirken görülen ilerleme parmak izi (yoksa null). */
  fingerprint: ProgressFingerprint | null;
}

export function emptyPlanState(): StoredPlanState {
  return {
    version: 1,
    targetMinutes: DEFAULT_TARGET_MINUTES,
    passedIds: [],
    variation: 0,
    plan: null,
    fingerprint: null,
  };
}

const BLOCK_KINDS: readonly PlanBlockKind[] = [
  'main',
  'weak',
  'review',
  'variety',
  'extra',
  'preview',
];

function isTargetMinutes(value: unknown): value is TargetMinutes {
  return (TARGET_MINUTE_OPTIONS as readonly unknown[]).includes(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && isFinite(value) && value >= 0;
}

function sanitizePlan(raw: unknown): DailyPlan | null {
  const p = raw as DailyPlan | null;
  if (
    !p ||
    typeof p !== 'object' ||
    typeof p.day !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(p.day) ||
    !isTargetMinutes(p.targetMinutes) ||
    !Array.isArray(p.blocks)
  ) {
    return null;
  }
  const blocks: PlanBlock[] = [];
  for (const b of p.blocks) {
    if (
      !b ||
      typeof b.exerciseId !== 'string' ||
      !BLOCK_KINDS.includes(b.kind) ||
      !isCount(b.questions) ||
      b.questions < 1 ||
      typeof b.reason !== 'string' ||
      !isCount(b.baseline)
    ) {
      return null;
    }
    blocks.push({
      exerciseId: b.exerciseId,
      kind: b.kind,
      questions: b.questions,
      reason: b.reason,
      ...(typeof b.hint === 'string' ? { hint: b.hint } : {}),
      baseline: b.baseline,
    });
  }
  if (blocks.length === 0) {
    return null;
  }
  return {
    day: p.day,
    createdAt: isCount(p.createdAt) ? p.createdAt : 0,
    targetMinutes: p.targetMinutes,
    variation: isCount(p.variation) ? p.variation : 0,
    blocks,
  };
}

/** Diskten okunan ham değeri doğrular; bozuksa varsayılan durumu döndürür. */
export function sanitizePlanState(raw: unknown): StoredPlanState {
  const s = raw as StoredPlanState | null;
  const result = emptyPlanState();
  if (!s || typeof s !== 'object' || s.version !== 1) {
    return result;
  }
  if (isTargetMinutes(s.targetMinutes)) {
    result.targetMinutes = s.targetMinutes;
  }
  if (Array.isArray(s.passedIds)) {
    result.passedIds = s.passedIds.filter((id) => typeof id === 'string');
  }
  if (isCount(s.variation)) {
    result.variation = Math.floor(s.variation);
  }
  result.plan = sanitizePlan(s.plan);
  const f = s.fingerprint;
  if (
    f &&
    typeof f === 'object' &&
    isCount(f.totalQuestions) &&
    (f.earliestDay === null ||
      (typeof f.earliestDay === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(f.earliestDay)))
  ) {
    result.fingerprint = {
      totalQuestions: f.totalQuestions,
      earliestDay: f.earliestDay,
    };
  }
  return result;
}
