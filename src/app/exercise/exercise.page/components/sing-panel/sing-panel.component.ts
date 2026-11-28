import {
  Component,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { IonicModule } from '@ionic/angular';
import {
  MicErrorTextOptions,
  getMicErrorText,
} from '../../../../services/pitch/mic-error-text';
import {
  PitchDetectionService,
  PitchReading,
} from '../../../../services/pitch/pitch-detection.service';
import {
  SingJudge,
  SingPhase,
  SingResult,
  mod,
  semitonesFromPitchClass,
} from '../../../../services/pitch/sing-judge';
import { PlayerService } from '../../../../services/player.service';
import {
  PitchMeterComponent,
  Tuning,
  tuningOf,
} from '../../../../shared/components/shared-components/pitch-meter/pitch-meter.component';
import { Question, SingTarget } from '../../../exercise-logic';
import { ExerciseStateService } from '../../state/exercise-state.service';

const MIC_ERROR_OPTIONS: MicErrorTextOptions = {
  purpose: 'Uygulama söylediğin sesi duyabilmek için mikrofona ihtiyaç duyar.',
  tapStart: '"Mikrofonu aç" düğmesine',
};

/** Seconds the reference note ("Doğru notayı dinle") is played. */
const REFERENCE_NOTE_SECONDS = 1.2;

export type SingPanelPhase =
  | SingPhase
  | 'idle'
  | 'starting'
  | 'completed'
  /** Waiting for silence for a long time (a constant sound in the room). */
  | 'stuck-waiting'
  /** The device analyses the microphone too rarely to judge (SingJudge.isTooSlow). */
  | 'too-slow';

/** The live bar shows ±this many cents around the target note (once the target may be shown). */
const TARGET_RANGE_CENTS = 100;
/** Before that it shows ±50 cents around the nearest note, "Tam" within ±25. */
const NEAREST_NOTE_RANGE_CENTS = 50;
const NEAREST_NOTE_IN_TUNE_CENTS = 25;

export interface SingResultView {
  kind: SingResult['kind'];
  ok: boolean;
  title: string;
  detail: string;
}

/** "+12", "−7", "0" (as on the Akort page) */
export function formatCents(cents: number): string {
  const rounded = Math.round(cents);
  return rounded > 0 ? `+${rounded}` : rounded < 0 ? `−${-rounded}` : '0';
}

/** Turkish feedback for a judged attempt. */
export function describeSingResult(
  result: SingResult,
  target: Pick<
    SingTarget,
    'labelByPitchClass' | 'targetLabel' | 'toleranceCents'
  >,
): SingResultView {
  const noun = target.targetLabel ? 'derece' : 'nota';
  const toNoun = target.targetLabel ? 'dereceye' : 'notaya';
  switch (result.kind) {
    case 'correct': {
      const label = target.labelByPitchClass[result.sungPitchClass];
      const cents = Math.round(result.centsFromTarget);
      const lean =
        cents < -5
          ? ', biraz pes'
          : cents > 5
            ? ', biraz tiz'
            : ', tam yerinde';
      return {
        kind: result.kind,
        ok: true,
        title: 'Doğru!',
        detail: `Söylediğin: ${label} (${formatCents(cents)} sent${lean}).`,
      };
    }
    case 'off-pitch': {
      const flat = result.centsFromTarget < 0;
      return {
        kind: result.kind,
        ok: false,
        title: flat ? 'Biraz pes' : 'Biraz tiz',
        detail:
          `Doğru ${toNoun} çok yakınsın ama ${formatCents(result.centsFromTarget)} sent ${flat ? 'pes' : 'tiz'} ` +
          `(en fazla ±${target.toleranceCents} olmalı). Sesini biraz ${flat ? 'incelt' : 'kalınlaştır'} ve tekrar dene.`,
      };
    }
    case 'wrong-note': {
      const label = target.labelByPitchClass[result.sungPitchClass];
      const near = Math.abs(result.centsFromTarget) <= 150;
      const flat = result.centsFromTarget < 0;
      return {
        kind: result.kind,
        ok: false,
        title: `Farklı bir ${noun} söyledin: ${label}`,
        detail: near
          ? `Hedefe yakınsın; sesini biraz ${flat ? 'incelt' : 'kalınlaştır'} ve tekrar dene.`
          : target.targetLabel
            ? 'Tonu tekrar dinleyip yeniden dene.'
            : 'Notayı tekrar dinleyip yeniden dene.',
      };
    }
    case 'too-short':
      return {
        kind: result.kind,
        ok: false,
        title: 'Ses çok kısa duyuldu',
        detail: 'Sesi biraz daha uzun tut (en az yarım saniye) ve tekrar dene.',
      };
    case 'unsteady':
      return {
        kind: result.kind,
        ok: false,
        title: 'Ses net duyulamadı',
        detail:
          'Sesin çok dalgalandı. Tek bir sesi düz ve sakin tutmaya çalış, sonra tekrar dene.',
      };
    case 'silence':
      return {
        kind: result.kind,
        ok: false,
        title: 'Ses duyulmadı',
        detail:
          'Telefona biraz daha yakın ve biraz daha yüksek sesle söyle, sonra tekrar dene.',
      };
  }
}

/**
 * Answers a "Söyle" question by singing: owns the microphone while the exercise page is open,
 * judges with {@link SingJudge} and gives the result to the exercise state like a pressed answer
 * (so progress, statistics and learning mode work as for every other exercise).
 */
@Component({
  selector: 'app-sing-panel',
  templateUrl: './sing-panel.component.html',
  styleUrls: ['./sing-panel.component.scss'],
  standalone: true,
  imports: [IonicModule, PitchMeterComponent],
})
export class SingPanelComponent implements OnDestroy {
  readonly pitch = inject(PitchDetectionService);
  private readonly _player = inject(PlayerService);
  private readonly _state = inject(ExerciseStateService);

  private _judge: SingJudge | null = null;
  private _judgedQuestion: Question | null = null;
  private _judgedSerial: number | null = null;
  private _audibleUntilAtResult: number | null = null;

  private readonly _judgePhase = signal<SingPhase>('blocked');
  private readonly _needsSilence = signal(false);
  private readonly _stuckWaiting = signal(false);
  private readonly _tooSlow = signal(false);
  /**
   * Whether the live bar may measure against the target: only after a wrong attempt at this
   * question. Before that it would show the answer (sliding until the bar turns green).
   */
  private readonly _targetRevealed = signal(false);
  private readonly _result = signal<SingResult | null>(null);
  /** The current question's target (questions are not signals; kept in sync by syncWithQuestion). */
  private readonly _target = signal<SingTarget | null>(null);

  readonly target = this._target.asReadonly();
  readonly result = this._result.asReadonly();

  readonly phase = computed((): SingPanelPhase => {
    switch (this.pitch.status()) {
      case 'listening':
        break;
      case 'starting':
        return 'starting';
      default:
        return 'idle';
    }
    if (this._result()) {
      return 'done';
    }
    if (this._isQuestionCompleted()) {
      return 'completed';
    }
    if (this._tooSlow()) {
      return 'too-slow';
    }
    if (this._judgePhase() === 'waiting-quiet' && this._stuckWaiting()) {
      return 'stuck-waiting';
    }
    return this._judgePhase();
  });

  readonly prompt = computed((): string => {
    switch (this.phase()) {
      case 'idle':
        return 'Başlamak için mikrofonu aç.';
      case 'starting':
        return 'Mikrofon açılıyor… İzin istenirse "İzin ver"e dokun.';
      case 'blocked':
        return 'Dinle…';
      case 'waiting-quiet':
        return this._needsSilence()
          ? 'Önce bir an sus, sonra "Şimdi söyle!" yazısını bekle.'
          : 'Hazırlan…';
      case 'ready':
        return 'Şimdi söyle!';
      case 'hearing':
        return 'Dinliyorum…';
      case 'completed':
        return "Bu soru tamam. Devam etmek için Sonraki'ye dokun.";
      case 'stuck-waiting':
        return 'Ortamda sürekli bir ses var. Mümkünse sessiz bir yere geç ya da yine de dinlememi iste.';
      case 'too-slow':
        return 'Cihaz sesi yeterince sık analiz edemiyor. Diğer uygulamaları ve sekmeleri kapatıp bekle.';
      default:
        return '';
    }
  });

  readonly resultView = computed((): SingResultView | null => {
    const result = this._result();
    const target = this._target();
    return result && target ? describeSingResult(result, target) : null;
  });

  /** Smoothed reading, only while the user is expected to sing (never during the app's own sound). */
  readonly liveReading = computed((): PitchReading | null => {
    const phase = this.phase();
    return phase === 'ready' || phase === 'hearing'
      ? this.pitch.reading()
      : null;
  });

  /** Whether the live bar and note name refer to the target (see _targetRevealed). */
  readonly showsTarget = computed(
    () => this._targetRevealed() && !!this._target(),
  );

  /** The live bar's range in cents. */
  readonly liveRangeCents = computed(() =>
    this.showsTarget() ? TARGET_RANGE_CENTS : NEAREST_NOTE_RANGE_CENTS,
  );

  /**
   * The name of the sung note. Once the target may be shown, in the exercise's labels (e.g. the
   * degree in the key); before that the plain note name (a degree label would show the answer).
   */
  readonly liveLabel = computed(() => {
    const reading = this.liveReading();
    const target = this._target();
    if (!reading || !target) {
      return null;
    }
    return this.showsTarget()
      ? target.labelByPitchClass[mod(reading.midi, 12)]
      : reading.turkishName;
  });

  /**
   * Cents on the live bar: from the nearest note at first; after a wrong attempt, from the TARGET
   * note (any octave) as the judge measures it (so "Tam" means the judge would accept it).
   */
  readonly liveCents = computed(() => {
    const reading = this.liveReading();
    const target = this._target();
    if (!reading || !target) {
      return null;
    }
    return Math.round(
      this.showsTarget()
        ? semitonesFromPitchClass(reading.exactMidi, target.pitchClass) * 100
        : reading.cents,
    );
  });

  /** The zone that counts as "Tam" on the live bar: the chosen tolerance once the target is shown. */
  readonly inTuneCents = computed(() =>
    this.showsTarget()
      ? this._target()!.toleranceCents
      : Math.min(
          NEAREST_NOTE_IN_TUNE_CENTS,
          this._target()?.toleranceCents ?? 25,
        ),
  );

  readonly liveTuning = computed((): Tuning | null => {
    const cents = this.liveCents();
    return cents === null ? null : tuningOf(cents, this.inTuneCents());
  });

  readonly micError = computed(() => {
    const error = this.pitch.error();
    return error ? getMicErrorText(error, MIC_ERROR_OPTIONS) : null;
  });

  readonly canRetry = computed(() => {
    const result = this._result();
    return (
      !!result && result.kind !== 'correct' && !this._state.isQuestionCompleted
    );
  });

  /**
   * "Doğru notayı dinle" is offered only after a wrong attempt was recorded (wrong note, off
   * pitch), so hearing the answer never leads to a "first try" correct answer.
   */
  readonly canHearReference = computed(() => {
    const kind = this._result()?.kind;
    return (
      this.canRetry() &&
      !!this._target()?.targetLabel &&
      (kind === 'wrong-note' || kind === 'off-pitch')
    );
  });

  constructor() {
    // a new question (also while the microphone is off) starts a new judgement
    effect(
      () => {
        this._state.currentAnswers();
        untracked(() => this.syncWithQuestion());
      },
      { allowSignalWrites: true },
    );
    this.pitch.clearError();
    this.pitch.rawReading$
      .pipe(takeUntilDestroyed())
      .subscribe((reading) => this._onFrame(reading));
  }

  /** Must be called from the tap (iOS only opens the microphone inside a user gesture). */
  startListening(): void {
    this.pitch.start();
  }

  /** Releases the microphone (leaving the page, opening the settings). */
  stopListening(): void {
    this.pitch.stop();
  }

  /** Skips the moment of silence when a constant sound in the room never lets it come. */
  listenAnyway(): void {
    if (this._judge?.listenAnyway()) {
      this._judgePhase.set(this._judge.phase);
      this._stuckWaiting.set(false);
    }
  }

  /** Another attempt at the same question. */
  retry(): void {
    const target = this._target();
    // a new judge: the tolerance may have changed in the settings meanwhile
    this._judge = target ? this._newJudge(target) : null;
    this._result.set(null);
    this._judgePhase.set('blocked');
    this._stuckWaiting.set(false);
  }

  /** Plays the note to sing in a comfortable octave. */
  playReferenceNote(): void {
    const target = this._currentTarget();
    if (!target) {
      return;
    }
    this._player.playPart(
      [{ notes: target.referenceNote, duration: REFERENCE_NOTE_SECONDS }],
      'piano',
    );
  }

  ngOnDestroy(): void {
    this.stopListening();
  }

  private _currentTarget(): SingTarget | null {
    const question = this._state.currentQuestion;
    return (question.type !== 'youtube' && question.sing) || null;
  }

  /**
   * Starts judging from scratch when a new question came. Returns the target.
   * Call after the settings changed: the same question may have been rebuilt (e.g. new labels);
   * then a shown result stays.
   * */
  syncWithQuestion(): SingTarget | null {
    const question = this._state.currentQuestion;
    const serial = this._state.questionSerial();
    const target = this._currentTarget();
    if (serial !== this._judgedSerial) {
      // a new question (its id may be the same as the last one's)
      this._judgedSerial = serial;
      this._judgedQuestion = question;
      this._target.set(target);
      this._judge = target ? this._newJudge(target) : null;
      this._result.set(null);
      this._judgePhase.set('blocked');
      this._needsSilence.set(false);
      this._stuckWaiting.set(false);
      this._tooSlow.set(false);
      this._targetRevealed.set(false);
    } else if (question !== this._judgedQuestion) {
      // the same question, rebuilt by a settings change
      this._judgedQuestion = question;
      this._target.set(target);
      if (!this._result()) {
        // listen again with the new settings (e.g. the tolerance)
        this.retry();
      }
    }
    if (this._state.currentAnswers().length === 0 && this._result()) {
      // the question is being replaced (or getting a new one failed): its result is over
      this._result.set(null);
      this._judgePhase.set('blocked');
    }
    return target;
  }

  /** (isQuestionCompleted is also true while a question is loading: it has no answers yet) */
  private _isQuestionCompleted(): boolean {
    return (
      this._state.currentAnswers().length > 0 && this._state.isQuestionCompleted
    );
  }

  private _newJudge(target: SingTarget): SingJudge {
    return new SingJudge({
      targetPitchClass: target.pitchClass,
      toleranceCents: target.toleranceCents,
    });
  }

  private _onFrame(reading: PitchReading | null): void {
    const target = this.syncWithQuestion();
    if (!target || !this._judge) {
      return;
    }
    if (this._state.currentAnswers().length === 0) {
      // no question to answer (it is loading, or getting the next one failed): judging now would
      // judge the previous question's target
      return;
    }
    const audibleUntil = this._player.getAudibleUntil();

    if (this._judge.phase === 'done') {
      // after an unsuccessful attempt, listen again as soon as the user replays something
      // ("Tekrar dinle", "Doğru notayı dinle")
      if (this.canRetry() && audibleUntil !== this._audibleUntilAtResult) {
        this.retry();
      } else {
        return;
      }
    }
    const judge = this._judge!;
    if (this._isQuestionCompleted()) {
      // e.g. the answer was revealed after a mistake: nothing left to judge
      return;
    }

    const result = judge.push(
      { time: reading?.timestamp ?? performance.now(), reading },
      audibleUntil,
    );
    this._judgePhase.set(judge.phase);
    this._needsSilence.set(judge.needsSilence);
    this._stuckWaiting.set(judge.isStuckWaitingForQuiet);
    this._tooSlow.set(judge.isTooSlow);
    if (result) {
      this._audibleUntilAtResult = audibleUntil;
      this._result.set(result);
      this._answer(result, target);
    }
  }

  private _answer(result: SingResult, target: SingTarget): void {
    const rightAnswer = this._state.currentQuestion.segments[0].rightAnswer;
    switch (result.kind) {
      case 'correct':
        this._state.answer(rightAnswer);
        return;
      case 'off-pitch':
        this._targetRevealed.set(true);
        this._state.answer(target.offPitchAnswer);
        return;
      case 'wrong-note': {
        this._targetRevealed.set(true);
        const answer = target.answerByPitchClass[result.sungPitchClass];
        this._state.answer(
          answer && answer !== rightAnswer ? answer : target.offPitchAnswer,
        );
        return;
      }
      default:
      // nothing (clear) was sung: not an attempt
    }
  }
}
