import { NgZone } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  MIC_CONSTRAINTS,
  MIN_READING_CONFIDENCE,
  PITCH_AUDIO_CONTEXT,
  PITCH_MEDIA_DEVICES,
  PitchAudioContext,
  PitchDetectionService,
  PitchReading,
  START_RUNNING_TIMEOUT_MS,
  mapGetUserMediaError,
} from './pitch-detection.service';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A "microphone" made from a Web Audio oscillator: the real service pipeline
 * (MediaStream -> MediaStreamAudioSourceNode -> AnalyserNode -> polling -> YIN -> smoothing)
 * runs unchanged, only getUserMedia is replaced.
 */
class FakeMicrophone {
  readonly context = new AudioContext();
  readonly oscillator = this.context.createOscillator();
  readonly overtone = this.context.createOscillator();
  readonly gain = this.context.createGain();
  readonly destination = this.context.createMediaStreamDestination();
  readonly getUserMedia = jasmine
    .createSpy('getUserMedia')
    .and.callFake(async () => this.destination.stream);

  constructor(frequency: number) {
    this.oscillator.frequency.value = frequency;
    this.overtone.frequency.value = frequency * 2;
    const overtoneGain = this.context.createGain();
    overtoneGain.gain.value = 0.6;
    this.gain.gain.value = 0.3;
    this.oscillator.connect(this.gain);
    this.overtone.connect(overtoneGain).connect(this.gain);
    this.gain.connect(this.destination);
    this.oscillator.start();
    this.overtone.start();
  }

  setFrequency(frequency: number) {
    this.oscillator.frequency.value = frequency;
    this.overtone.frequency.value = frequency * 2;
  }

  silence() {
    this.gain.gain.value = 0;
  }

  async close() {
    await this.context.close();
  }
}

/**
 * Waits until the reading matches, then a little longer so the analysis window no longer contains
 * the onset (the first ~2 frames after a change mix old and new signal), and returns the then
 * current, steady reading.
 */
async function waitForReading(
  service: PitchDetectionService,
  predicate: (reading: PitchReading) => boolean,
  timeoutMs = 3000,
): Promise<PitchReading | null> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const reading = service.reading();
    if (reading && predicate(reading)) {
      await wait(300);
      return service.reading();
    }
    await wait(40);
  }
  return service.reading();
}

describe('PitchDetectionService', () => {
  let mic: FakeMicrophone;
  let analysisContext: AudioContext;

  function setup(
    getMediaDevices: () => Pick<MediaDevices, 'getUserMedia'> | undefined,
    getContext: () => PitchAudioContext = () =>
      analysisContext as unknown as PitchAudioContext,
  ) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: PITCH_MEDIA_DEVICES, useValue: getMediaDevices },
        { provide: PITCH_AUDIO_CONTEXT, useValue: getContext },
      ],
    });
    return TestBed.inject(PitchDetectionService);
  }

  beforeEach(() => {
    mic = new FakeMicrophone(440);
    analysisContext = new AudioContext();
  });

  afterEach(async () => {
    await mic.close();
    await analysisContext.close();
  });

  it('opens the mic without voice processing and reports the live note', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    expect(service.status()).toBe('idle');

    expect(await service.start()).toBeTrue();
    expect(service.status()).toBe('listening');
    expect(service.isListening()).toBeTrue();
    expect(mic.getUserMedia).toHaveBeenCalledOnceWith(MIC_CONSTRAINTS);
    expect(MIC_CONSTRAINTS.audio).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });

    // (the very first frames may still contain the silence from before the mic opened)
    const a4 = await waitForReading(
      service,
      (r) => r.letterName === 'A4' && r.confidence > 0.9,
    );
    expect(a4).not.toBeNull();
    expect(a4!.turkishName).toBe('La');
    expect(a4!.midi).toBe(69);
    expect(Math.abs(a4!.cents)).toBeLessThan(2);
    expect(a4!.confidence).toBeGreaterThan(0.9);

    mic.setFrequency(261.63);
    const c4 = await waitForReading(service, (r) => r.letterName === 'C4');
    expect(c4!.turkishName).toBe('Do');
    expect(Math.abs(c4!.cents)).toBeLessThan(2);

    // 25 cents sharp D4
    mic.setFrequency(293.66 * Math.pow(2, 25 / 1200));
    const d4 = await waitForReading(
      service,
      (r) => r.letterName === 'D4' && r.cents > 20,
    );
    expect(d4!.cents).toBeCloseTo(25, 0);

    service.stop();
  });

  it('emits raw readings ~25 times per second and smoothed ones via reading$', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    const raw: (PitchReading | null)[] = [];
    const smoothed: (PitchReading | null)[] = [];
    const subscriptions = [
      service.rawReading$.subscribe((r) => raw.push(r)),
      service.reading$.subscribe((r) => smoothed.push(r)),
    ];
    await service.start();
    await wait(1000);
    service.stop();
    subscriptions.forEach((s) => s.unsubscribe());

    expect(raw.length).toBeGreaterThanOrEqual(12); // ~25 on an idle machine
    expect(raw.length).toBeLessThanOrEqual(30);
    const heard = raw.filter((r): r is PitchReading => !!r);
    expect(heard.length).toBeGreaterThan(raw.length * 0.7);
    const stray = raw
      .map((r, i) =>
        r && r.letterName !== 'A4'
          ? `#${i} ${r.letterName} ${r.frequency.toFixed(1)} c=${r.confidence.toFixed(2)} rms=${r.rms.toFixed(3)}`
          : null,
      )
      .filter((x) => x);
    expect(stray.length).withContext(stray.join(' | ')).toBe(0);
    expect(smoothed.map((r) => r?.letterName ?? null)).toContain('A4');
    expect(smoothed[smoothed.length - 1]).toBeNull(); // stop() clears the reading
  });

  it('reports nothing for silence', async () => {
    mic.silence();
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    await service.start();
    await wait(500);
    expect(service.reading()).toBeNull();
    service.stop();
  });

  it('stop() releases the microphone tracks and resets the state', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    await service.start();
    await waitForReading(service, () => true);
    const tracks = mic.destination.stream.getTracks();
    expect(tracks.every((t) => t.readyState === 'live')).toBeTrue();

    service.stop();
    expect(tracks.every((t) => t.readyState === 'ended')).toBeTrue();
    expect(service.status()).toBe('idle');
    expect(service.reading()).toBeNull();
    await wait(200);
    expect(service.reading()).toBeNull(); // analysis loop is gone
  });

  it('start() is idempotent', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    const [a, b] = await Promise.all([service.start(), service.start()]);
    expect(a && b).toBeTrue();
    expect(await service.start()).toBeTrue();
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
    service.stop();
  });

  it('stop() during the permission prompt releases the stream once it arrives', async () => {
    let grant!: (stream: MediaStream) => void;
    const service = setup(() => ({
      getUserMedia: () =>
        new Promise<MediaStream>((resolve) => (grant = resolve)),
    }));
    const started = service.start();
    expect(service.status()).toBe('starting');
    service.stop();
    grant(mic.destination.stream);
    expect(await started).toBeFalse();
    expect(service.status()).toBe('idle');
    expect(
      mic.destination.stream.getTracks().every((t) => t.readyState === 'ended'),
    ).toBeTrue();
  });

  it('stops by itself when the page is hidden (phone locked, app switched) and says why', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    await service.start();
    window.dispatchEvent(new Event('pagehide'));
    expect(service.status()).toBe('error');
    expect(service.error()).toBe('interrupted');
    expect(service.isListening()).toBeFalse();
    expect(
      mic.destination.stream.getTracks().every((t) => t.readyState === 'ended'),
    ).toBeTrue();
    // stop() / clearError() reset it, e.g. when the page is shown again
    service.clearError();
    expect(service.status()).toBe('idle');
    expect(service.error()).toBeNull();
  });

  it('reports a disconnected microphone', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    await service.start();
    mic.destination.stream
      .getAudioTracks()
      .forEach((t) => t.dispatchEvent(new Event('ended')));
    expect(service.status()).toBe('error');
    expect(service.error()).toBe('disconnected');
  });

  it('fails with audio-blocked if the audio system cannot be started (no tap, iOS interruption)', async () => {
    const suspended = {
      sampleRate: 48000,
      state: 'suspended',
      destination: null,
      resume: () => new Promise<void>(() => undefined), // never settles, like a blocked context
      createMediaStreamSource: () => {
        throw new Error('must not be reached');
      },
      createAnalyser: () => {
        throw new Error('must not be reached');
      },
      createGain: () => {
        throw new Error('must not be reached');
      },
    } as unknown as PitchAudioContext;
    const service = setup(
      () => ({ getUserMedia: mic.getUserMedia }),
      () => suspended,
    );
    expect(await service.start()).toBeFalse();
    expect(service.error()).toBe('audio-blocked');
    expect(
      mic.destination.stream.getTracks().every((t) => t.readyState === 'ended'),
    ).toBeTrue();
  });

  /** The real analysis context, but reporting `state` as `reportedState` while `override` is true. */
  function flakyContext(reportedState: string) {
    const control = { override: true };
    const context = {
      get sampleRate() {
        return analysisContext.sampleRate;
      },
      get state() {
        return control.override ? reportedState : analysisContext.state;
      },
      get destination() {
        return analysisContext.destination;
      },
      resume: () => analysisContext.resume(),
      createMediaStreamSource: (s: MediaStream) =>
        analysisContext.createMediaStreamSource(s),
      createAnalyser: () => analysisContext.createAnalyser(),
      createGain: () => analysisContext.createGain(),
    } as unknown as PitchAudioContext;
    return { context, control };
  }

  it('tolerates the audio system briefly reporting suspended/interrupted after the mic opens (iOS)', async () => {
    const { context, control } = flakyContext('interrupted');
    const service = setup(
      () => ({ getUserMedia: mic.getUserMedia }),
      () => context,
    );
    setTimeout(() => (control.override = false), 1200);
    expect(await service.start()).toBeTrue();
    expect(service.status()).toBe('listening');
    expect(service.error()).toBeNull();
    const reading = await waitForReading(service, (r) => r.letterName === 'A4');
    expect(reading?.letterName).toBe('A4');
    service.stop();
  });

  it('fails with audio-blocked only if the audio system stays suspended', async () => {
    const { context } = flakyContext('suspended');
    const service = setup(
      () => ({ getUserMedia: mic.getUserMedia }),
      () => context,
    );
    const startedAt = performance.now();
    expect(await service.start()).toBeFalse();
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(
      START_RUNNING_TIMEOUT_MS - 50,
    );
    expect(service.error()).toBe('audio-blocked');
    expect(
      mic.destination.stream.getTracks().every((t) => t.readyState === 'ended'),
    ).toBeTrue();
  });

  it('does not start listening if the app was hidden while waiting for the audio system', async () => {
    const { context, control } = flakyContext('suspended');
    const service = setup(
      () => ({ getUserMedia: mic.getUserMedia }),
      () => context,
    );
    setTimeout(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      control.override = false;
    }, 300);
    try {
      expect(await service.start()).toBeFalse();
      expect(service.error()).toBe('interrupted');
      expect(service.isListening()).toBeFalse();
      expect(
        mic.destination.stream
          .getTracks()
          .every((t) => t.readyState === 'ended'),
      ).toBeTrue();
    } finally {
      delete (document as any).visibilityState;
    }
    expect(document.visibilityState).toBe('visible');
  });

  it('stops with "interrupted" when the audio system gets suspended while listening', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    await service.start();
    await analysisContext.suspend();
    await wait(1500);
    expect(service.status()).toBe('error');
    expect(service.error()).toBe('interrupted');
  });

  it('reports "nothing heard" (not the last, frozen buffer) while the audio system is briefly suspended', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    await service.start();
    const heard = await waitForReading(service, (r) => r.letterName === 'A4');
    expect(heard).not.toBeNull();
    const whileSuspended: (PitchReading | null)[] = [];
    let suspended = false;
    const sub = service.rawReading$.subscribe((r) => {
      if (suspended) {
        whileSuspended.push(r);
      }
    });
    await analysisContext.suspend();
    suspended = true;
    await wait(500);
    suspended = false;
    sub.unsubscribe();
    expect(whileSuspended.length).toBeGreaterThan(5);
    expect(whileSuspended.every((r) => r === null)).toBeTrue();
    expect(service.isListening()).toBeTrue(); // not yet given up (that takes a second)
    await analysisContext.resume();
    const again = await waitForReading(service, (r) => r.letterName === 'A4');
    expect(again).not.toBeNull();
    service.stop();
  });

  it('timestamps readings at capture time; raw readings are never held', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    const raw: PitchReading[] = [];
    const sub = service.rawReading$.subscribe((r) => r && raw.push(r));
    await service.start();
    await wait(600);
    sub.unsubscribe();
    service.stop();
    expect(raw.length).toBeGreaterThan(5);
    expect(raw.every((r) => !r.held)).toBeTrue();
    for (let i = 1; i < raw.length; i++) {
      expect(raw[i].timestamp).toBeGreaterThan(raw[i - 1].timestamp);
    }
    expect(raw[raw.length - 1].timestamp).toBeLessThanOrEqual(
      performance.now(),
    );
    expect(raw.every((r) => r.confidence >= MIN_READING_CONFIDENCE)).toBeTrue();
  });

  it('emits everything inside the Angular zone', async () => {
    const service = setup(() => ({ getUserMedia: mic.getUserMedia }));
    const zones: boolean[] = [];
    const sub = service.rawReading$.subscribe(() =>
      zones.push(NgZone.isInAngularZone()),
    );
    mic.silence(); // silent frames too
    await service.start();
    await wait(300);
    sub.unsubscribe();
    service.stop();
    expect(zones.length).toBeGreaterThan(3);
    expect(zones.every((z) => z)).toBeTrue();
  });

  it('stop() clears a previous error', async () => {
    const service = setup(() => ({
      getUserMedia: () =>
        Promise.reject(new DOMException('denied', 'NotAllowedError')),
    }));
    await service.start();
    expect(service.error()).toBe('denied');
    service.stop();
    expect(service.error()).toBeNull();
    expect(service.status()).toBe('idle');
  });

  it('reports a denied permission', async () => {
    const service = setup(() => ({
      getUserMedia: () =>
        Promise.reject(new DOMException('denied', 'NotAllowedError')),
    }));
    expect(await service.start()).toBeFalse();
    expect(service.status()).toBe('error');
    expect(service.error()).toBe('denied');

    // a later successful start clears the error
    TestBed.resetTestingModule();
    const service2 = setup(() => ({ getUserMedia: mic.getUserMedia }));
    expect(await service2.start()).toBeTrue();
    expect(service2.error()).toBeNull();
    service2.stop();
  });

  it('reports a browser without microphone support', async () => {
    const service = setup(() => undefined);
    expect(service.isSupported()).toBeFalse();
    expect(await service.start()).toBeFalse();
    expect(service.error()).toBe('unsupported');
  });

  it('maps getUserMedia errors', () => {
    const error = (name: string) => new DOMException('x', name);
    expect(mapGetUserMediaError(error('NotAllowedError'))).toBe('denied');
    expect(mapGetUserMediaError(error('SecurityError'))).toBe('denied');
    expect(mapGetUserMediaError(error('NotFoundError'))).toBe('no-device');
    expect(mapGetUserMediaError(error('OverconstrainedError'))).toBe(
      'no-device',
    );
    expect(mapGetUserMediaError(error('NotReadableError'))).toBe('busy');
    expect(mapGetUserMediaError(new Error('?'))).toBe('unknown');
    expect(mapGetUserMediaError(null)).toBe('unknown');
  });

  it('works with the default context (the Tone.js context PlayerService plays through)', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PITCH_MEDIA_DEVICES,
          useValue: () => ({ getUserMedia: mic.getUserMedia }),
        },
      ],
    });
    const service = TestBed.inject(PitchDetectionService);
    expect(await service.start()).toBeTrue();
    const reading = await waitForReading(
      service,
      (r) => r.letterName === 'A4' && r.confidence > 0.9,
    );
    expect(reading?.letterName).toBe('A4');
    expect(Math.abs(reading!.cents)).toBeLessThan(2);
    service.stop();
  });
});
