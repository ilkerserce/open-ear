import { Injectable } from '@angular/core';
import { PublicMembers } from '../shared/ts-utility/PublicMembers';
import { emptyCounters } from './progress.model';
import { ProgressService } from './progress.service';

/** No-op progress service (no storage, no timers) for specs that don't test progress. */
@Injectable()
export class ProgressServiceMock implements PublicMembers<ProgressService> {
  recordActivity(): void {}
  recordWrongAttempt(): void {}
  recordQuestionAnswered(): void {}
  restartTiming(): void {}
  async leaveExercise(): Promise<void> {}
  async flush(): Promise<void> {}
  async reset(): Promise<void> {}
  readonly readFailureCount = 0;
  async getResetMarker() {
    return null;
  }
  async hasAnyData() {
    return false;
  }
  async getDailyStats() {
    return [];
  }
  async getRecentDailyStats() {
    return [];
  }
  async getExerciseStats(exerciseId: string) {
    return {
      exerciseId,
      ...emptyCounters(),
      accuracy: null,
      practiceDays: 0,
      lastPracticedAt: null,
    };
  }
  async getAllExerciseStats() {
    return [];
  }
  async getExerciseTrend(exerciseId: string) {
    const empty = await this.getExerciseStats(exerciseId);
    return { recent: empty, previous: empty, accuracyDelta: null };
  }
  async getStreak() {
    return { current: 0, longest: 0, practicedToday: false };
  }
  async getLastPracticedAt() {
    return null;
  }
  async getLastPracticedMap() {
    return {};
  }
  ngOnDestroy(): void {}
}
