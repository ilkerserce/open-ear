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
import { Config, IonicModule } from '@ionic/angular';
import { ProgressService } from '../progress/progress.service';
import {
  STANDALONE_ACTIVITY_NAMES,
  VOICE_TRAINING_PROGRESS_ID,
} from '../progress/standalone-activities';
import {
  MicErrorTextOptions,
  getMicErrorText,
} from '../services/pitch/mic-error-text';
import { midiToNoteInfo } from '../services/pitch/note-naming';
import {
  PitchDetectionService,
  PitchReading,
} from '../services/pitch/pitch-detection.service';
import { SING_STUCK_WAITING_MS, SingFrame } from '../services/pitch/sing-judge';
import { NoteEvent, PlayerService } from '../services/player.service';
import { PitchMeterComponent } from '../shared/components/shared-components/pitch-meter/pitch-meter.component';
import {
  GUIDE_LEAK_TEXT,
  GUIDE_TONE_FACTORY,
  GuideLeakTest,
  GuideTone,
} from './guide-tone';
import {
  GraphView,
  Readout,
  classifyDeviation,
  deviationCents,
  expandViewToInclude,
  freeReadoutFor,
  meanDeviationText,
  noteName,
  noteNameWithLetter,
  octaveNoteText,
  otherOctaveReadout,
  readoutFor,
  viewAround,
} from './pitch-graph.logic';
import { PitchGraphComponent } from './pitch-graph/pitch-graph.component';
import { GraphSnapshot } from './pitch-graph/pitch-graph.render';
import { PlaybackGuard } from './playback-guard';
import {
  HoldIssue,
  RangeHoldFinder,
  checkMeasuredRange,
  holdIssueText,
  rangeCheckText,
} from './range-finder';
import {
  INTERVAL_GROUPS,
  INTERVAL_NAMES,
  SCALE_PATTERNS,
  fittingPattern,
  jumpPairs,
  jumpsPlan,
  longNotePlan,
  nextScaleTonic,
  pickLongNoteTarget,
  scalePlan,
} from './voice-exercises';
import { RoundPlan, RunPhase, RunPlan, VoiceRun } from './voice-run';
import {
  NoteScore,
  RunSummary,
  stabilityText,
  tendencyText,
} from './voice-scoring';
import { TRACE_KEEP_MS, VoiceTrace } from './voice-trace';
import { VoiceTrainingStore } from './voice-training-store.service';
import {
  HOLD_SECONDS_OPTIONS,
  INTERVAL_GROUP_IDS,
  IntervalGroupId,
  RANGE_PRESETS,
  ScalePatternId,
  VoiceMode,
  VoiceSettings,
  toleranceCentsOf,
} from './voice-training.model';

const MIC_ERROR_OPTIONS: MicErrorTextOptions = {
  purpose:
    'Ses Eğitimi söylediğin sesi duyabilmek için mikrofona ihtiyaç duyar.',
  tapStart: "Başla'ya",
};

export const MODE_INFO: Record<
  VoiceMode,
  { title: string; short: string; description: string; icon: string }
> = {
  range: {
    title: 'Ses aralığını bul',
    short: 'Ses aralığı',
    description:
      'En rahat kalın ve en rahat ince sesini bul. Diğer çalışmalar notaları bu aralığa yerleştirir.',
    icon: 'resize-outline',
  },
  'long-note': {
    title: 'Uzun nota tut',
    short: 'Uzun nota',
    description:
      'Uygulama bir nota çalar; sen aynı notayı söyleyip birkaç saniye düz tutarsın.',
    icon: 'remove-outline',
  },
  scale: {
    title: 'Gam',
    short: 'Gam',
    description:
      'Kısa bir nota dizisini önce dinle, sonra sağdan gelen notaları sırayla söyle.',
    icon: 'stats-chart-outline',
  },
  jumps: {
    title: 'Aralık atlama',
    short: 'Atlama',
    description:
      'İki notayı dinle, sonra ikisini sırayla söyle: bir notadan diğerine atlamayı öğrenirsin.',
    icon: 'git-commit-outline',
  },
  free: {
    title: 'Serbest',
    short: 'Serbest',
    description:
      'Hedef yok: ne söylersen grafikte ve nota adı olarak görürsün.',
    icon: 'pulse-outline',
  },
};

export const MODE_ORDER: readonly VoiceMode[] = [
  'range',
  'long-note',
  'scale',
  'jumps',
  'free',
];

export type RunState = 'idle' | 'starting' | 'running' | 'results';
export type RangeStep = 'intro' | 'low' | 'high' | 'done';

/** Readouts use the median of this many latest frames (raw frames flicker). */
const READOUT_FRAMES = 5;
/** View used before anything is known (C3 … G4). */
const DEFAULT_VIEW: GraphView = { low: 48, high: 67 };
/**
 * After this long of a constant sound keeping the guard closed, the user is told about it. There
 * is deliberately no "listen anyway" button: the sound would be scored as the user's voice.
 */
export const AMBIENT_HINT_MS = SING_STUCK_WAITING_MS;
export const DEVICE_CHANGED_TEXT =
  'Ses aygıtı değişti (kulaklık çıkmış olabilir). Kılavuz ses kapatıldı; kulaklığı takınca yeniden açabilirsin.';
export const AMBIENT_HINT_TEXT =
  'Ortamda sürekli bir ses var (TV, müzik…). Onu kapat ya da kulaklık tak; ses kesilince dinlemeye başlarım.';
/** From this far (cents) the right note counts as sung in another octave. */
const OTHER_OCTAVE_CENTS = 1100;
/** The results show the whole last round, at most this long. */
const RESULT_MAX_SECONDS = Math.floor(TRACE_KEEP_MS / 1000) - 2;

export interface NoteResultView {
  name: string;
  percent: number;
  cls: 'good' | 'close' | 'off';
}

export interface ResultView {
  /** false: nothing judged (no voice heard, or the device analyses too rarely); see `problem`. */
  judged: boolean;
  problem: string | null;
  /** Set when the run is not recorded because the guide tone was on. */
  practiceOnly: string | null;
  praise: string;
  scorePercent: number;
  countText: string;
  notes: NoteResultView[];
  meanText: string | null;
  stability: string | null;
  tendency: string | null;
  longNote: boolean;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** "Ses Eğitimi": live pitch graph and voice exercises (a standalone page, not a Q&A exercise). */
@Component({
  selector: 'app-ses-egitimi',
  templateUrl: './ses-egitimi.page.html',
  styleUrls: ['./ses-egitimi.page.scss'],
  standalone: true,
  imports: [IonicModule, PitchGraphComponent, PitchMeterComponent],
})
export class SesEgitimiPage implements OnDestroy {
  readonly pitch = inject(PitchDetectionService);
  private readonly _player = inject(PlayerService);
  private readonly _progress = inject(ProgressService);
  private readonly _store = inject(VoiceTrainingStore);
  private readonly _guideToneFactory = inject(GUIDE_TONE_FACTORY);
  // iOS mode shows a text next to the back icon (defaults to English "Back")
  readonly backButtonText =
    inject(Config).get('mode') === 'ios' ? 'Geri' : null;

  readonly title = STANDALONE_ACTIVITY_NAMES[VOICE_TRAINING_PROGRESS_ID];
  readonly modeInfo = MODE_INFO;
  readonly modeOrder = MODE_ORDER;
  readonly holdOptions = HOLD_SECONDS_OPTIONS;
  readonly intervalGroupIds = INTERVAL_GROUP_IDS;
  readonly intervalGroups = INTERVAL_GROUPS;
  readonly scalePatterns = SCALE_PATTERNS;
  readonly scalePatternIds: ScalePatternId[] = ['three', 'five', 'octave'];
  readonly presets = RANGE_PRESETS;
  readonly presetIds = ['preset-low', 'preset-high'] as const;
  readonly ambientHintText = AMBIENT_HINT_TEXT;

  readonly settings = this._store.settings;
  readonly range = this._store.range;
  readonly toleranceCents = computed(() => toleranceCentsOf(this.settings()));

  readonly mode = signal<VoiceMode>('long-note');
  private _modeChosen = false;
  readonly runState = signal<RunState>('idle');
  readonly phase = signal<RunPhase | null>(null);
  readonly needsSilence = signal(false);
  readonly countIn = signal<number | null>(null);
  readonly holdProgress = signal(0);
  readonly roundText = signal<string | null>(null);
  readonly summary = signal<RunSummary | null>(null);
  readonly pianoProblem = signal(false);
  /** The note being aimed at (target, or the nearest note in "Serbest"). */
  readonly focusMidi = signal<number | null>(null);
  /** The user's current pitch (median of the latest frames), null if nothing clear. */
  readonly liveMidi = signal<number | null>(null);
  /**
   * Deviation of the voice from the focus note (cents) as the running exercise compares it (its
   * tolerance and octave rule, not the settings changed meanwhile); null if either is missing.
   */
  readonly liveCents = signal<number | null>(null);
  /** "Hedefin bir oktav üstünde…" when the voice is the target in another octave and counts. */
  readonly octaveNote = signal<string | null>(null);
  /** The right note, but not in the octave this round compares in. */
  readonly otherOctave = signal(false);
  /** The plan of the run in progress (its tolerance applies to the readout). */
  readonly activePlan = signal<RunPlan | null>(null);
  /** A constant sound keeps the microphone from listening (see AMBIENT_HINT_MS). */
  readonly ambientNoise = signal(false);

  /** "Kulaklık takılı": NOT stored, off on every visit; switching it on runs a leak test. */
  readonly headphones = signal(false);
  readonly headphonesTesting = signal(false);
  readonly headphonesProblem = signal<string | null>(null);
  /** Shown after an audio device change switched the guide tone off. */
  readonly deviceNote = signal<string | null>(null);
  /** The last finished run had the guide tone on (practice only, not recorded). */
  readonly lastRunGuided = signal(false);

  // range finding
  readonly rangeStep = signal<RangeStep>('intro');
  readonly rangeCandidate = signal<number | null>(null);
  readonly rangeHoldProgress = signal(0);
  readonly rangeIssue = signal<HoldIssue | null>(null);
  readonly measuredLow = signal<number | null>(null);
  readonly rangeProblem = signal<string | null>(null);

  private _run: VoiceRun | null = null;
  private _shownRun: VoiceRun | null = null;
  private _lastPlan: RunPlan | null = null;
  private _trace: VoiceTrace = new VoiceTrace();
  private _finder: RangeHoldFinder | null = null;
  private _view: GraphView = DEFAULT_VIEW;
  private _generation = 0;
  private _guideTone: GuideTone | null = null;
  private _playedReference = false;
  private _lastLongNote: number | null = null;
  private _lastScaleTonic: number | null = null;
  private _leakTest: GuideLeakTest | null = null;
  private _runUsesGuide = false;

  readonly isBusy = computed(
    () => this.runState() === 'starting' || this.runState() === 'running',
  );

  /** The graph animates while the microphone is on. */
  readonly graphActive = computed(
    () => this.pitch.isListening() && this.isBusy(),
  );

  readonly needsRange = computed(
    () =>
      !this.range() &&
      (this.mode() === 'long-note' ||
        this.mode() === 'scale' ||
        this.mode() === 'jumps'),
  );

  readonly rangeText = computed(() => {
    const range = this.range();
    return range
      ? `${noteNameWithLetter(range.low)} – ${noteNameWithLetter(range.high)}`
      : null;
  });

  readonly micError = computed(() => {
    const error = this.pitch.error();
    return error ? getMicErrorText(error, MIC_ERROR_OPTIONS) : null;
  });

  readonly phaseView = computed((): { text: string; cls: string } | null => {
    if (this.runState() === 'starting') {
      return {
        text: 'Mikrofon açılıyor… İzin istenirse "İzin ver"e dokun.',
        cls: 'wait',
      };
    }
    if (this.runState() !== 'running') {
      return null;
    }
    if (this.mode() === 'free' || this.mode() === 'range') {
      return this.needsSilence()
        ? { text: 'Önce bir an sus…', cls: 'wait' }
        : null;
    }
    switch (this.phase()) {
      case 'listen':
        return { text: 'Dinle…', cls: 'listen' };
      case 'get-ready':
        return this.needsSilence()
          ? { text: 'Önce bir an sus…', cls: 'wait' }
          : { text: 'Hazırlan…', cls: 'wait' };
      case 'count-in':
        return { text: `Hazır ol: ${this.countIn() ?? ''}`, cls: 'count' };
      case 'wait-onset':
        return {
          text: `Şimdi sen söyle! Sesi ${this.settings().holdSeconds} saniye tut.`,
          cls: 'go',
        };
      case 'sing':
        return { text: 'Şimdi sen söyle!', cls: 'go' };
      default:
        return null;
    }
  });

  /** For screen readers: the phase only (not the countdown or the round, which change often). */
  readonly phaseAnnouncement = computed(() => {
    const view = this.phaseView();
    if (!view) {
      return this.runState() === 'results' ? 'Sonuç hazır.' : '';
    }
    return view.cls === 'count' ? 'Hazır ol.' : view.text;
  });

  readonly activeTolerance = computed(
    () => this.activePlan()?.toleranceCents ?? this.toleranceCents(),
  );

  readonly focusName = computed(() => {
    const midi = this.focusMidi();
    return midi === null ? null : noteName(midi);
  });

  readonly liveName = computed(() => {
    const midi = this.liveMidi();
    return midi === null ? null : noteName(midi);
  });

  readonly readout = computed((): Readout | null => {
    const cents = this.liveCents();
    if (cents === null) {
      return null;
    }
    if (this.otherOctave()) {
      return otherOctaveReadout(cents);
    }
    // without a target the voice is compared with the nearest note: no "tam!"
    return this.activePlan()
      ? readoutFor(cents, this.activeTolerance())
      : freeReadoutFor(cents, this.activeTolerance());
  });

  /** For the meter: within ±50 cents only (further away, the readout says how many notes). */
  readonly meterCents = computed(() => {
    const cents = this.liveCents();
    return cents === null || Math.abs(cents) > 100 ? null : cents;
  });

  readonly meterZone = computed(() => Math.min(50, this.activeTolerance()));

  readonly resultView = computed((): ResultView | null => {
    const summary = this.summary();
    if (!summary) {
      return null;
    }
    const total = summary.notes.length;
    const longNote = this._lastPlan?.mode === 'long-note';
    if (summary.verdict !== 'scored') {
      return {
        judged: false,
        problem:
          summary.verdict === 'silent'
            ? 'Ses duyulmadı: mikrofonu ve ses seviyesini kontrol et. Bu tur kayda geçmedi.'
            : 'Cihaz sesi yeterince sık analiz edemiyor; bu tur puanlanmadı ve kayda geçmedi.',
        practiceOnly: null,
        praise: '',
        scorePercent: 0,
        countText: '',
        notes: [],
        meanText: null,
        stability: null,
        tendency: null,
        longNote,
      };
    }
    const praise =
      summary.scorePercent >= 85
        ? 'Harika!'
        : summary.scorePercent >= 70
          ? 'Güzel!'
          : summary.scorePercent >= 40
            ? 'İyi gidiyor, biraz daha pratik.'
            : 'Zorlandıysan ayarlardan "Kolay"ı seç ve "Önce dinle"yi açık tut.';
    return {
      judged: true,
      problem: null,
      practiceOnly: this.lastRunGuided()
        ? 'Kılavuz ses açıktı; bu tur kayda geçmedi.'
        : null,
      praise,
      scorePercent: summary.scorePercent,
      countText: longNote
        ? `Sesinin %${summary.scorePercent} kadarı hedefin içindeydi.`
        : `${total} notanın ${summary.correctCount} tanesi doğru (en az %70'i hedefte).`,
      notes: summary.notes.map(
        (n: NoteScore): NoteResultView => ({
          name: noteName(n.target.midi),
          // rounded down: a note shown as "%70" really reached the 70% rule
          percent: Math.floor(n.share * 100 + 1e-9),
          cls: n.correct ? 'good' : n.share >= 0.4 ? 'close' : 'off',
        }),
      ),
      meanText:
        summary.meanCents === null
          ? null
          : meanDeviationText(summary.meanCents),
      stability:
        summary.spreadCents === null
          ? null
          : `${stabilityText(summary.spreadCents)} (±${Math.round(summary.spreadCents)} sent)`,
      tendency: summary.tendency ? tendencyText(summary.tendency) : null,
      longNote,
    };
  });

  constructor() {
    this._watchDevices(true);
    this.pitch.clearError();
    this._store.load().then(() => {
      if (!this._modeChosen) {
        this.mode.set(this._store.range() ? 'long-note' : 'range');
      }
    });
    this.pitch.rawReading$
      .pipe(takeUntilDestroyed())
      .subscribe((reading) => this._onFrame(reading));
    // the microphone stopped by itself (app in the background, unplugged, …): stop the activity
    effect(
      () => {
        const status = this.pitch.status();
        untracked(() => {
          if (status === 'error' && this.isBusy()) {
            this._abortActivity();
          } else if (status === 'error') {
            this._endLeakTest(null);
          }
        });
      },
      { allowSignalWrites: true },
    );
  }

  // ---------- template API ----------

  /** The graph's data, read once per drawn frame (outside Angular). */
  readonly graphSource = (now: number): GraphSnapshot => {
    // after a run its targets stay visible next to the result, drawn as of its end
    const shown = this._run ? null : this._shownRun;
    const run = this._run ?? shown;
    const frozenAt = shown?.endedAt ?? null;
    const span = shown?.lastSingSpan ?? null;
    return {
      view: this._view,
      trace: this._trace.points,
      targets: this._run ? this._run.displayTargetsAt(now) : run?.targets ?? [],
      references: run?.referenceBlocks ?? [],
      toleranceCents: run?.plan.toleranceCents ?? this.toleranceCents(),
      // the octave the user sings in (fixed per round): the targets are outlined there too
      ghostOffset: run?.octaveOffset ?? 0,
      frozenAt,
      layout:
        frozenAt !== null && span
          ? {
              cursorFraction: 1,
              pastSeconds: Math.min(
                RESULT_MAX_SECONDS,
                Math.max(4, (frozenAt - span.start) / 1000 + 0.6),
              ),
            }
          : undefined,
    };
  };

  selectMode(mode: VoiceMode): void {
    this._modeChosen = true;
    if (mode === this.mode()) {
      return;
    }
    this._stopActivity();
    this.summary.set(null);
    this._shownRun = null;
    this.runState.set('idle');
    this.mode.set(mode);
    this.rangeStep.set('intro');
    this.rangeProblem.set(null);
    this._trace = new VoiceTrace();
    this._view = this._baseView();
  }

  updateSettings(change: Partial<VoiceSettings>): void {
    this._store.updateSettings(change);
  }

  /**
   * "Kulaklık takılı". Switching it on plays the guide tone briefly while the microphone listens
   * (must be called from a tap: it opens the microphone); if the microphone hears the tone, the
   * switch goes off again with an explanation.
   */
  async setHeadphones(on: boolean): Promise<void> {
    this.headphonesProblem.set(null);
    this.deviceNote.set(null);
    if (!on) {
      this._endLeakTest(null);
      this.headphones.set(false);
      return;
    }
    if (this.isBusy()) {
      return;
    }
    const micReady = this.pitch.start();
    this.headphones.set(true);
    this.headphonesTesting.set(true);
    const generation = ++this._generation;
    const ok = await micReady;
    if (generation !== this._generation || !this.headphonesTesting()) {
      return;
    }
    if (!ok) {
      this._endLeakTest(null);
      return;
    }
    const range = this.range();
    const midi = range ? Math.round((range.low + range.high) / 2) : 57;
    this._guideTone ??= this._guideToneFactory();
    // listen longer by the time the tone needs to reach the speakers
    this._leakTest = new GuideLeakTest(
      midi,
      this._guideTone.outputLatencyMs ?? 0,
    );
    this._guideTone.set(midi);
  }

  setHoldSeconds(value: unknown): void {
    this.updateSettings({
      holdSeconds: Number(value) as VoiceSettings['holdSeconds'],
    });
  }

  toggleIntervalGroup(id: IntervalGroupId, checked: boolean): void {
    const current = this.settings().intervalGroups;
    const next = checked
      ? [...new Set([...current, id])]
      : current.filter((g) => g !== id);
    this.updateSettings({ intervalGroups: next.length ? next : current });
  }

  choosePreset(id: 'preset-low' | 'preset-high'): void {
    const preset = RANGE_PRESETS[id];
    this._store.saveRange({ low: preset.low, high: preset.high, source: id });
    this.rangeProblem.set(null);
    if (this.mode() === 'range') {
      this._stopActivity();
      this.rangeStep.set('done');
    }
  }

  /** "Başla" / "Tekrar" (same notes again). Must be called from a tap (iOS). */
  start(): void {
    switch (this.mode()) {
      case 'free':
        this._startFree();
        return;
      case 'range':
        this.startRangeMeasure();
        return;
      default:
        this._startRun(this._newPlan());
    }
  }

  /** "Tekrar": the same notes again. */
  again(): void {
    this._startRun(this._lastPlan ?? this._newPlan());
  }

  /** "Sonraki": new notes (long note: another note; scale: a semitone higher; jumps: new pairs). */
  next(): void {
    this._startRun(this._newPlan());
  }

  stop(): void {
    this._stopActivity();
  }

  startRangeMeasure(): void {
    this.rangeProblem.set(null);
    this.measuredLow.set(null);
    this._startRangeStep('low');
  }

  /** Accepts the found note and goes on ("Devam"). */
  acceptRangeNote(): void {
    const note = this.rangeCandidate();
    if (note === null) {
      return;
    }
    if (this.rangeStep() === 'low') {
      this.measuredLow.set(note);
      this._finder = new RangeHoldFinder('high');
      this.rangeStep.set('high');
      this._syncRangeSignals();
      return;
    }
    const low = this.measuredLow()!;
    const check = checkMeasuredRange(low, note);
    this._stopActivity();
    if (check.ok) {
      this._store.saveRange({ ...check.range, source: 'measured' });
      this.rangeProblem.set(null);
    } else {
      this.rangeProblem.set(rangeCheckText(check.reason));
    }
    this.rangeStep.set('done');
  }

  /** Forgets the note found in this step and listens again. */
  retryRangeNote(): void {
    this._finder?.reset();
    this._syncRangeSignals();
  }

  goToMode(mode: VoiceMode): void {
    this.selectMode(mode);
  }

  ionViewWillEnter(): void {
    // don't greet the user with an old error from a previous visit
    this.pitch.clearError();
    // "Kulaklık takılı" is never carried over: the headphones may be gone
    this.headphones.set(false);
    this._watchDevices(true);
    this.headphonesProblem.set(null);
    this._progress.restartTiming();
    // download the piano ahead of time (same site, no external request)
    this._player.loadInstrument('piano').catch(() => undefined);
  }

  ionViewWillLeave(): void {
    this._release();
  }

  ngOnDestroy(): void {
    this._release();
  }

  // ---------- activities ----------

  private _newPlan(): RunPlan {
    const settings = this.settings();
    const range = this.range() ?? {
      low: RANGE_PRESETS['preset-low'].low,
      high: RANGE_PRESETS['preset-low'].high,
    };
    switch (this.mode()) {
      case 'scale': {
        const patternId = fittingPattern(range, settings.scalePattern);
        const tonic = nextScaleTonic(
          range,
          SCALE_PATTERNS[patternId],
          this._lastScaleTonic,
        );
        this._lastScaleTonic = tonic;
        return scalePlan(tonic, patternId, settings);
      }
      case 'jumps':
        return jumpsPlan(
          jumpPairs(range, settings.intervalGroups, Math.random),
          settings,
        );
      default: {
        const target = pickLongNoteTarget(
          range,
          Math.random,
          this._lastLongNote,
        );
        this._lastLongNote = target;
        return longNotePlan(target, settings);
      }
    }
  }

  private _baseView(plan: RunPlan | null = null): GraphView {
    if (plan) {
      const midis: number[] = [];
      for (const round of plan.rounds) {
        midis.push(...round.targets.map((t) => t.midi));
      }
      return viewAround(midis, plan.mode === 'long-note' ? 5 : 3);
    }
    const range = this.range();
    if (this.mode() === 'free' && range) {
      return viewAround([range.low, range.high], 2);
    }
    return DEFAULT_VIEW;
  }

  private async _startRun(plan: RunPlan): Promise<void> {
    // synchronously inside the tap (iOS): opens the microphone and resumes the audio system
    const micReady = this.pitch.start();
    this._stopActivity(false);
    const generation = ++this._generation;
    this.summary.set(null);
    this.pianoProblem.set(false);
    this.runState.set('starting');
    this._shownRun = null;
    this._lastPlan = plan;
    this._trace = new VoiceTrace();
    this._view = this._baseView(plan);
    const pianoReady = plan.listenFirst
      ? this._player.loadInstrument('piano').then(
          () => true,
          () => false,
        )
      : Promise.resolve(true);
    const [ok, piano] = await Promise.all([micReady, pianoReady]);
    if (generation !== this._generation) {
      return;
    }
    if (!ok) {
      this.runState.set('idle');
      return;
    }
    let runPlan = plan;
    if (!piano) {
      this.pianoProblem.set(true);
      runPlan = { ...plan, listenFirst: false };
    }
    this._run = new VoiceRun(runPlan, {
      now: () => performance.now(),
      playReference: (round) => this._playReference(round),
    });
    this._trace = this._run.trace;
    this.activePlan.set(runPlan);
    this._runUsesGuide = this.headphones();
    this._progress.recordActivity(VOICE_TRAINING_PROGRESS_ID);
    this.runState.set('running');
    this._run.start();
    this._syncRunSignals(performance.now());
  }

  private async _startFree(): Promise<void> {
    const micReady = this.pitch.start();
    this._stopActivity(false);
    const generation = ++this._generation;
    this.summary.set(null);
    this.runState.set('starting');
    this._trace = new VoiceTrace();
    this._view = this._baseView();
    const ok = await micReady;
    if (generation !== this._generation) {
      return;
    }
    this.runState.set(ok ? 'running' : 'idle');
  }

  private async _startRangeStep(step: 'low' | 'high'): Promise<void> {
    const micReady = this.pitch.start();
    this._stopActivity(false);
    const generation = ++this._generation;
    this.rangeStep.set(step);
    this._finder = new RangeHoldFinder(step);
    this._syncRangeSignals();
    this._trace = new VoiceTrace();
    this._view = DEFAULT_VIEW;
    this.runState.set('starting');
    const ok = await micReady;
    if (generation !== this._generation) {
      return;
    }
    if (!ok) {
      this.runState.set('idle');
      this.rangeStep.set('intro');
      return;
    }
    this.runState.set('running');
  }

  private _playReference(round: RoundPlan): void {
    const events: NoteEvent[] = round.reference.map((note) => ({
      notes: midiToNoteInfo(note.midi).scientificName as NoteEvent['notes'],
      time: note.startSec,
      duration: note.durationSec,
      velocity: 0.8,
    }));
    this._playedReference = true;
    this._player.playPart(events, 'piano').catch((e) => {
      console.error(e);
    });
  }

  private _onFrame(reading: PitchReading | null): void {
    const frame: SingFrame = {
      time: reading?.timestamp ?? performance.now(),
      reading,
    };
    if (this._leakTest) {
      const result = this._leakTest.push(reading, frame.time);
      if (result) {
        this._endLeakTest(result);
      }
      return;
    }
    if (this.runState() !== 'running') {
      return;
    }
    const audibleUntil = this._player.getAudibleUntil();
    const run = this._run;
    if (run) {
      run.push(frame, audibleUntil);
      this._syncRunSignals(frame.time);
      if (run.phase === 'done' && run.summary) {
        this._finishRun(run);
      }
      return;
    }
    const voice = this._trace.push(frame, audibleUntil, () => 'free');
    this._syncGuardSignals(this._trace.guard);
    this._updateLive(null);
    if (this._finder && voice) {
      this._finder.push(voice);
      this._syncRangeSignals();
    }
  }

  /** Median of the latest clear frames, if the newest frame is clear. */
  private _currentVoice(): number | null {
    const points = this._trace.points;
    const last = points[points.length - 1];
    if (!last || last.midi === null) {
      return null;
    }
    const recent: number[] = [];
    for (
      let i = points.length - 1;
      i >= 0 && recent.length < READOUT_FRAMES;
      i--
    ) {
      const p = points[i];
      if (p.midi === null || last.time - p.time > 250) {
        break;
      }
      recent.push(p.midi);
    }
    return median(recent);
  }

  private _updateLive(focus: number | null): void {
    const live = this._currentVoice();
    if (live !== null) {
      this._view = expandViewToInclude(this._view, [live]);
    }
    this.liveMidi.set(live);
    const run = this._run;
    if (run) {
      this.focusMidi.set(focus);
      const cents =
        live === null || focus === null ? null : run.centsFor(live, focus);
      this.liveCents.set(cents);
      this.octaveNote.set(
        cents !== null && run.plan.octaveAgnostic
          ? octaveNoteText(live!, focus!, cents, run.plan.toleranceCents)
          : null,
      );
      // the right note in another octave than the round's: say so (not "12 notes too high")
      this.otherOctave.set(
        cents !== null &&
          run.plan.octaveAgnostic &&
          run.octaveOffset !== null &&
          Math.abs(cents) >= OTHER_OCTAVE_CENTS &&
          classifyDeviation(
            deviationCents(live!, focus!, true),
            run.plan.toleranceCents,
          ) !== 'off',
      );
    } else {
      this.otherOctave.set(false);
      // "Serbest" and range finding: compared with the nearest note
      const nearest = live === null ? null : Math.round(live);
      this.focusMidi.set(nearest);
      this.liveCents.set(live === null ? null : (live - nearest!) * 100);
      this.octaveNote.set(null);
    }
  }

  private _syncGuardSignals(guard: PlaybackGuard): void {
    this.needsSilence.set(guard.needsSilence);
    this.ambientNoise.set(guard.noisyMs >= AMBIENT_HINT_MS);
  }

  private _syncRunSignals(now: number): void {
    const run = this._run!;
    this.phase.set(run.phase);
    this._syncGuardSignals(run.trace.guard);
    this.countIn.set(run.countInBeatsLeft(now));
    this.holdProgress.set(run.holdProgress(now));
    const rounds = run.plan.rounds.length;
    this.roundText.set(
      rounds > 1 ? `${Math.min(run.roundIndex + 1, rounds)}/${rounds}` : null,
    );
    const focus = run.focusTargetAt(now);
    this._updateLive(focus?.midi ?? null);
    this._updateGuideTone(run, now);
  }

  private _updateGuideTone(run: VoiceRun, now: number): void {
    const wanted =
      this._runUsesGuide && run.phase === 'sing'
        ? run.activeTargetAt(now)?.midi ?? null
        : null;
    if (wanted === null && !this._guideTone) {
      return;
    }
    this._guideTone ??= this._guideToneFactory();
    this._guideTone.set(wanted);
  }

  private _finishRun(run: VoiceRun): void {
    const summary = run.summary!;
    this._run = null;
    this._shownRun = run;
    this._generation++;
    this._disposeGuideTone();
    this.pitch.stop();
    // recorded only when judged, and never with the guide tone (the guard cannot tell it apart)
    if (summary.verdict === 'scored' && !this._runUsesGuide) {
      for (const note of summary.notes) {
        this._progress.recordQuestionAnswered(
          VOICE_TRAINING_PROGRESS_ID,
          note.correct,
        );
      }
    }
    this.lastRunGuided.set(this._runUsesGuide);
    this.summary.set(summary);
    this._clearLive();
    this.runState.set('results');
  }

  private _syncRangeSignals(): void {
    const finder = this._finder;
    this.rangeCandidate.set(finder?.candidate ?? null);
    this.rangeHoldProgress.set(finder?.progress ?? 0);
    this.rangeIssue.set(finder?.issue ?? null);
  }

  /** The microphone stopped by itself during an activity. */
  private _abortActivity(): void {
    this._generation++;
    this._run?.abort();
    this._run = null;
    this._endLeakTest(null);
    this._disposeGuideTone();
    if (this._playedReference) {
      this._player.stopAndClearQueue();
      this._playedReference = false;
    }
    this._clearLive();
    this.runState.set('idle');
    if (this.mode() === 'range' && this.rangeStep() !== 'done') {
      this.rangeStep.set('intro');
    }
  }

  /** Stops whatever runs (no result); releases the microphone unless `releaseMic` is false. */
  private _stopActivity(releaseMic = true): void {
    this._generation++;
    this._run?.abort();
    this._run = null;
    this._endLeakTest(null, releaseMic);
    this._disposeGuideTone();
    if (this._playedReference) {
      this._player.stopAndClearQueue();
      this._playedReference = false;
    }
    if (releaseMic) {
      this.pitch.stop();
    }
    this._clearLive();
    this.focusMidi.set(null);
    if (this.runState() !== 'results') {
      this.runState.set('idle');
    }
    if (
      releaseMic &&
      this.mode() === 'range' &&
      (this.rangeStep() === 'low' || this.rangeStep() === 'high')
    ) {
      this.rangeStep.set('intro');
    }
  }

  private _clearLive(): void {
    this.phase.set(null);
    this.liveMidi.set(null);
    this.liveCents.set(null);
    this.octaveNote.set(null);
    this.otherOctave.set(false);
    this.activePlan.set(null);
    this.needsSilence.set(false);
    this.ambientNoise.set(false);
  }

  /**
   * Ends the guide-tone leak test: 'leak' switches "Kulaklık takılı" off with an explanation,
   * 'clean' keeps it on, null (interrupted) switches it off. Releases the microphone it opened.
   */
  private _endLeakTest(
    result: 'leak' | 'clean' | null,
    releaseMic = true,
  ): void {
    if (!this.headphonesTesting()) {
      return;
    }
    this.headphonesTesting.set(false);
    this._leakTest = null;
    this._disposeGuideTone();
    if (releaseMic && !this.isBusy()) {
      this.pitch.stop();
    }
    if (result !== 'clean') {
      this.headphones.set(false);
    }
    if (result === 'leak') {
      this.headphonesProblem.set(GUIDE_LEAK_TEXT);
    }
  }

  private _disposeGuideTone(): void {
    if (this._guideTone) {
      this._guideTone.dispose();
      this._guideTone = null;
    }
  }

  private _release(): void {
    this._watchDevices(false);
    this._stopActivity();
    this._progress.flush();
  }

  /**
   * Headphones unplugged (or any audio device change) while the guide tone sounds: it would now
   * come out of the loudspeaker into the microphone. Stop the run and switch the guide tone off.
   */
  private readonly _onDeviceChange = (): void => {
    if (!this.headphones()) {
      return;
    }
    const guided = this._runUsesGuide && this.isBusy();
    this._endLeakTest(null);
    this.headphones.set(false);
    if (guided) {
      this._stopActivity();
    }
    this.deviceNote.set(DEVICE_CHANGED_TEXT);
  };

  private _watchDevices(on: boolean): void {
    const devices =
      typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!devices?.addEventListener) {
      return;
    }
    // the same listener is added only once
    if (on) {
      devices.addEventListener('devicechange', this._onDeviceChange);
    } else {
      devices.removeEventListener('devicechange', this._onDeviceChange);
    }
  }

  // ---------- helpers for the template ----------

  noteLabel(midi: number): string {
    return noteNameWithLetter(midi);
  }

  intervalName(semitones: number): string {
    return INTERVAL_NAMES[semitones] ?? `${semitones}`;
  }

  holdIssueText(issue: HoldIssue): string {
    return holdIssueText(issue);
  }
}
