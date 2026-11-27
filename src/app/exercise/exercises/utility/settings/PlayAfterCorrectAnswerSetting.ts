import Exercise, { ExerciseSettings } from '../../../exercise-logic';

export type PlayAfterCorrectAnswerSetting = {
  playAfterCorrectAnswer: boolean;
};

export const playAfterCorrectAnswerControlDescriptorList = <
  GSettings extends ExerciseSettings = {},
>(param?: {
  show?: (settings: GSettings) => boolean;
}): Exercise.SettingsControlDescriptor<PlayAfterCorrectAnswerSetting>[] => [
  {
    key: 'playAfterCorrectAnswer',
    show: param?.show || undefined,
    info: 'Doğru cevaba tıkladığında uygulama, kulağında iyice yer etsin diye kısa bir müzik parçası çalar. <br><br>Yeni başlayanlar için önerilir.<br><br><i>Not: Seçtiğin dereceler "alışılmadık" bir kümeyse bu özellik çalışmayabilir.</i>',
    descriptor: {
      controlType: 'checkbox',
      label: `Çözülmeyi çal`,
    },
  },
];
