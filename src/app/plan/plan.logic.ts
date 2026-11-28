/**
 * Plan üretimi: SAF (yan etkisiz, deterministik) fonksiyonlar.
 * Aynı girdi her zaman aynı planı üretir; rastgelelik yok.
 * Veri ProgressService'ten servis katmanında toplanıp buraya girdi olarak verilir.
 */
import { fromDayKey, toDayKey } from '../progress/progress.model';
import {
  CURRICULUM,
  CurriculumStep,
  DEFAULT_SECONDS_PER_QUESTION,
} from './curriculum';
import { DailyPlan, PlanBlock, PlanBlockKind, TargetMinutes } from './plan.model';

// ---------- Eşikler (hepsi tek yerde, kolayca ayarlanabilir) ----------

/** Sıradaki konunun açılması: son 7 günde en az 40 soru VE ilk denemede en az %80 doğru. */
export const UNLOCK_WINDOW_DAYS = 7;
export const UNLOCK_MIN_QUESTIONS = 40;
export const UNLOCK_MIN_ACCURACY = 0.8;

/** "Zorlanıyor": son 14 günde en az 20 soru VE ilk denemede %65'ten az doğru. */
export const WEAK_WINDOW_DAYS = 14;
export const WEAK_MIN_QUESTIONS = 20;
export const WEAK_MAX_ACCURACY = 0.65;

/** Açık bir konu bu kadar gündür çalışılmadıysa tekrar önerilir. */
export const REVIEW_AFTER_DAYS = 3;
/** Güncel konuya bu kadar gündür dokunulmadıysa kolay bir ısınma önerilir. */
export const LONG_GAP_DAYS = 7;

export const MIN_BLOCKS = 3;
/** Soru sayıları bu adımlara yuvarlanır; en az bu kadar olur. */
export const QUESTION_STEP = 5;
export const MIN_BLOCK_QUESTIONS = 5;

/** Çeşitlilik bölümü için kullanılan alıştırma. */
export const VARIETY_EXERCISE_ID = 'rhythm';

/** Bölümlere süre payı (sonra, plandaki bölümlere göre normalleştirilir). */
export const BLOCK_SHARES: Record<PlanBlockKind, number> = {
  main: 0.5,
  weak: 0.2,
  review: 0.15,
  variety: 0.15,
  extra: 0.15,
  preview: 0.1,
};

// ---------- Girdi / çıktı tipleri ----------

export interface WindowStats {
  questions: number;
  /** İlk denemede doğru oranı, 0..1; soru yoksa null. */
  accuracy: number | null;
}

export interface ExerciseSnapshot {
  last7: WindowStats;
  last14: WindowStats;
  /** Tüm zamanlardaki son çalışma (epoch ms); hiç yoksa null. */
  lastPracticedAt: number | null;
}

export interface PlanInputs {
  /** Bugün (yerel gün, 'YYYY-MM-DD'). */
  today: string;
  nowMs: number;
  targetMinutes: TargetMinutes;
  /** Alıştırma id -> özet. Kaydı olmayan alıştırma yoktur (boş sayılır). */
  snapshots: { [exerciseId: string]: ExerciseSnapshot };
  /** Alıştırma id -> BUGÜN şu ana kadar cevaplanan soru. */
  todayQuestions: { [exerciseId: string]: number };
  /** Hiç soru çözülmüş kayıt var mı? Yoksa "başlangıç planı" üretilir. */
  hasAnyData: boolean;
  /** Önceden sağlam bulunup geçilmiş adımlar. */
  passedIds: readonly string[];
  /** Bu uygulamada (ve platformda) gerçekten bulunan alıştırma id'leri. */
  availableIds: readonly string[];
  /** "Planı yenile" sayacı. */
  variation: number;
  /** Test/özelleştirme için; varsayılan CURRICULUM. */
  curriculum?: readonly CurriculumStep[];
}

export interface GeneratedPlan {
  plan: DailyPlan;
  /** Güncellenmiş geçilmiş adımlar (saklanmalı). */
  passedIds: string[];
}

const EMPTY_SNAPSHOT: ExerciseSnapshot = {
  last7: { questions: 0, accuracy: null },
  last14: { questions: 0, accuracy: null },
  lastPracticedAt: null,
};

// ---------- Yardımcılar ----------

/** İki yerel gün anahtarı arasındaki gün farkı (yaz saati değişiminden etkilenmez). */
export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round(
    (fromDayKey(toKey).getTime() - fromDayKey(fromKey).getTime()) / 86_400_000,
  );
}

function daysSincePracticed(
  snapshot: ExerciseSnapshot,
  today: string,
): number | null {
  if (snapshot.lastPracticedAt === null) {
    return null;
  }
  return Math.max(
    0,
    daysBetween(toDayKey(new Date(snapshot.lastPracticedAt)), today),
  );
}

function percent(accuracy: number | null): number {
  return Math.round((accuracy ?? 0) * 100);
}

/** Konu "sağlam" mı: son 7 günde yeterli soru ve yeterli ilk deneme doğruluğu. */
export function isSolid(snapshot: ExerciseSnapshot): boolean {
  return (
    snapshot.last7.questions >= UNLOCK_MIN_QUESTIONS &&
    snapshot.last7.accuracy !== null &&
    snapshot.last7.accuracy >= UNLOCK_MIN_ACCURACY
  );
}

/** Konu "zorlanılıyor" mu. */
export function isWeak(snapshot: ExerciseSnapshot): boolean {
  return (
    snapshot.last14.questions >= WEAK_MIN_QUESTIONS &&
    snapshot.last14.accuracy !== null &&
    snapshot.last14.accuracy < WEAK_MAX_ACCURACY
  );
}

export interface CurriculumPosition {
  /** Kullanılabilir adımlar (sıralı). */
  steps: CurriculumStep[];
  /** Güncel adımın indeksi; hepsi sağlamsa son adım. */
  currentIndex: number;
  /** Tüm adımlar sağlam/geçilmiş mi. */
  allSolid: boolean;
  /** Güncellenmiş geçilmiş adım id'leri. */
  passedIds: string[];
}

/**
 * Müfredatta kullanıcının yerini bulur. Adımlar sırayla geçilir: bir adım,
 * daha önce geçildiyse ya da şu an sağlamsa geçilmiş sayılır; ilk geçilmemiş
 * adım "güncel" olur. Geçilmiş adımlar kaydedilir, böylece sonradan o konuya
 * daha az çalışılsa da ilerleme geri alınmaz.
 */
export function findCurriculumPosition(inputs: PlanInputs): CurriculumPosition {
  const available = new Set(inputs.availableIds);
  const steps = (inputs.curriculum ?? CURRICULUM).filter((step) =>
    available.has(step.exerciseId),
  );
  const alreadyPassed = new Set(inputs.hasAnyData ? inputs.passedIds : []);
  const passed = new Set<string>();
  let currentIndex = steps.length - 1;
  let allSolid = true;
  for (let i = 0; i < steps.length; i++) {
    const id = steps[i].exerciseId;
    if (
      alreadyPassed.has(id) ||
      (inputs.hasAnyData && isSolid(inputs.snapshots[id] ?? EMPTY_SNAPSHOT))
    ) {
      passed.add(id);
    } else {
      currentIndex = i;
      allSolid = false;
      break;
    }
  }
  // Sonraki (henüz ulaşılmamış) adımlarda daha önce geçilmiş olanlar korunur.
  for (const id of alreadyPassed) {
    if (steps.some((s) => s.exerciseId === id)) {
      passed.add(id);
    }
  }
  return {
    steps,
    currentIndex: Math.max(0, currentIndex),
    allSolid,
    passedIds: steps.map((s) => s.exerciseId).filter((id) => passed.has(id)),
  };
}

function roundQuestions(raw: number): number {
  return Math.max(
    MIN_BLOCK_QUESTIONS,
    Math.round(raw / QUESTION_STEP) * QUESTION_STEP,
  );
}

// ---------- Plan üretimi ----------

interface Candidate {
  step: CurriculumStep;
  index: number;
  days: number | null;
}

export function generatePlan(inputs: PlanInputs): GeneratedPlan {
  const { today, variation } = inputs;
  const position = findCurriculumPosition(inputs);
  const { steps, currentIndex, allSolid } = position;
  const snapshotOf = (id: string) => inputs.snapshots[id] ?? EMPTY_SNAPSHOT;

  const blocks: Array<Omit<PlanBlock, 'questions'> & { step: CurriculumStep }> =
    [];
  const used = new Set<string>();
  const add = (
    step: CurriculumStep,
    kind: PlanBlockKind,
    reason: string,
    hint?: string,
  ) => {
    used.add(step.exerciseId);
    blocks.push({
      step,
      exerciseId: step.exerciseId,
      kind,
      reason,
      ...(hint ? { hint } : {}),
      baseline: inputs.todayQuestions[step.exerciseId] ?? 0,
    });
  };

  if (steps.length === 0) {
    return {
      plan: {
        day: today,
        createdAt: inputs.nowMs,
        targetMinutes: inputs.targetMinutes,
        variation,
        blocks: [],
      },
      passedIds: [],
    };
  }

  const candidates = (): Candidate[] =>
    steps.map((step, index) => ({
      step,
      index,
      days: daysSincePracticed(snapshotOf(step.exerciseId), today),
    }));
  const unlocked = (c: Candidate) => allSolid || c.index <= currentIndex;
  /** En uzun süredir çalışılmayandan başlayarak; eşitlikte müfredat sırası. */
  const stalestFirst = (a: Candidate, b: Candidate) =>
    (b.days ?? 0) - (a.days ?? 0) || a.index - b.index;

  // 1) Ana konu
  let main: Candidate;
  if (allSolid) {
    // Hepsi sağlam: en uzun süredir çalışılmayanı tazele.
    main = candidates().filter((c) => c.days !== null).sort(stalestFirst)[0] ?? {
      step: steps[0],
      index: 0,
      days: null,
    };
  } else {
    main = {
      step: steps[currentIndex],
      index: currentIndex,
      days: daysSincePracticed(
        snapshotOf(steps[currentIndex].exerciseId),
        today,
      ),
    };
  }
  const mainSnapshot = snapshotOf(main.step.exerciseId);
  let mainReason = main.step.why;
  if (!inputs.hasAnyData) {
    mainReason = `Kolay bir başlangıç. ${main.step.why}`;
  } else if (allSolid) {
    mainReason = 'Hepsinde sağlamsın; bugün bunu tazeleyelim.';
  } else if (main.days !== null && main.days >= LONG_GAP_DAYS) {
    mainReason = `${main.days} gündür çalışmadın. Kolay başla, yavaş yavaş ısın.`;
  } else if (isWeak(mainSnapshot)) {
    mainReason = `Biraz zorlanıyorsun (%${percent(mainSnapshot.last14.accuracy)}). Acele etmeden bir tur daha.`;
  }
  add(main.step, 'main', mainReason, main.step.hint);

  // 2) En zayıf konu (ana konu dışında)
  const weak = candidates()
    .filter(
      (c) =>
        unlocked(c) &&
        !used.has(c.step.exerciseId) &&
        isWeak(snapshotOf(c.step.exerciseId)),
    )
    .sort(
      (a, b) =>
        (snapshotOf(a.step.exerciseId).last14.accuracy ?? 1) -
          (snapshotOf(b.step.exerciseId).last14.accuracy ?? 1) ||
        a.index - b.index,
    )[0];
  if (weak) {
    add(
      weak.step,
      'weak',
      `Son günlerde burada zorlandın (%${percent(snapshotOf(weak.step.exerciseId).last14.accuracy)}). Sakin bir tekrar iyi gelir.`,
    );
  }

  // 3) Aralıklı tekrar: bir süredir çalışılmayan, daha önce çalışılmış açık konu
  const reviewList = candidates()
    .filter(
      (c) =>
        unlocked(c) &&
        !used.has(c.step.exerciseId) &&
        c.step.exerciseId !== VARIETY_EXERCISE_ID &&
        c.days !== null &&
        c.days >= REVIEW_AFTER_DAYS,
    )
    .sort(stalestFirst);
  if (reviewList.length > 0) {
    const pick = reviewList[variation % reviewList.length];
    add(
      pick.step,
      'review',
      `${pick.days} gündür çalışmadın. Unutmamak için kısa bir tekrar.`,
    );
  }

  // 4) Çeşitlilik: kısa ritim bölümü
  const rhythm = steps.find((s) => s.exerciseId === VARIETY_EXERCISE_ID);
  if (rhythm && !used.has(rhythm.exerciseId)) {
    const neverPracticed = snapshotOf(rhythm.exerciseId).lastPracticedAt === null;
    add(
      rhythm,
      'variety',
      neverPracticed
        ? rhythm.why
        : 'Ritim duygunu canlı tut: kısa bir ritim çalışması.',
      neverPracticed ? rhythm.hint : undefined,
    );
  }

  // 5) En az 3 bölüm olsun: önce çeşitlilik için açık bir konu, yoksa sıradaki konuya bakış
  while (blocks.length < MIN_BLOCKS) {
    const extraList = candidates()
      .filter(
        (c) => unlocked(c) && !used.has(c.step.exerciseId) && c.days !== null,
      )
      .sort(stalestFirst);
    if (extraList.length > 0) {
      const pick = extraList[variation % extraList.length];
      add(pick.step, 'extra', 'Çeşitlilik için kısa bir tekrar.');
      continue;
    }
    const preview = candidates().find(
      (c) => !unlocked(c) && !used.has(c.step.exerciseId),
    );
    if (preview) {
      add(
        preview.step,
        'preview',
        `Sıradaki konuya kısa bir bakış. ${preview.step.why}`,
        preview.step.hint,
      );
      continue;
    }
    break;
  }

  // Süre paylarını soru sayısına çevir
  const totalShare = blocks.reduce((sum, b) => sum + BLOCK_SHARES[b.kind], 0);
  const totalSeconds = inputs.targetMinutes * 60;
  const planBlocks: PlanBlock[] = blocks.map(({ step, ...block }) => {
    const seconds = (totalSeconds * BLOCK_SHARES[block.kind]) / totalShare;
    const spq = step.secondsPerQuestion || DEFAULT_SECONDS_PER_QUESTION;
    return { ...block, questions: roundQuestions(seconds / spq) };
  });

  return {
    plan: {
      day: today,
      createdAt: inputs.nowMs,
      targetMinutes: inputs.targetMinutes,
      variation,
      blocks: planBlocks,
    },
    passedIds: position.passedIds,
  };
}

// ---------- Tamamlanma ----------

export interface BlockProgress {
  /** Plan oluşturulduktan sonra bu alıştırmada çözülen soru (hedefle sınırlı). */
  done: number;
  complete: boolean;
}

/**
 * @param todayQuestionsNow bu alıştırmada BUGÜN şu ana kadar cevaplanan toplam soru
 *   (ProgressService, henüz diske yazılmamış kayıtlar dahil).
 */
export function blockProgress(
  block: PlanBlock,
  todayQuestionsNow: number,
): BlockProgress {
  const done = Math.min(
    block.questions,
    Math.max(0, todayQuestionsNow - block.baseline),
  );
  return { done, complete: done >= block.questions };
}
