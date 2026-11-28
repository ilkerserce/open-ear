import * as Tone from 'tone';
import { NOTE_RELEASE_SECONDS } from '../player.service';
import {
  SING_TOLERANCE_CENTS,
  SingFrame,
  SingJudge,
  SingResult,
  SingTolerance,
} from './sing-judge';
import {
  analyseLikeTheService,
  mixInto,
  roomNoise,
  synthVoice,
  withRoomEcho,
} from './testing/voice-signals';

/**
 * The judge on audio instead of hand-made readings: synthesized singing (harmonics, vibrato,
 * jitter, breath) and the app's real piano note (rendered with Tone.js exactly like PlayerService
 * plays it), mixed as a phone microphone in a room would hear them, analysed like
 * PitchDetectionService does, then judged.
 */
const SAMPLE_RATE = 48000;
const START_MS = 100_000; // frame times are performance.now()-like
const E = 4;

/**
 * Like a question of "Duyduğunu Söyle": E3 for 1.5 s, velocity 0.8. It starts after 0.6 s of
 * room noise, so a judge that knew nothing about the playback would be "ready" when it starts
 * (see the control test).
 */
const NOTE = 'E3';
const NOTE_START = 0.6;
const NOTE_SECONDS = 1.5;
/** What PlayerService.getAudibleUntil() reports once the note was triggered (no output latency here). */
const AUDIBLE_UNTIL_MS =
  START_MS + (NOTE_START + NOTE_SECONDS + NOTE_RELEASE_SECONDS) * 1000;

let pianoNote: Float32Array;

async function renderPianoNote(seconds: number): Promise<Float32Array> {
  const response = await fetch(
    new URL(`samples/piano/${NOTE}.mp3`, document.baseURI).href,
  );
  expect(response.ok).withContext('piano sample served by karma').toBeTrue();
  const decoded = await new OfflineAudioContext(
    1,
    1,
    SAMPLE_RATE,
  ).decodeAudioData(await response.arrayBuffer());
  const rendered = await Tone.Offline(
    () => {
      const sampler = new Tone.Sampler({
        urls: { [NOTE]: decoded },
        release: NOTE_RELEASE_SECONDS,
      }).toDestination();
      sampler.triggerAttackRelease(NOTE, NOTE_SECONDS, NOTE_START, 0.8);
    },
    seconds,
    1,
    SAMPLE_RATE,
  );
  return rendered.getChannelData(0);
}

interface Scene {
  seconds: number;
  /** Loudspeaker → microphone gain of the piano (1 = speaker right at the microphone). */
  pianoGain?: number;
  voices?: {
    at: number;
    midi: number | ((s: number) => number);
    seconds: number;
    seed?: number;
    vibratoCents?: number;
    amplitude?: number;
  }[];
}

function microphone(scene: Scene): Float32Array {
  const n = Math.round(scene.seconds * SAMPLE_RATE);
  const speaker = new Float32Array(n);
  if (scene.pianoGain) {
    mixInto(speaker, pianoNote, 0, SAMPLE_RATE, scene.pianoGain);
  }
  for (const voice of scene.voices ?? []) {
    mixInto(
      speaker,
      synthVoice({
        midi: voice.midi,
        seconds: voice.seconds,
        sampleRate: SAMPLE_RATE,
        seed: voice.seed,
        vibratoCents: voice.vibratoCents,
        amplitude: voice.amplitude,
      }),
      voice.at,
      SAMPLE_RATE,
    );
  }
  const mic = withRoomEcho(speaker, SAMPLE_RATE);
  mixInto(mic, roomNoise(scene.seconds, SAMPLE_RATE), 0, SAMPLE_RATE);
  return mic;
}

function judge(
  frames: SingFrame[],
  options: {
    tolerance?: SingTolerance;
    target?: number;
    /** performance.now()-like time until which the app's own sound is audible */
    audibleUntil?: (t: number) => number;
  } = {},
): { results: SingResult[]; resultTimes: number[]; judge: SingJudge } {
  const j = new SingJudge({
    targetPitchClass: options.target ?? E,
    toleranceCents: SING_TOLERANCE_CENTS[options.tolerance ?? 'easy'],
  });
  const audibleUntil = options.audibleUntil ?? (() => 0);
  const results: SingResult[] = [];
  const resultTimes: number[] = [];
  for (const frame of frames) {
    const result = j.push(frame, audibleUntil(frame.time));
    if (result) {
      results.push(result);
      resultTimes.push(frame.time);
    }
  }
  return { results, resultTimes, judge: j };
}

/** How the app reports its playback: "playing" while the note is scheduled, then the end incl. release. */
function appPlayback(audibleUntilMs = AUDIBLE_UNTIL_MS) {
  return (t: number) =>
    t < START_MS + (NOTE_START + NOTE_SECONDS) * 1000
      ? Infinity
      : audibleUntilMs;
}

const kinds = (results: SingResult[]) => results.map((r) => r.kind);

describe('SingJudge on synthesized singing', () => {
  /** Singing after 1 s of room noise, judged without any playback. */
  function sing(
    midi: number | ((s: number) => number),
    seconds: number,
    tolerance: SingTolerance,
    vibratoCents = 30,
  ) {
    const scene: Scene = {
      seconds: seconds + 3,
      voices: [{ at: 1, midi, seconds, vibratoCents }],
    };
    return judge(
      analyseLikeTheService(microphone(scene), SAMPLE_RATE, START_MS),
      {
        tolerance,
      },
    );
  }

  for (const [name, midi] of [
    ['E2', 40],
    ['E3', 52],
    ['E4', 64],
    ['E5', 76],
  ] as const) {
    it(`${name} with ±30 cents vibrato is right for E on "Zor" (octave-agnostic)`, () => {
      const { results } = sing(midi, 1.5, 'hard');
      expect(kinds(results)).toEqual(['correct']);
      const result = results[0];
      if (result.kind === 'correct') {
        expect(result.sungMidi).toBe(midi);
        expect(Math.abs(result.centsFromTarget)).toBeLessThan(8);
      }
    });
  }

  const toleranceCases: [SingTolerance, number, SingResult['kind']][] = [
    ['easy', 40, 'correct'],
    ['easy', -40, 'correct'],
    ['easy', 65, 'wrong-note'],
    ['medium', 20, 'correct'],
    ['medium', -20, 'correct'],
    ['medium', 42, 'off-pitch'],
    ['medium', -42, 'off-pitch'],
    ['hard', 8, 'correct'],
    ['hard', -8, 'correct'],
    ['hard', 25, 'off-pitch'],
    ['hard', -25, 'off-pitch'],
  ];
  for (const [tolerance, cents, kind] of toleranceCases) {
    it(`${tolerance}: E3 sung ${cents > 0 ? '+' : ''}${cents} cents is "${kind}"`, () => {
      const { results } = sing(52 + cents / 100, 2.5, tolerance);
      expect(kinds(results)).toEqual([kind]);
      const result = results[0];
      if (result && 'centsFromTarget' in result) {
        expect(result.centsFromTarget).toBeCloseTo(cents, -1); // within ±5 cents
      }
    });
  }

  it('a wrong note (G3) is reported as G', () => {
    const { results } = sing(55, 2.5, 'easy');
    expect(kinds(results)).toEqual(['wrong-note']);
    if (results[0].kind === 'wrong-note') {
      expect(results[0].sungPitchClass).toBe(7);
    }
  });

  it('too short a hold (0.3 s) is not right', () => {
    const { results } = sing(52, 0.3, 'easy');
    expect(kinds(results)).toEqual(['too-short']);
  });

  it('a wandering pitch (a glide through E3) is not right', () => {
    // C3 → A♭3 in 2 s
    const { results } = sing((s) => 48 + 4 * (s / 2), 2, 'easy', 0);
    expect(kinds(results)).toEqual(['unsteady']);
  });

  it('silence (only room noise) ends in "silence"', () => {
    const scene: Scene = { seconds: 10 };
    const { results } = judge(
      analyseLikeTheService(microphone(scene), SAMPLE_RATE, START_MS),
    );
    expect(kinds(results)).toEqual(['silence']);
  });
});

describe("SingJudge never takes the app's own piano note for the user's voice", () => {
  beforeAll(async () => {
    pianoNote = await renderPianoNote(16);
  }, 30000);

  for (const pianoGain of [0.1, 0.5, 1]) {
    it(`the target note's own piano sound and release tail give no result but "silence" (speaker gain ${pianoGain})`, () => {
      const frames = analyseLikeTheService(
        microphone({ seconds: 15, pianoGain }),
        SAMPLE_RATE,
        START_MS,
      );
      // sanity check: the microphone really hears the piano's E clearly, also after it was released
      const heardE = frames.filter(
        (f) =>
          f.reading &&
          f.reading.confidence >= 0.8 &&
          Math.round(f.reading.exactMidi) % 12 === E,
      );
      expect(heardE.length).toBeGreaterThan(30);
      const lastHeard = heardE[heardE.length - 1].time;
      console.log(
        `[sing tail] speaker gain ${pianoGain}: E heard until ${Math.round(lastHeard - AUDIBLE_UNTIL_MS)} ms relative to the reported end of the sound (note + release)`,
      );
      const { results, judge: j } = judge(frames, {
        tolerance: 'easy',
        audibleUntil: appPlayback(),
      });
      expect(kinds(results)).toEqual(['silence']);
      expect(j.phase).toBe('done');
    });

    it(`even if the app had reported its sound ending right after the attack, the tail gives no "correct" (speaker gain ${pianoGain})`, () => {
      // defence in depth: the "fresh onset" rule alone (a silence, then a new sound) catches it
      const frames = analyseLikeTheService(
        microphone({ seconds: 15, pianoGain }),
        SAMPLE_RATE,
        START_MS,
      );
      const { results } = judge(frames, {
        audibleUntil: (t) =>
          t < START_MS + NOTE_START * 1000 + 50
            ? Infinity
            : START_MS + NOTE_START * 1000 + 50,
      });
      expect(kinds(results)).not.toContain('correct');
    });
  }

  it('control: a judge that is not told about the playback takes the piano for a voice (so the tests above are meaningful)', () => {
    const frames = analyseLikeTheService(
      microphone({ seconds: 15, pianoGain: 0.5 }),
      SAMPLE_RATE,
      START_MS,
    );
    const { results } = judge(frames, { tolerance: 'easy' });
    expect(kinds(results)).toEqual(['correct']);
  });

  it('the piano tail, then the user singing the right note an octave lower: "correct" from the voice', () => {
    const voiceAt = (AUDIBLE_UNTIL_MS - START_MS) / 1000 + 0.9;
    const frames = analyseLikeTheService(
      microphone({
        seconds: 9,
        pianoGain: 1,
        voices: [{ at: voiceAt, midi: 40, seconds: 1.5 }], // E2
      }),
      SAMPLE_RATE,
      START_MS,
    );
    const { results, resultTimes } = judge(frames, {
      tolerance: 'medium',
      audibleUntil: appPlayback(),
    });
    expect(kinds(results)).toEqual(['correct']);
    expect(resultTimes[0]).toBeGreaterThan(START_MS + voiceAt * 1000 + 400);
    if (results[0].kind === 'correct') {
      expect(results[0].sungMidi).toBe(40); // the voice's octave, not the piano's (E3 = 52)
    }
  });

  it('the piano tail, then a wrong note (F3): "wrong-note"', () => {
    const voiceAt = (AUDIBLE_UNTIL_MS - START_MS) / 1000 + 0.9;
    const frames = analyseLikeTheService(
      microphone({
        seconds: 9,
        pianoGain: 1,
        voices: [{ at: voiceAt, midi: 53, seconds: 2.5 }],
      }),
      SAMPLE_RATE,
      START_MS,
    );
    const { results } = judge(frames, {
      tolerance: 'medium',
      audibleUntil: appPlayback(),
    });
    expect(kinds(results)).toEqual(['wrong-note']);
    if (results[0].kind === 'wrong-note') {
      expect(results[0].sungPitchClass).toBe(5);
    }
  });

  it('singing along with the tail without a pause is never judged; after a pause it is', () => {
    const tailStart = NOTE_START + NOTE_SECONDS;
    const secondAt = tailStart + 4.5;
    const frames = analyseLikeTheService(
      microphone({
        seconds: 10,
        pianoGain: 1,
        voices: [
          // starts while the piano is still releasing and keeps going for 4 s
          { at: tailStart, midi: 52, seconds: 4, seed: 3 },
          // stops for 0.5 s, then sings again
          { at: secondAt, midi: 52, seconds: 1.5, seed: 4 },
        ],
      }),
      SAMPLE_RATE,
      START_MS,
    );
    const { results, resultTimes } = judge(frames, {
      tolerance: 'medium',
      audibleUntil: appPlayback(),
    });
    expect(kinds(results)).toEqual(['correct']);
    expect(resultTimes[0]).toBeGreaterThan(START_MS + secondAt * 1000 + 400);
  });
});
