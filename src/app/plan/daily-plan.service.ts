import { Injectable, inject } from '@angular/core';
import { ExerciseService } from '../exercise/exercise.service';
import { addDays, toDayKey } from '../progress/progress.model';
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
  clampBaselines,
  generatePlan,
  haveSameExercises,
  isResetMarkerChanged,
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
  /** Tamamlanan zorunlu bölüm sayısı. */
  completedBlocks: number;
  /** Zorunlu (isteğe bağlı olmayan) bölüm sayısı. */
  requiredBlocks: number;
  allDone: boolean;
  /** "Planı yenile" istendi ama farklı bir plan çıkmadı; mevcut plan korundu. */
  refreshUnavailable?: boolean;
  /**
   * Veriler okunamadığı / güvenilmez olduğu için plan yalnızca gösterim amaçlıdır:
   * süre seçimi ve "Planı yenile" çalışmaz (arayüzde devre dışı bırakılır).
   */
  readOnly?: boolean;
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
  /** ProgressService.reset() işaretinin sayısı (hiç sıfırlanmadıysa 0). */
  resetCount: number;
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
 * - İlerleme sıfırlaması YALNIZCA ProgressService'in açık sıfırlama işareti
 *   değişince anlaşılır; geçilmiş adımlar o zaman silinir. Toplamlardan, saatten
 *   ya da boş okumadan çıkarım yapılmaz.
 * - İlerleme verisi okunamadıysa / daha yeni bir sürümün biçimindeyse, ya da
 *   plan kaydı okunamadıysa servis hiçbir sonuç çıkarmaz ve hiçbir şey yazmaz:
 *   yalnızca gösterim amaçlı bir plan döndürür.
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

  /** Plan kaydını okur. Okunamıyorsa ya da daha yeni sürümse `writable` false olur. */
  private async _readState(): Promise<{
    state: StoredPlanState;
    writable: boolean;
  }> {
    try {
      const raw = await this._storage.get(PLAN_STORAGE_KEY);
      const version = (raw as { version?: unknown } | null)?.version;
      const newer = typeof version === 'number' && version > 1;
      return { state: sanitizePlanState(raw), writable: !newer };
    } catch (e) {
      console.error('Günlük plan okunamadı', e);
      return { state: emptyPlanState(), writable: false };
    }
  }

  private async _execute(action: PlanAction): Promise<PlanView> {
    const today = toDayKey(this._now());
    const availableIds = this._availableIds();
    this._warnAboutMissing(availableIds);

    const { state, writable } = await this._readState();
    const failuresBefore = this._progress.readFailureCount;
    const data = await this._gatherProgress(today);
    // Okuma sırasında ilerleme verisi okunamadı / güvenilmezse sonuç çıkarma.
    const trusted = this._progress.readFailureCount === failuresBefore;

    const existing = state.plan;
    const isToday = existing?.day === today;

    if (!writable || !trusted) {
      return this._displayOnly(action, today, state, data, availableIds);
    }

    let dirty = false;

    // Sıfırlama: yalnızca açık işaret değiştiyse. Eski kayıtta işaret yoksa sıfırlama
    // sayılmaz, mevcut işaret benimsenir.
    const wasReset = isResetMarkerChanged(state.seenResetCount, data.resetCount);
    if (wasReset) {
      state.passedIds = [];
      dirty = true;
    }
    if (state.seenResetCount !== data.resetCount) {
      state.seenResetCount = data.resetCount;
      dirty = true;
    }

    let previous: DailyPlan | null = null;
    if (existing && isToday && !wasReset) {
      // Gösterim güvenliği: bugünkü sayı başlangıcın altındaysa o bölümün başlangıcı 0.
      previous = clampBaselines(existing, data.todayQuestions);
      if (previous !== existing) {
        state.plan = previous;
        dirty = true;
      }
    }
    const baseVariation = previous ? previous.variation : 0;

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
      if (!previous || previous.targetMinutes !== action.targetMinutes) {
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
      !previous ||
      previous.targetMinutes !== state.targetMinutes ||
      previous.blocks.some((b) => !availableIds.includes(b.exerciseId))
    ) {
      nextPlan = build(variation);
    }

    if (nextPlan) {
      state.plan = nextPlan;
      state.variation = variation;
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

  /**
   * Veri güvenilmez (okuma hatası / yeni sürüm) olduğunda: hiçbir sonuç çıkarma, hiçbir
   * şey yazma. Bugünün kayıtlı planı varsa onu, yoksa bellekte üretilmiş bir planı göster.
   */
  private _displayOnly(
    action: PlanAction,
    today: string,
    state: StoredPlanState,
    data: ProgressData,
    availableIds: string[],
  ): PlanView {
    const plan =
      state.plan?.day === today
        ? state.plan
        : generatePlan(this._toInputs(today, state, data, availableIds, 0)).plan;
    const view = { ...this._buildView(plan, data.todayQuestions), readOnly: true };
    return action.type === 'refresh'
      ? { ...view, refreshUnavailable: true }
      : view;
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
    // Bellekte bekleyen kayıtlar diske yazılsın; sorgular zaten bekleyenleri de kapsar.
    await this._progress.flush().catch(() => undefined);
    const [all, last14, last7, daily, marker, hasAnyData] = await Promise.all([
      this._progress.getAllExerciseStats(),
      this._progress.getAllExerciseStats({
        from: addDays(today, -(WEAK_WINDOW_DAYS - 1)),
      }),
      this._progress.getAllExerciseStats({
        from: addDays(today, -(UNLOCK_WINDOW_DAYS - 1)),
      }),
      this._progress.getDailyStats(today, today),
      this._progress.getResetMarker(),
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
    for (const [id, counters] of Object.entries(daily[0]?.exercises ?? {})) {
      todayQuestions[id] = counters.questions;
    }

    return {
      resetCount: marker?.count ?? 0,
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
    // Yalnızca gösterim: sayı başlangıcın altındaysa o bölümün başlangıcı 0 alınır.
    const shown = clampBaselines(plan, todayQuestions);
    const blocks = shown.blocks.map((block) => ({
      block,
      progress: blockProgress(block, todayQuestions[block.exerciseId] ?? 0),
    }));
    // isteğe bağlı bölümler (örneğin "Söyle") tamamlanmayı etkilemez
    const required = blocks.filter((b) => !b.block.optional);
    const completedBlocks = required.filter((b) => b.progress.complete).length;
    return {
      plan: shown,
      targetMinutes: shown.targetMinutes,
      blocks,
      completedBlocks,
      requiredBlocks: required.length,
      allDone: required.length > 0 && completedBlocks === required.length,
    };
  }
}
