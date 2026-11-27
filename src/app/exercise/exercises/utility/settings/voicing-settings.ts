import { SettingsConfig } from '../../../exercise-logic/settings-config';

export type VoicingSettings = {
  voiceLeading: 'RANDOM' | 'CORRECT';
  includedPositions: (0 | 1 | 2)[];
  includeBass: boolean;
};

export const chordVoicings: SettingsConfig<VoicingSettings> = {
  controls: [
    {
      key: 'voiceLeading',
      info:
        'Akıcı: akorlardaki sesler olabildiğince az hareket eder (gerçek müzikte genellikle olduğu gibi). <br>' +
        'Rastgele: her akor, bir önceki akordan bağımsız olarak rastgele bir durumda çalınır. Dahil edilen durumları sınırlamak istiyorsan bunu seç.',
      descriptor: {
        controlType: 'select',
        label: 'Ses yürütümü',
        options: [
          {
            label: 'Rastgele',
            value: 'RANDOM',
          },
          {
            label: 'Akıcı',
            value: 'CORRECT',
          },
        ],
      },
    },
    {
      key: 'includeBass',
      info: 'Kapalıyken bas notası çalınmaz.',
      descriptor: {
        controlType: 'checkbox',
        label: 'Bası dahil et',
      },
    },
    {
      key: 'includedPositions' as const,
      info: 'Üst seslerin hangi durumlarda çalınabileceğini sınırla.',
      show: (settings: VoicingSettings) => settings.voiceLeading === 'RANDOM',
      descriptor: {
        controlType: 'list-select',
        label: 'Dahil edilen durumlar (üst sesler)',
        allOptions: [
          {
            value: 0,
            label: 'Temel durum',
          },
          {
            value: 1,
            label: '1. çevrim',
          },
          {
            value: 2,
            label: '2. çevrim',
          },
        ],
      },
    },
  ],
  defaults: {
    voiceLeading: 'CORRECT',
    includedPositions: [0, 1, 2],
    includeBass: true,
  },
};
