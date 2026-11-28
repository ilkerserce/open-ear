import * as Tone from 'tone';
import { midiToNoteInfo } from '../services/pitch/note-naming';
import { SingFrame } from '../services/pitch/sing-judge';
import {
  analyseLikeTheService,
  mixInto,
  roomNoise,
  synthVoice,
  withRoomEcho,
} from '../services/pitch/testing/voice-signals';
import { NOTE_RELEASE_SECONDS } from '../services/player.service';
import { longNotePlan, scalePlan } from './voice-exercises';
import { RunPlan, VoiceRun } from './voice-run';
import { DEFAULT_VOICE_SETTINGS } from './voice-training.model';

/**
 * The guard on real audio: the app's own piano (the real sample, rendered with Tone.js like
 * PlayerService plays it), heard through a room by the microphone, analysed like
 * PitchDetectionService does, fed to a run. The piano and its release tail must never be drawn or
 * scored; a voice that starts after it must be.
 */
const SAMPLE_RATE = 48000;
const START_MS = 200_000;
/** The reference starts this long after the run starts (the sample is already loaded). */
const REFERENCE_START = 0.3;
const SAMPLE_NOTE = 'E3';

let decoded: AudioBuffer;

async function loadSample(): Promise<AudioBuffer> {
  const response = await fetch(
    new URL(`samples/piano/${SAMPLE_NOTE}.mp3`, document.baseURI).href,
  );
  expect(response.ok).withContext('piano sample served by karma').toBeTrue();
  return new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(
    await response.arrayBuffer(),
  );
}

/** The run's reference rendered exactly like PlayerService would play it. */
async function renderReference(
  plan: RunPlan,
  seconds: number,
): Promise<Float32Array> {
  const rendered = await Tone.Offline(
    () => {
      const sampler = new Tone.Sampler({
        urls: { [SAMPLE_NOTE]: decoded },
        release: NOTE_RELEASE_SECONDS,
      }).toDestination();
      for (const note of plan.rounds[0].reference) {
        sampler.triggerAttackRelease(
          midiToNoteInfo(note.midi).scientificName,
          note.durationSec,
          REFERENCE_START + note.startSec,
          0.8,
        );
      }
    },
    seconds,
    1,
    SAMPLE_RATE,
  );
  return rendered.getChannelData(0);
}

function referenceEnd(plan: RunPlan): number {
  return (
    START_MS +
    (REFERENCE_START +
      Math.max(
        ...plan.rounds[0].reference.map((r) => r.startSec + r.durationSec),
      )) *
      1000
  );
}

/** What PlayerService.getAudibleUntil() reports: Infinity while playing, then end + release. */
function reported(plan: RunPlan) {
  const end = referenceEnd(plan);
  return (t: number) =>
    t < end ? Infinity : end + NOTE_RELEASE_SECONDS * 1000;
}

function microphone(
  piano: Float32Array,
  pianoGain: number,
  voices: {
    at: number;
    midi: number | ((s: number) => number);
    seconds: number;
  }[] = [],
): Float32Array {
  const speaker = new Float32Array(piano.length);
  mixInto(speaker, piano, 0, SAMPLE_RATE, pianoGain);
  for (const voice of voices) {
    mixInto(
      speaker,
      synthVoice({
        midi: voice.midi,
        seconds: voice.seconds,
        sampleRate: SAMPLE_RATE,
      }),
      voice.at,
      SAMPLE_RATE,
    );
  }
  const mic = withRoomEcho(speaker, SAMPLE_RATE);
  mixInto(
    mic,
    roomNoise(piano.length / SAMPLE_RATE, SAMPLE_RATE),
    0,
    SAMPLE_RATE,
  );
  return mic;
}

function runOn(
  plan: RunPlan,
  frames: SingFrame[],
  audibleUntil: (t: number) => number,
) {
  const run = new VoiceRun(plan, {
    now: () => START_MS,
    playReference: () => undefined,
  });
  run.start();
  for (const frame of frames) {
    run.push(frame, audibleUntil(frame.time));
    if (run.phase === 'done') break;
  }
  return run;
}

const drawnPitches = (run: VoiceRun) =>
  run.trace.points.filter((p) => p.midi !== null);

describe('Ses Eğitimi never draws or scores the app’s own piano (real samples)', () => {
  const settings = {
    ...DEFAULT_VOICE_SETTINGS,
    tolerance: 'medium' as const,
    holdSeconds: 3 as const,
  };
  const longNote = longNotePlan(52, settings); // E3, the piano plays it for 1.5 s
  let longPiano: Float32Array;

  beforeAll(async () => {
    decoded = await loadSample();
    longPiano = await renderReference(longNote, 15);
  }, 30000);

  for (const gain of [0.1, 0.5, 1]) {
    it(`long note: the piano and its tail alone give no trace and no score (speaker gain ${gain})`, () => {
      const frames = analyseLikeTheService(
        microphone(longPiano, gain),
        SAMPLE_RATE,
        START_MS,
      );
      // sanity: the microphone clearly hears the piano's E, also after the reported end
      const heard = frames.filter(
        (f) =>
          f.reading &&
          f.reading.confidence >= 0.8 &&
          Math.round(f.reading.exactMidi) % 12 === 4,
      );
      expect(heard.length).toBeGreaterThan(30);
      const run = runOn(longNote, frames, reported(longNote));
      expect(drawnPitches(run)).toEqual([]);
      expect(run.phase).toBe('done');
      expect(run.summary!.scorePercent).toBe(0);
      expect(run.summary!.notes[0].clearFrames).toBe(0);
    });
  }

  it('control: a run not told about the playback takes the piano for a voice (so the test above means something)', () => {
    const frames = analyseLikeTheService(
      microphone(longPiano, 0.5),
      SAMPLE_RATE,
      START_MS,
    );
    const run = runOn(longNote, frames, () => 0);
    expect(drawnPitches(run).length).toBeGreaterThan(20);
    expect(run.summary!.scorePercent).toBeGreaterThan(30);
  });

  it('long note: the tail, then the user holding E an octave lower: drawn and scored high', () => {
    const voiceAt =
      (referenceEnd(longNote) - START_MS) / 1000 + NOTE_RELEASE_SECONDS + 0.9;
    const frames = analyseLikeTheService(
      microphone(longPiano, 1, [{ at: voiceAt, midi: 40, seconds: 3.6 }]),
      SAMPLE_RATE,
      START_MS,
    );
    const run = runOn(longNote, frames, reported(longNote));
    const drawn = drawnPitches(run);
    expect(drawn.length).toBeGreaterThan(50);
    expect(Math.min(...drawn.map((p) => p.time))).toBeGreaterThan(
      START_MS + voiceAt * 1000,
    );
    expect(run.summary!.scorePercent).toBeGreaterThanOrEqual(85);
    expect(run.summary!.notes[0].correct).toBeTrue();
    console.log(
      `[ses-egitimi audio] long note after the tail: ${run.summary!.scorePercent}%, mean ${run.summary!.meanCents?.toFixed(1)} cents`,
    );
  });

  describe('scale (5 notes, slow)', () => {
    const scale = scalePlan(48, 'three', { ...settings, tempo: 'slow' });
    let scalePiano: Float32Array;

    beforeAll(async () => {
      scalePiano = await renderReference(scale, 22);
    }, 30000);

    it('the reference and its tail alone: no trace, every note 0', () => {
      const frames = analyseLikeTheService(
        microphone(scalePiano, 1),
        SAMPLE_RATE,
        START_MS,
      );
      const run = runOn(scale, frames, reported(scale));
      expect(run.phase).toBe('done');
      expect(drawnPitches(run)).toEqual([]);
      expect(run.summary!.notes.map((n) => n.share)).toEqual([0, 0, 0, 0, 0]);
    });

    it('the reference, then the user singing along with the scrolling targets: every note right', () => {
      // 1st pass (piano only) finds when singing starts; the voice comes later, so it is the same
      const pianoOnly = runOn(
        scale,
        analyseLikeTheService(microphone(scalePiano, 1), SAMPLE_RATE, START_MS),
        reported(scale),
      );
      const t0 = pianoOnly.summary!.notes[0].target.start;
      const targets = pianoOnly.summary!.notes.map((n) => n.target);
      const lastEnd = targets[targets.length - 1].end;
      const voiceAt = (t0 - START_MS) / 1000 + 0.06;
      const sungMidi = (s: number) => {
        const t = START_MS + (voiceAt + s) * 1000 - 60; // reacts 60 ms late
        return (
          targets.find((x) => t >= x.start && t < x.end) ??
          targets[targets.length - 1]
        ).midi;
      };
      const frames = analyseLikeTheService(
        microphone(scalePiano, 1, [
          { at: voiceAt, midi: sungMidi, seconds: (lastEnd - t0) / 1000 },
        ]),
        SAMPLE_RATE,
        START_MS,
      );
      const run = runOn(scale, frames, reported(scale));
      expect(run.summary!.notes[0].target.start).toBe(t0);
      expect(run.summary!.notes.map((n) => n.correct)).toEqual([
        true,
        true,
        true,
        true,
        true,
      ]);
      expect(run.summary!.scorePercent).toBeGreaterThanOrEqual(80);
      const drawn = drawnPitches(run);
      expect(Math.min(...drawn.map((p) => p.time))).toBeGreaterThanOrEqual(t0);
      console.log(
        `[ses-egitimi audio] scale: ${run.summary!.notes.map((n) => Math.round(n.share * 100)).join(', ')} %`,
      );
    });
  });
});
