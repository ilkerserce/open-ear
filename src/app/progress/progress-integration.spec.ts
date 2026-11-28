import { TestBed, fakeAsync, flush } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { ExerciseSettings } from '../exercise/exercise-logic/Exercise';
import { ExerciseTestingModule } from '../exercise/exercise-testing.module';
import { ExerciseStateService } from '../exercise/exercise.page/state/exercise-state.service';
import { mockExercise } from '../exercise/mock-exercise';
import { provideAnswerReportingServiceMock } from '../services/answer-reporting.service.mock';
import { StorageService } from '../storage/storage.service';
import { InMemoryStorage } from './in-memory-storage.testing';
import { PROGRESS_STORAGE_KEY } from './progress.model';
import {
  PROGRESS_LOCK,
  PROGRESS_NOW,
  ProgressService,
} from './progress.service';

describe('progress recording from the exercise flow', () => {
  let state: ExerciseStateService<string, ExerciseSettings>;
  let progress: ProgressService;
  let storage: InMemoryStorage;
  let nowMs: number;

  function init(exercise = mockExercise) {
    storage = new InMemoryStorage();
    nowMs = new Date(2024, 5, 10, 12, 0, 0).getTime();
    TestBed.configureTestingModule({
      imports: [
        RouterTestingModule,
        ExerciseTestingModule.withMockExercise(exercise),
      ],
      providers: [
        ExerciseStateService,
        provideAnswerReportingServiceMock(),
        // override the testing module's no-op progress service with the real one
        ProgressService,
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
        // Web Locks are real async and not tracked by fakeAsync
        { provide: PROGRESS_LOCK, useValue: (fn: () => Promise<any>) => fn() },
      ],
    }).compileComponents();
    state = TestBed.inject(ExerciseStateService);
    progress = TestBed.inject(ProgressService);
    state.init();
    flush();
  }

  function stats() {
    let result: any;
    progress.getExerciseStats(mockExercise.id).then((s) => (result = s));
    flush();
    return result;
  }

  function setAutoAnswer(enabled: boolean, flushTimers = true) {
    state.updateSettings({
      globalSettings: {
        ...state.globalSettings(),
        answerQuestionAutomatically: enabled,
      },
      exerciseSettings: state.exerciseSettings(),
    });
    if (flushTimers) {
      flush();
    }
  }

  it('records answers given on the first try', fakeAsync(() => {
    init();
    expect(state.answer('Answer 1')).toBeTrue();
    expect(state.answer('Answer 2')).toBeTrue();

    const result = stats();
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

    const result = stats();
    expect(result.questions).toBe(2);
    expect(result.correctFirstTry).toBe(1);
    expect(result.wrongAttempts).toBe(2);
  }));

  it('does not count answers given automatically by the app', fakeAsync(() => {
    init();
    setAutoAnswer(true);
    nowMs += 100;
    state.playCurrentQuestion();
    flush();

    // the in-session counters (existing behaviour) still count them
    expect(state.totalQuestions()).toBe(2);
    expect(stats().questions).toBe(0);
  }));

  it('records nothing at all (not even wrong attempts) in automatic answer mode', fakeAsync(() => {
    init();
    // don't run the timers: the app would answer the new question by itself
    setAutoAnswer(true, false);
    expect(state.answer('Wrong')).toBeFalse();
    expect(state.answer('Answer 1')).toBeTrue();

    const result = stats();
    expect(result.questions).toBe(0);
    expect(result.wrongAttempts).toBe(0);
  }));

  it('persists what was answered so a reload still sees it', fakeAsync(() => {
    init();
    state.answer('Answer 1');
    progress.flush();
    flush();
    expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeTrue();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: StorageService, useValue: storage },
        { provide: PROGRESS_NOW, useValue: () => new Date(nowMs) },
        { provide: PROGRESS_LOCK, useValue: (fn: () => Promise<any>) => fn() },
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

  it('writes pending records when the exercise page is left', fakeAsync(() => {
    init();
    state.answer('Answer 1');
    expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeFalse();
    state.ngOnDestroy();
    flush();
    expect(storage.map.has(PROGRESS_STORAGE_KEY)).toBeTrue();
  }));

  it('counts time between asking and answering (capped)', fakeAsync(() => {
    init();
    nowMs += 25_000;
    state.answer('Answer 1');
    nowMs += 5 * 60_000;
    state.answer('Answer 2');

    expect(stats().practiceMs).toBe(25_000 + 60_000);
  }));

  it('does not count time spent in the settings before the next question', fakeAsync(() => {
    init();
    state.answer('Answer 1');
    nowMs += 50_000; // sitting in the settings modal
    // saving settings starts a new question (mock exercise has no isQuestionValid)
    setAutoAnswer(false);
    nowMs += 5_000;
    state.answer('Answer 1');

    expect(stats().practiceMs).toBe(5_000);
  }));

  it('does not count time spent in the settings when the question stays valid', fakeAsync(() => {
    init({
      ...mockExercise,
      logic: (settings: any) => ({
        ...mockExercise.logic(settings),
        isQuestionValid: () => true,
      }),
    });
    state.answer('Answer 1');
    nowMs += 50_000; // sitting in the settings modal
    setAutoAnswer(false); // question is still valid: no new question is asked
    nowMs += 5_000;
    state.answer('Answer 2');

    expect(stats().questions).toBe(2);
    expect(stats().practiceMs).toBe(0);
  }));

  it('does not count time before entering the exercise', fakeAsync(() => {
    init();
    nowMs += 5_000;
    state.answer('Answer 1');
    expect(stats().practiceMs).toBe(5_000);
  }));
});
