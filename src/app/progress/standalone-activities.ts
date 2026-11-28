/**
 * Ayrı sayfa olarak çalışan (ExerciseService'te kayıtlı olmayan) etkinliklerin
 * ProgressService id'leri ve İlerleme sayfasında görünen adları.
 *
 * İlerleme sayfası, adını bilmediği id'leri gizler (silinmiş alıştırmalar);
 * ayrı bir sayfa ilerleme kaydediyorsa adı buraya eklenmelidir.
 */
export const VOICE_TRAINING_PROGRESS_ID = 'voiceTraining';

export const STANDALONE_ACTIVITY_NAMES: Readonly<Record<string, string>> = {
  [VOICE_TRAINING_PROGRESS_ID]: 'Ses Eğitimi',
};
