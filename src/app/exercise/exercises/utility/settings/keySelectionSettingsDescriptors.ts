import { SettingsControlDescriptor } from 'src/app/exercise/exercise-logic';

export type KeySelectionSettings = {
  key: 'C' | 'random';
  newKeyEvery: number; // 0 means never (i.e. key is randomized once per session)
};

export const keySelectionSettingsDescriptors: SettingsControlDescriptor<KeySelectionSettings>[] =
  [
    {
      key: 'key',
      info: 'C - tüm sorular C tonunda çalınır. <br> Rastgele - "Ton değiştir" ayarına göre rastgele yeni bir ton seçilir.',
      descriptor: {
        controlType: 'select',
        label: 'Ton',
        options: [
          {
            value: 'C',
            label: 'C',
          },
          {
            value: 'random',
            label: 'Rastgele',
          },
        ],
      },
    },
    {
      key: 'newKeyEvery',
      show: (settings: KeySelectionSettings) => settings.key === 'random',
      info: 'Tonun ne sıklıkla değişeceğini belirler. <br> Asla - ton her oturumda yalnızca bir kez seçilir.',
      descriptor: {
        controlType: 'select',
        label: 'Ton değiştir',
        options: [
          {
            label: 'Asla',
            value: 0,
          },
          {
            label: 'Her soruda',
            value: 1,
          },
          {
            label: 'Her 5 soruda',
            value: 5,
          },
          {
            label: 'Her 10 soruda',
            value: 10,
          },
          {
            label: 'Her 20 soruda',
            value: 20,
          },
        ],
      },
    },
  ];
