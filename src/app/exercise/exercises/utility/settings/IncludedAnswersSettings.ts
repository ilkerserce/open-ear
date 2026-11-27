import { toGetter } from 'src/app/shared/ts-utility';
import {
  AnswerList,
  SettingsControlDescriptor,
  filterIncludedAnswers,
  flatAnswerList,
  isMultiAnswerCell,
} from '../../../exercise-logic';

export type IncludedAnswersSettings<GAnswer extends string> = {
  readonly includedAnswers: GAnswer[];
};

type ExternalOf<F> = F extends (e: infer E) => any ? E : {};

export function useIncludedAnswers<
  F extends AnswerList<string> | ((e: any) => AnswerList<string>),
>(
  config: { fullAnswerList: F; name?: string } & (F extends (e: any) => any
    ? { defaultExternalSettings: ExternalOf<F> }
    : {}),
) {
  type ExternalSettings = ExternalOf<F>;
  type Answer = F extends (e: any) => AnswerList<infer A>
    ? A
    : F extends AnswerList<infer A>
      ? A
      : never;

  const getFullAnswerList = toGetter(config.fullAnswerList) as (
    settings: ExternalSettings,
  ) => AnswerList<Answer>;

  const defaultExternalSettings =
    'defaultExternalSettings' in config
      ? config.defaultExternalSettings
      : ({} as ExternalSettings);

  const settingDescriptor: SettingsControlDescriptor<
    IncludedAnswersSettings<Answer> & ExternalSettings
  > = {
    key: 'includedAnswers',
    descriptor: (settings: ExternalSettings) => ({
      controlType: 'included-answers',
      label:
        'Dahil edilen ' +
        (config?.name ?? 'Seçenekler').toLocaleLowerCase('tr-TR'),
      answerList: getFullAnswerList(settings),
    }),
    info: (() => {
      const hasNestedAnswers = (() => {
        const fullAnswerList = getFullAnswerList(defaultExternalSettings);
        if (Array.isArray(fullAnswerList)) {
          return false;
        }

        for (const row of fullAnswerList.rows) {
          if (Array.isArray(row)) {
            for (const answerCell of row) {
              if (isMultiAnswerCell(answerCell)) {
                return true;
              }
            }
          }
        }

        return false;
      })();

      return hasNestedAnswers
        ? 'Bir cevaba kısaca tıklayarak onu dahil edebilir ya da çıkarabilirsin. Sağ alt köşesinde küçük bir dikdörtgen olan cevaplara uzun basarak daha fazla seçeneğe ulaşabilirsin. Alıştırma sırasında tek tıklama görünen cevabı seçer; uzun basıp parmağını kaydırarak içteki cevapları seçebilirsin.'
        : 'Bir cevabı alıştırmaya dahil etmek ya da çıkarmak için ona tıkla.';
    })(),
  };

  const defaults: IncludedAnswersSettings<Answer> = {
    includedAnswers: flatAnswerList<Answer>(
      getFullAnswerList(defaultExternalSettings),
    ),
  };

  return {
    defaults,
    settingDescriptor,
    answerList: (
      settings: IncludedAnswersSettings<Answer> & ExternalSettings,
    ) =>
      filterIncludedAnswers(
        getFullAnswerList(settings),
        settings.includedAnswers,
      ),
  };
}
