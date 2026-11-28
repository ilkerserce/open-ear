import { Note } from 'tone/Tone/core/type/NoteUnits';
import { midiToNoteInfo } from '../../../services/pitch/note-naming';
import {
  SING_TOLERANCE_CENTS,
  SingTolerance,
  mod,
} from '../../../services/pitch/sing-judge';
import { Exercise, SettingsControlDescriptor } from '../../exercise-logic';

/**
 * Recorded (as a wrong attempt) when the right note is sung, but further from it than the
 * tolerance allows. It is never a right answer and never shown as a button.
 * */
export const OFF_PITCH_ANSWER = '~off-pitch';
export type OffPitchAnswer = typeof OFF_PITCH_ANSWER;

export type SingToleranceSetting = {
  singTolerance: SingTolerance;
};

/** For beginners: any pitch that is nearer to the right note than to its neighbours counts. */
export const DEFAULT_SING_TOLERANCE: SingTolerance = 'easy';

export const singToleranceSettingDescriptor: SettingsControlDescriptor<SingToleranceSetting> =
  {
    key: 'singTolerance',
    info:
      'Doğru sayılması için sesinin notaya ne kadar yakın olması gerektiğini seç. ' +
      '100 sent bir yarım ses eder (piyanoda yan yana iki tuş). <br>' +
      'Kolay: notaya en yakın ses yeter (±50 sent). <br>' +
      'Orta: ±30 sent. <br>' +
      'Zor: ±15 sent, çok temiz söylemen gerekir. <br>' +
      'Yeni başlıyorsan Kolay ile başla.',
    descriptor: {
      controlType: 'select',
      label: 'Zorluk',
      options: (['easy', 'medium', 'hard'] as const).map((value) => ({
        value,
        label: `${{ easy: 'Kolay', medium: 'Orta', hard: 'Zor' }[value]} (±${SING_TOLERANCE_CENTS[value]} sent)`,
      })),
    },
  };

/** Global settings that mean nothing when answering by singing. */
export const SING_HIDDEN_GLOBAL_SETTINGS: Exercise['hiddenGlobalSettings'] = [
  'answerQuestionAutomatically',
  'bpm',
];

/** How long the note to sing back is played (seconds). It then fades out for 1 s. */
export const SING_NOTE_SECONDS = 1.5;

/** Comfortable middle of most voices, for playing a reference note: G3 (55) … F♯4 (66). */
const REFERENCE_LOWEST_MIDI = 55;

/** The pitch class in a comfortable octave, e.g. 4 → "E4", 9 → "A3". */
export function referenceNoteOfPitchClass(pitchClass: number): Note {
  const midi =
    REFERENCE_LOWEST_MIDI + mod(pitchClass - REFERENCE_LOWEST_MIDI, 12);
  return midiToNoteInfo(midi).scientificName as Note;
}

export function toleranceCentsOf(settings: SingToleranceSetting): number {
  return (
    SING_TOLERANCE_CENTS[settings.singTolerance] ??
    SING_TOLERANCE_CENTS[DEFAULT_SING_TOLERANCE]
  );
}
