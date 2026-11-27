import { AcceptableChordAnalysisOptions } from 'src/app/exercise/utility/music/harmony/isAcceptableChordAnalysis';
import { SettingsConfig } from '../../../exercise-logic/settings-config';

export type AcceptEquivalentChordSettings = {
  acceptEquivalentChord: boolean;
};

export const flexibleChordChoiceSettings: SettingsConfig<AcceptEquivalentChordSettings> =
  {
    controls: [
      {
        key: 'acceptEquivalentChord',
        info:
          'Armonik olarak benzer olduklarında akorların sadeleştirilmiş hâllerini de doğru sayar. Böylece düzenlemenin inceliklerine takılmadan akorun temel armonik kimliğine odaklanabilirsin. <br>' +
          `Örneğin Imaj7 = I, vi7 = vi. Ancak IV7 ≠ IV, çünkü IV7'nin akor fonksiyonu IV'ten farklıdır. "Gerçek" cevap yine de gösterilir.`,
        descriptor: {
          label: 'Eşdeğer akorları kabul et',
          controlType: 'checkbox',
        },
      },
    ],
    defaults: {
      acceptEquivalentChord: true,
    },
  };

export function acceptableChordAnalysisOptions(
  settings: AcceptEquivalentChordSettings,
): AcceptableChordAnalysisOptions {
  return {
    ignoreExtensions: settings.acceptEquivalentChord
      ? 'when-equivalent'
      : false,
    ignoreSharp5: !!settings.acceptEquivalentChord,
    ignoreSuspensions: false,
  };
}
