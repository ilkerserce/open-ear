import { TestBed, fakeAsync, flush } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { provideAnswerReportingServiceMock } from 'src/app/services/answer-reporting.service.mock';
import { PlayerService } from '../../../services/player.service';
import { Exercise } from '../../exercise-logic';
import { ExerciseSettings } from '../../exercise-logic/Exercise';
import { ExerciseTestingModule } from '../../exercise-testing.module';
import {
  cadenceToPlayExpectation,
  mockExercise,
  mockQuestion,
} from '../../mock-exercise';
import { NoteType } from '../../utility/music/notes/NoteType';
import { noteTypeToNote } from '../../utility/music/notes/noteTypeToNote';
import { ExerciseStateService } from './exercise-state.service';

describe('ExerciseStateService', function () {
  let exerciseStateService: ExerciseStateService<string, ExerciseSettings>;

  function init(exercise = mockExercise) {
    TestBed.configureTestingModule({
      imports: [
        RouterTestingModule,
        ExerciseTestingModule.withMockExercise(exercise),
      ],
      providers: [ExerciseStateService, provideAnswerReportingServiceMock()],
    }).compileComponents();

    exerciseStateService = TestBed.inject(ExerciseStateService);
    exerciseStateService.init();
    flush();
  }

  describe('reset statistics', () => {
    it('should reset total questions', fakeAsync(() => {
      init();
      expect(exerciseStateService.answer('Answer 1')).toBeTrue();
      expect(exerciseStateService.answer('Answer 2')).toBeTrue();
      expect(exerciseStateService.totalCorrectAnswers()).toEqual(2);
      expect(exerciseStateService.totalQuestions()).toEqual(2);

      exerciseStateService.resetStatistics();
      expect(exerciseStateService.totalCorrectAnswers()).toEqual(0);
      expect(exerciseStateService.totalQuestions()).toEqual(0);
    }));

    // it('should reset adaptive exercise memory', () => {
    //   const adaptiveExerciseResetSpy = spyOn(
    //     AdaptiveExerciseMockService.adaptiveExerciseMock,
    //     'reset',
    //   );
    //   expect(adaptiveExerciseResetSpy).not.toHaveBeenCalled();
    //   exerciseStateService.resetStatistics();
    //   expect(adaptiveExerciseResetSpy).toHaveBeenCalledOnceWith();
    // });

    it('should move to next question', fakeAsync(() => {
      init();
      const moveToNextQuestionSpy = spyOn(exerciseStateService, 'nextQuestion');
      exerciseStateService.resetStatistics();
      expect(moveToNextQuestionSpy).toHaveBeenCalledOnceWith();
    }));
  });

  describe('answerToLabelStringMap', function () {
    // Ideally we'll check this works on initialization but this is easier to set up
    it('should be updated after updating settings', fakeAsync(() => {
      init({
        ...mockExercise,
        logic: (settings: any) => {
          return {
            ...mockExercise.logic(settings),
            answerList: {
              rows: [
                [
                  {
                    answer: 'Answer 1',
                    displayLabel: `Answer 1${settings.smiley ? ' :)' : ''}`,
                  },
                ],
              ],
            },
          };
        },
      });

      expect(exerciseStateService.answerToLabelStringMap()).toEqual({
        'Answer 1': 'Answer 1',
      });

      exerciseStateService.updateSettings({
        globalSettings: exerciseStateService.globalSettings(),
        exerciseSettings: {
          smiley: true,
        },
      });
      expect(exerciseStateService.answerToLabelStringMap()).toEqual({
        'Answer 1': 'Answer 1 :)',
      });
    }));
  });

  describe('answer', function () {
    beforeEach(fakeAsync(() => {
      init({
        ...mockExercise,
        logic: (settings: any) => {
          return {
            ...mockExercise.logic(settings),
            getQuestion: () => ({
              type: 'notes',
              segments: ['C', 'D', 'E'].map((note: NoteType) => ({
                rightAnswer: note,
                partToPlay: noteTypeToNote(note, 4),
              })),
            }),
          };
        },
      });

      exerciseStateService.nextQuestion();
      expect(exerciseStateService.currentAnswers()).toEqual([
        jasmine.objectContaining({
          answer: null,
          wasWrong: false,
        }),
        jasmine.objectContaining({
          answer: null,
          wasWrong: false,
        }),
        jasmine.objectContaining({
          answer: null,
          wasWrong: false,
        }),
      ]);
    }));

    describe('without specifying index', function () {
      it('should work', () => {
        expect(exerciseStateService.answer('C')).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('C')).toBeFalse();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: true,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('D')).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: true,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('E')).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: true,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
      });
    });

    describe('specifying index', () => {
      it('should answer in different order', () => {
        expect(exerciseStateService.answer('E', 2)).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('D', 0)).toBeFalse();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: null,
            wasWrong: true,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('C', 0)).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: true,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('D', 0)).toBeFalse(); // should not do anything if answer again for the same segmen).toBeTruet
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: true,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('D', 1)).toBeTrue(); // should not do anything if answer again for the same segmen).toBeTruet
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: true,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
      });

      it('should ignore new answers if already answered', () => {
        expect(exerciseStateService.answer('D', 1)).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('E', 1)).toBeFalse();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
        ]);
      });
    });

    describe('combining specifying index an implicit index', function () {
      it('should answer the first unanswered even if later answer was answered', () => {
        expect(exerciseStateService.answer('E', 2)).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('C')).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
      });

      it('should answer the first unanswered question even if earlier question was answered with index', () => {
        expect(exerciseStateService.answer('D', 1)).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('C', 0)).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: null,
            wasWrong: false,
          }),
        ]);
        expect(exerciseStateService.answer('E')).toBeTrue();
        expect(exerciseStateService.currentAnswers()).toEqual([
          jasmine.objectContaining({
            answer: 'C',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'D',
            wasWrong: false,
          }),
          jasmine.objectContaining({
            answer: 'E',
            wasWrong: false,
          }),
        ]);
      });
    });
  });
  describe('questions answered by singing (answerMode "sing")', () => {
    function exerciseWith(
      answerMode: Exercise['answerMode'],
      handleFinishedAnswering = jasmine.createSpy('handleFinishedAnswering'),
    ): Exercise<string, ExerciseSettings> {
      return {
        ...mockExercise,
        answerMode,
        logic: (settings: any) => ({
          ...mockExercise.logic(settings),
          // the same id every time (e.g. "Dereceyi Söyle" with one degree in a fixed key)
          getQuestion: () => ({ ...mockQuestion, id: 'same' }),
          getQuestionById: (id: string) => ({ ...mockQuestion, id }),
          isQuestionValid: () => true,
          handleFinishedAnswering,
        }),
      };
    }

    it('counts every new question (questionSerial), also when its id repeats; a settings change keeps it', fakeAsync(() => {
      init(exerciseWith('sing'));
      const serial = exerciseStateService.questionSerial();
      expect(serial).toBeGreaterThan(0);
      exerciseStateService.nextQuestion();
      flush();
      expect(exerciseStateService.questionSerial()).toBe(serial + 1);
      expect(exerciseStateService.currentQuestion.id).toBe('same');

      const before = exerciseStateService.currentQuestion;
      exerciseStateService.updateSettings({
        globalSettings: exerciseStateService.globalSettings(),
        exerciseSettings: exerciseStateService.exerciseSettings(),
      });
      flush();
      expect(exerciseStateService.currentQuestion).not.toBe(before); // rebuilt
      expect(exerciseStateService.questionSerial()).toBe(serial + 1);
    }));

    it('skipping an unanswered sung question is never rated as known (adaptive mode)', fakeAsync(() => {
      const handleFinishedAnswering = jasmine.createSpy(
        'handleFinishedAnswering',
      );
      init(exerciseWith('sing', handleFinishedAnswering));
      handleFinishedAnswering.calls.reset();
      exerciseStateService.nextQuestion(); // "Sonraki" without singing
      flush();
      expect(handleFinishedAnswering).toHaveBeenCalledOnceWith(1);

      handleFinishedAnswering.calls.reset();
      exerciseStateService.answer('wrong');
      exerciseStateService.answer('also wrong');
      exerciseStateService.nextQuestion();
      flush();
      expect(handleFinishedAnswering).toHaveBeenCalledOnceWith(2);
    }));

    it('skipping a button question still counts as "do not show it again" (unchanged)', fakeAsync(() => {
      const handleFinishedAnswering = jasmine.createSpy(
        'handleFinishedAnswering',
      );
      init(exerciseWith(undefined, handleFinishedAnswering));
      handleFinishedAnswering.calls.reset();
      exerciseStateService.nextQuestion();
      flush();
      expect(handleFinishedAnswering).toHaveBeenCalledOnceWith(0);
    }));

    for (const answerMode of ['sing', undefined] as const) {
      it(`${answerMode === 'sing' ? 'always replays' : 'does not replay'} the cadence when "Kadans çal" is off (${answerMode ?? 'buttons'})`, fakeAsync(() => {
        init(exerciseWith(answerMode));
        exerciseStateService.updateSettings({
          globalSettings: {
            ...exerciseStateService.globalSettings(),
            playCadence: false,
          },
          exerciseSettings: exerciseStateService.exerciseSettings(),
        });
        const play = spyOn(
          TestBed.inject(PlayerService),
          'playMultipleParts',
        ).and.resolveTo();
        exerciseStateService.playCurrentCadenceAndQuestion();
        flush();
        const cadenceWasPlayed = jasmine.arrayContaining([
          cadenceToPlayExpectation[0],
        ]);
        if (answerMode === 'sing') {
          expect(play).toHaveBeenCalledOnceWith(cadenceWasPlayed);
        } else {
          expect(play).not.toHaveBeenCalledWith(cadenceWasPlayed);
        }
      }));
    }
  });
});
