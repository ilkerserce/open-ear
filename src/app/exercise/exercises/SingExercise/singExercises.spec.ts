import { noteNameToMidi } from '../../../services/pitch/note-naming';
import { NotesQuestion } from '../../exercise-logic';
import { exerciseSmokeTest } from '../testing-utility/test-exercise.spec';
import {
  PITCH_CLASS_ANSWERS,
  SING_RANGES,
  SingBackSettings,
  singBackExercise,
} from './singBackExercise';
import {
  SingDegreeSettings,
  getSingDegreeQuestion,
  singDegreeExercise,
} from './singDegreeExercise';
import { OFF_PITCH_ANSWER, referenceNoteOfPitchClass } from './singShared';

function isJsonSafe(question: unknown) {
  return JSON.parse(JSON.stringify(question));
}

describe('singBackExercise ("Duyduğunu Söyle")', () => {
  exerciseSmokeTest(singBackExercise);

  const settings = (s: Partial<SingBackSettings> = {}): SingBackSettings => ({
    ...singBackExercise.settingsConfig.defaults,
    ...s,
  });

  it('is answered by singing and hides the settings that mean nothing here', () => {
    expect(singBackExercise.answerMode).toBe('sing');
    expect(singBackExercise.hiddenGlobalSettings).toEqual(
      jasmine.arrayWithExactContents([
        'instrument',
        'playCadence',
        'answerQuestionAutomatically',
        'bpm',
      ]),
    );
    expect(singBackExercise.settingsConfig.defaults.singTolerance).toBe('easy');
  });

  it('plays one piano note in a comfortable range and asks for its pitch class', () => {
    const logic = singBackExercise.logic(settings());
    for (let i = 0; i < 200; i++) {
      const question = logic.getQuestion() as NotesQuestion;
      expect(question.segments.length).toBe(1);
      expect(question.instrument).toBe('piano');
      expect(question.cadence).toBeUndefined();
      expect(question.drone).toBeUndefined();
      const [event] = question.segments[0].partToPlay as any[];
      const midi = noteNameToMidi(event.notes)!;
      expect(midi).toBeGreaterThanOrEqual(48); // C3
      expect(midi).toBeLessThanOrEqual(72); // C5
      expect(event.duration).toBe(1.5);
      const sing = question.sing!;
      expect(sing.pitchClass).toBe(midi % 12);
      expect(question.segments[0].rightAnswer).toBe(
        PITCH_CLASS_ANSWERS[midi % 12],
      );
      expect(sing.answerByPitchClass[sing.pitchClass]).toBe(
        question.segments[0].rightAnswer,
      );
      expect(sing.targetLabel).toBeUndefined(); // found by ear, not shown
      expect(sing.toleranceCents).toBe(50);
      expect(sing.offPitchAnswer).toBe(OFF_PITCH_ANSWER);
      expect(sing.answerByPitchClass).not.toContain(OFF_PITCH_ANSWER as any);
      expect(isJsonSafe(question)).toEqual(question); // learning mode saves questions as JSON
    }
  });

  it('never plays the same note twice in a row', () => {
    const logic = singBackExercise.logic(settings());
    let last = '';
    for (let i = 0; i < 100; i++) {
      const id = logic.getQuestion().id!;
      expect(id).not.toBe(last);
      last = id;
    }
  });

  for (const range of ['low', 'high', 'mixed'] as const) {
    it(`"${range}" range stays within its notes`, () => {
      const logic = singBackExercise.logic(settings({ singRange: range }));
      const seen = new Set<number>();
      for (let i = 0; i < 300; i++) {
        const question = logic.getQuestion() as NotesQuestion;
        const midi = noteNameToMidi(
          (question.segments[0].partToPlay as any)[0].notes,
        )!;
        seen.add(midi);
        expect(midi).toBeGreaterThanOrEqual(SING_RANGES[range].lowest);
        expect(midi).toBeLessThanOrEqual(SING_RANGES[range].highest);
      }
      expect(seen.size).toBe(
        SING_RANGES[range].highest - SING_RANGES[range].lowest + 1,
      );
    });
  }

  it('uses the chosen tolerance', () => {
    expect(
      (
        singBackExercise
          .logic(settings({ singTolerance: 'medium' }))
          .getQuestion() as NotesQuestion
      ).sing!.toleranceCents,
    ).toBe(30);
    expect(
      (
        singBackExercise
          .logic(settings({ singTolerance: 'hard' }))
          .getQuestion() as NotesQuestion
      ).sing!.toleranceCents,
    ).toBe(15);
  });

  it('rebuilds a question by id with the current settings, and knows when it no longer fits', () => {
    const question = singBackExercise.logic(settings()).getQuestion();
    const hard = singBackExercise.logic(settings({ singTolerance: 'hard' }));
    const rebuilt = hard.getQuestionById!(question.id!) as NotesQuestion;
    expect(rebuilt.id).toBe(question.id);
    expect(rebuilt.sing!.toleranceCents).toBe(15);
    expect(hard.isQuestionValid!(question)).toBeTrue();

    const c3 =
      singBackExercise.logic(settings()).getQuestionById!('singBack:C3')!;
    expect(c3).toBeTruthy();
    const high = singBackExercise.logic(settings({ singRange: 'high' }));
    expect(high.isQuestionValid!(c3)).toBeFalse(); // C3 is below A3
    expect(high.getQuestionById!('singBack:C3')).toBeUndefined();
  });

  it('shows the played note only after the right answer', () => {
    const question =
      singBackExercise.logic(settings()).getQuestionById!('singBack:E3')!;
    expect(question.info).toEqual({
      beforeCorrectAnswer: 'Notayı dinle, sonra aynı notayı söyle',
      afterCorrectAnswer: 'Çalınan nota: Mi (E3)',
    });
  });
});

describe('singDegreeExercise ("Dereceyi Söyle")', () => {
  exerciseSmokeTest(singDegreeExercise);

  const settings = (
    s: Partial<SingDegreeSettings> = {},
  ): SingDegreeSettings => ({
    ...singDegreeExercise.settingsConfig.defaults,
    ...s,
  });

  it('has no drone (it would sound all the time and is one of the notes to sing)', () => {
    expect(singDegreeExercise.settingsConfig.defaults.drone).toBeFalse();
    const keys = singDegreeExercise.settingsConfig.controls.map((c) => c.key);
    expect(keys).not.toContain('drone');
    expect(keys).not.toContain('droneOctave');
    expect(keys).toContain('includedAnswers');
    expect(keys).toContain('displayMode');
    expect(keys).toContain('key');
    expect(keys).toContain('cadenceType');
    expect(keys).toContain('singTolerance');
    for (let i = 0; i < 50; i++) {
      expect(
        singDegreeExercise.logic(settings()).getQuestion().drone,
      ).toBeNull();
    }
  });

  it('always plays the cadence: "Kadans çal" is not offered (the cadence is the question)', () => {
    expect(singDegreeExercise.hiddenGlobalSettings).toEqual(
      jasmine.arrayWithExactContents([
        'playCadence',
        'answerQuestionAutomatically',
        'bpm',
      ]),
    );
  });

  it('sets up the key with a cadence and plays nothing else', () => {
    const question = getSingDegreeQuestion(
      'G',
      'Mi',
      settings(),
    ) as NotesQuestion;
    expect(question.key).toBe('G');
    expect(question.cadence).toBeTruthy();
    // the cadence ends on the tonic chord of G
    const cadence = question.cadence as any[];
    const lastChord = cadence[cadence.length - 1].notes as string[];
    expect(lastChord.map((n) => noteNameToMidi(n)! % 12)).toContain(7);
    expect(question.segments).toEqual([{ rightAnswer: 'Mi', partToPlay: [] }]);
    expect(question.info).toBe('1 = G');
  });

  it('judges the degree as a pitch class in the key', () => {
    const cases: [string, any, number][] = [
      ['C', 'Do', 0],
      ['C', 'Mi', 4],
      ['G', 'Mi', 11], // B
      ['Eb', 'Sol', 10], // B♭
      ['F#', 'Ti', 5], // E♯ = F
      ['Db', 'Fa', 6], // G♭
    ];
    for (const [key, target, pitchClass] of cases) {
      const sing = (
        getSingDegreeQuestion(key as any, target, settings()) as NotesQuestion
      ).sing!;
      expect(sing.pitchClass)
        .withContext(`${target} in ${key}`)
        .toBe(pitchClass);
      expect(sing.answerByPitchClass[pitchClass]).toBe(target);
      expect(noteNameToMidi(sing.referenceNote)! % 12).toBe(pitchClass);
    }
  });

  it('labels degrees like Dizi Dereceleri ("Gösterim": numbers or movable Do)', () => {
    const numbers = (
      getSingDegreeQuestion(
        'G',
        'Me',
        settings({ displayMode: 'numeral' }),
      ) as NotesQuestion
    ).sing!;
    expect(numbers.targetLabel).toBe('♭3');
    // in G: G = 1, A = 2, B = 3, D = 5
    expect(numbers.labelByPitchClass[7]).toBe('1');
    expect(numbers.labelByPitchClass[9]).toBe('2');
    expect(numbers.labelByPitchClass[11]).toBe('3');
    expect(numbers.labelByPitchClass[2]).toBe('5');
    const solfege = (
      getSingDegreeQuestion(
        'G',
        'Mi',
        settings({ displayMode: 'solfege' }),
      ) as NotesQuestion
    ).sing!;
    expect(solfege.targetLabel).toBe('Mi');
    expect(solfege.labelByPitchClass[2]).toBe('Sol');
  });

  it('only asks for the included degrees, in the chosen key', () => {
    const logic = singDegreeExercise.logic(
      settings({ key: 'C', includedAnswers: ['Do', 'Sol'] }),
    );
    for (let i = 0; i < 50; i++) {
      const question = logic.getQuestion() as NotesQuestion;
      expect(['Do', 'Sol']).toContain(question.segments[0].rightAnswer);
      expect(question.key).toBe('C');
      expect(isJsonSafe(question)).toEqual(question);
    }
  });

  it('rebuilds a question by id, and drops it when its degree or key is no longer chosen', () => {
    const all = singDegreeExercise.logic(
      settings({ includedAnswers: ['Do', 'Re', 'Mi'] }),
    );
    const question = all.getQuestionById!('singDegree:A:Re')!;
    expect(question.key).toBe('A');
    expect(question.segments[0].rightAnswer).toBe('Re');
    const onlyDo = singDegreeExercise.logic(
      settings({ includedAnswers: ['Do'] }),
    );
    expect(onlyDo.isQuestionValid!(question)).toBeFalse();
    const inC = singDegreeExercise.logic(settings({ key: 'C' }));
    expect(inC.isQuestionValid!(question)).toBeFalse();
    expect(all.getQuestionById!('singDegree:H:Re')).toBeUndefined();
  });
});

describe('referenceNoteOfPitchClass', () => {
  it('is a comfortable note (G3–F♯4)', () => {
    for (let pc = 0; pc < 12; pc++) {
      const midi = noteNameToMidi(referenceNoteOfPitchClass(pc))!;
      expect(midi % 12).toBe(pc);
      expect(midi).toBeGreaterThanOrEqual(55);
      expect(midi).toBeLessThanOrEqual(66);
    }
  });
});
