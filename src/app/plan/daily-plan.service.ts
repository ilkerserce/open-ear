import { Injectable, inject } from '@angular/core';
import { ExerciseService } from '../exercise/exercise.service';
import { addDays, toDayKey } from '../progress/progress.model';
import { PROGRESS_NOW, ProgressService } from '../progress/progress.service';
import { StorageService } from '../storage/storage.service';
import {
  BlockProgress,
  ExerciseSnapshot,
  PlanInputs,
  UNLOCK_WINDOW_DAYS,
  WEAK_WINDOW_DAYS,
  blockProgress,
  generatePlan,
} from './plan.logic';
import {
  DailyPlan,
  PLAN_STORAGE_KEY,
  PlanBlock,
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
}

type PlanAction =
  /** Bugünün planı varsa olduğu gibi, yoksa (yeni gün) yenisini üret. */
  | { type: 'load' }
  /** "Planı yenile": yeniden üret. */
  | { type: 'refresh' }
  | { type: 'setTarget'; targetMinutes: TargetMinutes };

/**
 * "Bugünün antrenmanı" servisi. Plan, yerel günün sonuna kadar Ionic Storage'da
 * ('dailyPlan' anahtarı; 'progressStats'tan tamamen ayrı) saklanır. Bölüm
 * tamamlanması ProgressService'ten okunur; ilerleme verisine hiçbir şey yazılmaz.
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

  /** Bugünün planı (yeni günse yeni üretilir) ve güncel tamamlanma durumu. */
  getTodayPlan(): Promise<PlanView> {
    return this._run({ type: 'load' });
  }

  /** Planı sıfırdan, yeni bir çeşitlemeyle yeniden üretir. */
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

  private async _execute(action: PlanAction): Promise<PlanView> {
    const today = toDayKey(this._now());
    const availableIds = this._exerciseService
      .getExerciseList()
      .map((exercise) => exercise.id);

    let state: StoredPlanState;
    try {
      state = sanitizePlanState(await this._storage.get(PLAN_STORAGE_KEY));
    } catch (e) {
      console.error('Günlük plan okunamadı', e);
      state = emptyPlanState();
    }

    const existing = state.plan;
    const isToday = existing?.day === today;
    let regenerate = true;
    let variation = isToday ? existing.variation : 0;

    if (action.type === 'setTarget') {
      state.targetMinutes = action.targetMinutes;
      regenerate = !isToday || existing.targetMinutes !== action.targetMinutes;
    } else if (action.type === 'refresh') {
      variation += 1;
    } else {
      regenerate =
        !isToday ||
        existing.targetMinutes !== state.targetMinutes ||
        existing.blocks.some((b) => !availableIds.includes(b.exerciseId));
    }

    if (regenerate) {
      const generated = generatePlan(
        await this._gatherInputs(today, state, availableIds, variation),
      );
      state.plan = generated.plan;
      state.passedIds = generated.passedIds;
      state.variation = variation;
      try {
        await this._storage.set(PLAN_STORAGE_KEY, state);
      } catch (e) {
        console.error('Günlük plan kaydedilemedi', e);
      }
    } else if (action.type === 'setTarget') {
      // Plan aynı kaldı; yalnızca ayarın kaydedildiğinden emin ol.
      try {
        await this._storage.set(PLAN_STORAGE_KEY, state);
      } catch (e) {
        console.error('Günlük plan kaydedilemedi', e);
      }
    }

    return this._buildView(state.plan!, today);
  }

  private async _gatherInputs(
    today: string,
    state: StoredPlanState,
    availableIds: string[],
    variation: number,
  ): Promise<PlanInputs> {
    const [all, last14, last7, daily, hasAnyData] = await Promise.all([
      this._progress.getAllExerciseStats(),
      this._progress.getAllExerciseStats({
        from: addDays(today, -(WEAK_WINDOW_DAYS - 1)),
      }),
      this._progress.getAllExerciseStats({
        from: addDays(today, -(UNLOCK_WINDOW_DAYS - 1)),
      }),
      this._progress.getDailyStats(today, today),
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
        },
        last14: {
          questions: r14?.questions ?? 0,
          accuracy: r14?.accuracy ?? null,
        },
        lastPracticedAt: stats.lastPracticedAt?.getTime() ?? null,
      };
    }

    const todayQuestions: { [id: string]: number } = {};
    for (const [id, counters] of Object.entries(daily[0]?.exercises ?? {})) {
      todayQuestions[id] = counters.questions;
    }

    return {
      today,
      nowMs: this._now().getTime(),
      targetMinutes: state.targetMinutes,
      snapshots,
      todayQuestions,
      hasAnyData,
      passedIds: state.passedIds,
      availableIds,
      variation,
    };
  }

  private async _buildView(plan: DailyPlan, today: string): Promise<PlanView> {
    const [daily] = await this._progress.getDailyStats(today, today);
    const blocks = plan.blocks.map((block) => ({
      block,
      progress: blockProgress(
        block,
        daily?.exercises[block.exerciseId]?.questions ?? 0,
      ),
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
