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
import { PitchDetectionResult, YinPitchDetector } from './pitch-detector';
import { PitchSmoother } from './pitch-smoother';

/** One live pitch reading. */
export interface PitchReading extends FrequencyNoteInfo {
  /** 0..1, how clearly periodic the sound is (1 = perfect). */
  confidence: number;
  /** Input level (RMS) of the analysed buffer. */
  rms: number;
  /** performance.now() of the analysis. */
  timestamp: number;
}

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

/**
 * Owns the microphone, the analyser node and the analysis loop.
 *
 * Usage:
 * ```ts
 * const pitch = inject(PitchDetectionService);
 * // in a click/tap handler (required on iOS):
 * const ok = await pitch.start();
 * // template: pitch.reading()?.turkishName; or code: pitch.reading$.subscribe(...)
 * pitch.stop(); // always call when leaving the page (ngOnDestroy / ionViewWillLeave)
 * ```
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
  /** Why the last start() failed (null if it did not). */
  readonly error = this._error.asReadonly();
  /** Smoothed live reading for display; null when nothing clear is heard. */
  readonly reading = this._reading.asReadonly();
  /** Same as {@link reading}, as an observable (emits on every analysis that changes it). */
  readonly reading$: Observable<PitchReading | null> =
    this._reading$.asObservable();
  /**
   * Unsmoothed result of every single analysis (~25/s), null = no clear pitch in that frame.
   * Useful for exercises that want their own decision logic (e.g. "was the note held for 1 s?").
   */
  readonly rawReading$: Observable<PitchReading | null> =
    this._rawReading$.asObservable();

  private _session: {
    stream: MediaStream;
    nodes: PitchAudioNode[];
    analyser: PitchAnalyserNode;
    buffer: Float32Array;
    decimated: Float32Array | null;
    sampleRate: number;
    intervalId: ReturnType<typeof setInterval>;
    removeListeners: () => void;
  } | null = null;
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
   * false if it failed (see {@link error}) or stop() was called meanwhile.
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

  /** Releases the microphone and all audio nodes. Safe to call at any time. */
  stop(): void {
    this._generation++;
    this._startPromise = null;
    this._teardown();
    if (this._status() !== 'error') {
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
    const resumed = context.resume().catch(() => undefined);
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

    // resume() never settles if the browser still blocks audio (start() not called from a tap);
    // don't hang in 'starting' because of that.
    await Promise.race([resumed, delay(1000)]);
    if (context.state !== 'running') {
      await Promise.race([context.resume().catch(() => undefined), delay(500)]);
    }
    if (generation !== this._generation) {
      stopTracks(stream);
      return false;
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
  ): NonNullable<PitchDetectionService['_session']> {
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

    const onTrackEnded = () => {
      // microphone unplugged or permission revoked
      this._zone.run(() => this.stop());
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        this._zone.run(() => this.stop());
      }
    };
    const onPageHide = () => this._zone.run(() => this.stop());
    const tracks = stream.getAudioTracks();
    tracks.forEach((track) => track.addEventListener('ended', onTrackEnded));
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    const intervalId = this._zone.runOutsideAngular(() =>
      setInterval(() => this._analyse(), ANALYSIS_INTERVAL_MS),
    );

    return {
      stream,
      nodes: [source, analyser, mute],
      analyser,
      buffer: new Float32Array(fftSize),
      decimated: decimate ? new Float32Array(fftSize / 2) : null,
      sampleRate: decimate ? context.sampleRate / 2 : context.sampleRate,
      intervalId,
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
    const smoothed = this._smoother.push(raw);
    const timestamp = performance.now();
    const rawReading = raw ? toReading(raw, timestamp) : null;
    const reading = smoothed ? toReading(smoothed, timestamp) : null;

    if (!rawReading && !reading && !this._reading()) {
      // silence and nothing displayed: no need to wake Angular up
      this._rawReading$.next(null);
      return;
    }
    this._zone.run(() => {
      this._rawReading$.next(rawReading);
      this._reading.set(reading);
      this._reading$.next(reading);
    });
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
): PitchReading {
  return {
    ...frequencyToNoteInfo(result.frequency),
    confidence: result.clarity,
    rms: result.rms,
    timestamp,
  };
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
