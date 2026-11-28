import { Injectable, inject } from '@angular/core';
import { ExerciseService } from '../exercise/exercise.service';
import { RETENTION_DAYS, addDays, toDayKey } from '../progress/progress.model';
import { PROGRESS_NOW, ProgressService } from '../progress/progress.service';
import { StorageService } from '../storage/storage.service';
import { CURRICULUM } from './curriculum';
import {
  BlockProgress,
  ExerciseSnapshot,
  PlanInputs,
  UNLOCK_WINDOW_DAYS,
  WEAK_WINDOW_DAYS,
  blockProgress,
  carryOverBaselines,
  generatePlan,
  hasInvalidBaseline,
  haveSameExercises,
  isProgressReset,
} from './plan.logic';
import {
  DailyPlan,
  PLAN_STORAGE_KEY,
  PlanBlock,
  ProgressFingerprint,
  StoredPlanState,
  TargetMinutes,
  emptyPlanState,
  sanitizePlanState,
} from './plan.model';

export interface PlanBlockView {
  block: PlanBlock;
  progress: BlockProgress;
}

/** Ekranda gösterilen, bugünün planı ve bölümlerinin güncel durumu. */
export interface PlanView {
  plan: DailyPlan;
  targetMinutes: TargetMinutes;
  blocks: PlanBlockView[];
  completedBlocks: number;
  allDone: boolean;
  /** "Planı yenile" istendi ama farklı bir plan çıkmadı; mevcut plan korundu. */
  refreshUnavailable?: boolean;
}

type PlanAction =
  /** Bugünün planı varsa olduğu gibi, yoksa (yeni gün) yenisini üret. */
  | { type: 'load' }
  /** "Planı yenile": yeniden üret. */
  | { type: 'refresh' }
  | { type: 'setTarget'; targetMinutes: TargetMinutes };

/** "Planı yenile" farklı bir alıştırma kümesi bulmak için en fazla bu kadar çeşitleme dener. */
const MAX_REFRESH_TRIES = 6;

/** Bugünün ilerleme verisinden toplanan her şey. */
interface ProgressData {
  fingerprint: ProgressFingerprint;
  todayQuestions: { [exerciseId: string]: number };
  snapshots: { [exerciseId: string]: ExerciseSnapshot };
  hasAnyData: boolean;
}

/**
 * "Bugünün antrenmanı" servisi. Plan, yerel günün sonuna kadar Ionic Storage'da
 * ('dailyPlan' anahtarı; 'progressStats'tan tamamen ayrı) saklanır. Bölüm
 * tamamlanması ProgressService'ten okunur; ilerleme verisine hiçbir şey yazılmaz.
 *
 * - Aynı gün içinde plan yeniden üretilirse (süre değişimi, "Planı yenile") planda
 *   kalan alıştırmaların bugünkü ilerlemesi korunur.
 * - İlerleme verisi sıfırlanırsa (soru toplamı düşer / en eski gün ileri kayar /
 *   bir bölümün bugünkü sayısı başlangıcın altına iner) geçilmiş adımlar silinir
 *   ve plan baştan üretilir.
 */
@Injectable({
  providedIn: 'root',
})
export class DailyPlanService {
  private readonly _storage = inject(StorageService);
  private readonly _progress = inject(ProgressService);
  private readonly _exerciseService = inject(ExerciseService);
  private readonly _now = inject(PROGRESS_NOW);

  private _queue: Promise<unknown> = Promise.resolve();
  private _warnedMissing = false;

  /** Bugünün planı (yeni günse yeni üretilir) ve güncel tamamlanma durumu. */
  getTodayPlan(): Promise<PlanView> {
    return this._run({ type: 'load' });
  }

  /** Planı yeni bir çeşitlemeyle yeniden üretir; farklı bir plan çıkmazsa mevcut korunur. */
  regeneratePlan(): Promise<PlanView> {
    return this._run({ type: 'refresh' });
  }

  /** Günlük hedef süreyi kaydeder ve planı buna göre yeniden üretir. */
  setTargetMinutes(targetMinutes: TargetMinutes): Promise<PlanView> {
    return this._run({ type: 'setTarget', targetMinutes });
  }

  /** İşlemleri sıraya dizer (okuma-değiştirme-yazma çakışmasın). */
  private _run(action: PlanAction): Promise<PlanView> {
    const result = this._queue.then(() => this._execute(action));
    this._queue = result.catch(() => undefined);
    return result;
  }

  /** Çerçeve alıştırmaları + ayrı sayfa olarak tanımlı (route'lu) müfredat adımları. */
  private _availableIds(): string[] {
    const ids = this._exerciseService.getExerciseList().map((e) => e.id);
    for (const step of CURRICULUM) {
      if (step.route) {
        ids.push(step.exerciseId);
      }
    }
    return ids;
  }

  private async _execute(action: PlanAction): Promise<PlanView> {
    const today = toDayKey(this._now());
    const availableIds = this._availableIds();
    this._warnAboutMissing(availableIds);

    let state: StoredPlanState;
    try {
      state = sanitizePlanState(await this._storage.get(PLAN_STORAGE_KEY));
    } catch (e) {
      console.error('Günlük plan okunamadı', e);
      state = emptyPlanState();
    }
    const data = await this._gatherProgress(today);

    const existing = state.plan;
    const isToday = existing?.day === today;
    let dirty = false;

    // İlerleme sıfırlandı mı? O zaman eski geçişler ve başlangıç sayıları geçersizdir.
    const wasReset =
      isProgressReset(state.fingerprint, data.fingerprint, today) ||
      (isToday && hasInvalidBaseline(existing, data.todayQuestions));
    if (wasReset) {
      state.passedIds = [];
      dirty = true;
    }
    const keepProgress = isToday && !wasReset;
    const previous = keepProgress ? existing : null;
    const baseVariation = keepProgress ? existing.variation : 0;

    const build = (variation: number): DailyPlan => {
      const generated = generatePlan(
        this._toInputs(today, state, data, availableIds, variation),
      );
      state.passedIds = generated.passedIds;
      return previous
        ? carryOverBaselines(generated.plan, previous, data.todayQuestions)
        : generated.plan;
    };

    let refreshUnavailable = false;
    let nextPlan: DailyPlan | null = null;
    let variation = baseVariation;

    if (action.type === 'setTarget') {
      state.targetMinutes = action.targetMinutes;
      dirty = true;
      if (wasReset || !isToday || existing.targetMinutes !== action.targetMinutes) {
        nextPlan = build(variation);
      }
    } else if (action.type === 'refresh') {
      if (previous) {
        // Aynı alıştırmalar çıkıyorsa sessizce sıfırlama: başka çeşitlemeyi dene,
        // hiçbiri farklı değilse mevcut planı koru.
        for (let i = 1; i <= MAX_REFRESH_TRIES && !nextPlan; i++) {
          const candidate = build(baseVariation + i);
          if (!haveSameExercises(candidate, previous)) {
            nextPlan = candidate;
            variation = baseVariation + i;
          }
        }
        refreshUnavailable = !nextPlan;
      } else {
        nextPlan = build(variation);
      }
    } else if (
      wasReset ||
      !isToday ||
      existing.targetMinutes !== state.targetMinutes ||
      existing.blocks.some((b) => !availableIds.includes(b.exerciseId))
    ) {
      nextPlan = build(variation);
    }

    if (nextPlan) {
      state.plan = nextPlan;
      state.variation = variation;
      dirty = true;
    }
    if (
      state.fingerprint?.totalQuestions !== data.fingerprint.totalQuestions ||
      state.fingerprint?.earliestDay !== data.fingerprint.earliestDay
    ) {
      state.fingerprint = data.fingerprint;
      dirty = true;
    }
    if (dirty) {
      try {
        await this._storage.set(PLAN_STORAGE_KEY, state);
      } catch (e) {
        console.error('Günlük plan kaydedilemedi', e);
      }
    }

    const view = this._buildView(state.plan!, data.todayQuestions);
    return refreshUnavailable ? { ...view, refreshUnavailable } : view;
  }

  /** Müfredatta olup uygulamada bulunmayan bir id (yazım hatası) sessizce atlanmasın. */
  private _warnAboutMissing(availableIds: string[]): void {
    if (this._warnedMissing) {
      return;
    }
    const missing = CURRICULUM.filter(
      (s) => !availableIds.includes(s.exerciseId),
    ).map((s) => s.exerciseId);
    if (missing.length > 0) {
      this._warnedMissing = true;
      console.warn('Müfredatta uygulamada olmayan alıştırmalar:', missing);
    }
  }

  private async _gatherProgress(today: string): Promise<ProgressData> {
    // Parmak izi diskteki veriyi yansıtsın: bellekte bekleyen kayıtlar uygulama
    // aniden kapanırsa kaybolabilir ve toplam düşmüş görünüp sıfırlama sanılırdı.
    await this._progress.flush().catch(() => undefined);
    const [all, last14, last7, history, hasAnyData] = await Promise.all([
      this._progress.getAllExerciseStats(),
      this._progress.getAllExerciseStats({
        from: addDays(today, -(WEAK_WINDOW_DAYS - 1)),
      }),
      this._progress.getAllExerciseStats({
        from: addDays(today, -(UNLOCK_WINDOW_DAYS - 1)),
      }),
      this._progress.getDailyStats(addDays(today, -RETENTION_DAYS), today),
      this._progress.hasAnyData(),
    ]);

    const snapshots: { [id: string]: ExerciseSnapshot } = {};
    for (const stats of all) {
      const r7 = last7.find((s) => s.exerciseId === stats.exerciseId);
      const r14 = last14.find((s) => s.exerciseId === stats.exerciseId);
      snapshots[stats.exerciseId] = {
        last7: {
          questions: r7?.questions ?? 0,
          accuracy: r7?.accuracy ?? null,
          practiceDays: r7?.practiceDays ?? 0,
        },
        last14: {
          questions: r14?.questions ?? 0,
          accuracy: r14?.accuracy ?? null,
          practiceDays: r14?.practiceDays ?? 0,
        },
        lastPracticedAt: stats.lastPracticedAt?.getTime() ?? null,
      };
    }

    const todayQuestions: { [id: string]: number } = {};
    const todayStats = history[history.length - 1];
    for (const [id, counters] of Object.entries(todayStats?.exercises ?? {})) {
      todayQuestions[id] = counters.questions;
    }

    return {
      fingerprint: {
        totalQuestions: history.reduce((sum, d) => sum + d.questions, 0),
        earliestDay: history.find((d) => d.questions > 0)?.date ?? null,
      },
      todayQuestions,
      snapshots,
      hasAnyData,
    };
  }

  private _toInputs(
    today: string,
    state: StoredPlanState,
    data: ProgressData,
    availableIds: string[],
    variation: number,
  ): PlanInputs {
    return {
      today,
      nowMs: this._now().getTime(),
      targetMinutes: state.targetMinutes,
      snapshots: data.snapshots,
      todayQuestions: data.todayQuestions,
      hasAnyData: data.hasAnyData,
      passedIds: state.passedIds,
      availableIds,
      variation,
    };
  }

  private _buildView(
    plan: DailyPlan,
    todayQuestions: { [exerciseId: string]: number },
  ): PlanView {
    const blocks = plan.blocks.map((block) => ({
      block,
      progress: blockProgress(block, todayQuestions[block.exerciseId] ?? 0),
    }));
    const completedBlocks = blocks.filter((b) => b.progress.complete).length;
    return {
      plan,
      targetMinutes: plan.targetMinutes,
      blocks,
      completedBlocks,
      allDone: blocks.length > 0 && completedBlocks === blocks.length,
    };
  }
}
