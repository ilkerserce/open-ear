import { ApplicationInitStatus, computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { IonicModule } from '@ionic/angular';
import { Subject } from 'rxjs';
import { ProgressService } from '../../../../progress/progress.service';
import { provideAnswerReportingServiceMock } from '../../../../services/answer-reporting.service.mock';
import { ExerciseSettingsDataMockService } from '../../../../services/exercise-settings-data.mock.service';
import { ExerciseSettingsDataService } from '../../../../services/exercise-settings-data.service';
import {
  frequencyToNoteInfo,
  midiToFrequency,
} from '../../../../services/pitch/note-naming';
import {
  MicErrorKind,
  MicStatus,
  PitchDetectionService,
  PitchReading,
} from '../../../../services/pitch/pitch-detection.service';
import { PlayerMockService } from '../../../../services/player.mock.service';
import { PlayerService } from '../../../../services/player.service';
import { ModalFrameComponent } from '../../../../shared/modal/modal-frame/modal-frame.component';
import { Exercise, NotesQuestion } from '../../../exercise-logic';
import { ExerciseTestingModule } from '../../../exercise-testing.module';
import { singBackExercise } from '../../../exercises/SingExercise/singBackExercise';
import { singDegreeExercise } from '../../../exercises/SingExercise/singDegreeExercise';
import { ExercisePage } from '../../exercise.page';
import { ExerciseStateService } from '../../state/exercise-state.service';
import { describeSingResult } from './sing-panel.component';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class FakePitchDetectionService {
  readonly status = signal<MicStatus>('idle');
  readonly error = signal<MicErrorKind | null>(null);
  readonly reading = signal<PitchReading | null>(null);
  readonly isListening = computed(() => this.status() === 'listening');
  readonly rawReading$ = new Subject<PitchReading | null>();
  readonly start = jasmine.createSpy('start').and.callFake(async () => {
    this.status.set('listening');
    return true;
  });
  readonly stop = jasmine
    .createSpy('stop')
    .and.callFake(() => this.status.set('idle'));
  readonly clearError = jasmine.createSpy('clearError');
  isSupported() {
    return true;
  }
}

function readingOf(midi: number, timestamp: number, rms = 0.05): PitchReading {
  return {
    ...frequencyToNoteInfo(midiToFrequency(midi)),
    confidence: 0.95,
    rms,
    timestamp,
    held: false,
  };
}

describe('Söyle on the exercise page (SingPanelComponent)', () => {
  let fixture: ComponentFixture<ExercisePage>;
  let pitch: FakePitchDetectionService;
  let player: PlayerMockService;
  let progress: ProgressService;
  let state: ExerciseStateService<string>;
  let time: number;

  const el = () => fixture.nativeElement as HTMLElement;
  const query = (test: string) =>
    el().querySelector<HTMLElement>(`[data-test="${test}"]`);
  const text = (test: string) =>
    query(test)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

  async function setUp(
    exercise: Exercise<any, any>,
    exerciseSettings: object = {},
  ) {
    pitch = new FakePitchDetectionService();
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [
        ExerciseTestingModule.withMockExercise(exercise),
        ModalFrameComponent,
        NoopAnimationsModule,
        RouterTestingModule,
        IonicModule.forRoot(),
      ],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { params: { id: exercise.id } } },
        },
        provideAnswerReportingServiceMock(),
        { provide: PitchDetectionService, useValue: pitch },
      ],
    }).compileComponents();
    // IonicModule.forRoot() sets up its config in an app initializer
    await TestBed.inject(ApplicationInitStatus).donePromise;
    (
      TestBed.inject(
        ExerciseSettingsDataService,
      ) as unknown as ExerciseSettingsDataMockService
    ).exerciseIdToSettings[exercise.id] = {
      exerciseSettings: {
        ...exercise.settingsConfig.defaults,
        ...exerciseSettings,
      },
      wasExplanationDisplayed: true,
    };
    player = TestBed.inject(PlayerService) as unknown as PlayerMockService;
    progress = TestBed.inject(ProgressService);
    spyOn(progress, 'recordActivity').and.callThrough();
    spyOn(progress, 'recordWrongAttempt').and.callThrough();
    spyOn(progress, 'recordQuestionAnswered').and.callThrough();

    fixture = TestBed.createComponent(ExercisePage);
    state = fixture.debugElement.injector.get(ExerciseStateService);
    fixture.detectChanges();
    await settle();
    time = performance.now() + 10_000;
  }

  async function settle() {
    for (let i = 0; i < 5; i++) {
      await wait(10);
      fixture.detectChanges();
    }
  }

  function target() {
    return (state.currentQuestion as NotesQuestion).sing!;
  }

  /** Emits frames (every 40 ms of capture time) like PitchDetectionService.rawReading$. */
  function emit(ms: number, midi: number | null, frameMs = 40) {
    for (let t = 0; t < ms; t += frameMs) {
      time += frameMs;
      // "nothing clear": a very quiet frame (keeps the capture timestamps deterministic)
      const reading =
        midi === null ? readingOf(60, time, 0.0005) : readingOf(midi, time);
      pitch.reading.set(midi === null ? null : reading);
      pitch.rawReading$.next(reading);
    }
    fixture.detectChanges();
  }

  async function openMic() {
    query('sing-mic')!.click();
    await settle();
    expect(pitch.start).toHaveBeenCalled();
  }

  afterEach(() => {
    fixture?.destroy();
  });

  it('is listed as a Turkish-named exercise answered by singing', () => {
    expect(singBackExercise.name).toBe('Duyduğunu Söyle');
    expect(singDegreeExercise.name).toBe('Dereceyi Söyle');
    expect(singBackExercise.answerMode).toBe('sing');
    expect(singDegreeExercise.answerMode).toBe('sing');
  });

  it('shows the microphone button, the headphones tip and no answer buttons; the mic only opens on a tap', async () => {
    await setUp(singBackExercise);
    expect(query('sing-panel')).not.toBeNull();
    expect(el().querySelector('app-answers-layout')).toBeNull();
    expect(text('sing-headphones')).toBe('Kulaklık takman önerilir.');
    expect(text('sing-mic')).toContain('Mikrofonu aç');
    expect(pitch.start).not.toHaveBeenCalled();
    await openMic();
    expect(query('sing-mic')).toBeNull();
  });

  it('right note on the first try: "Doğru!", recorded in İlerleme as first-try correct', async () => {
    await setUp(singBackExercise);
    await openMic();
    emit(400, null);
    expect(text('sing-prompt')).toBe('Şimdi söyle!');
    const pc = target().pitchClass;
    emit(700, 48 + pc + 12); // an octave higher than C3–B3
    expect(text('sing-result-title')).toBe('Doğru!');
    expect(progress.recordQuestionAnswered).toHaveBeenCalledOnceWith(
      'singBack',
      true,
    );
    expect(progress.recordWrongAttempt).not.toHaveBeenCalled();
    expect(state.isQuestionCompleted).toBeTrue();

    const activityCalls = (
      progress.recordActivity as jasmine.Spy
    ).calls.count();
    (
      el().querySelectorAll(
        '.exercise__actions-container ion-button',
      )[1] as HTMLElement
    ).click();
    await settle();
    expect(progress.recordActivity).toHaveBeenCalledWith('singBack');
    expect((progress.recordActivity as jasmine.Spy).calls.count()).toBe(
      activityCalls + 1,
    );
    expect(query('sing-result')).toBeNull(); // a new question
  });

  it('wrong note, then right: "Farklı bir nota söyledin", a wrong attempt, then not first-try correct', async () => {
    await setUp(singBackExercise);
    await openMic();
    emit(400, null);
    const pc = target().pitchClass;
    emit(2200, 48 + ((pc + 2) % 12));
    expect(text('sing-result-title')).toBe(
      `Farklı bir nota söyledin: ${target().labelByPitchClass[(pc + 2) % 12]}`,
    );
    expect(progress.recordWrongAttempt).toHaveBeenCalledOnceWith('singBack');
    expect(progress.recordQuestionAnswered).not.toHaveBeenCalled();

    query('sing-retry')!.click();
    fixture.detectChanges();
    emit(400, null);
    emit(700, 48 + pc);
    expect(text('sing-result-title')).toBe('Doğru!');
    expect(progress.recordQuestionAnswered).toHaveBeenCalledOnceWith(
      'singBack',
      false,
    );
  });

  it('right note but too far off on "Orta": "Biraz tiz" with the cents, a wrong attempt', async () => {
    await setUp(singBackExercise, { singTolerance: 'medium' });
    await openMic();
    emit(400, null);
    emit(2200, 48 + target().pitchClass + 0.4);
    expect(text('sing-result-title')).toBe('Biraz tiz');
    expect(text('sing-result-detail')).toContain('+40 sent');
    expect(progress.recordWrongAttempt).toHaveBeenCalledOnceWith('singBack');
    expect(state.isQuestionCompleted).toBeFalse();
  });

  it("never judges while the app's own sound may be audible", async () => {
    await setUp(singBackExercise);
    await openMic();
    player.audibleUntil = Infinity; // playing
    emit(2000, 48 + target().pitchClass);
    expect(text('sing-prompt')).toBe('Dinle…');
    expect(query('sing-live-note')?.textContent?.trim()).toBe('–'); // the piano's note is not shown
    player.audibleUntil = time + 1000; // finished, releasing
    emit(1400, 48 + target().pitchClass); // the tail, then still ringing
    expect(query('sing-result')).toBeNull();
    expect(progress.recordQuestionAnswered).not.toHaveBeenCalled();
    expect(progress.recordWrongAttempt).not.toHaveBeenCalled();
    emit(400, null);
    expect(text('sing-prompt')).toBe('Şimdi söyle!');
  });

  it('nothing sung: "Ses duyulmadı", not counted as an attempt', async () => {
    await setUp(singBackExercise);
    await openMic();
    emit(9000, null);
    expect(text('sing-result-title')).toBe('Ses duyulmadı');
    expect(progress.recordWrongAttempt).not.toHaveBeenCalled();
    expect(progress.recordQuestionAnswered).not.toHaveBeenCalled();
    expect(query('sing-retry')).not.toBeNull();
  });

  it('after a wrong result, replaying the note listens again by itself', async () => {
    await setUp(singBackExercise);
    await openMic();
    emit(400, null);
    emit(2200, 48 + ((target().pitchClass + 5) % 12));
    expect(query('sing-result')).not.toBeNull();
    player.audibleUntil = Infinity; // "Tekrar dinle"
    emit(80, null);
    expect(query('sing-result')).toBeNull();
    expect(text('sing-prompt')).toBe('Dinle…');
    player.audibleUntil = time + 1000; // the replay finished
    emit(1800, null);
    expect(text('sing-prompt')).toBe('Şimdi söyle!');
    emit(700, 48 + target().pitchClass);
    expect(text('sing-result-title')).toBe('Doğru!');
    expect(progress.recordQuestionAnswered).toHaveBeenCalledOnceWith(
      'singBack',
      false,
    );
  });

  it('after the settings changed, a kept question keeps its result and the new tolerance applies to the next attempt', async () => {
    await setUp(singBackExercise, { singTolerance: 'easy' });
    await openMic();
    emit(400, null);
    emit(2200, 48 + ((target().pitchClass + 3) % 12));
    expect(query('sing-result')).not.toBeNull();
    state.updateSettings({
      globalSettings: state.globalSettings(),
      exerciseSettings: { ...state.exerciseSettings(), singTolerance: 'hard' },
    });
    fixture.componentInstance['_singPanel']()!.syncWithQuestion();
    fixture.detectChanges();
    expect(query('sing-result')).not.toBeNull();
    query('sing-retry')!.click();
    fixture.detectChanges();
    emit(400, null);
    emit(2200, 48 + target().pitchClass + 0.3); // fine on "Kolay", too far off on "Zor"
    expect(text('sing-result-title')).toBe('Biraz tiz');
  });

  it('releases the microphone when leaving the page, opening the settings or being destroyed', async () => {
    await setUp(singBackExercise);
    await openMic();
    fixture.componentInstance.ionViewWillLeave();
    expect(pitch.stop).toHaveBeenCalledTimes(1);
    expect(pitch.status()).toBe('idle');
    fixture.destroy();
    expect(pitch.stop).toHaveBeenCalledTimes(2);
  });

  it('shows the microphone problem with the same help as Akort', async () => {
    await setUp(singBackExercise);
    pitch.error.set('denied');
    pitch.status.set('error');
    fixture.detectChanges();
    expect(text('mic-error')).toContain('Mikrofon izni verilmedi');
    expect(text('mic-error')).toContain(
      'Ses kaydedilmez ve hiçbir yere gönderilmez.',
    );
    expect(query('sing-mic')).not.toBeNull();
  });

  it('"Dereceyi Söyle" shows the degree to sing and judges it in the key', async () => {
    await setUp(singDegreeExercise, { key: 'C', includedAnswers: ['Mi'] });
    expect(text('sing-target-caption')).toBe('Bu dereceyi söyle');
    expect(text('sing-target-label')).toBe('3');
    await openMic();
    emit(400, null);
    emit(700, 52); // E = Mi in C
    expect(text('sing-result-title')).toBe('Doğru!');
    expect(progress.recordQuestionAnswered).toHaveBeenCalledOnceWith(
      'singDegree',
      true,
    );
  });

  it('"Dereceyi Söyle" names a wrong degree in the chosen notation', async () => {
    await setUp(singDegreeExercise, {
      key: 'C',
      includedAnswers: ['Mi'],
      displayMode: 'solfege',
    });
    expect(text('sing-target-label')).toBe('Mi');
    await openMic();
    emit(400, null);
    emit(2200, 55); // G = Sol in C
    expect(text('sing-result-title')).toBe('Farklı bir derece söyledin: Sol');
    expect(query('sing-reference')).not.toBeNull(); // "Doğru notayı dinle"
  });
  function clickNext() {
    (
      el().querySelectorAll(
        '.exercise__actions-container ion-button',
      )[1] as HTMLElement
    ).click();
  }

  it('a new question with the same id (one degree in a fixed key) is judged again, not stuck on the old result', async () => {
    await setUp(singDegreeExercise, { key: 'C', includedAnswers: ['Mi'] });
    await openMic();
    emit(400, null);
    emit(700, 52);
    expect(text('sing-result-title')).toBe('Doğru!');
    const id = state.currentQuestion.id;
    clickNext();
    await settle();
    expect(state.currentQuestion.id).toBe(id); // the same id again
    expect(query('sing-result')).toBeNull();
    player.audibleUntil = time; // the cadence was played
    emit(400 + 400, null);
    expect(text('sing-prompt')).toBe('Şimdi söyle!');
    emit(700, 64);
    expect(text('sing-result-title')).toBe('Doğru!');
    expect(progress.recordQuestionAnswered).toHaveBeenCalledTimes(2);
    expect(
      (progress.recordQuestionAnswered as jasmine.Spy).calls.allArgs(),
    ).toEqual([
      ['singDegree', true],
      ['singDegree', true],
    ]);
  });

  it('"Doğru notayı dinle" is offered only after a wrong attempt, never after silence', async () => {
    await setUp(singDegreeExercise, { key: 'C', includedAnswers: ['Mi'] });
    await openMic();
    emit(9000, null);
    expect(text('sing-result-title')).toBe('Ses duyulmadı');
    expect(query('sing-retry')).not.toBeNull();
    expect(query('sing-reference')).toBeNull();
    query('sing-retry')!.click();
    fixture.detectChanges();
    emit(400, null);
    emit(300, 52); // too short
    emit(800, null);
    expect(text('sing-result-title')).toBe('Ses çok kısa duyuldu');
    expect(query('sing-reference')).toBeNull();
    expect(progress.recordWrongAttempt).not.toHaveBeenCalled();
  });

  it('before any attempt the live bar only shows the nearest note (it must not give the answer away)', async () => {
    await setUp(singDegreeExercise, {
      key: 'C',
      includedAnswers: ['Mi'],
      singTolerance: 'medium',
    });
    await openMic();
    emit(400, null);
    const word = () =>
      el().querySelector('app-pitch-meter .meter-words .active')?.textContent ??
      null;
    emit(160, 53); // F, exactly: one semitone from the target E
    expect(word()).toBe('Tam'); // in tune with F, says nothing about E
    expect(text('sing-live-note')).toBe('Fa'); // the note name, not the degree ("4")
    expect(query('sing-result')).toBeNull();
    emit(160, 52.4); // E + 40 cents: nearest note E, +40 → "Tiz" like any tuner
    expect(word()).toBe('Tiz');
    expect(text('sing-live-note')).toBe('Mi');
  });

  it('after a wrong attempt the live bar shows the distance to the TARGET with the chosen tolerance as "Tam"', async () => {
    await setUp(singBackExercise, { singTolerance: 'medium' });
    await openMic();
    emit(400, null);
    const pc = target().pitchClass;
    emit(2200, 48 + ((pc + 3) % 12));
    expect(text('sing-result-title')).toContain('Farklı bir nota');
    query('sing-retry')!.click();
    fixture.detectChanges();
    emit(400, null);
    const word = () =>
      el().querySelector('app-pitch-meter .meter-words .active')?.textContent ??
      null;
    emit(160, 48 + pc + 1); // a semitone sharp of the target: "Tiz", not in tune
    expect(word()).toBe('Tiz');
    emit(160, 48 + pc + 0.4); // 40 cents sharp: outside ±30
    expect(word()).toBe('Tiz');
    emit(160, 48 + pc + 0.2);
    expect(word()).toBe('Tam');
    emit(160, 48 + pc - 0.45);
    expect(word()).toBe('Pes');
  });

  it('under a constant sound in the room it only explains: no bypass, nothing judged or recorded', async () => {
    await setUp(singBackExercise);
    await openMic();
    const answer = spyOn(state, 'answer').and.callThrough();
    emit(20_000, 48 + target().pitchClass); // a hum right at the target note that never stops
    expect(text('sing-prompt')).toContain('Ortamda sürekli bir ses var (TV, müzik…)');
    expect(text('sing-prompt')).toContain('kulaklık tak');
    expect(el().querySelector('ion-button[data-test="sing-listen-anyway"]')).toBeNull();
    expect(el().textContent).not.toContain('Yine de dinle');
    expect(query('sing-result')).toBeNull();
    expect(answer).not.toHaveBeenCalled();
    emit(400, null); // the sound stops
    expect(text('sing-prompt')).toBe('Şimdi söyle!');
    emit(800, 48 + target().pitchClass);
    expect(text('sing-result-title')).toBe('Doğru!');
  });

  it('when getting the next question fails, nothing is judged against the old one', async () => {
    await setUp(singDegreeExercise, { key: 'C', includedAnswers: ['Mi'] });
    await openMic();
    emit(400, null);
    emit(700, 52);
    expect(text('sing-result-title')).toBe('Doğru!');
    spyOn(state.exerciseLogic(), 'getQuestion').and.throwError(
      'En az bir derece seçmelisin.',
    );
    spyOn(console, 'error');
    const answer = spyOn(state, 'answer').and.callThrough();
    clickNext();
    await settle();
    expect(state.currentAnswers()).toEqual([]);
    expect(query('sing-result')).toBeNull();
    expect(text('sing-prompt')).not.toContain('Bu soru tamam');
    expect(() => {
      emit(800, null);
      emit(1500, 52);
      emit(1500, 55);
    }).not.toThrow();
    expect(answer).not.toHaveBeenCalled();
    expect(query('sing-result')).toBeNull();
  });

  it('on a device that analyses too rarely it says so and judges nothing', async () => {
    await setUp(singBackExercise);
    await openMic();
    emit(1000, null, 170);
    expect(text('sing-prompt')).toContain(
      'Cihaz sesi yeterince sık analiz edemiyor',
    );
    emit(3000, 48 + target().pitchClass, 170);
    emit(2000, null, 170);
    expect(query('sing-result')).toBeNull();
    expect(progress.recordQuestionAnswered).not.toHaveBeenCalled();
  });

  it('announces results to screen readers, not every prompt change', async () => {
    await setUp(singBackExercise);
    await openMic();
    expect(query('sing-prompt')!.getAttribute('aria-live')).toBeNull();
    emit(9000, null);
    expect(query('sing-result')!.getAttribute('aria-live')).toBe('polite');
  });
});

describe('describeSingResult', () => {
  const target = {
    labelByPitchClass: [
      'Do',
      'Do♯',
      'Re',
      'Re♯',
      'Mi',
      'Fa',
      'Fa♯',
      'Sol',
      'Sol♯',
      'La',
      'La♯',
      'Si',
    ],
    toleranceCents: 30,
  };
  const measurement = (cents: number, pc = 4) => ({
    midi: 52 + cents / 100,
    sungMidi: 48 + pc,
    sungPitchClass: pc,
    centsFromTarget: cents,
    centsFromSungNote: cents,
  });

  it('says how far off and in which direction', () => {
    expect(
      describeSingResult({ kind: 'correct', ...measurement(-12) }, target),
    ).toEqual(
      jasmine.objectContaining({
        ok: true,
        title: 'Doğru!',
        detail: 'Söylediğin: Mi (−12 sent, biraz pes).',
      }),
    );
    const flat = describeSingResult(
      { kind: 'off-pitch', ...measurement(-38) },
      target,
    );
    expect(flat.title).toBe('Biraz pes');
    expect(flat.detail).toContain('−38 sent pes');
    expect(flat.detail).toContain('incelt');
    const sharp = describeSingResult(
      { kind: 'off-pitch', ...measurement(41) },
      target,
    );
    expect(sharp.title).toBe('Biraz tiz');
    expect(sharp.detail).toContain('kalınlaştır');
    expect(
      describeSingResult({ kind: 'wrong-note', ...measurement(100, 5) }, target)
        .title,
    ).toBe('Farklı bir nota söyledin: Fa');
    expect(describeSingResult({ kind: 'silence' }, target).title).toBe(
      'Ses duyulmadı',
    );
  });
});
