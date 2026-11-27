import { Component, inject } from '@angular/core';
import { IonicModule, ModalController } from '@ionic/angular';
import * as _ from 'lodash';
import { Note } from 'tone/Tone/core/type/NoteUnits';
import {
  AnswerList,
  Exercise,
  ExerciseLogic,
  Question,
} from '../../exercise-logic';
import {
  DeepReadonly,
  NotesRange,
  randomFromList,
  toNoteName,
  toNoteNumber,
} from '../../utility';
import { NoteNumber } from '../../utility/music/notes/NoteNumberOrName';
import { transpose } from '../../utility/music/transpose';
import {
  IncludedAnswersSettings,
  useIncludedAnswers,
} from '../utility/settings/IncludedAnswersSettings';
import {
  PlayWrongAnswerSettings,
  usePlayWrongAnswer,
} from '../utility/settings/PlayWrongAnswerSettings';
import { IntervalExerciseExplanationComponent } from './interval-exercise-explanation/interval-exercise-explanation.component';

@Component({
  selector: 'app-interval-exercise-alert',
  template: `
    Pek çok araştırma, müzikte işitme becerilerini geliştirmede
    <b>aralık çalışmasının etkisiz olduğunu</b> göstermiştir. <br /><br />
    Yeni başlıyorsan <b>Dizi Dereceleri alıştırmasıyla</b> başlaman önerilir.
    <br /><br />
    Aralıklar daha çok ileri düzey öğrencilere uygundur; karmaşık tonal
    pasajlarda ya da atonal müzikte yolunu bulmana yardımcı olur.
    <ion-button [fill]="'clear'" (click)="modal.dismiss()" expand="block"
      >Anladım</ion-button
    >
  `,
  standalone: true,
  imports: [IonicModule],
  styles: [
    `
      :host {
        display: block;
        padding: 16px;
      }
    `,
  ],
})
export class IntervalExerciseAlertComponent {
  readonly modal = inject(ModalController);
}

export type IntervalName =
  | 'Minor 2nd'
  | 'Major 2nd'
  | 'Minor 3rd'
  | 'Major 3rd'
  | 'Perfect 4th'
  | 'Aug 4th'
  | 'Perfect 5th'
  | 'Minor 6th'
  | 'Major 6th'
  | 'Minor 7th'
  | 'Major 7th'
  | 'Octave';

export type IntervalDescriptor = {
  name: IntervalName;
  semitones: number;
};

export type IntervalExerciseSettings = PlayWrongAnswerSettings &
  IncludedAnswersSettings<IntervalName> & {
    intervalType: 'melodic' | 'harmonic';
    intervalDirection: 'random' | 'ascending' | 'descending';
  };

export const intervalDescriptorList: DeepReadonly<IntervalDescriptor[]> = [
  {
    name: 'Minor 2nd',
    semitones: 1,
  },
  {
    name: 'Major 2nd',
    semitones: 2,
  },
  {
    name: 'Minor 3rd',
    semitones: 3,
  },
  {
    name: 'Major 3rd',
    semitones: 4,
  },
  {
    name: 'Perfect 4th',
    semitones: 5,
  },
  {
    name: 'Aug 4th',
    semitones: 6,
  },
  {
    name: 'Perfect 5th',
    semitones: 7,
  },
  {
    name: 'Minor 6th',
    semitones: 8,
  },
  {
    name: 'Major 6th',
    semitones: 9,
  },
  {
    name: 'Minor 7th',
    semitones: 10,
  },
  {
    name: 'Major 7th',
    semitones: 11,
  },
  {
    name: 'Octave',
    semitones: 12,
  },
];

export const intervalNameToDisplayLabel: Record<IntervalName, string> = {
  'Minor 2nd': "Küçük 2'li",
  'Major 2nd': "Büyük 2'li",
  'Minor 3rd': "Küçük 3'lü",
  'Major 3rd': "Büyük 3'lü",
  'Perfect 4th': "Tam 4'lü",
  'Aug 4th': "Artık 4'lü",
  'Perfect 5th': "Tam 5'li",
  'Minor 6th': "Küçük 6'lı",
  'Major 6th': "Büyük 6'lı",
  'Minor 7th': "Küçük 7'li",
  'Major 7th': "Büyük 7'li",
  Octave: 'Oktav',
};

const intervalNameToIntervalDescriptor: Record<
  IntervalName,
  IntervalDescriptor
> = _.keyBy(intervalDescriptorList, 'name') as Record<
  IntervalName,
  IntervalDescriptor
>;

const allAnswersList: AnswerList<IntervalName> = {
  rows: [
    ['Minor 2nd', 'Major 2nd'],
    ['Minor 3rd', 'Major 3rd'],
    ['Perfect 4th', 'Aug 4th', 'Perfect 5th'],
    ['Minor 6th', 'Major 6th'],
    ['Minor 7th', 'Major 7th'],
    ['Octave'],
  ].map((row: IntervalName[]) =>
    row.map((interval: IntervalName) => {
      return {
        answer: interval,
        displayLabel: intervalNameToDisplayLabel[interval],
      };
    }),
  ),
};
const range = new NotesRange('C3', 'E5');

const includedAnswers = useIncludedAnswers({
  name: 'Aralıklar',
  fullAnswerList: allAnswersList,
});

const playWrongAnswer = usePlayWrongAnswer();

export const intervalExercise: Exercise<
  IntervalName,
  IntervalExerciseSettings
> = {
  id: 'interval',
  name: 'Aralıklar',
  summary: 'Aralıkları ton bağlamı olmadan, kromatik olarak tanı',
  explanation: IntervalExerciseExplanationComponent,
  alert: IntervalExerciseAlertComponent,
  settingsConfig: {
    defaults: {
      ...includedAnswers.defaults,
      ...playWrongAnswer.defaults,
      intervalType: 'melodic',
      intervalDirection: 'random',
    },
    controls: [
      includedAnswers.settingDescriptor,
      {
        key: 'intervalType',
        info: 'İki notanın art arda mı yoksa aynı anda mı çalınacağını belirler.',
        descriptor: {
          label: 'Aralık türü',
          controlType: 'select',
          options: [
            {
              label: 'Melodik',
              value: 'melodic',
            },
            {
              label: 'Armonik',
              value: 'harmonic',
            },
          ],
        },
      },
      {
        key: 'intervalDirection',
        info: 'Aralığın çıkıcı mı yoksa inici mi çalınacağını belirler. Varsayılan olarak ikisinden biri rastgele seçilir.',
        descriptor: {
          label: 'Aralık yönü',
          controlType: 'select',
          options: [
            {
              label: 'Rastgele',
              value: 'random',
            },
            {
              label: 'Çıkıcı',
              value: 'ascending',
            },
            {
              label: 'İnici',
              value: 'descending',
            },
          ],
        },
      },
      playWrongAnswer.settingDescriptor,
    ],
  },
  logic: (settings): ExerciseLogic<IntervalName> => {
    function getQuestion(): Question<IntervalName> {
      const randomIntervalDescriptor: IntervalDescriptor = randomFromList(
        intervalDescriptorList.filter((intervalDescriptor) =>
          settings.includedAnswers.includes(intervalDescriptor.name),
        ),
      );
      const randomStartingNoteNumber: NoteNumber = _.random(
        range.lowestNoteNumber,
        range.highestNoteNumber - randomIntervalDescriptor.semitones,
      );
      let lowNoteName = toNoteName(randomStartingNoteNumber);
      let highNoteName = toNoteName(
        randomStartingNoteNumber + randomIntervalDescriptor.semitones,
      );

      let [startNoteName, endNoteName] = _.shuffle([lowNoteName, highNoteName]);
      if (settings.intervalDirection === 'ascending') {
        [startNoteName, endNoteName] = [lowNoteName, highNoteName];
      } else if (settings.intervalDirection === 'descending') {
        [startNoteName, endNoteName] = [highNoteName, lowNoteName];
      }

      function getPartFromNotes(start: Note, end: Note) {
        return settings.intervalType === 'melodic'
          ? [{ notes: start }, { notes: end }]
          : [{ notes: [start, end] }];
      }

      const partToPlay = getPartFromNotes(startNoteName, endNoteName);

      return {
        segments: [
          {
            rightAnswer: randomIntervalDescriptor.name,
            partToPlay: partToPlay,
            playOnWrong: (wrongInterval) => {
              const isAscending =
                toNoteNumber(startNoteName) < toNoteNumber(endNoteName);
              const direction = isAscending ? 1 : -1;
              const wrongEndNoteName = transpose(
                startNoteName,
                intervalNameToIntervalDescriptor[wrongInterval].semitones *
                  direction,
              );

              return getPartFromNotes(startNoteName, wrongEndNoteName);
            },
          },
        ],
        info: {
          beforeCorrectAnswer: `Çalınan notalar: ${startNoteName} - ?`,
          afterCorrectAnswer: `Çalınan notalar: ${startNoteName} - ${endNoteName}`,
        },
      };
    }

    return {
      getQuestion: () => playWrongAnswer.getQuestion(settings, getQuestion),
      answerList: includedAnswers.answerList(settings),
    };
  },
};
