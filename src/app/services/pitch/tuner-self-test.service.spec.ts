import { signal } from '@angular/core';
import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { Subject } from 'rxjs';
import * as Tone from 'tone';
import { PlayerService } from '../player.service';
import { frequencyToNoteInfo, midiToFrequency } from './note-naming';
import {
  PITCH_MEDIA_DEVICES,
  PitchDetectionService,
  PitchReading,
} from './pitch-detection.service';
import {
  SELF_TEST_NOTES,
  TunerSelfTestService,
  evaluateSelfTestNote,
} from './tuner-self-test.service';

function readingAt(frequency: number, confidence = 0.95): PitchReading {
  return {
    ...frequencyToNoteInfo(frequency),
    confidence,
    rms: 0.1,
    timestamp: 0,
  };
}

const repeat = <T>(value: T, times: number): T[] =>
  Array.from({ length: times }, () => value);

describe('evaluateSelfTestNote', () => {
  const C4 = 60;

  it('correct when the expected note dominates', () => {
    const result = evaluateSelfTestNote(C4, [
      null,
      null,
      ...repeat(readingAt(262), 20),
      readingAt(523), // an octave glitch here and there is fine
      ...repeat(null, 5),
    ]);
    expect(result.outcome).toBe('correct');
    expect(result.heard?.letterName).toBe('C4');
    expect(result.cents!).toBeCloseTo(frequencyToNoteInfo(262).cents, 6);
    expect(result.frames).toBe(21);
  });

  it('wrong when another note dominates (e.g. an octave error)', () => {
    const result = evaluateSelfTestNote(C4, [
      ...repeat(readingAt(523.3), 15),
      ...repeat(readingAt(261.6), 5),
    ]);
    expect(result.outcome).toBe('wrong');
    expect(result.heard?.letterName).toBe('C5');
    expect(result.heard?.turkishName).toBe('Do');
  });

  it('not heard when there are too few clear frames', () => {
    expect(evaluateSelfTestNote(C4, repeat(null, 40)).outcome).toBe(
      'not-heard',
    );
    expect(evaluateSelfTestNote(C4, repeat(readingAt(261.6), 3)).outcome).toBe(
      'not-heard',
    );
    // unclear frames do not count
    expect(
      evaluateSelfTestNote(C4, repeat(readingAt(261.6, 0.5), 30)).outcome,
    ).toBe('not-heard');
  });
});

describe('TunerSelfTestService (with fake player and microphone)', () => {
  let rawReading$: Subject<PitchReading | null>;
  let pitch: {
    isListening: ReturnType<typeof signal<boolean>>;
    start: jasmine.Spy;
    stop: jasmine.Spy;
    rawReading$: Subject<PitchReading | null>;
  };
  let player: {
    init: jasmine.Spy;
    playPart: jasmine.Spy;
    stopAndClearQueue: jasmine.Spy;
  };
  /** what the fake microphone "hears" for each played note (by default: the note itself) */
  let heardFor: (scientificName: string) => number | null;

  beforeEach(() => {
    rawReading$ = new Subject();
    heardFor = (name) =>
      midiToFrequency(
        {
          C4: 60,
          E4: 64,
          G4: 67,
          C5: 72,
        }[name]!,
      );
    pitch = {
      isListening: signal(false),
      start: jasmine.createSpy('start').and.resolveTo(true),
      stop: jasmine.createSpy('stop'),
      rawReading$,
    };
    player = {
      init: jasmine.createSpy('init').and.resolveTo(undefined),
      playPart: jasmine
        .createSpy('playPart')
        .and.callFake(async (events: { notes: string }[]) => {
          const frequency = heardFor(events[0].notes);
          for (let i = 0; i < 30; i++) {
            rawReading$.next(frequency ? readingAt(frequency) : null);
          }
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

  it('plays every test note, judges each one and releases the mic afterwards', fakeAsync(() => {
    const service = TestBed.inject(TunerSelfTestService);
    let results: any;
    service.run().then((r) => (results = r));
    // start() and init() are called synchronously (inside the user's tap)
    expect(pitch.start).toHaveBeenCalled();
    expect(player.init).toHaveBeenCalled();
    expect(service.state()).toBe('running');
    tick(20000);
    flush();
    expect(player.playPart).toHaveBeenCalledTimes(SELF_TEST_NOTES.length);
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

  it('keeps the mic on afterwards if the tuner was already running', fakeAsync(() => {
    pitch.isListening.set(true);
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(20000);
    flush();
    expect(pitch.stop).not.toHaveBeenCalled();
  }));

  it('reports a microphone problem', fakeAsync(() => {
    pitch.start.and.resolveTo(false);
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    flush();
    expect(service.state()).toBe('mic-error');
    expect(player.playPart).not.toHaveBeenCalled();
  }));

  it('cancel() stops playing and listening', fakeAsync(() => {
    const service = TestBed.inject(TunerSelfTestService);
    service.run();
    tick(100);
    service.cancel();
    expect(player.stopAndClearQueue).toHaveBeenCalled();
    expect(pitch.stop).toHaveBeenCalled();
    expect(service.state()).toBe('idle');
    tick(20000);
    flush();
    expect(player.playPart).toHaveBeenCalledTimes(1);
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
              `${r.expected.letterName}: ${r.outcome} (${r.heard?.letterName} ${r.cents?.toFixed(1)} cents, ${r.frames} frames)`,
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
