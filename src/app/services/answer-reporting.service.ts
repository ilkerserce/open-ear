import { Injectable } from '@angular/core';
import { ExerciseSettings, Question } from '../exercise/exercise-logic';
import { CurrentAnswer } from '../exercise/exercise.page/state/exercise-state.service';
import { GlobalExerciseSettings } from '../exercise/utility';

export interface Answer {
  segmentIndex: number;
  userAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  timestamp: Date;
}

/**
 * Bu sürümde cevap raporlama kapalıdır.
 *
 * Orijinal OpenEar, her cevabı (IP tabanlı konum bilgisiyle birlikte) geliştiricinin
 * Firebase veritabanına gönderiyordu. Bu fork hiçbir veriyi dışarı göndermez;
 * metotlar yalnızca uygulamanın geri kalanı değişmeden çalışsın diye boş bırakıldı.
 */
@Injectable({
  providedIn: 'root',
})
export class AnswerReportingService {
  async reportAttempt(
    _params: Omit<Answer, 'timestamp' | 'isCorrect'>,
  ): Promise<void> {}

  async reportQuestion(_params: {
    question: Question;
    exerciseId: string;
    globalSettings: GlobalExerciseSettings;
    exerciseSettings: ExerciseSettings;
    currentAnswers: CurrentAnswer[];
  }): Promise<void> {}

  async sendCachedAnswers(): Promise<void> {}

  async getCachedAnswersCount(): Promise<number> {
    return 0;
  }
}
