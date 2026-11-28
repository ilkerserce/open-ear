import { TestBed, fakeAsync, flush } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { provideAnswerReportingServiceMock } from '../services/answer-reporting.service.mock';
import { ExerciseSettings } from '../exercise/exercise-logic/Exercise';
import { ExerciseTestingModule } from '../exercise/exercise-testing.module';
import { ExerciseStateService } from '../exercise/exercise.page/state/exercise-state.service';
import { mockExercise } from '../exercise/mock-exercise';
import { StorageService } from '../storage/storage.service';
import { PROGRESS_NOW, ProgressService } from './progress.service';
import { InMemoryStorage } from './in-memory-storage.testing';

describe('progress recording from the exercise flow', () => {
  let state: ExerciseStateService<string, ExerciseSettings>;
  let progress: ProgressService;
  let storage: InMemoryStorage;
  let nowMs: number;

  function init() {
    storage = new InMemoryStorage();
    nowMs = new Date(2024, 5, 10, 12, 0, 0).getTime();
    TestBed.configureTestingModule({
      imports: [
        RouterTestingModule,
        ExerciseTestingModule.withMockExercise(mockExercise),
      ],
      providers: [
        ExerciseStateService,
        provideAnswerReportingServiceMock(),
        // override the testing module's no-op storage with a working one
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
      ],
    }).compileComponents();
    state = TestBed.inject(ExerciseStateService);
    progress = TestBed.inject(ProgressService);
    state.init();
    flush();
  }

  async function stats() {
    return progress.getExerciseStats(mockExercise.id);
  }

  it('records answers given on the first try', fakeAsync(() => {
    init();
    expect(state.answer('Answer 1')).toBeTrue();
    expect(state.answer('Answer 2')).toBeTrue();
    flush();

    let result: any;
    stats().then((s) => (result = s));
    flush();
    expect(result.questions).toBe(2);
    expect(result.correctFirstTry).toBe(2);
    expect(result.wrongAttempts).toBe(0);
  }));

  it('records wrong attempts and does not count them as first-try correct', fakeAsync(() => {
    init();
    expect(state.answer('Wrong')).toBeFalse();
    expect(state.answer('Wrong again')).toBeFalse();
    expect(state.answer('Answer 1')).toBeTrue(); // right, but after mistakes
    expect(state.answer('Answer 2')).toBeTrue(); // first try
    flush();

    let result: any;
    stats().then((s) => (result = s));
    flush();
    expect(result.questions).toBe(2);
    expect(result.correctFirstTry).toBe(1);
    expect(result.wrongAttempts).toBe(2);
  }));

  it('does not count answers given automatically by the app', fakeAsync(() => {
    init();
    state.updateSettings({
      globalSettings: {
        ...state.globalSettings(),
        answerQuestionAutomatically: true,
      },
      exerciseSettings: state.exerciseSettings(),
    });
    flush();
    nowMs += 100;
    state.playCurrentQuestion();
    flush();

    let result: any;
    stats().then((s) => (result = s));
    flush();
    // the in-session counters (existing behaviour) still count them
    expect(state.totalQuestions()).toBe(2);
    expect(result.questions).toBe(0);
  }));

  it('persists what was answered so a reload still sees it', fakeAsync(() => {
    init();
    state.answer('Answer 1');
    flush();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
      ],
    });
    const reloaded = TestBed.inject(ProgressService);
    let questions = -1;
    reloaded
      .getExerciseStats(mockExercise.id)
      .then((s) => (questions = s.questions));
    flush();
    expect(questions).toBe(1);
  }));

  it('counts time between asking and answering (capped)', fakeAsync(() => {
    init();
    nowMs += 25_000;
    state.answer('Answer 1');
    nowMs += 5 * 60_000;
    state.answer('Answer 2');
    flush();

    let result: any;
    stats().then((s) => (result = s));
    flush();
    expect(result.practiceMs).toBe(25_000 + 60_000);
  }));
});
