import { TestBed } from '@angular/core/testing';
import { Subscription } from 'rxjs';
import * as Tone from 'tone';
import { PlayerService } from '../player.service';
import {
  PITCH_MEDIA_DEVICES,
  PitchDetectionService,
} from './pitch-detection.service';
import { SING_TOLERANCE_CENTS, SingJudge, SingResult } from './sing-judge';
import { synthVoice } from './testing/voice-signals';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The real thing minus the air, in real time: the app's real PlayerService plays the piano note
 * (real samples, real Tone.js), its output is routed into the MediaStream that stands in for the
 * microphone (as loud as a speaker right at the microphone), the real PitchDetectionService
 * listens, and the judge is fed exactly like the exercise page feeds it. A synthesized voice can be
 * added to the same "microphone".
 */
describe('Söyle end to end (real piano → real detector → judge, no speaker/air)', () => {
  let rawContext: AudioContext;
  let tap: MediaStreamAudioDestinationNode;
  let toneDestination: {
    output: { connect(node: unknown): void; disconnect(node: unknown): void };
  };
  let player: PlayerService;
  let pitch: PitchDetectionService;
  let judge: SingJudge;
  let results: { result: SingResult; time: number }[];
  let subscription: Subscription;
  let heardDuringPlayback: number;

  beforeEach(async () => {
    rawContext = Tone.getContext().rawContext as unknown as AudioContext;
    tap = rawContext.createMediaStreamDestination();
    toneDestination =
      Tone.getDestination() as unknown as typeof toneDestination;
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
    player = TestBed.inject(PlayerService);
    pitch = TestBed.inject(PitchDetectionService);
    await player.init();
    await player.loadInstrument('piano');
    expect(await pitch.start()).toBeTrue();

    judge = new SingJudge({
      targetPitchClass: 4, // E
      toleranceCents: SING_TOLERANCE_CENTS.medium,
    });
    results = [];
    heardDuringPlayback = 0;
    subscription = pitch.rawReading$.subscribe((reading) => {
      const audibleUntil = player.getAudibleUntil();
      if (audibleUntil === Infinity && reading && reading.midi % 12 === 4) {
        heardDuringPlayback++;
      }
      const time = reading?.timestamp ?? performance.now();
      const result = judge.push({ time, reading }, audibleUntil);
      if (result) {
        results.push({ result, time });
      }
    });
  }, 30000); // loading the piano samples can be slow while other specs run

  afterEach(() => {
    subscription.unsubscribe();
    pitch.stop();
    toneDestination.output.disconnect(tap);
  });

  /** Plays E3 like a "Duyduğunu Söyle" question; resolves when PlayerService says it finished. */
  async function playQuestion(): Promise<number> {
    const playing = player.playPart(
      [{ notes: 'E3', duration: 1.5, velocity: 0.8 }],
      'piano',
    );
    await wait(50);
    expect(player.getAudibleUntil()).toBe(Infinity);
    await playing;
    const audibleUntil = player.getAudibleUntil();
    const remaining = audibleUntil - performance.now();
    // the note's release (1 s) plus Tone's look-ahead and the reported output latency
    expect(remaining).toBeGreaterThan(800);
    expect(remaining).toBeLessThan(1800);
    return audibleUntil;
  }

  /** A sung note into the "microphone" (not to the speakers). */
  function sing(midi: number, seconds: number): AudioBufferSourceNode {
    const samples = synthVoice({
      midi,
      seconds,
      sampleRate: rawContext.sampleRate,
      amplitude: 0.3,
    });
    const buffer = rawContext.createBuffer(
      1,
      samples.length,
      rawContext.sampleRate,
    );
    buffer.copyToChannel(samples, 0);
    const source = rawContext.createBufferSource();
    source.buffer = buffer;
    source.connect(tap);
    source.start();
    return source;
  }

  async function waitUntil(time: number): Promise<void> {
    await wait(Math.max(0, time - performance.now()));
  }

  it("the target note's own piano sound and tail are never judged", async () => {
    const audibleUntil = await playQuestion();
    await waitUntil(audibleUntil + 3000);
    console.log(
      `[sing e2e] tail only: ${heardDuringPlayback} E frames during playback, phase afterwards: ${judge.phase}`,
    );
    expect(heardDuringPlayback).toBeGreaterThan(20); // the "microphone" really heard the piano
    expect(results).toEqual([]);
    expect(judge.phase).toBe('ready'); // "Şimdi söyle!" (the tail was over), nothing judged
  }, 20000);

  it('the piano tail, then the user sings E (another octave): correct, from the voice', async () => {
    const audibleUntil = await playQuestion();
    await waitUntil(audibleUntil + 900);
    const voiceStart = performance.now();
    const voice = sing(40, 1.5); // E2
    await wait(2500);
    voice.disconnect();
    console.log(
      `[sing e2e] tail + E2: ${results.map((r) => `${r.result.kind} after ${Math.round(r.time - voiceStart)} ms`).join(', ')}`,
    );
    expect(results.map((r) => r.result.kind)).toEqual(['correct']);
    expect(results[0].time - voiceStart).toBeGreaterThan(450);
    const result = results[0].result;
    if (result.kind === 'correct') {
      expect(result.sungMidi).toBe(40);
    }
  }, 20000);

  it('a failure in the "how long is it audible" bookkeeping never silences the note, and blocks judging longer', async () => {
    spyOn<any>(player, '_noteTriggered').and.throwError('bookkeeping bug');
    spyOn(console, 'error');
    const playing = player.playPart(
      [{ notes: 'E3', duration: 1.5, velocity: 0.8 }],
      'piano',
    );
    await playing;
    expect(heardDuringPlayback).toBeGreaterThan(20); // the note still sounded
    // 5 s from the note's start (a normal note ends 0.8-1.8 s after playPart resolves)
    expect(player.getAudibleUntil() - performance.now()).toBeGreaterThan(2500);
  }, 20000);

  it('the piano tail, then the user sings F: wrong note', async () => {
    const audibleUntil = await playQuestion();
    await waitUntil(audibleUntil + 900);
    const voice = sing(53, 2.5); // F3
    await wait(3200);
    voice.disconnect();
    expect(results.map((r) => r.result.kind)).toEqual(['wrong-note']);
    const result = results[0].result;
    if (result.kind === 'wrong-note') {
      expect(result.sungPitchClass).toBe(5);
    }
  }, 20000);
});
