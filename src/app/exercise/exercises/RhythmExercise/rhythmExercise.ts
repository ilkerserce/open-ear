import * as _ from 'lodash';
import { RHYTHM_PERCUSSION } from '../../../services/synth-instruments';
import {
  AnswerList,
  Exercise,
  ExerciseLogic,
  NotesQuestion,
  mapAnswerList,
} from '../../exercise-logic';
import { randomFromList } from '../../utility';
import {
  IncludedAnswersSettings,
  useIncludedAnswers,
} from '../utility/settings/IncludedAnswersSettings';
import {
  NumberOfSegmentsSetting,
  useNumberOfSegments,
} from '../utility/settings/NumberOfSegmentsSetting';
import { PlayAfterCorrectAnswerSetting } from '../utility/settings/PlayAfterCorrectAnswerSetting';
import { RhythmExplanationComponent } from './rhythm-explanation/rhythm-explanation.component';
import {
  RhythmCellId,
  allRhythmCellIds,
  getCellOnsets,
  isRhythmCellId,
} from './rhythmCells';
import {
  ensureRhythmNotationStyles,
  getRhythmCellLabelHtml,
} from './rhythmNotation';
import { getCellPart, getCountIn, getCountInBeats } from './rhythmPlayback';

export type RhythmExerciseSettings = IncludedAnswersSettings<RhythmCellId> &
  NumberOfSegmentsSetting &
  PlayAfterCorrectAnswerSetting & {
    /** A soft metronome click on every beat while the rhythm plays */
    pulseDuringRhythm: boolean;
  };

const QUESTION_ID_PREFIX = 'rhythm:';

export const rhythmAnswerLayoutRows: RhythmCellId[][] = [
  ['quarter', 'eighths', 'quarter-rest'],
  ['sixteenths', 'eighth-sixteenths', 'sixteenths-eighth'],
  ['dotted-eighth-sixteenth', 'triplet', 'eighth-rest-eighth'],
];

const fullAnswerList: AnswerList<RhythmCellId> = {
  rows: rhythmAnswerLayoutRows.map((row) =>
    row.map((cellId) => ({
      answer: cellId,
      displayLabel: getRhythmCellLabelHtml(cellId),
    })),
  ),
};

const includedAnswers = useIncludedAnswers({
  name: 'Ritim kalıpları',
  fullAnswerList,
});

const numberOfSegments = useNumberOfSegments('vuruş');

export function getRhythmQuestionId(cells: RhythmCellId[]): string {
  return QUESTION_ID_PREFIX + cells.join(',');
}

export function parseRhythmQuestionId(id: string): RhythmCellId[] | null {
  if (!id.startsWith(QUESTION_ID_PREFIX)) {
    return null;
  }
  const cells = id.slice(QUESTION_ID_PREFIX.length).split(',');
  return cells.length && cells.every(isRhythmCellId) ? cells : null;
}

/**
 * Random bar of `numberOfBeats` one-beat cells, using only the given cells.
 * A bar that is completely silent is avoided when possible.
 * */
export function getRandomRhythmBar(
  includedCells: RhythmCellId[],
  numberOfBeats: number,
): RhythmCellId[] {
  if (!includedCells.length) {
    throw new Error('En az bir ritim kalıbı seçmelisin.');
  }
  const canSound = includedCells.some((cell) => getCellOnsets(cell).length);
  for (;;) {
    const bar = _.times(numberOfBeats, () => randomFromList(includedCells));
    if (!canSound || bar.some((cell) => getCellOnsets(cell).length)) {
      return bar;
    }
  }
}

export function getRhythmQuestion(
  bar: RhythmCellId[],
  settings: Pick<
    RhythmExerciseSettings,
    'pulseDuringRhythm' | 'playAfterCorrectAnswer'
  >,
): NotesQuestion<RhythmCellId> {
  const partOf = (cellId: RhythmCellId) =>
    getCellPart(cellId, { withPulse: settings.pulseDuringRhythm });

  return {
    id: getRhythmQuestionId(bar),
    instrument: RHYTHM_PERCUSSION,
    leadIn: getCountIn(bar.length),
    segments: bar.map((cellId) => ({
      rightAnswer: cellId,
      partToPlay: partOf(cellId),
    })),
    // after the last answer: the bar is played again, highlighting each cell's button in turn
    afterCorrectAnswer: settings.playAfterCorrectAnswer
      ? bar.map((cellId) => ({
          partToPlay: partOf(cellId),
          answerToHighlight: cellId,
        }))
      : undefined,
    info: `${getCountInBeats(bar.length)} tıklık sayımdan sonra ${bar.length} vuruşluk ritim çalınır`,
  };
}

export const rhythmExercise: Exercise<RhythmCellId, RhythmExerciseSettings> = {
  id: 'rhythm',
  name: 'Ritim',
  summary:
    'Kısa ritimleri dinle, her vuruşta hangi ritim kalıbının çaldığını bul',
  explanation: RhythmExplanationComponent,
  // beginners hear the subdivisions more easily at a calmer tempo
  defaultGlobalSettings: {
    bpm: 80,
  },
  hiddenGlobalSettings: ['instrument', 'playCadence'],
  settingsConfig: {
    defaults: {
      includedAnswers: ['quarter', 'eighths', 'quarter-rest'],
      numberOfSegments: 4,
      pulseDuringRhythm: true,
      playAfterCorrectAnswer: true,
    },
    controls: [
      includedAnswers.settingDescriptor,
      {
        ...numberOfSegments.settingsDescriptor,
        info: 'Her soruda kaç vuruşluk ritim çalınacağını seç. Her vuruş için bir cevap seçersin.',
      },
      {
        key: 'pulseDuringRhythm',
        info: 'Ritim çalarken her vuruşta hafif bir tık sesi duyarsın. Vuruşları takip etmeyi kolaylaştırır. Kendini zorlamak istersen kapatabilirsin.',
        descriptor: {
          controlType: 'checkbox',
          label: 'Ritim sırasında tıkları çal',
        },
      },
      {
        key: 'playAfterCorrectAnswer',
        info: 'Bütün vuruşları bulduğunda ritim bir kez daha çalınır ve çalan kalıbın düğmesi sırayla parlar. Böylece hangi sesin hangi işarete karşılık geldiğini görürsün.',
        descriptor: {
          controlType: 'checkbox',
          label: 'Doğru cevaptan sonra ritmi yeniden çal',
        },
      },
    ],
  },
  logic: (settings): ExerciseLogic<RhythmCellId> => {
    ensureRhythmNotationStyles();

    const includedCells = allRhythmCellIds.filter((cellId) =>
      settings.includedAnswers.includes(cellId),
    );

    const answerList = mapAnswerList(
      includedAnswers.answerList(settings),
      (answerConfig) =>
        answerConfig.answer
          ? {
              ...answerConfig,
              // after answering, tapping a button plays that cell
              playOnClick: getCellPart(answerConfig.answer, {
                withPulse: settings.pulseDuringRhythm,
              }),
            }
          : answerConfig,
    );

    return {
      answerList,
      getQuestion: () =>
        getRhythmQuestion(
          getRandomRhythmBar(includedCells, settings.numberOfSegments),
          settings,
        ),
      getQuestionById: (id) => {
        const bar = parseRhythmQuestionId(id);
        return bar ? getRhythmQuestion(bar, settings) : undefined;
      },
      isQuestionValid: (question) =>
        question.segments.length === settings.numberOfSegments &&
        question.segments.every((segment) =>
          settings.includedAnswers.includes(segment.rightAnswer),
        ),
    };
  },
};
