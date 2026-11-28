import {
  Injectable,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import * as _ from 'lodash';
import { defaults } from 'lodash';
import { filter, map } from 'rxjs/operators';
import { ProgressService } from '../../../progress/progress.service';
import { AnswerReportingService } from '../../../services/answer-reporting.service';
import { DronePlayerService } from '../../../services/drone-player.service';
import { ExerciseSettingsDataService } from '../../../services/exercise-settings-data.service';
import {
  PartToPlay,
  PlayableInstrumentName,
  PlayerService,
} from '../../../services/player.service';
import { YouTubePlayerService } from '../../../services/you-tube-player.service';
import { listenToChanges } from '../../../shared/ts-utility/rxjs/listen-to-changes';
import Exercise, {
  AnswerConfig,
  ExerciseLogic,
  ExerciseSettings,
  Question,
} from '../../exercise-logic';
import { ExerciseService } from '../../exercise.service';
import {
  ExerciseSettingsData,
  GlobalExerciseSettings,
  isValueTruthy,
  timeoutAsPromise,
  toGetter,
  toSteadyPart,
} from '../../utility';
import { fsrsExercise } from './fsrs-exercise';
import AnswerList = Exercise.AnswerList;
import Answer = Exercise.Answer;
import getAnswerListIterator = Exercise.getAnswerListIterator;

/**
 * How long the highlight goes off between two highlights of the same answer.
 * The button border fades out over 300ms, so a shorter gap is not visible.
 * Still shorter than the shortest beat (300ms at 200 BPM).
 * */
const HIGHLIGHT_GAP_MS = 150;

const DEFAULT_EXERCISE_SETTINGS: GlobalExerciseSettings = {
  playCadence: true,
  adaptive: false,
  revealAnswerAfterFirstMistake: false,
  bpm: 120,
  moveToNextQuestionAutomatically: false,
  answerQuestionAutomatically: false,
  instrument: 'piano',
};

export interface CurrentAnswer {
  answer: Answer | null;
  wasWrong: boolean;
  playAfter?: number;
}

@Injectable()
export class ExerciseStateService<
  GAnswer extends string,
  GSettings extends ExerciseSettings = ExerciseSettings,
> implements OnDestroy
{
  private readonly _activatedRoute = inject(ActivatedRoute);
  private readonly _exerciseService = inject(ExerciseService);
  private readonly _notesPlayer = inject(PlayerService);
  private readonly _youtubePlayer = inject(YouTubePlayerService);
  private readonly _dronePlayer = inject(DronePlayerService);
  private readonly _exerciseSettingsData = inject(ExerciseSettingsDataService);
  private readonly _answerReporting = inject(AnswerReportingService);
  private readonly _progress = inject(ProgressService);

  readonly exercise = this._exerciseService.getExercise<GAnswer, GSettings>(
    this._activatedRoute.snapshot.params['id']!,
  );

  private readonly _globalSettings = signal<GlobalExerciseSettings>({
    ...DEFAULT_EXERCISE_SETTINGS,
    ...this.exercise.defaultGlobalSettings,
  });
  private readonly _exerciseSettings = signal<GSettings>(
    this.exercise.settingsConfig.defaults,
  );
  readonly exerciseSettings = this._exerciseSettings.asReadonly();

  private _currentQuestion: Question<GAnswer> = {
    segments: [],
  };
  private _wasKeyChanged: boolean = true;
  private _currentSegmentToAnswer: number = 0;
  private _destroyed: boolean = false;
  private _message = signal<string | null>(null);
  private _error = signal<unknown>(null);
  private _cadenceWasPlayed: boolean = false;
  /**
   * Sung questions with a cadence (Dereceyi Söyle) play nothing else: the cadence is the question,
   * so "Tekrar dinle" must always play it.
   */
  private readonly _alwaysPlayCadence = this.exercise.answerMode === 'sing';
  readonly message = this._message.asReadonly();
  readonly error = this._error.asReadonly();
  readonly name: string = this.exercise.name;
  readonly answerList = computed(() =>
    toGetter(this.exerciseLogic().answerList)(),
  );
  readonly answerToLabelStringMap = this._getAnswerToLabelStringMap();

  constructor() {
    listenToChanges(this, '_currentQuestion')
      .pipe(
        filter(isValueTruthy),
        map((question: this['currentQuestion']) => question?.drone ?? null),
        takeUntilDestroyed(),
      )
      .subscribe((drone) => {
        if (drone) {
          this._dronePlayer.startDrone(drone);
        } else {
          this._dronePlayer.stopDrone();
        }
      });

    const bpm = computed(() => this._globalSettings().bpm);
    effect(() => {
      this._notesPlayer.setBpm(bpm());
    });
  }

  get playerReady(): boolean {
    return this._notesPlayer.isReady;
  }

  get lastPlayed() {
    return this._notesPlayer.lastPlayed;
  }

  readonly globalSettings = this._globalSettings.asReadonly();

  private readonly _isAnsweringEnabled = signal(true);

  readonly isAnswerEnabled = this._isAnsweringEnabled.asReadonly();

  private readonly _totalCorrectAnswers = signal(0);

  readonly totalCorrectAnswers = this._totalCorrectAnswers.asReadonly();

  private readonly _totalQuestions = signal(0);

  readonly totalQuestions = this._totalQuestions.asReadonly();

  private _currentAnswers = signal<CurrentAnswer[]>([]);
  private _questionSerial = signal(0);
  private _mistakesCounter = signal(0);

  readonly currentAnswers = this._currentAnswers.asReadonly();
  /**
   * Increases with every new question from {@link nextQuestion}. Unlike the question object (which
   * a settings change may rebuild) or its id (which may repeat), it tells a new question apart.
   */
  readonly questionSerial = this._questionSerial.asReadonly();

  get currentQuestion() {
    return this._currentQuestion;
  }

  private _currentlyPlayingSegments = new Set<number>();

  get currentlyPlayingSegments(): Set<number> {
    return this._currentlyPlayingSegments;
  }

  private _highlightedAnswer = signal<string | null>(null);

  readonly highlightedAnswer = this._highlightedAnswer.asReadonly();

  get hasCadence(): boolean {
    return !!this._currentQuestion.cadence;
  }

  readonly settingsControls = this.exercise.settingsConfig.controls;

  get info(): string | null {
    if (!this._currentQuestion.info) {
      return null;
    }
    if (typeof this._currentQuestion.info === 'string') {
      return this._currentQuestion.info;
    }
    return this.isQuestionCompleted
      ? this._currentQuestion.info.afterCorrectAnswer
      : this._currentQuestion.info.beforeCorrectAnswer;
  }

  get isQuestionCompleted(): boolean {
    return _.every(this._currentAnswers(), (answer) => answer.answer);
  }

  private get _areAllSegmentsAnswered(): boolean {
    return !this._currentAnswers().filter((answer) => answer.answer === null)
      .length;
  }

  readonly exerciseLogic = (() => {
    const originalExerciseLogic = computed(() =>
      this.exercise.logic(this._exerciseSettings()),
    );
    /**
     * todo: perhaps FSRS (at least out of the box) is not great for this:
     * - No point repeating questions that were correct the first time
     * - At some point, a correction for a mistake was "internalized" so no point giving it the next day
     * Some alternative ideas:
     * - Don't space repeat a question that was correct the first time
     * - Simpler SM-2 inspired algorithm for mistakes with EF, but potentially based on time instead of days? Consider short starting interval
     * - At some point (large interval) mature questions and don't repeat them. We are not aiming for "long term memory", but skill mastery
     * Also: we need to track user data so we can improve the parameters
     */
    const adaptiveExerciseLogic = computed(() => ({
      ...originalExerciseLogic(),
      ...fsrsExercise(this.exercise.id, originalExerciseLogic()),
    }));
    return computed(
      (): ExerciseLogic<GAnswer> & {
        resetLearningProgress: () => void;
      } => {
        return Object.assign(
          {},
          this._globalSettings().adaptive
            ? adaptiveExerciseLogic()
            : originalExerciseLogic(),
          {
            resetLearningProgress: () => {
              adaptiveExerciseLogic().reset?.();
            },
          },
        );
      },
    );
  })();

  answer(answer: GAnswer, answerIndex: number = this._currentSegmentToAnswer) {
    const currentSegment = this._currentQuestion.segments[answerIndex];
    this._currentAnswers.update((currentAnswers) =>
      _.cloneDeep(currentAnswers),
    ); // creating new reference to trigger change detection
    if (this._currentAnswers()[answerIndex].answer) {
      return this._currentAnswers()[answerIndex].answer === answer;
    }
    const { rightAnswer, isAcceptable } = currentSegment;
    const isRight = isAcceptable
      ? isAcceptable(answer)
      : rightAnswer === answer;

    // With "answer automatically" the app answers for the user, so nothing is recorded
    const countInProgress = !this._globalSettings().answerQuestionAutomatically;

    this._answerReporting.reportAttempt({
      segmentIndex: answerIndex,
      userAnswer: answer,
      correctAnswer: rightAnswer,
    });

    if (!isRight) {
      if (countInProgress) {
        this._progress.recordWrongAttempt(this.exercise.id);
      }
      this._mistakesCounter.update((value) => ++value);
      this._currentAnswers.update((currentAnswers) => {
        currentAnswers[answerIndex].wasWrong = true;
        return currentAnswers;
      });

      if ('playOnWrong' in currentSegment && currentSegment.playOnWrong) {
        const partToPlay = toSteadyPart(
          toGetter(currentSegment.playOnWrong)(answer),
        );
        this._notesPlayer.playPart(partToPlay, this._instrument);
      }
    }
    if (isRight || this._globalSettings().revealAnswerAfterFirstMistake) {
      this._totalQuestions.update((v) => ++v);
      if (!this._currentAnswers()[answerIndex].wasWrong) {
        this._totalCorrectAnswers.update((v) => ++v);
      }
      if (countInProgress) {
        this._progress.recordQuestionAnswered(
          this.exercise.id,
          !this._currentAnswers()[answerIndex].wasWrong,
        );
      }
      this._currentAnswers.update((currentAnswers) => {
        currentAnswers[answerIndex].answer = rightAnswer;
        return currentAnswers;
      });
      while (!!this._currentAnswers()[this._currentSegmentToAnswer]?.answer) {
        this._currentSegmentToAnswer++;
      }

      // Last segment was answered
      if (
        _.every(
          this._currentAnswers(),
          (currentAnswer) => !!currentAnswer.answer,
        )
      ) {
        this._answerReporting.reportQuestion({
          question: this._currentQuestion,
          exerciseId: this.exercise.id,
          globalSettings: this._globalSettings(),
          exerciseSettings: this._exerciseSettings(),
          currentAnswers: this._currentAnswers(),
        });

        // if not all answers are correct
        this.exerciseLogic().handleFinishedAnswering?.(this._mistakesCounter());
        this._afterCorrectAnswer().then(async () => {
          if (this._globalSettings().moveToNextQuestionAutomatically) {
            await this.onQuestionPlayingFinished();
            // Make sure we are still in the same question and nothing is playing (i.e. "Next" wasn't clicked by user)
            const numberOfAnsweredSegments = this._currentAnswers().filter(
              (answer) => !!answer.answer,
            ).length;
            if (
              numberOfAnsweredSegments === this._currentQuestion.segments.length
            ) {
              this.nextQuestion();
            }
          }
        });
      }
    }
    return isRight;
  }

  async playCurrentCadenceAndQuestion(): Promise<void> {
    await this.stop();
    this._cadenceWasPlayed = true;
    const cadence: PartToPlay[] | undefined = this._currentQuestion.cadence && [
      {
        partOrTime: toSteadyPart(this._currentQuestion.cadence),
        bpm: 120,
        beforePlaying: () => {
          this._isAnsweringEnabled.set(false);
          this._showMessage('Tonu belirlemek için kadans çalınıyor...');
        },
        afterPlaying: () => {
          this._isAnsweringEnabled.set(true);
          this._hideMessage();
        },
      },
      {
        partOrTime: 100,
      },
    ];
    if (this._currentQuestion.type === 'youtube') {
      // loading YouTube video in the background when the cadence plays to save time
      this._loadYoutubeQuestion(this._currentQuestion);
      if (cadence) {
        await this._notesPlayer.playMultipleParts(cadence);
      }
      await this._playYouTubeQuestion(this._currentQuestion);
    } else {
      const partsToPlay: PartToPlay[] = this._getCurrentQuestionPartsToPlay();
      if (
        cadence &&
        (this._globalSettings().playCadence ||
          this._wasKeyChanged ||
          this._alwaysPlayCadence)
      ) {
        partsToPlay.forEach((part) => {
          if (!_.isNil(part.playAfter)) {
            part.playAfter += cadence.length;
          }
        });
        partsToPlay.unshift(...cadence);
      }
      if (
        this._areAllSegmentsAnswered &&
        this._currentQuestion.afterCorrectAnswer
      ) {
        partsToPlay.push(...this._getAfterCorrectAnswerParts());
      }
      await this._notesPlayer.playMultipleParts(partsToPlay);
      // the after-correct-answer replay above highlights answers, don't leave the last one lit
      this._setHighlightedAnswer(null);
    }
    await this._afterPlaying();
  }

  async playCurrentQuestion(): Promise<void> {
    await this.stop();
    if (this._currentQuestion.type === 'youtube') {
      await this._playYouTubeQuestion(this._currentQuestion);
    } else {
      await this._notesPlayer.playMultipleParts(
        this._getCurrentQuestionPartsToPlay(),
      );
    }
    await this._afterPlaying();
  }

  private async _afterPlaying(): Promise<void> {
    this._currentlyPlayingSegments.clear();
    if (
      this._globalSettings().answerQuestionAutomatically &&
      !this.isQuestionCompleted &&
      !this._destroyed
    ) {
      await timeoutAsPromise(800);
      while (!this.isQuestionCompleted) {
        this.answer(
          this._currentQuestion.segments[this._currentSegmentToAnswer]
            .rightAnswer,
        );
      }
    }
  }

  async nextQuestion() {
    if (!this._globalSettings().answerQuestionAutomatically) {
      this._progress.recordActivity(this.exercise.id);
    }
    if (!!this._currentQuestion && !this._areAllSegmentsAnswered) {
      try {
        // Skipping a button question (possible only when the settings made it invalid) means we
        // don't want to see it again (probably). A sung question can be skipped at any time
        // ("Sonraki" is always enabled), usually because it was too hard: never rate that as known.
        this.exerciseLogic().handleFinishedAnswering?.(
          this.exercise.answerMode === 'sing'
            ? Math.max(1, this._mistakesCounter())
            : 0,
        );
      } catch (e) {}
    }

    // Cleaning states that is independent of question before getQuestion, as getQuestion can fail
    this._error.set(null);
    this._mistakesCounter.set(0);
    this._currentAnswers.set([]);
    this._currentSegmentToAnswer = 0;
    try {
      const newQuestion = this.exerciseLogic().getQuestion();
      // Everything after getQuesiton should not happen if getQuestion fails, so we keep it inside the try
      this._wasKeyChanged = newQuestion.key !== this._currentQuestion.key;
      this._currentQuestion = newQuestion;
      this._questionSerial.update((serial) => serial + 1);
      this._currentAnswers.set(
        this._currentQuestion.segments.map(
          (segment): CurrentAnswer => ({
            wasWrong: false,
            answer: null,
            playAfter: segment.playAfter,
          }),
        ),
      );

      if (
        !this._wasKeyChanged &&
        this.globalSettings().playCadence === 'ONLY_ON_REPEAT' &&
        !!this._cadenceWasPlayed &&
        !this._alwaysPlayCadence
      ) {
        await this.playCurrentQuestion();
      } else {
        await this.playCurrentCadenceAndQuestion();
      }
    } catch (e) {
      this._error.set(e);
      console.error(e);
    }
  }

  updateSettings(settings: ExerciseSettingsData<GSettings>): void {
    this._exerciseSettingsData.saveExerciseSettings(this.exercise.id, settings);
    this._globalSettings.set(settings.globalSettings);
    this._exerciseSettings.set(settings.exerciseSettings);
    this._message.set(null);
    this._progress.restartTiming(); // time spent in the settings is not practice
    // if an exercise does not implement isQuestionValid,
    // the learn mode can't know which answers are valid,
    // so we have to clear all of them
    if (!this.exerciseLogic().isQuestionValid) {
      this.exerciseLogic().resetLearningProgress?.();
    }

    if (!this.exerciseLogic().isQuestionValid?.(this._currentQuestion)) {
      this.nextQuestion();
      return;
    }

    // The question stays, but settings that only change how it sounds
    // (e.g. Ritim's click track) are baked into its parts,
    // so rebuild it from its id with the new settings. The answers so far stay valid.
    const questionId = this._currentQuestion.id;
    const rebuiltQuestion =
      questionId && this.exerciseLogic().getQuestionById?.(questionId);
    if (
      rebuiltQuestion &&
      rebuiltQuestion.segments.length === this._currentQuestion.segments.length
    ) {
      this._currentQuestion = rebuiltQuestion;
    }
  }

  async init(): Promise<void> {
    const savedSettings = await this._exerciseSettingsData.getExerciseSettings(
      this.exercise.id,
    );
    this._globalSettings.set(
      defaults(
        savedSettings?.globalSettings,
        this.exercise.defaultGlobalSettings,
        DEFAULT_EXERCISE_SETTINGS,
      ),
    );
    this._exerciseSettings.set(
      defaults(
        savedSettings?.exerciseSettings,
        this.exercise.settingsConfig.defaults,
      ),
    );
    this._progress.restartTiming(); // don't count time spent before entering
    await this.nextQuestion();
  }

  playAnswer(answerConfig: AnswerConfig<GAnswer>): void {
    let partToPlay = toGetter(answerConfig.playOnClick)(this._currentQuestion);

    if (!partToPlay && answerConfig.answer) {
      const lastSegment =
        this._currentQuestion.segments[
          this._currentQuestion.segments.length - 1
        ];
      const playOnWrong =
        lastSegment && 'playOnWrong' in lastSegment && lastSegment.playOnWrong;
      if (playOnWrong) {
        partToPlay = toGetter(playOnWrong)(answerConfig.answer);
      }
    }

    if (!partToPlay) {
      return;
    }
    this._notesPlayer.playPart(toSteadyPart(partToPlay), this._instrument);
  }

  async onQuestionPlayingFinished(): Promise<void> {
    await Promise.all([
      this._notesPlayer.onAllPartsFinished(),
      this._youtubePlayer.onStop(),
    ]);
  }

  resetStatistics(): void {
    this._totalCorrectAnswers.set(0);
    this._totalQuestions.set(0);
    this.exerciseLogic().reset?.();
    this._progress.restartTiming();
    this.nextQuestion();
  }

  ngOnDestroy(): void {
    this.stop();
    this._dronePlayer.stopDrone();
    this._progress.leaveExercise();
    this._destroyed = true; // used to prevent playing of pending actions
  }

  private _showMessage(message: string) {
    this._message.set(message);
  }

  private _hideMessage() {
    this._message.set(null);
  }

  stop(): void {
    this._youtubePlayer.stop();
    this._notesPlayer.stopAndClearQueue();
  }

  private async _loadYoutubeQuestion(
    question: Exercise.YouTubeQuestion,
  ): Promise<void> {
    await this._youtubePlayer.loadVideoById(question.videoId);
  }

  private async _playYouTubeQuestion(
    question: Exercise.YouTubeQuestion,
  ): Promise<void> {
    if (this._destroyed) {
      return;
    }
    if (this._youtubePlayer.isVideoLoading) {
      this._showMessage('Video yükleniyor...');
      this._youtubePlayer.onCurrentVideoLoaded.then(() => {
        this._hideMessage();
      });
    }
    await this._youtubePlayer.play(
      question.videoId,
      question.segments[0].seconds,
      [
        ...question.segments.map((segment, i) => ({
          seconds: segment.seconds,
          callback: () => {
            this._currentlyPlayingSegments.clear();
            this._currentlyPlayingSegments.add(i);
          },
        })),
        {
          seconds: question.endSeconds,
          callback: () => {
            this._youtubePlayer.stop();
          },
        },
      ],
    );
    this.exerciseLogic().questionStartedPlaying?.();
    await this._youtubePlayer.onStop();
  }

  /**
   * The instrument everything in the current question is played with
   * */
  private get _instrument(): PlayableInstrumentName {
    return (
      (this._currentQuestion.type !== 'youtube' &&
        this._currentQuestion.instrument) ||
      this._globalSettings().instrument
    );
  }

  private _getCurrentQuestionPartsToPlay(): PartToPlay[] {
    const segmentParts = this._currentQuestion.segments.map(
      (segment, i: number): PartToPlay => ({
        instrumentName: this._instrument,
        partOrTime: toSteadyPart(segment.partToPlay),
        beforePlaying: () => {
          this._currentlyPlayingSegments.add(i);
          if (i === 0) {
            this._isAnsweringEnabled.set(true);
          }
        },
        afterPlaying: () => {
          this._currentlyPlayingSegments.delete(i);
        },
        playAfter: segment.playAfter,
      }),
    );

    const leadIn =
      this._currentQuestion.type !== 'youtube' && this._currentQuestion.leadIn;
    if (!leadIn) {
      return segmentParts;
    }

    segmentParts.forEach((part) => {
      if (!_.isNil(part.playAfter)) {
        part.playAfter += 1;
      }
    });
    return [
      {
        instrumentName: this._instrument,
        partOrTime: leadIn,
      },
      ...segmentParts,
    ];
  }

  private _getAfterCorrectAnswerParts(): PartToPlay[] {
    if (!this._currentQuestion.afterCorrectAnswer) {
      return [];
    }

    return this._currentQuestion.afterCorrectAnswer.map(
      ({ partToPlay, answerToHighlight }): PartToPlay => ({
        beforePlaying: () => {
          this._setHighlightedAnswer(answerToHighlight || null);
        },
        partOrTime: partToPlay,
        instrumentName: this._instrument,
      }),
    );
  }

  private async _afterCorrectAnswer(): Promise<void> {
    const afterCorrectAnswerParts: PartToPlay[] =
      this._getAfterCorrectAnswerParts();
    if (_.isEmpty(afterCorrectAnswerParts)) {
      return;
    }

    await this._notesPlayer.playMultipleParts(afterCorrectAnswerParts);
    this._setHighlightedAnswer(null);
  }

  private _highlightVersion = 0;

  /**
   * When the same answer is highlighted twice in a row (e.g. a repeated rhythm cell),
   * the highlight goes off for a moment, so the user sees two flashes instead of one long one.
   * */
  private _setHighlightedAnswer(answer: string | null): void {
    const version = ++this._highlightVersion;
    if (answer === null || this._highlightedAnswer() !== answer) {
      this._highlightedAnswer.set(answer);
      return;
    }
    this._highlightedAnswer.set(null);
    setTimeout(() => {
      if (version === this._highlightVersion) {
        this._highlightedAnswer.set(answer);
      }
    }, HIGHLIGHT_GAP_MS);
  }

  private _getAnswerToLabelStringMap() {
    return computed(() => {
      const map: Record<string, string> = {};
      for (let answerConfig of getAnswerListIterator(this.answerList())) {
        const normalizedAnswerConfig =
          Exercise.normalizeAnswerConfig(answerConfig);
        if (normalizedAnswerConfig.answer) {
          map[normalizedAnswerConfig.answer] =
            normalizedAnswerConfig.displayLabel;
        }
      }
      return map;
    });
  }
}
