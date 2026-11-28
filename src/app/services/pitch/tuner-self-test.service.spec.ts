import { computed, signal } from '@angular/core';
import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import * as Tone from 'tone';
import { PlayerService } from '../player.service';
import { frequencyToNoteInfo, midiToFrequency } from './note-naming';
import {
  MicErrorKind,
  MicStatus,
  PITCH_MEDIA_DEVICES,
  PitchDetectionService,
  PitchReading,
} from './pitch-detection.service';
import {
  SELF_TEST_NOTES,
  TunerSelfTestService,
  evaluateSelfTestNote,
} from './tuner-self-test.service';

function readingAt(
  frequency: number,
  confidence = 0.95,
  timestamp = 0,
): PitchReading {
  return {
    ...frequencyToNoteInfo(frequency),
    confidence,
    rms: 0.1,
    timestamp,
    held: false,
  };
}

const repeat = <T>(value: T, times: number): T[] =>
  Array.from({ length: times }, () => value);

const detune = (frequency: number, cents: number) =>
  frequency * Math.pow(2, cents / 1200);

describe('evaluateSelfTestNote', () => {
  const C4 = 60;
  const c4 = midiToFrequency(60);

  it('correct when the expected note dominates, in tune and steady', () => {
    const result = evaluateSelfTestNote(C4, [
      null,
      null,
      ...repeat(readingAt(detune(c4, 4)), 20),
      readingAt(523), // an octave glitch here and there is fine
      ...repeat(null, 5),
    ]);
    expect(result.outcome).toBe('correct');
    expect(result.reason).toBeNull();
    expect(result.heard?.letterName).toBe('C4');
    expect(result.cents!).toBeCloseTo(4, 6);
    expect(result.spread!).toBeCloseTo(0, 6);
    expect(result.frames).toBe(21);
  });

  it("accepts the piano samples' measured offsets (up to ~+10 cents)", () => {
    const result = evaluateSelfTestNote(
      C4,
      [6, 8, 10, 9, 7, 8, 10, 9].map((c) => readingAt(detune(c4, c))),
    );
    expect(result.outcome).toBe('correct');
  });

  it('wrong when another note dominates (e.g. an octave error)', () => {
    const result = evaluateSelfTestNote(C4, [
      ...repeat(readingAt(523.3), 15),
      ...repeat(readingAt(261.6), 5),
    ]);
    expect(result.outcome).toBe('wrong');
    expect(result.reason).toBe('wrong-note');
    expect(result.heard?.letterName).toBe('C5');
  });

  it('wrong when the right note is systematically off by more than 20 cents', () => {
    const result = evaluateSelfTestNote(
      C4,
      repeat(readingAt(detune(c4, 40)), 20),
    );
    expect(result.outcome).toBe('wrong');
    expect(result.reason).toBe('off-pitch');
    expect(result.heard?.letterName).toBe('C4');
    expect(result.cents!).toBeCloseTo(40, 6);
    expect(
      evaluateSelfTestNote(C4, repeat(readingAt(detune(c4, -25)), 20)).reason,
    ).toBe('off-pitch');
  });

  it('wrong when the readings jump around', () => {
    const result = evaluateSelfTestNote(
      C4,
      [-40, 35, -30, 40, -45, 30, 0, -38, 42, 5].map((c) =>
        readingAt(detune(c4, c)),
      ),
    );
    expect(result.outcome).toBe('wrong');
    expect(result.reason).toBe('unsteady');
  });

  it('a tie, or no clear majority, is "unclear" rather than whichever note came first', () => {
    const tie = evaluateSelfTestNote(C4, [
      ...repeat(readingAt(c4), 8),
      ...repeat(readingAt(330), 8),
    ]);
    expect(tie.outcome).toBe('wrong');
    expect(tie.reason).toBe('unclear');
    expect(tie.heard).toBeNull();
    const scattered = evaluateSelfTestNote(C4, [
      ...repeat(readingAt(c4), 4),
      ...repeat(readingAt(330), 3),
      ...repeat(readingAt(392), 3),
    ]);
    expect(scattered.reason).toBe('unclear');
  });

  it('not heard when there are too few clear frames', () => {
    expect(evaluateSelfTestNote(C4, repeat(null, 40)).outcome).toBe(
      'not-heard',
    );
    expect(evaluateSelfTestNote(C4, repeat(readingAt(c4), 3)).outcome).toBe(
      'not-heard',
    );
    // unclear frames do not count
    expect(
      evaluateSelfTestNote(C4, repeat(readingAt(c4, 0.5), 30)).outcome,
    ).toBe('not-heard');
  });
});

describe('TunerSelfTestService (with fake player and microphone)', () => {
  let rawReading$: Subject<PitchReading | null>;
  let status: ReturnType<typeof signal<MicStatus>>;
  let error: ReturnType<typeof signal<MicErrorKind | null>>;
  let pitch: {
    status: typeof status;
    error: typeof error;
    isListening: () => boolean;
    start: jasmine.Spy;
    stop: jasmine.Spy;
    rawReading$: Subject<PitchReading | null>;
  };
  let player: {
    init: jasmine.Spy;
    loadInstrument: jasmine.Spy;
    playPart: jasmine.Spy;
    stopAndClearQueue: jasmine.Spy;
  };
  /** what the fake microphone "hears" for each played note (by default: the note itself) */
  let heardFor: (scientificName: string) => number | null;
  const noteFrequency = (name: string) =>
    midiToFrequency({ C4: 60, E4: 64, G4: 67, C5: 72 }[name]!);

  /** emits ~1.6 s worth of frames, timestamped like real captures relative to "now" */
  function emitNote(frequency: number | null, fromMs = 0) {
    const now = performance.now();
    for (let i = 0; i < 40; i++) {
      if (i * 40 < fromMs) continue;
      rawReading$.next(
        frequency ? readingAt(frequency, 0.95, now + i * 40) : null,
      );
    }
  }

  beforeEach(() => {
    rawReading$ = new Subject();
    heardFor = noteFrequency;
    status = signal<MicStatus>('idle');
    error = signal<MicErrorKind | null>(null);
    pitch = {
      status,
      error,
      isListening: computed(() => status() === 'listening'),
      start: jasmine.createSpy('start').and.callFake(async () => {
        status.set('listening');
        return true;
      }),
      stop: jasmine.createSpy('stop').and.callFake(() => status.set('idle')),
      rawReading$,
    };
    player = {
      init: jasmine.createSpy('init').and.resolveTo(undefined),
      loadInstrument: jasmine
        .createSpy('loadInstrument')
        .and.callFake(
          () => new Promise((resolve) => setTimeout(resolve, 3000)),
        ),
      playPart: jasmine
        .createSpy('playPart')
        .and.callFake(async (events: { notes: string }[]) => {
          emitNote(heardFor(events[0].notes));
          await new Promise((resolve) => setTimeout(resolve, 1600));
        }),
      stopAndClearQueue: jasmine.createSpy('stopAndClearQueue'),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: PitchDetectionService, useValue: pitch },
        { provide: PlayerService, useValue: player },
      ],
    });
  });

  it('preloads the piano, plays every test note, judges each one and releases the mic', fakeAsync(() => {
    const service = TestBed.inject(TunerSelfTestService);
    let results: any;
    service.run().then((r) => (results = r));
    // start() and init() are called synchronously (inside the user's tap)
    expect(pitch.start).toHaveBeenCalled();
    expect(player.init).toHaveBeenCalled();
    expect(service.state()).toBe('running');
    tick(100);
    expect(service.phase()).toBe('loading');
    // room noise while the piano is still downloading must not count for the first note
    emitNote(midiToFrequency(62));
    expect(player.playPart).not.toHaveBeenCalled();
    tick(20000);
    flush();
    expect(player.loadInstrument).toHaveBeenCalledOnceWith('piano');
    expect(
      player.playPart.calls.allArgs().map((args) => args[0][0].notes),
    ).toEqual([...SELF_TEST_NOTES]);
    expect(results.map((r: any) => r.outcome)).toEqual([
      'correct',
      'correct',
      'correct',
      'correct',
    ]);
    expect(service.state()).toBe('done');
    expect(pitch.stop).toHaveBeenCalled();
  }));

  it('only judges the steady part of each note (skips the onset)', fakeAsync(() => {
    player.playPart.and.callFake(async (events: { notes: string }[]) => {
      const now = performance.now();
      // the first 200 ms still ring with something else, then the right note
      for (let i = 0; i < 5; i++) {
        rawReading$.next(readingAt(415, 0.95, now + i * 40));
      }
      emitNote(noteFrequency(events[0].notes), 280);
      await new Promise((resolve) => setTimeout(resolve, 1600));
    });
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(20000);
    flush();
    expect(service.results().map((r) => r.outcome)).toEqual(
      SELF_TEST_NOTES.map(() => 'correct' as const),
    );
  }));

  it('reports wrong and unheard notes', fakeAsync(() => {
    heardFor = (name) =>
      name === 'E4' ? midiToFrequency(65) : name === 'G4' ? null : 330;
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(20000);
    flush();
    expect(service.results().map((r) => r.outcome)).toEqual([
      'wrong', // C4 played, E4 heard
      'wrong', // E4 played, F4 heard
      'not-heard',
      'wrong',
    ]);
    expect(service.results()[1].heard?.turkishName).toBe('Fa');
  }));

  it('keeps the mic on afterwards if the user had started it (even if it was still starting)', fakeAsync(() => {
    for (const initial of ['listening', 'starting'] as const) {
      pitch.stop.calls.reset();
      status.set(initial);
      const service = TestBed.inject(TunerSelfTestService);
      service.run();
      tick(20000);
      flush();
      expect(service.state()).toBe('done');
      expect(pitch.stop).not.toHaveBeenCalled();
    }
  }));

  it('reports a microphone problem', fakeAsync(() => {
    pitch.start.and.callFake(async () => {
      error.set('denied');
      status.set('error');
      return false;
    });
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    flush();
    expect(service.state()).toBe('mic-error');
    expect(player.playPart).not.toHaveBeenCalled();
  }));

  it('goes back to idle (no error) if starting the mic was cancelled', fakeAsync(() => {
    pitch.start.and.resolveTo(false);
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    flush();
    expect(service.state()).toBe('idle');
  }));

  it('stops with "mic-lost" when the microphone goes away mid-test', fakeAsync(() => {
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(3000 + 2300); // loaded, first note done
    status.set('error'); // e.g. app switched / mic unplugged
    error.set('interrupted');
    tick(20000);
    flush();
    expect(service.state()).toBe('mic-lost');
    expect(player.playPart.calls.count()).toBeLessThan(SELF_TEST_NOTES.length);
    expect(player.stopAndClearQueue).toHaveBeenCalled();
  }));

  it('never hangs: a failed piano load ends in "error"', fakeAsync(() => {
    player.loadInstrument.and.rejectWith(new Error('network'));
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(1000);
    flush();
    expect(service.state()).toBe('error');
    expect(pitch.stop).toHaveBeenCalled();
  }));

  it('never hangs: a note that never finishes (audio stuck) times out into "error"', fakeAsync(() => {
    player.playPart.and.returnValue(new Promise(() => undefined));
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(3000 + 6000);
    expect(service.state()).toBe('running');
    tick(2000);
    flush();
    expect(service.state()).toBe('error');
    expect(player.stopAndClearQueue).toHaveBeenCalled();
  }));

  it('cancel() during the piano download stops everything and never plays a note', fakeAsync(() => {
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(1000);
    service.cancel();
    expect(player.stopAndClearQueue).toHaveBeenCalled();
    expect(pitch.stop).toHaveBeenCalled();
    expect(service.state()).toBe('idle');
    tick(20000);
    flush();
    expect(player.playPart).not.toHaveBeenCalled();
    expect(service.state()).toBe('idle');
  }));
});

/**
 * The real thing minus the air: the app's real PlayerService piano (real samples, real Tone.js
 * context) is routed into a MediaStream that stands in for the microphone, and the real
 * PitchDetectionService listens to it.
 */
describe('TunerSelfTestService (real piano -> real detector, no speaker/air)', () => {
  it('hears every note of the self-test correctly', async () => {
    const rawContext = Tone.getContext().rawContext as unknown as AudioContext;
    const tap = rawContext.createMediaStreamDestination();
    const toneDestination = Tone.getDestination() as unknown as {
      output: { connect(node: unknown): void; disconnect(node: unknown): void };
    };
    toneDestination.output.connect(tap);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PITCH_MEDIA_DEVICES,
          useValue: () => ({ getUserMedia: async () => tap.stream }),
        },
      ],
    });
    const service = TestBed.inject(TunerSelfTestService);
    try {
      const results = await service.run();
      console.log(
        `[self-test e2e] ${results!
          .map(
            (r) =>
              `${r.expected.letterName}: ${r.outcome} (${r.heard?.letterName} ${r.cents?.toFixed(1)} cents, spread ${r.spread?.toFixed(1)}, ${r.frames} frames)`,
          )
          .join(' | ')}`,
      );
      expect(results!.map((r) => r.outcome)).toEqual(
        SELF_TEST_NOTES.map(() => 'correct' as const),
      );
      expect(results!.every((r) => Math.abs(r.cents!) < 10)).toBeTrue();
      expect(TestBed.inject(PitchDetectionService).status()).toBe('idle');
    } finally {
      toneDestination.output.disconnect(tap);
    }
  }, 60000);
});
