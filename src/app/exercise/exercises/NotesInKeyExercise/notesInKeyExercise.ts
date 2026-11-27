import * as _ from 'lodash';
import { Note } from 'tone/Tone/core/type/NoteUnits';
import { AnswerList, Exercise } from '../../exercise-logic';
import {
  DeepReadonly,
  Interval,
  NotesRange,
  ScaleDegree,
  SolfegeNote,
  getDiatonicScaleDegreeWithAccidental,
  getResolutionFromScaleDegree,
  getScaleDegreeFromNote,
  randomFromList,
  scaleDegreeToSolfegeNote,
  solfegeNoteToScaleDegree,
  toNoteNumber,
} from '../../utility';
import { NoteType } from '../../utility/music/notes/NoteType';
import { getNoteOctave } from '../../utility/music/notes/getNoteOctave';
import { getNoteType } from '../../utility/music/notes/getNoteType';
import { noteTypeToNote } from '../../utility/music/notes/noteTypeToNote';
import { noteTypeToScaleDegree } from '../../utility/music/scale-degrees/noteTypeToScaleDegree';
import { scaleDegreeToNoteType } from '../../utility/music/scale-degrees/scaleDegreeToNoteType';
import { transpose } from '../../utility/music/transpose';
import {
  MelodicDictationExerciseSettings,
  useMelodicExercise,
} from '../utility/exerciseAttributes/melodicDictationExercise';
import {
  CadenceTypeSetting,
  cadenceType,
  getCadence,
} from '../utility/settings/CadenceTypeSetting';
import {
  IncludedAnswersSettings,
  useIncludedAnswers,
} from '../utility/settings/IncludedAnswersSettings';
import {
  NumberOfSegmentsSetting,
  useNumberOfSegments,
} from '../utility/settings/NumberOfSegmentsSetting';
import {
  PlayAfterCorrectAnswerSetting,
  playAfterCorrectAnswerControlDescriptorList,
} from '../utility/settings/PlayAfterCorrectAnswerSetting';
import { NotesInKeyExplanationComponent } from './notes-in-key-explanation/notes-in-key-explanation.component';

type DiatonicIntervalCode =
  | '1'
  | '2'
  | '3'
  | '4'
  | '4#'
  | '5'
  | '6'
  | '7'
  | '8';

const diatonicIntervalCodeToIntervals: Record<
  DiatonicIntervalCode,
  Interval[]
> = {
  '1': [Interval.Unison],
  '2': [Interval.MinorSecond, Interval.MajorSecond],
  '3': [Interval.MinorThird, Interval.MajorThird],
  '4': [Interval.PerfectFourth],
  '4#': [Interval.AugmentedForth],
  '5': [Interval.PerfectFifth],
  '6': [Interval.MinorSixth, Interval.MajorSixth],
  '7': [Interval.MinorSeventh, Interval.MajorSeventh],
  '8': [Interval.Octave],
};

const diatonicIntervalAnswerList: AnswerList<string> = {
  rows: [
    [
      { answer: '1', displayLabel: '1.' },
      { answer: '2', displayLabel: '2.' },
      { answer: '3', displayLabel: '3.' },
      { answer: '4', displayLabel: '4.' },
      { answer: '4#', displayLabel: '♯4' },
      { answer: '5', displayLabel: '5.' },
      { answer: '6', displayLabel: '6.' },
      { answer: '7', displayLabel: '7.' },
      { answer: '8', displayLabel: '8.' },
    ],
  ],
};

export type NoteInKeySettings = IncludedAnswersSettings<SolfegeNote> &
  MelodicDictationExerciseSettings &
  NumberOfSegmentsSetting &
  PlayAfterCorrectAnswerSetting &
  CadenceTypeSetting & {
    notesRange: 'high' | 'middle' | 'bass' | 'contrabass';
    numberOfVoices: 1 | 2 | 3;
    harmonicIntervals: DiatonicIntervalCode[];
    melodicIntervals: DiatonicIntervalCode[];
  };

const rangeOptionToNotesRange: {
  [range in NoteInKeySettings['notesRange']]: NotesRange;
} = {
  high: new NotesRange('C4', 'G6'),
  middle: new NotesRange('G2', 'E4'),
  bass: new NotesRange('A1', 'C3'),
  contrabass: new NotesRange('Eb1', 'Eb2'),
};

const voiceRangeGap = Interval.MajorThird;

function getSolfegeNoteOfNoteInC(note: Note): SolfegeNote {
  return scaleDegreeToSolfegeNote[
    noteTypeToScaleDegree(getNoteType(note), 'C')
  ];
}

const melodicExercise = useMelodicExercise();

const includedAnswers = useIncludedAnswers({
  name: 'Dereceler',
  fullAnswerList: melodicExercise.answerList,
  defaultExternalSettings: melodicExercise.defaults,
});

const numberOfSegments = useNumberOfSegments('nota');

export const notesInKeyExercise: Exercise<SolfegeNote, NoteInKeySettings> = {
  id: 'noteInKey',
  name: `Dizi Dereceleri`,
  summary: `Tek sesli notaları, belirli bir tondaki tonal bağlamlarına göre tanı`,
  explanation: NotesInKeyExplanationComponent,
  settingsConfig: {
    defaults: {
      ...melodicExercise.defaults,
      ...cadenceType.defaults,
      includedAnswers: ['Do', 'Re', 'Mi'],
      numberOfSegments: 1,
      numberOfVoices: 1,
      playAfterCorrectAnswer: true,
      notesRange: 'middle',
      displayMode: 'numeral',
      rhythmicValues: ['2n'],
      harmonicIntervals: ['3', '4', '5', '6', '8'],
      melodicIntervals: ['2', '3', '4', '4#', '5', '6', '7', '8'],
    },
    controls: [
      ...cadenceType.controls,
      ...melodicExercise.settingsDescriptors,
      includedAnswers.settingDescriptor,
      {
        key: 'notesRange',
        info: 'Notaların ne kadar tiz ya da pes çalınacağını seç',
        descriptor: {
          controlType: 'select',
          label: 'Ses bölgesi',
          options: [
            {
              label: 'Tiz',
              value: 'high',
            },
            {
              label: 'Orta',
              value: 'middle',
            },
            {
              label: 'Bas',
              value: 'bass',
            },
            {
              label: 'Kontrbas',
              value: 'contrabass',
            },
          ],
        },
      },
      numberOfSegments.settingsDescriptor,
      {
        show: (settings: NoteInKeySettings) => settings.numberOfSegments > 1,
        key: 'melodicIntervals',
        info:
          'Hangi aralıkların melodik olarak (art arda gelen notalar arasında) kullanılabileceğini seç.\n' +
          "Aralıkların ton içinde düşünüldüğünü unutma; yani 3'lü hem büyük 3'lü hem de küçük 3'lü olabilir.",
        descriptor: {
          label: 'Melodik aralıklar',
          controlType: 'included-answers',
          answerList: diatonicIntervalAnswerList,
        },
      },
      {
        show: (settings: NoteInKeySettings) => settings.numberOfSegments > 1,
        key: 'rhythmicValues',
        info: 'Oluşturulan melodide kullanılacak nota sürelerini seç. Süreler rastgele seçilir.',
        descriptor: {
          label: 'Nota süreleri',
          controlType: 'included-answers',
          answerList: {
            rows: [
              [
                { answer: '2n', displayLabel: '𝅗𝅥' },
                { answer: '4n', displayLabel: '𝅘𝅥' },
                { answer: '4n.', displayLabel: '𝅘𝅥.' },
                { answer: '8n', displayLabel: '𝅘𝅥𝅮' },
                { answer: '8n.', displayLabel: '𝅘𝅥𝅮.' },
                { answer: '16n', displayLabel: '𝅘𝅥𝅯' },
              ],
            ],
          },
        },
      },
      {
        key: 'numberOfVoices',
        info: 'Aynı anda kaç nota çalınacağını seç',
        descriptor: {
          label: 'Ses sayısı',
          controlType: 'slider',
          min: 1,
          max: 3,
          step: 1,
        },
      },
      {
        show: (settings: NoteInKeySettings) => settings.numberOfVoices > 1,
        key: 'harmonicIntervals',
        info:
          'Hangi aralıkların armonik olarak (sesler arasında) çalınabileceğini seç.\n' +
          "Aralıkların ton içinde düşünüldüğünü unutma; yani 3'lü hem büyük 3'lü hem de küçük 3'lü olabilir.",
        descriptor: {
          label: 'Armonik aralıklar',
          controlType: 'included-answers',
          /**
           * Note here it's not really "answers" but we are still using the same component,
           * this should be renamed to be more generic
           * */
          answerList: diatonicIntervalAnswerList,
        },
      },
      ...playAfterCorrectAnswerControlDescriptorList({
        show: (settings: NoteInKeySettings) =>
          settings.numberOfSegments === 1 && settings.numberOfVoices === 1,
      }),
    ],
  },
  logic: (settings) => ({
    getQuestion() {
      return melodicExercise.getQuestion({
        settings: settings,
        cadenceInC: getCadence(settings.cadenceType),
        getMelodicQuestionInC: (utils) => {
          function getNoteOptionsFromRange(notesRange: NotesRange): Note[] {
            const rangeForKeyOfC: NotesRange =
              utils.getRangeForKeyOfC(notesRange);
            return rangeForKeyOfC
              .getAllNotes()
              .filter((questionOption) =>
                settings.includedAnswers.includes(
                  getSolfegeNoteOfNoteInC(questionOption),
                ),
              );
          }

          const notesRange = rangeOptionToNotesRange[settings.notesRange];
          // if we want to add more voices below, we need to limit how low the top voice can go
          const topVoiceRange = new NotesRange(
            transpose(
              notesRange.lowestNoteName,
              voiceRangeGap * (settings.numberOfVoices - 1),
            ),
            notesRange.highestNoteName,
          );
          const noteOptions = getNoteOptionsFromRange(topVoiceRange);

          const permittedMelodicIntervals = _.flatMap(
            settings.melodicIntervals,
            (code) => diatonicIntervalCodeToIntervals[code],
          );

          let randomNotesInC: Note[] = [];
          let previousNote = randomFromList(noteOptions);
          randomNotesInC.push(previousNote);
          while (randomNotesInC.length < settings.numberOfSegments) {
            const options = noteOptions.filter((candidate) => {
              return permittedMelodicIntervals.includes(
                Math.abs(toNoteNumber(candidate) - toNoteNumber(previousNote)),
              );
            });
            previousNote = randomFromList(options);
            randomNotesInC.push(previousNote);
          }
          const randomQuestionInC: Note[][] = [randomNotesInC];

          const permittedHarmonicIntervals: Interval[] = _.flatMap(
            settings.harmonicIntervals,
            (code) => diatonicIntervalCodeToIntervals[code],
          );
          let currentVoiceRange: NotesRange = notesRange;
          while (randomQuestionInC.length < settings.numberOfVoices) {
            const lastVoice = _.last(randomQuestionInC)!;
            currentVoiceRange = transpose(currentVoiceRange, -voiceRangeGap);
            const noteOptionsForLowerVoice: Note[] =
              getNoteOptionsFromRange(currentVoiceRange);
            const lowerVoice = lastVoice.map((note: Note) => {
              const options: Note[] = noteOptionsForLowerVoice.filter(
                (option) => {
                  const interval: number =
                    toNoteNumber(note) - toNoteNumber(option);
                  // since all intervals are positive, this also verifies the new voice is lower
                  return permittedHarmonicIntervals.includes(interval);
                },
              );
              if (_.isEmpty(options)) {
                console.error(
                  `No options for note ${note} in range ${currentVoiceRange.lowestNoteName} - ${currentVoiceRange.highestNoteName}`,
                );
                options.push(note);
              }
              return randomFromList(options);
            });
            randomQuestionInC.push(lowerVoice);
          }

          // calculation resolution
          let resolution: Note[] = [];
          if (
            settings.numberOfSegments === 1 &&
            settings.numberOfVoices === 1 &&
            settings.playAfterCorrectAnswer
          ) {
            const note: Note = randomNotesInC[0];

            const scaleDegree: ScaleDegree = getScaleDegreeFromNote('C', note);
            const resolutionInScaleDegrees: DeepReadonly<ScaleDegree[]> =
              getResolutionFromScaleDegree(
                scaleDegree,
                settings.includedAnswers.map(
                  (solfege) => solfegeNoteToScaleDegree[solfege],
                ),
                settings.cadenceType,
              );
            const resolutionInNoteTypes: NoteType[] =
              resolutionInScaleDegrees.map((scaleDegree) =>
                scaleDegreeToNoteType(scaleDegree, 'C'),
              );
            let octaveNumber = getNoteOctave(note);
            resolution = resolutionInNoteTypes.map((noteType) =>
              noteTypeToNote(noteType, octaveNumber),
            );
            /**
             * For resolutions up the last note should be an octave above
             * (It's not ideal that this needs to be done manually. We should reconsider this)
             * */
            if (
              getDiatonicScaleDegreeWithAccidental(scaleDegree)
                .diatonicScaleDegree >= 5
            ) {
              resolution[resolution.length - 1] = transpose(
                resolution[resolution.length - 1],
                Interval.Octave,
              );
            }
          }

          return {
            segments: randomQuestionInC,
            afterCorrectAnswer: resolution.map((note, index) => ({
              partToPlay: [
                {
                  notes: note,
                  duration:
                    index === 0
                      ? '4n'
                      : index === resolution.length - 1
                        ? '2n'
                        : '8n',
                },
              ],
              answerToHighlight: getSolfegeNoteOfNoteInC(note),
            })),
          };
        },
      });
    },
    answerList: includedAnswers.answerList(settings),
  }),
};
