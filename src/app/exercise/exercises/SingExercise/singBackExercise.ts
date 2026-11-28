import { Note } from 'tone/Tone/core/type/NoteUnits';
import {
  TURKISH_NOTE_NAMES,
  midiToNoteInfo,
  noteNameToMidi,
} from '../../../services/pitch/note-naming';
import { mod } from '../../../services/pitch/sing-judge';
import {
  AnswerList,
  Exercise,
  NotesQuestion,
  SettingsControlDescriptor,
} from '../../exercise-logic';
import { randomFromList } from '../../utility';
import { SingBackExplanationComponent } from './sing-explanation/sing-explanation.component';
import {
  DEFAULT_SING_TOLERANCE,
  OFF_PITCH_ANSWER,
  OffPitchAnswer,
  SING_HIDDEN_GLOBAL_SETTINGS,
  SING_NOTE_SECONDS,
  SingToleranceSetting,
  singToleranceSettingDescriptor,
  toleranceCentsOf,
} from './singShared';

export const PITCH_CLASS_ANSWERS = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;
export type PitchClassAnswer = (typeof PITCH_CLASS_ANSWERS)[number];
export type SingBackAnswer = PitchClassAnswer | OffPitchAnswer;

export type SingRange = 'mixed' | 'low' | 'high';

export type SingBackSettings = SingToleranceSetting & {
  singRange: SingRange;
};

/** MIDI ranges of the notes that are played (both ends included). */
export const SING_RANGES: Record<
  SingRange,
  { lowest: number; highest: number }
> = {
  mixed: { lowest: 48, highest: 72 }, // C3 – C5
  low: { lowest: 45, highest: 62 }, // A2 – D4
  high: { lowest: 57, highest: 74 }, // A3 – D5
};

const QUESTION_ID_PREFIX = 'singBack:';

const answerList: AnswerList<SingBackAnswer> = {
  rows: [
    PITCH_CLASS_ANSWERS.map((answer, pitchClass) => ({
      answer,
      displayLabel: TURKISH_NOTE_NAMES[pitchClass],
    })),
  ],
};

const rangeSettingDescriptor: SettingsControlDescriptor<SingBackSettings> = {
  key: 'singRange',
  info:
    'Çalınacak notaların ne kadar kalın ya da ince olacağını seç. ' +
    'Notayı istediğin oktavda söyleyebilirsin (örneğin erkekler kadınlardan daha kalın söyler); ' +
    'yine de sesine yakın notaları taklit etmek daha kolaydır.',
  descriptor: {
    controlType: 'select',
    label: 'Ses bölgesi',
    options: [
      { value: 'mixed', label: 'Karışık (orta bölge)' },
      { value: 'low', label: 'Kalın (erkek sesine uygun)' },
      { value: 'high', label: 'İnce (kadın ve çocuk sesine uygun)' },
    ],
  },
};

export function getSingBackQuestion(
  note: Note,
  settings: SingBackSettings,
): NotesQuestion<SingBackAnswer> {
  const midi = noteNameToMidi(note);
  if (midi === null) {
    throw new Error(`Unknown note ${note}`);
  }
  const info = midiToNoteInfo(midi);
  const pitchClass = mod(midi, 12);
  return {
    id: QUESTION_ID_PREFIX + info.scientificName,
    instrument: 'piano',
    segments: [
      {
        rightAnswer: PITCH_CLASS_ANSWERS[pitchClass],
        partToPlay: [
          {
            notes: info.scientificName as Note,
            duration: SING_NOTE_SECONDS,
            velocity: 0.8,
          },
        ],
      },
    ],
    sing: {
      pitchClass,
      toleranceCents: toleranceCentsOf(settings),
      answerByPitchClass: [...PITCH_CLASS_ANSWERS],
      labelByPitchClass: [...TURKISH_NOTE_NAMES],
      referenceNote: info.scientificName as Note,
      offPitchAnswer: OFF_PITCH_ANSWER,
    },
    info: {
      beforeCorrectAnswer: 'Notayı dinle, sonra aynı notayı söyle',
      afterCorrectAnswer: `Çalınan nota: ${info.turkishName} (${info.letterName})`,
    },
  };
}

export function parseSingBackQuestionId(id: string): Note | null {
  if (!id.startsWith(QUESTION_ID_PREFIX)) {
    return null;
  }
  const note = id.slice(QUESTION_ID_PREFIX.length);
  return noteNameToMidi(note) === null ? null : (note as Note);
}

function isInRange(note: Note, settings: SingBackSettings): boolean {
  const midi = noteNameToMidi(note);
  const range = SING_RANGES[settings.singRange] ?? SING_RANGES.mixed;
  return midi !== null && midi >= range.lowest && midi <= range.highest;
}

export const singBackExercise: Exercise<SingBackAnswer, SingBackSettings> = {
  id: 'singBack',
  name: 'Duyduğunu Söyle',
  summary:
    'Piyanonun çaldığı notayı dinle ve sesinle aynısını söyle. Uygulama seni mikrofonla dinler ve doğru olup olmadığını gösterir.',
  explanation: SingBackExplanationComponent,
  answerMode: 'sing',
  hiddenGlobalSettings: [
    'instrument',
    'playCadence',
    ...SING_HIDDEN_GLOBAL_SETTINGS!,
  ],
  settingsConfig: {
    defaults: {
      singTolerance: DEFAULT_SING_TOLERANCE,
      singRange: 'mixed',
    },
    controls: [rangeSettingDescriptor, singToleranceSettingDescriptor],
  },
  logic: (settings) => {
    const range = SING_RANGES[settings.singRange] ?? SING_RANGES.mixed;
    const notes: Note[] = [];
    for (let midi = range.lowest; midi <= range.highest; midi++) {
      notes.push(midiToNoteInfo(midi).scientificName as Note);
    }
    let lastNote: Note | null = null;
    return {
      answerList,
      getQuestion() {
        // never the same note twice in a row
        const note = randomFromList(
          notes.length > 1 ? notes.filter((n) => n !== lastNote) : notes,
        );
        lastNote = note;
        return getSingBackQuestion(note, settings);
      },
      getQuestionById(id) {
        const note = parseSingBackQuestionId(id);
        return note && isInRange(note, settings)
          ? getSingBackQuestion(note, settings)
          : undefined;
      },
      isQuestionValid(question) {
        const note = question.id && parseSingBackQuestionId(question.id);
        return !!note && isInRange(note, settings);
      },
    };
  },
};
