import * as Tone from 'tone';
import { AnswerList, Exercise, Question } from '../../exercise-logic';
import { randomFromList, toSteadyPart } from '../../utility';
import { Chord, ChordSymbol, TriadPosition } from '../../utility/music/chords';
import {
  TonalExerciseSettings,
  useTonalExercise,
} from '../utility/exerciseAttributes/tonalExercise';
import {
  IncludedAnswersSettings,
  useIncludedAnswers,
} from '../utility/settings/IncludedAnswersSettings';
import { TriadInversionExplanationComponent } from './triad-inversion-explanation/triad-inversion-explanation.component';

type TriadInversionAnswer = 'Root Position' | '1st Inversion' | '2nd Inversion';

const triadInversions: TriadInversionAnswer[] = [
  'Root Position',
  '1st Inversion',
  '2nd Inversion',
];

export type TriadInversionExerciseSettings =
  IncludedAnswersSettings<TriadInversionAnswer> &
    TonalExerciseSettings & {
      // todo(#167): arpeggio speed can be a generic pluggable settings (and reused across different exercise)
      arpeggiateSpeed: number;
      playRootAfterAnswer: boolean;
      arpeggioDirection:
        | 'ascending'
        | 'descending'
        | 'ascendingAndDescending'
        | 'descendingAndAscending';
    };

const triadInversionToDisplayLabel: Record<TriadInversionAnswer, string> = {
  'Root Position': 'Temel durum',
  '1st Inversion': '1. çevrim',
  '2nd Inversion': '2. çevrim',
};

const allAnswersList: AnswerList<TriadInversionAnswer> = {
  rows: triadInversions.map((triadInversion) => [
    {
      answer: triadInversion,
      displayLabel: triadInversionToDisplayLabel[triadInversion],
    },
  ]),
};

const includedAnswers = useIncludedAnswers({
  name: 'Çevrimler',
  fullAnswerList: allAnswersList,
});

const tonalExercise = useTonalExercise({
  keySelection: false,
  droneSelection: false,
});

export const triadInversionExercise: Exercise<
  TriadInversionAnswer,
  TriadInversionExerciseSettings
> = {
  id: 'triadInversions',
  name: 'Üç Sesli Akor Çevrimleri',
  summary: 'Sık durumdaki üç sesli bir akorun çevrimini bul',
  explanation: TriadInversionExplanationComponent,
  logic: (settings) => {
    return {
      getQuestion() {
        const chordsInC: ChordSymbol[] = ['C', 'Dm', 'Em', 'F', 'G', 'Am'];
        const randomChordInC: ChordSymbol = randomFromList(chordsInC);
        const invertionOptions: TriadPosition[] = [0, 1, 2].filter(
          (invertionOption) =>
            settings.includedAnswers.includes(triadInversions[invertionOption]),
        );
        const randomTriadInversion: TriadPosition =
          randomFromList(invertionOptions);
        const answer = triadInversions[randomTriadInversion];
        let voicing = new Chord(randomChordInC).getVoicing({
          position: randomTriadInversion,
          withBass: false,
          octave: 3, // picking a lower octave as a high one is more difficult
        });
        const root = voicing[(3 - randomTriadInversion) % 3];
        if (settings.arpeggiateSpeed !== 0) {
          switch (settings.arpeggioDirection) {
            case 'descending':
              voicing = voicing.reverse();
              break;
            case 'ascendingAndDescending':
              voicing = voicing.concat([...voicing].reverse());
              break;
            case 'descendingAndAscending':
              voicing = voicing.reverse().concat([...voicing].reverse());
              break;
          }
        }
        const questionInC: Question<TriadInversionAnswer> = {
          segments: [
            {
              partToPlay: voicing.map((note, index) => {
                const noteDelay = (index * settings.arpeggiateSpeed) / 100;
                return {
                  notes: note,
                  velocity: 0.3,
                  duration:
                    Tone.Time('1n').toSeconds() +
                    ((voicing.length - 1) * settings.arpeggiateSpeed) / 100 -
                    Tone.Time(noteDelay).toSeconds(),
                  time: noteDelay,
                };
              }),
              rightAnswer: answer,
            },
          ],
          info: '',
        };

        if (settings.playRootAfterAnswer) {
          questionInC.afterCorrectAnswer = [
            {
              partToPlay: toSteadyPart(root, '1n', 0.3),
              answerToHighlight: answer,
            },
          ];
        }

        return tonalExercise.getQuestion(settings, questionInC);
      },
      answerList: tonalExercise.answerList(
        includedAnswers.answerList(settings),
      ),
    };
  },
  settingsConfig: {
    controls: [
      includedAnswers.settingDescriptor,
      {
        key: 'arpeggiateSpeed',
        info:
          'Sıfırdan büyük bir değere ayarlandığında akor arpej olarak çalınır; böylece içindeki notaları tek tek duymak kolaylaşır. <br>' +
          'Yüksek bir değerle başlayıp yavaş yavaş azaltmak, kulağını aynı anda çalınan notaları tek tek seçmeye alıştırmanın iyi bir yoludur.',
        descriptor: {
          controlType: 'slider',
          label: 'Arpej hızı',
          min: 0,
          max: 100,
          step: 1,
        },
      },
      {
        key: 'playRootAfterAnswer',
        descriptor: {
          controlType: 'checkbox',
          label: 'Doğru cevaptan sonra kök sesi çal',
        },
      },
      {
        key: 'arpeggioDirection',
        info:
          'Çıkıcı - akor aşağıdan yukarıya doğru arpej olarak çalınır. \n' +
          'İnici - akor yukarıdan aşağıya doğru arpej olarak çalınır.',
        descriptor: {
          label: 'Arpej yönü',
          controlType: 'select',
          options: [
            {
              label: 'Çıkıcı',
              value: 'ascending',
            },
            {
              label: 'İnici',
              value: 'descending',
            },
            {
              label: 'Çıkıcı ve inici',
              value: 'ascendingAndDescending',
            },
            {
              label: 'İnici ve çıkıcı',
              value: 'descendingAndAscending',
            },
          ],
        },
      },
    ],
    defaults: {
      ...tonalExercise.defaults,
      ...includedAnswers.defaults,
      arpeggiateSpeed: 0,
      playRootAfterAnswer: true,
      arpeggioDirection: 'ascending',
    },
  },
};
