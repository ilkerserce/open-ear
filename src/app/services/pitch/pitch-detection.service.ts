import {
  Injectable,
  InjectionToken,
  NgZone,
  OnDestroy,
  computed,
  inject,
  signal,
} from '@angular/core';
import { BehaviorSubject, Observable, Subject } from 'rxjs';
import * as Tone from 'tone';
import { FrequencyNoteInfo, frequencyToNoteInfo } from './note-naming';
import {
  DEFAULT_PITCH_DETECTOR_OPTIONS,
  PitchDetectionResult,
  YinPitchDetector,
} from './pitch-detector';
import { PitchSmoother } from './pitch-smoother';

/** One pitch reading. */
export interface PitchReading extends FrequencyNoteInfo {
  /**
   * 0..1, how clearly periodic the sound was. Readings are only produced at
   * {@link MIN_READING_CONFIDENCE} (0.6) or above; consumers that judge (e.g. "was the right note
   * sung?") should ignore readings below {@link RECOMMENDED_MIN_CONFIDENCE} (0.8).
   */
  confidence: number;
  /** Input level (RMS) of the analysed audio, 0..1. */
  rms: number;
  /**
   * performance.now() at the moment the analysed audio was captured. The analysis window covers
   * the ~43 ms of audio that END at this time.
   */
  timestamp: number;
  /**
   * Smoothed readings only: true while a short dropout (≤ 3 frames, ~120 ms) is bridged. A held
   * reading repeats the last real value and keeps that value's timestamp. Always false in
   * {@link PitchDetectionService.rawReading$}.
   */
  held: boolean;
}

/** Lowest confidence a reading can have (the detector rejects anything less periodic). */
export const MIN_READING_CONFIDENCE =
  1 - DEFAULT_PITCH_DETECTOR_OPTIONS.maxAperiodicity;
/** Confidence above which a reading is trustworthy enough to judge with. */
export const RECOMMENDED_MIN_CONFIDENCE = 0.8;

export type MicStatus = 'idle' | 'starting' | 'listening' | 'error';

export type MicErrorKind =
  /** The user (or the browser settings) refused microphone access. */
  | 'denied'
  /** This browser has no getUserMedia / Web Audio. */
  | 'unsupported'
  /** Page is not served over https (the browser hides the microphone API). */
  | 'insecure'
  /** No microphone found. */
  | 'no-device'
  /** The microphone exists but could not be opened (often in use by another app). */
  | 'busy'
  /** The audio system did not start (not called from a tap, or blocked e.g. by a phone call). */
  | 'audio-blocked'
  /** Listening was stopped because the page was hidden / the app left, or audio was interrupted. */
  | 'interrupted'
  /** The microphone went away while listening (unplugged, permission revoked). */
  | 'disconnected'
  | 'unknown';

/** The subset of a (standardized-)AudioContext the service needs. */
export interface PitchAudioContext {
  readonly sampleRate: number;
  readonly state: string;
  readonly destination: unknown;
  resume(): Promise<void>;
  createMediaStreamSource(stream: MediaStream): PitchAudioNode;
  createAnalyser(): PitchAnalyserNode;
  createGain(): PitchAudioNode & { gain: { value: number } };
}

export interface PitchAudioNode {
  connect(destination: any): unknown;
  disconnect(): void;
}

export interface PitchAnalyserNode extends PitchAudioNode {
  fftSize: number;
  smoothingTimeConstant: number;
  getFloatTimeDomainData(array: Float32Array): void;
}

/**
 * Which AudioContext to analyse in. Default: the one Tone.js (and therefore PlayerService) plays
 * through, so there is only one context to unlock on iOS and it is already resumed by
 * PlayerService.init() / Tone.start().
 */
export const PITCH_AUDIO_CONTEXT = new InjectionToken<() => PitchAudioContext>(
  'PITCH_AUDIO_CONTEXT',
  {
    providedIn: 'root',
    factory: () => () =>
      Tone.getContext().rawContext as unknown as PitchAudioContext,
  },
);

export const PITCH_MEDIA_DEVICES = new InjectionToken<
  () => Pick<MediaDevices, 'getUserMedia'> | undefined
>('PITCH_MEDIA_DEVICES', {
  providedIn: 'root',
  factory: () => () =>
    typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined,
});

/** Raw microphone: browser voice processing would distort pitch and remove the app's own piano. */
export const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  },
  video: false,
};

/** ~25 analyses per second. */
export const ANALYSIS_INTERVAL_MS = 40;
/** How long start() waits for the audio system to report 'running' before failing with 'audio-blocked'. */
export const START_RUNNING_TIMEOUT_MS = 2500;
/** How long the audio system may stay suspended/interrupted while listening before we give up. */
const MAX_SUSPENDED_MS = 1000;

type Session = {
  context: PitchAudioContext;
  stream: MediaStream;
  nodes: PitchAudioNode[];
  analyser: PitchAnalyserNode;
  buffer: Float32Array;
  decimated: Float32Array | null;
  sampleRate: number;
  intervalId: ReturnType<typeof setInterval>;
  suspendedSince: number | null;
  removeListeners: () => void;
};

/**
 * Owns the microphone, the analyser node and the analysis loop.
 *
 * ```ts
 * const pitch = inject(PitchDetectionService);
 * // in a click/tap handler (required on iOS) - call it synchronously, before any await:
 * const ok = await pitch.start();       // false: see pitch.error(), or stop() was called meanwhile
 * pitch.reading()                       // smoothed, for display
 * pitch.rawReading$.subscribe(r => ...) // every analysis, for judging
 * pitch.stop();                         // always when leaving the page (ionViewWillLeave / ngOnDestroy)
 * ```
 *
 * Threading: every signal and observable of this service is updated inside the Angular zone,
 * once per analysis (~25×/s) while listening.
 *
 * The service stops by itself (status 'error', with an error kind) when the page is hidden
 * ('interrupted'), the microphone disappears ('disconnected') or the audio system stays
 * suspended for more than a second ('interrupted').
 */
@Injectable({
  providedIn: 'root',
})
export class PitchDetectionService implements OnDestroy {
  private readonly _zone = inject(NgZone);
  private readonly _audioContextFactory = inject(PITCH_AUDIO_CONTEXT);
  private readonly _mediaDevicesFactory = inject(PITCH_MEDIA_DEVICES);

  private readonly _status = signal<MicStatus>('idle');
  private readonly _error = signal<MicErrorKind | null>(null);
  private readonly _reading = signal<PitchReading | null>(null);
  private readonly _reading$ = new BehaviorSubject<PitchReading | null>(null);
  private readonly _rawReading$ = new Subject<PitchReading | null>();

  /** 'idle' | 'starting' | 'listening' | 'error' */
  readonly status = this._status.asReadonly();
  readonly isListening = computed(() => this._status() === 'listening');
  /** Why listening failed or stopped by itself; null otherwise. Cleared by start()/stop()/clearError(). */
  readonly error = this._error.asReadonly();
  /**
   * Smoothed reading for display (median of the last 5 analyses; a note is only shown once 2
   * frames agree; dropouts up to ~120 ms are bridged with `held: true`). null = nothing clear.
   */
  readonly reading = this._reading.asReadonly();
  /** Same as {@link reading}, as an observable (emits once per analysis while listening). */
  readonly reading$: Observable<PitchReading | null> =
    this._reading$.asObservable();
  /**
   * Unsmoothed result of every single analysis (~25/s, null = no clear pitch in that frame).
   * Use this for exercises with their own decision logic; filter on
   * `confidence >= RECOMMENDED_MIN_CONFIDENCE` and use `timestamp` for timing.
   */
  readonly rawReading$: Observable<PitchReading | null> =
    this._rawReading$.asObservable();

  private _session: Session | null = null;
  private _startPromise: Promise<boolean> | null = null;
  private _generation = 0;
  private readonly _detector = new YinPitchDetector();
  private readonly _smoother = new PitchSmoother();

  /** True if this browser can in principle provide microphone input. */
  isSupported(): boolean {
    return !!this._mediaDevicesFactory()?.getUserMedia;
  }

  /**
   * Opens the microphone and starts analysing. MUST be called from a user gesture (tap/click):
   * iOS only unlocks audio inside one. Safe to call repeatedly. Resolves true when listening;
   * false if it failed (see {@link error}) or stop() was called meanwhile (error stays null).
   */
  start(): Promise<boolean> {
    if (this._session) {
      return Promise.resolve(true);
    }
    if (!this._startPromise) {
      const promise: Promise<boolean> = this._start().finally(() => {
        if (this._startPromise === promise) {
          this._startPromise = null;
        }
      });
      this._startPromise = promise;
    }
    return this._startPromise;
  }

  /** Releases the microphone and all audio nodes, clears any error. Safe to call at any time. */
  stop(): void {
    this._generation++;
    this._startPromise = null;
    this._teardown();
    this._error.set(null);
    this._status.set('idle');
  }

  /** Forgets a previous error (e.g. when the page is shown again). No effect while listening. */
  clearError(): void {
    if (this._status() === 'error') {
      this._error.set(null);
      this._status.set('idle');
    }
  }

  ngOnDestroy(): void {
    this.stop();
  }

  private async _start(): Promise<boolean> {
    const generation = ++this._generation;
    this._error.set(null);
    this._status.set('starting');

    const mediaDevices = this._mediaDevicesFactory();
    if (!mediaDevices?.getUserMedia) {
      return this._fail(
        typeof window !== 'undefined' && window.isSecureContext === false
          ? 'insecure'
          : 'unsupported',
      );
    }

    let context: PitchAudioContext;
    try {
      context = this._audioContextFactory();
    } catch {
      return this._fail('unsupported');
    }

    // Both calls happen synchronously inside the user gesture (needed on iOS Safari).
    context.resume().catch(() => undefined);
    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia(MIC_CONSTRAINTS);
    } catch (e) {
      if (generation !== this._generation) {
        return false;
      }
      return this._fail(mapGetUserMediaError(e));
    }

    if (generation !== this._generation) {
      // stop() was called while the permission prompt was open
      stopTracks(stream);
      return false;
    }
    if (isPageHidden()) {
      // the user left the app while the permission prompt was open
      stopTracks(stream);
      return this._fail('interrupted');
    }

    // Wait for the audio system to run. resume() never settles if the browser blocks audio (start()
    // not called from a tap), and iOS may briefly report 'suspended' / 'interrupted' right after the
    // microphone opens - so poll the state for a while instead of judging it once.
    const waitStartedAt = Date.now();
    let resumedAgain = false;
    while (
      context.state !== 'running' &&
      generation === this._generation &&
      Date.now() - waitStartedAt < START_RUNNING_TIMEOUT_MS
    ) {
      if (!resumedAgain && Date.now() - waitStartedAt >= 1000) {
        resumedAgain = true;
        context.resume().catch(() => undefined);
      }
      await delay(100);
    }
    if (generation !== this._generation) {
      stopTracks(stream);
      return false;
    }
    if (isPageHidden()) {
      // the user left the app while we waited for the audio system
      stopTracks(stream);
      return this._fail('interrupted');
    }
    if (context.state !== 'running') {
      // suspended (no user gesture) or 'interrupted' (iOS, e.g. a phone call): the analyser would
      // only ever see silence
      stopTracks(stream);
      return this._fail('audio-blocked');
    }

    try {
      this._session = this._createSession(context, stream);
    } catch (e) {
      stopTracks(stream);
      console.error(e);
      return this._fail('unknown');
    }
    this._status.set('listening');
    return true;
  }

  private _createSession(
    context: PitchAudioContext,
    stream: MediaStream,
  ): Session {
    // ~43-46 ms of audio: enough for 2 periods of 60 Hz, cheap enough for phones.
    // High-rate devices (88.2/96 kHz) read twice as many samples and analyse them decimated by 2.
    const decimate = context.sampleRate > 50000;
    const fftSize = decimate ? 4096 : 2048;

    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = fftSize;
    analyser.smoothingTimeConstant = 0;
    // Some engines only process nodes that lead to the destination: connect through a muted gain.
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(analyser);
    analyser.connect(mute);
    mute.connect(context.destination);

    this._smoother.reset();

    const onTrackEnded = () =>
      this._zone.run(() => this._stopWithError('disconnected'));
    const onVisibilityChange = () => {
      if (isPageHidden()) {
        this._zone.run(() => this._stopWithError('interrupted'));
      }
    };
    const onPageHide = () =>
      this._zone.run(() => this._stopWithError('interrupted'));
    const tracks = stream.getAudioTracks();
    tracks.forEach((track) => track.addEventListener('ended', onTrackEnded));
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    const intervalId = this._zone.runOutsideAngular(() =>
      setInterval(() => this._analyse(), ANALYSIS_INTERVAL_MS),
    );

    return {
      context,
      stream,
      nodes: [source, analyser, mute],
      analyser,
      buffer: new Float32Array(fftSize),
      decimated: decimate ? new Float32Array(fftSize / 2) : null,
      sampleRate: decimate ? context.sampleRate / 2 : context.sampleRate,
      intervalId,
      suspendedSince: null,
      removeListeners: () => {
        tracks.forEach((track) =>
          track.removeEventListener('ended', onTrackEnded),
        );
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pagehide', onPageHide);
      },
    };
  }

  private _analyse(): void {
    const session = this._session;
    if (!session) {
      return;
    }
    const capturedAt = performance.now();

    if (session.context.state !== 'running') {
      session.suspendedSince ??= capturedAt;
      if (capturedAt - session.suspendedSince > MAX_SUSPENDED_MS) {
        this._zone.run(() => this._stopWithError('interrupted'));
        return;
      }
      // the analyser keeps returning the last buffer (which would look like a perfectly steady
      // pitch), so report "nothing heard" until the audio runs again
      this._publish(null, this._smoother.push(null, capturedAt));
      return;
    }
    session.suspendedSince = null;

    session.analyser.getFloatTimeDomainData(session.buffer);
    let input = session.buffer;
    if (session.decimated) {
      const out = session.decimated;
      for (let i = 0; i < out.length; i++) {
        out[i] = 0.5 * (input[2 * i] + input[2 * i + 1]);
      }
      input = out;
    }
    const raw = this._detector.detect(input, session.sampleRate);
    this._publish(
      raw ? toReading(raw, capturedAt, false) : null,
      this._smoother.push(raw, capturedAt),
    );
  }

  private _publish(
    rawReading: PitchReading | null,
    smoothed: ReturnType<PitchSmoother['push']>,
  ): void {
    const reading = smoothed
      ? toReading(smoothed, smoothed.timestamp, smoothed.held)
      : null;

    this._zone.run(() => {
      this._rawReading$.next(rawReading);
      this._reading.set(reading);
      this._reading$.next(reading);
    });
  }

  private _stopWithError(kind: MicErrorKind): void {
    if (!this._session) {
      return;
    }
    this._generation++;
    this._fail(kind);
  }

  private _fail(kind: MicErrorKind): false {
    this._teardown();
    this._error.set(kind);
    this._status.set('error');
    return false;
  }

  private _teardown(): void {
    const session = this._session;
    this._session = null;
    if (session) {
      clearInterval(session.intervalId);
      session.removeListeners();
      stopTracks(session.stream);
      for (const node of session.nodes) {
        try {
          node.disconnect();
        } catch {
          // already disconnected
        }
      }
    }
    this._smoother.reset();
    if (this._reading() !== null) {
      this._reading.set(null);
      this._reading$.next(null);
    }
  }
}

function toReading(
  result: PitchDetectionResult,
  timestamp: number,
  held: boolean,
): PitchReading {
  return {
    ...frequencyToNoteInfo(result.frequency),
    confidence: result.clarity,
    rms: result.rms,
    timestamp,
    held,
  };
}

function isPageHidden(): boolean {
  return (
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

export function mapGetUserMediaError(error: unknown): MicErrorKind {
  const name = (error as { name?: string } | null)?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'no-device';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    case 'TypeError':
      return typeof window !== 'undefined' && window.isSecureContext === false
        ? 'insecure'
        : 'unknown';
    default:
      return 'unknown';
  }
}
