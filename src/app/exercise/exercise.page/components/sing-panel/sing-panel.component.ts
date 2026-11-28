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

export type SingPanelPhase = SingPhase | 'idle' | 'starting' | 'completed';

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
  private _audibleUntilAtResult: number | null = null;

  private readonly _judgePhase = signal<SingPhase>('blocked');
  private readonly _needsSilence = signal(false);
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
    if (this._state.isQuestionCompleted) {
      return 'completed';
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

  readonly liveLabel = computed(() => {
    const reading = this.liveReading();
    const target = this._target();
    return reading && target
      ? target.labelByPitchClass[mod(reading.midi, 12)]
      : null;
  });

  readonly liveCents = computed(() => {
    const reading = this.liveReading();
    return reading ? Math.round(reading.cents) : null;
  });

  /** The zone that counts as "Tam" on the live bar: the tolerance, but at most ±25 cents. */
  readonly inTuneCents = computed(() =>
    Math.min(25, this._target()?.toleranceCents ?? 25),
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

  /** Another attempt at the same question. */
  retry(): void {
    const target = this._target();
    // a new judge: the tolerance may have changed in the settings meanwhile
    this._judge = target ? this._newJudge(target) : null;
    this._result.set(null);
    this._judgePhase.set('blocked');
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
   * Starts judging from scratch when the question changed. Returns the target.
   * Call after the settings changed: the question may have been rebuilt (e.g. new labels).
   * */
  syncWithQuestion(): SingTarget | null {
    const question = this._state.currentQuestion;
    const target = this._currentTarget();
    if (question !== this._judgedQuestion) {
      const rebuiltSameQuestion =
        !!question.id && question.id === this._judgedQuestion?.id;
      this._judgedQuestion = question;
      this._target.set(target);
      if (rebuiltSameQuestion && this._result()) {
        return target; // keep showing the result (e.g. only the notation changed)
      }
      this._judge = target ? this._newJudge(target) : null;
      this._result.set(null);
      this._judgePhase.set('blocked');
      this._needsSilence.set(false);
    }
    return target;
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
    if (this._state.isQuestionCompleted) {
      // e.g. the answer was revealed after a mistake: nothing left to judge
      return;
    }

    const result = judge.push(
      { time: reading?.timestamp ?? performance.now(), reading },
      audibleUntil,
    );
    this._judgePhase.set(judge.phase);
    this._needsSilence.set(judge.needsSilence);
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
        this._state.answer(target.offPitchAnswer);
        return;
      case 'wrong-note': {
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
