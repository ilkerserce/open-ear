import { noteNameToMidi } from '../../../services/pitch/note-naming';
import { mod } from '../../../services/pitch/sing-judge';
import { NoteEvent } from '../../../services/player.service';
import { Exercise, NotesQuestion } from '../../exercise-logic';
import {
  Key,
  ScaleDegree,
  SolfegeNote,
  randomFromList,
  scaleDegreeToChromaticDegree,
  scaleDegreeToSolfegeNote,
  solfegeNoteToScaleDegree,
} from '../../utility';
import { toMusicalTextDisplay } from '../../utility/music/getMusicTextDisplay';
import { getDistanceOfKeys } from '../../utility/music/keys/getDistanceOfKeys';
import { transpose } from '../../utility/music/transpose';
import {
  MelodicDictationExerciseSettings,
  useMelodicExercise,
} from '../utility/exerciseAttributes/melodicDictationExercise';
import {
  TonalExerciseConfig,
  useTonalExercise,
} from '../utility/exerciseAttributes/tonalExercise';
import {
  CadenceTypeSetting,
  cadenceType,
  getCadence,
} from '../utility/settings/CadenceTypeSetting';
import {
  IncludedAnswersSettings,
  useIncludedAnswers,
} from '../utility/settings/IncludedAnswersSettings';
import { SingDegreeExplanationComponent } from './sing-explanation/sing-explanation.component';
import {
  DEFAULT_SING_TOLERANCE,
  OFF_PITCH_ANSWER,
  OffPitchAnswer,
  SING_HIDDEN_GLOBAL_SETTINGS,
  SingToleranceSetting,
  referenceNoteOfPitchClass,
  singToleranceSettingDescriptor,
  toleranceCentsOf,
} from './singShared';

export type SingDegreeAnswer = SolfegeNote | OffPitchAnswer;

export type SingDegreeSettings = IncludedAnswersSettings<SolfegeNote> &
  MelodicDictationExerciseSettings &
  CadenceTypeSetting &
  SingToleranceSetting;

/**
 * A drone would sound all the time (and is one of the notes to sing), so there is none here.
 * */
const TONAL_CONFIG: TonalExerciseConfig = {
  droneSelection: false,
  droneOctaveSelection: false,
};

/** Every chromatic scale degree, index = semitones above the tonic */
const CHROMATIC_SCALE_DEGREES: ScaleDegree[] = (
  Object.keys(scaleDegreeToChromaticDegree) as ScaleDegree[]
).sort(
  (a, b) => scaleDegreeToChromaticDegree[a] - scaleDegreeToChromaticDegree[b],
);

const QUESTION_ID_PREFIX = 'singDegree:';

const ALL_KEYS: Key[] = [
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'Db',
  'Ab',
  'Eb',
  'Bb',
  'F',
];

const melodicExercise = useMelodicExercise(TONAL_CONFIG);
const tonalExercise = useTonalExercise(TONAL_CONFIG);

const includedAnswers = useIncludedAnswers({
  name: 'Dereceler',
  fullAnswerList: melodicExercise.answerList,
  defaultExternalSettings: melodicExercise.defaults,
});

export function keyPitchClass(key: Key): number {
  return mod(noteNameToMidi(`${key}4`)!, 12);
}

/** "3" / "♭3" (numbers) or "Mi" / "Me" (movable Do), as in Dizi Dereceleri */
export function scaleDegreeLabel(
  scaleDegree: ScaleDegree,
  displayMode: SingDegreeSettings['displayMode'],
): string {
  return displayMode === 'solfege'
    ? scaleDegreeToSolfegeNote[scaleDegree]
    : toMusicalTextDisplay(scaleDegree);
}

export function getSingDegreeQuestion(
  key: Key,
  target: SolfegeNote,
  settings: SingDegreeSettings,
): NotesQuestion<SingDegreeAnswer> {
  const tonic = keyPitchClass(key);
  const targetScaleDegree = solfegeNoteToScaleDegree[target];
  const pitchClass = mod(
    tonic + scaleDegreeToChromaticDegree[targetScaleDegree] - 1,
    12,
  );
  const degreeOfPitchClass = (pc: number) =>
    CHROMATIC_SCALE_DEGREES[mod(pc - tonic, 12)];
  const referenceNote = referenceNoteOfPitchClass(pitchClass);
  const cadenceInKey: NoteEvent[] = transpose(
    getCadence(settings.cadenceType),
    getDistanceOfKeys(key, 'C'),
  );

  return {
    id: `${QUESTION_ID_PREFIX}${key}:${target}`,
    key,
    drone: null,
    cadence: cadenceInKey,
    // nothing is played: the user imagines the degree in the key the cadence set up
    segments: [{ rightAnswer: target, partToPlay: [] }],
    afterCorrectAnswer: [
      {
        partToPlay: [{ notes: referenceNote, duration: '2n' }],
        answerToHighlight: target,
      },
    ],
    sing: {
      pitchClass,
      toleranceCents: toleranceCentsOf(settings),
      answerByPitchClass: Array.from(
        { length: 12 },
        (_, pc) => scaleDegreeToSolfegeNote[degreeOfPitchClass(pc)],
      ),
      labelByPitchClass: Array.from({ length: 12 }, (_, pc) =>
        scaleDegreeLabel(degreeOfPitchClass(pc), settings.displayMode),
      ),
      targetLabel: scaleDegreeLabel(targetScaleDegree, settings.displayMode),
      referenceNote,
      offPitchAnswer: OFF_PITCH_ANSWER,
    },
    info: `1 = ${key}`,
  };
}

export function parseSingDegreeQuestionId(
  id: string,
): { key: Key; target: SolfegeNote } | null {
  if (!id.startsWith(QUESTION_ID_PREFIX)) {
    return null;
  }
  const [key, target] = id.slice(QUESTION_ID_PREFIX.length).split(':');
  if (!ALL_KEYS.includes(key as Key) || !(target in solfegeNoteToScaleDegree)) {
    return null;
  }
  return { key: key as Key, target: target as SolfegeNote };
}

export const singDegreeExercise: Exercise<
  SingDegreeAnswer,
  SingDegreeSettings
> = {
  id: 'singDegree',
  name: 'Dereceyi Söyle',
  summary:
    'Akorlarla bir ton duyarsın, sonra ekranda yazan dereceyi sesinle söylersin. Uygulama seni mikrofonla dinler ve kontrol eder.',
  explanation: SingDegreeExplanationComponent,
  answerMode: 'sing',
  // the cadence is the question (it sets the key), so it is always played
  hiddenGlobalSettings: ['playCadence', ...SING_HIDDEN_GLOBAL_SETTINGS!],
  settingsConfig: {
    defaults: {
      ...melodicExercise.defaults,
      ...cadenceType.defaults,
      displayMode: 'numeral',
      includedAnswers: ['Do', 'Re', 'Mi'],
      singTolerance: DEFAULT_SING_TOLERANCE,
    },
    controls: [
      ...cadenceType.controls,
      ...melodicExercise.settingsDescriptors,
      includedAnswers.settingDescriptor,
      singToleranceSettingDescriptor,
    ],
  },
  logic: (settings) => {
    let lastTarget: SolfegeNote | null = null;
    const isValid = ({ key, target }: { key: Key; target: SolfegeNote }) =>
      settings.includedAnswers.includes(target) &&
      (settings.key === 'random' || settings.key === key);
    return {
      answerList: includedAnswers.answerList(settings),
      getQuestion() {
        if (!settings.includedAnswers.length) {
          throw new Error('En az bir derece seçmelisin.');
        }
        // the tonal exercise picks the key (fixed, or random with "Ton değiştir")
        const key = tonalExercise.getQuestion(settings, { segments: [] }).key!;
        const options =
          settings.includedAnswers.length > 1
            ? settings.includedAnswers.filter((a) => a !== lastTarget)
            : settings.includedAnswers;
        const target = randomFromList(options);
        lastTarget = target;
        return getSingDegreeQuestion(key, target, settings);
      },
      getQuestionById(id) {
        const parsed = parseSingDegreeQuestionId(id);
        return parsed && isValid(parsed)
          ? getSingDegreeQuestion(parsed.key, parsed.target, settings)
          : undefined;
      },
      isQuestionValid(question) {
        const parsed = question.id && parseSingDegreeQuestionId(question.id);
        return !!parsed && isValid(parsed);
      },
    };
  },
};
