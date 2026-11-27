import {
  ExerciseLogic,
  SettingsControlDescriptor,
} from '../../../exercise-logic';

export type PlayWrongAnswerSettings = { playWrongAnswer: boolean };

export function usePlayWrongAnswer() {
  const settingDescriptor: SettingsControlDescriptor<PlayWrongAnswerSettings> =
    {
      key: 'playWrongAnswer',
      info: 'Yanlış bir cevaba tıkladığında, o (yanlış) notayı kendi çalgında çalmışsın gibi hemen duyarsın.',
      descriptor: {
        controlType: 'checkbox',
        label: 'Yanlış cevabı çal',
      },
    };

  const defaults: PlayWrongAnswerSettings = {
    playWrongAnswer: true,
  };

  return {
    defaults,
    settingDescriptor,
    getQuestion: <GAnswer extends string>(
      settings: PlayWrongAnswerSettings,
      getQuestion: ExerciseLogic<GAnswer>['getQuestion'],
    ) => {
      const originalQuestion = getQuestion();

      return {
        ...originalQuestion,
        segments: originalQuestion.segments.map((segment) => {
          return {
            ...segment,
            playOnWrong: settings.playWrongAnswer
              ? segment.playOnWrong
              : undefined,
          };
        }),
      };
    },
  };
}
