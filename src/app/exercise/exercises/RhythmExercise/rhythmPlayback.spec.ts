import { TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import * as _ from 'lodash';
import * as Tone from 'tone';
import { Note } from 'tone/Tone/core/type/NoteUnits';
import { Time } from 'tone/Tone/core/type/Units';
import { provideAnswerReportingServiceMock } from '../../../services/answer-reporting.service.mock';
import {
  NoteEvent,
  PartToPlay,
  PlayerService,
} from '../../../services/player.service';
import {
  RHYTHM_PERCUSSION,
  RhythmPercussionKit,
  rhythmPercussionNotes,
} from '../../../services/synth-instruments';
import { timeoutAsPromise } from '../../../shared/ts-utility';
import { Exercise, NotesQuestion } from '../../exercise-logic';
import { ExerciseTestingModule } from '../../exercise-testing.module';
import { ExerciseStateService } from '../../exercise.page/state/exercise-state.service';
import { RhythmCellId } from './rhythmCells';
import {
  RhythmExerciseSettings,
  getRhythmQuestionId,
  rhythmExercise,
} from './rhythmExercise';
import { TONE_PPQ, getCountInBeats } from './rhythmPlayback';

/**
 * Nobody can listen to the result, so timing is proven numerically:
 * 1. The parts the exercise screen sends to the player are captured.
 * 2. Those exact parts are played by the real PlayerService inside Tone.Offline
 *    (real Tone.Part / Transport scheduling, real synthesized sounds).
 * 3. Onsets are detected in the rendered audio and compared with hand-written expected times.
 * */

const TOLERANCE_SECONDS = 0.002;

/**
 * Two bars that together contain every cell, including triplets, dotted values and rests.
 * Expected onsets are written by hand, in beats from the start of the rhythm (after the count-in).
 * */
const testBars: {
  bar: RhythmCellId[];
  expectedHitBeats: number[];
}[] = [
  {
    bar: [
      'triplet',
      'dotted-eighth-sixteenth',
      'quarter-rest',
      'eighth-rest-eighth',
      'sixteenths',
    ],
    expectedHitBeats: [
      ...[0, 1 / 3, 2 / 3], // triplet
      ...[1, 1.75], // dotted eighth + sixteenth
      // beat 2: rest, nothing
      3.5, // eighth rest + eighth
      ...[4, 4.25, 4.5, 4.75], // sixteenths
    ],
  },
  {
    bar: [
      'eighth-sixteenths',
      'sixteenths-eighth',
      'quarter',
      'eighths',
      'quarter-rest',
      'triplet',
    ],
    expectedHitBeats: [
      ...[0, 0.5, 0.75],
      ...[1, 1.25, 1.5],
      2,
      ...[3, 3.5],
      // beat 4: rest
      ...[5, 5 + 1 / 3, 5 + 2 / 3],
    ],
  },
];

function fixedBarExercise(
  bar: RhythmCellId[],
  settings: Partial<RhythmExerciseSettings>,
  bpm: number,
): Exercise {
  return {
    ...rhythmExercise,
    defaultGlobalSettings: { bpm },
    settingsConfig: {
      ...rhythmExercise.settingsConfig,
      defaults: {
        ...rhythmExercise.settingsConfig.defaults,
        includedAnswers: _.uniq(bar),
        numberOfSegments: bar.length,
        ...settings,
      },
    },
    logic: (s: RhythmExerciseSettings) => {
      const logic = rhythmExercise.logic(s);
      return {
        ...logic,
        getQuestion: () => logic.getQuestionById!(getRhythmQuestionId(bar))!,
      };
    },
  } as Exercise;
}

async function setUpExerciseScreen(exercise: Exercise) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [
      RouterTestingModule,
      ExerciseTestingModule.withMockExercise(exercise),
    ],
    providers: [ExerciseStateService, provideAnswerReportingServiceMock()],
  });
  const playerMock = TestBed.inject(PlayerService);
  const played: PartToPlay[][] = [];
  spyOn(playerMock, 'playMultipleParts').and.callFake(async (parts) => {
    played.push(_.cloneDeep(parts));
  });
  const state = TestBed.inject(
    ExerciseStateService,
  ) as ExerciseStateService<RhythmCellId>;
  await state.init();
  return { state, played };
}

interface Trigger {
  notes: Note | Note[];
  duration: Time;
  time: number;
  velocity?: number;
}

/**
 * Plays the parts with the real PlayerService into an offline audio buffer, in two steps:
 *
 * 1. Scheduling: the real PlayerService plays the parts inside Tone.Offline (real Tone.Part and
 *    Transport), and every call it makes to the percussion kit is recorded with its audio time.
 * 2. Audio: those exact calls are sent to a fresh percussion kit ahead of time and rendered.
 *
 * Why two steps: Tone.Offline has no "look-ahead", so events would only reach the synth after
 * their time had passed, and Tone would push every sound to the next 128-sample block
 * (up to 2.7 ms late). The live app schedules 0.1 s ahead (Tone's default look-ahead),
 * which is what step 2 reproduces.
 * */
async function renderOffline(
  parts: PartToPlay[],
  bpm: number,
  durationSeconds: number,
): Promise<{ samples: Float32Array; sampleRate: number; triggers: Trigger[] }> {
  const triggers: Trigger[] = [];
  const realTrigger = RhythmPercussionKit.prototype.triggerAttackRelease;
  const recorder = spyOn(
    RhythmPercussionKit.prototype,
    'triggerAttackRelease',
  ).and.callFake((notes, duration, time, velocity) => {
    triggers.push({ notes, duration, time: time as number, velocity });
  });

  await Tone.Offline(async () => {
    const player = new PlayerService();
    player.setBpm(bpm);
    player.playMultipleParts(parts); // resolves only after rendering
    // let it schedule everything (it waits for a timeout, then loads the instrument)
    await timeoutAsPromise(100);
  }, durationSeconds);
  recorder.and.callThrough();

  const buffer = await Tone.Offline(() => {
    const kit = new RhythmPercussionKit();
    for (const trigger of triggers) {
      realTrigger.call(
        kit,
        trigger.notes,
        trigger.duration,
        trigger.time,
        trigger.velocity,
      );
    }
  }, durationSeconds);
  return {
    samples: buffer.getChannelData(0),
    sampleRate: buffer.sampleRate,
    triggers,
  };
}

/** Times at which something audible was scheduled (silent placeholders are ignored) */
function scheduledSoundTimes(triggers: Trigger[]): number[] {
  return _.sortBy(
    _.uniq(
      triggers
        .filter((t) => _.flatten([t.notes]).length > 0)
        .map((t) => Math.round(t.time * 1e9) / 1e9),
    ),
  );
}

/**
 * Onset = first sample above the threshold after at least `minSilence` of silence
 * */
function detectOnsets(
  samples: Float32Array,
  sampleRate: number,
  threshold = 0.01,
  minSilenceSeconds = 0.02,
): number[] {
  const onsets: number[] = [];
  const minSilence = minSilenceSeconds * sampleRate;
  let lastLoud = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) > threshold) {
      if (i - lastLoud > minSilence) {
        onsets.push(i / sampleRate);
      }
      lastLoud = i;
    }
  }
  return onsets;
}

/** Estimated pitch of the sound starting at `onset`, by counting zero crossings */
function estimateFrequency(
  samples: Float32Array,
  sampleRate: number,
  onset: number,
  windowSeconds = 0.008,
): number {
  const start = Math.round(onset * sampleRate);
  const end = start + Math.round(windowSeconds * sampleRate);
  let crossings = 0;
  for (let i = start + 1; i < end; i++) {
    if (samples[i - 1] < 0 !== samples[i] < 0) {
      crossings++;
    }
  }
  return crossings / 2 / windowSeconds;
}

function peakAround(
  samples: Float32Array,
  sampleRate: number,
  onset: number,
  windowSeconds = 0.01,
): number {
  const start = Math.round(onset * sampleRate);
  const end = start + Math.round(windowSeconds * sampleRate);
  let peak = 0;
  for (let i = start; i < end; i++) {
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  return peak;
}

function compareOnsets(detected: number[], expected: number[]) {
  expect(detected.length)
    .withContext(
      `detected ${detected.map((t) => t.toFixed(4))}, expected ${expected.map((t) => t.toFixed(4))}`,
    )
    .toBe(expected.length);
  const errors = expected.map((t, i) =>
    Math.abs((detected[i] ?? Infinity) - t),
  );
  return _.max(errors) ?? 0;
}

const report: string[] = [];

describe('rhythm playback timing (rendered with Tone.Offline)', () => {
  afterAll(() => {
    console.log(
      '[rhythm timing report]\n' + report.map((line) => '  ' + line).join('\n'),
    );
  });

  it('Tone should use the PPQ the tick times are written for', () => {
    expect(Tone.getTransport().PPQ).toBe(TONE_PPQ);
  });

  for (const bpm of [80, 133]) {
    testBars.forEach(({ bar, expectedHitBeats }, barIndex) => {
      it(`bar #${barIndex + 1} at ${bpm} BPM: count-in + every onset within 2 ms, rests silent`, async () => {
        const { state, played } = await setUpExerciseScreen(
          fixedBarExercise(bar, { pulseDuringRhythm: false }, bpm),
        );
        expect(state.globalSettings().bpm).toBe(bpm);
        expect(played.length).toBe(1);
        const parts = played[0];

        // what the screen sends: count-in, then one part per beat, all on the percussion kit
        expect(parts.length).toBe(1 + bar.length);
        for (const part of parts) {
          expect(part.instrumentName).toBe(RHYTHM_PERCUSSION);
        }

        const secondsPerBeat = 60 / bpm;
        const countInBeats = 4; // these bars have 5 and 6 beats
        expect(getCountInBeats(bar.length)).toBe(countInBeats);
        const totalBeats = countInBeats + bar.length;
        const { samples, sampleRate, triggers } = await renderOffline(
          parts,
          bpm,
          totalBeats * secondsPerBeat + 0.5,
        );
        const detected = detectOnsets(samples, sampleRate);

        const expectedCountIn = _.range(countInBeats).map(
          (beat) => beat * secondsPerBeat,
        );
        const expectedHits = expectedHitBeats.map(
          (beat) => (countInBeats + beat) * secondsPerBeat,
        );
        const expectedOnsets = [...expectedCountIn, ...expectedHits];
        // 1. the scheduler asks for sounds at exactly these times
        const scheduled = scheduledSoundTimes(triggers);
        const schedulerError = compareOnsets(scheduled, expectedOnsets);
        expect(schedulerError).toBeLessThan(1e-6);
        // 2. the rendered audio starts each sound at these times
        const maxError = compareOnsets(detected, expectedOnsets);
        expect(maxError).toBeLessThan(TOLERANCE_SECONDS);

        // the count-in: first click is accented (louder and higher), then regular clicks
        const countInOnsets = detected.slice(0, countInBeats);
        const peaks = countInOnsets.map((t) =>
          peakAround(samples, sampleRate, t),
        );
        const frequencies = countInOnsets.map((t) =>
          estimateFrequency(samples, sampleRate, t),
        );
        expect(peaks[0]).toBeGreaterThan(peaks[1] * 1.2);
        expect(frequencies[0]).toBeGreaterThan(frequencies[1] * 1.15);
        for (let i = 2; i < countInBeats; i++) {
          expect(Math.abs(peaks[i] - peaks[1])).toBeLessThan(peaks[1] * 0.1);
        }
        // the rhythm sound is clearly lower than the click
        const hitFrequencies = detected
          .slice(countInBeats)
          .map((t) => estimateFrequency(samples, sampleRate, t, 0.004));
        expect(_.mean(hitFrequencies)).toBeLessThan(frequencies[1] * 0.75);
        const repeatedTriggers =
          triggers.filter((t) => _.flatten([t.notes]).length).length -
          _.uniqBy(
            triggers.filter((t) => _.flatten([t.notes]).length),
            (t) => `${t.notes}@${t.time.toFixed(9)}`,
          ).length;

        // nothing at all sounds during rests
        const restBeats = bar
          .map((cell, beat) => (cell === 'quarter-rest' ? beat : -1))
          .filter((beat) => beat >= 0);
        for (const restBeat of restBeats) {
          const from = Math.round(
            ((countInBeats + restBeat) * secondsPerBeat + 0.06) * sampleRate,
          );
          const to = Math.round(
            (countInBeats + restBeat + 1) * secondsPerBeat * sampleRate - 1,
          );
          let peak = 0;
          for (let i = from; i < to; i++) {
            peak = Math.max(peak, Math.abs(samples[i]));
          }
          expect(peak)
            .withContext(`rest at beat ${restBeat}`)
            .toBeLessThan(0.001);
        }

        report.push(
          `${bpm} BPM, bar #${barIndex + 1} [${bar.join(' ')}]: ${detected.length} onsets, scheduler error ${(schedulerError * 1000).toFixed(6)} ms, audio onset error ${(maxError * 1000).toFixed(3)} ms; ` +
            `count-in click ~${Math.round(frequencies[1])} Hz, accent ~${Math.round(frequencies[0])} Hz (peak ${peaks[0].toFixed(2)} vs ${peaks[1].toFixed(2)}); ` +
            `rhythm hit ~${Math.round(_.mean(hitFrequencies))} Hz; Tone repeated ${repeatedTriggers} trigger(s) at block boundaries (ignored by the kit)`,
        );
      });
    });
  }

  it('with the pulse on, a soft click is added on every beat of the rhythm (also on rests)', async () => {
    const bpm = 100;
    const bar: RhythmCellId[] = [
      'quarter-rest',
      'eighths',
      'eighth-rest-eighth',
      'quarter-rest',
    ];
    const { played } = await setUpExerciseScreen(
      fixedBarExercise(bar, { pulseDuringRhythm: true }, bpm),
    );
    const secondsPerBeat = 60 / bpm;
    const { samples, sampleRate } = await renderOffline(
      played[0],
      bpm,
      8 * secondsPerBeat + 0.5,
    );
    const detected = detectOnsets(samples, sampleRate);
    // count-in 0-3, then pulse on 4,5,6,7 plus hits at 5, 5.5, 6.5
    const expectedBeats = [0, 1, 2, 3, 4, 5, 5.5, 6, 6.5, 7];
    const maxError = compareOnsets(
      detected,
      expectedBeats.map((beat) => beat * secondsPerBeat),
    );
    expect(maxError).toBeLessThan(TOLERANCE_SECONDS);
    // pulse clicks are softer than the rhythm hits
    const pulseOnRest = peakAround(samples, sampleRate, 4 * secondsPerBeat);
    const hitOffBeat = peakAround(samples, sampleRate, 5.5 * secondsPerBeat);
    expect(pulseOnRest).toBeLessThan(hitOffBeat * 0.6);
    report.push(
      `${bpm} BPM with pulse [${bar.join(' ')}]: ${detected.length} onsets, max error ${(maxError * 1000).toFixed(3)} ms; pulse peak ${pulseOnRest.toFixed(2)} vs hit ${hitOffBeat.toFixed(2)}`,
    );
  });

  it('the percussion kit ignores a repeated trigger of the same sound at the same moment', async () => {
    const render = async (note: Note, times: number[]) =>
      (
        await Tone.Offline(() => {
          const kit = new RhythmPercussionKit();
          for (const time of times) {
            kit.triggerAttackRelease(note, 0.1, time, 1);
          }
        }, 1)
      ).getChannelData(0);
    const peak = (samples: Float32Array) =>
      _.max(Array.from(samples, Math.abs))!;

    // the click is deterministic: identical output
    const clickOnce = await render(rhythmPercussionNotes.click, [0.5]);
    const clickTwice = await render(rhythmPercussionNotes.click, [0.5, 0.5]);
    expect(Array.from(clickTwice)).toEqual(Array.from(clickOnce));

    // the hit contains random noise: same loudness, not doubled
    const hitOnce = await render(rhythmPercussionNotes.hit, [0.5]);
    const hitTwice = await render(rhythmPercussionNotes.hit, [0.5, 0.5]);
    expect(peak(hitTwice)).toBeLessThan(peak(hitOnce) * 1.25);
    expect(peak(hitTwice)).toBeGreaterThan(peak(hitOnce) * 0.8);
  });

  it('a 2-beat bar gets a 4-click count-in', async () => {
    const bpm = 120;
    const bar: RhythmCellId[] = ['quarter', 'eighths'];
    const { played } = await setUpExerciseScreen(
      fixedBarExercise(bar, { pulseDuringRhythm: false }, bpm),
    );
    const secondsPerBeat = 60 / bpm;
    const { samples, sampleRate } = await renderOffline(
      played[0],
      bpm,
      6 * secondsPerBeat + 0.5,
    );
    const maxError = compareOnsets(
      detectOnsets(samples, sampleRate),
      [0, 1, 2, 3, 4, 5, 5.5].map((beat) => beat * secondsPerBeat),
    );
    expect(maxError).toBeLessThan(TOLERANCE_SECONDS);
  });

  it('after the last correct answer the bar is replayed on time, highlighting each cell', async () => {
    const bpm = 90;
    const bar: RhythmCellId[] = ['eighths', 'quarter-rest', 'triplet'];
    const { state, played } = await setUpExerciseScreen(
      fixedBarExercise(
        bar,
        { pulseDuringRhythm: false, playAfterCorrectAnswer: true },
        bpm,
      ),
    );
    // answering segment by segment
    expect(state.answer('quarter')).toBeFalse();
    expect(state.answer('eighths')).toBeTrue();
    expect(state.answer('triplet', 1)).toBeFalse();
    expect(state.answer('quarter-rest')).toBeTrue();
    expect(state.isQuestionCompleted).toBeFalse();
    expect(state.answer('triplet')).toBeTrue();
    expect(state.isQuestionCompleted).toBeTrue();
    expect(state.currentAnswers().map((a) => [a.answer, a.wasWrong])).toEqual([
      ['eighths', true],
      ['quarter-rest', true],
      ['triplet', false],
    ]);

    await timeoutAsPromise();
    expect(played.length).toBe(2);
    const replay = played[1];
    expect(replay.length).toBe(bar.length);
    const highlighted: (string | null)[] = [];
    for (const part of replay) {
      expect(part.instrumentName).toBe(RHYTHM_PERCUSSION);
      part.beforePlaying!();
      highlighted.push(state.highlightedAnswer());
    }
    expect(highlighted).toEqual(bar);

    const secondsPerBeat = 60 / bpm;
    const { samples, sampleRate } = await renderOffline(
      replay,
      bpm,
      bar.length * secondsPerBeat + 0.5,
    );
    const maxError = compareOnsets(
      detectOnsets(samples, sampleRate),
      [0, 0.5, 2, 2 + 1 / 3, 2 + 2 / 3].map((beat) => beat * secondsPerBeat),
    );
    expect(maxError).toBeLessThan(TOLERANCE_SECONDS);
    report.push(
      `${bpm} BPM replay after correct answer [${bar.join(' ')}]: max error ${(maxError * 1000).toFixed(3)} ms`,
    );
  });

  it('"Tekrarla" plays the count-in again, and after answering appends the replay', async () => {
    const bar: RhythmCellId[] = ['quarter', 'eighths', 'quarter', 'quarter'];
    const { state, played } = await setUpExerciseScreen(
      fixedBarExercise(bar, { playAfterCorrectAnswer: true }, 80),
    );
    await state.playCurrentCadenceAndQuestion();
    expect(played.length).toBe(2);
    expect(played[1].length).toBe(1 + bar.length);
    expect(played[1][0].partOrTime).toEqual(
      (state.currentQuestion as any).leadIn,
    );
    for (const cell of bar) {
      state.answer(cell);
    }
    await timeoutAsPromise();

    // the player runs each part's beforePlaying, so the replay highlights the cells
    const highlightedWhilePlaying: (string | null)[] = [];
    (
      TestBed.inject(PlayerService).playMultipleParts as jasmine.Spy
    ).and.callFake(async (parts: PartToPlay[]) => {
      played.push(_.cloneDeep(parts));
      for (const part of parts) {
        part.beforePlaying?.();
        highlightedWhilePlaying.push(state.highlightedAnswer());
      }
    });
    await state.playCurrentCadenceAndQuestion();
    const last = _.last(played)!;
    expect(last.length).toBe(1 + bar.length + bar.length);
    expect(highlightedWhilePlaying.slice(-bar.length)).toEqual([
      'quarter',
      'eighths',
      'quarter',
      null, // the same cell again: the highlight goes off for a moment first
    ]);
    // the highlight doesn't stay on after playing
    expect(state.highlightedAnswer()).toBeNull();
    await timeoutAsPromise(250);
    expect(state.highlightedAnswer()).toBeNull();
  });

  it('a repeated cell flashes twice in the replay instead of one long highlight', async () => {
    const bar: RhythmCellId[] = ['quarter', 'quarter', 'eighths', 'eighths'];
    const { state, played } = await setUpExerciseScreen(
      fixedBarExercise(bar, { playAfterCorrectAnswer: true }, 80),
    );
    for (const cell of bar) {
      state.answer(cell);
    }
    await timeoutAsPromise();
    const replay = _.last(played)!;
    expect(replay.length).toBe(bar.length);

    replay[0].beforePlaying!();
    expect(state.highlightedAnswer()).toBe('quarter');
    replay[1].beforePlaying!();
    expect(state.highlightedAnswer()).toBeNull();
    await timeoutAsPromise(250);
    expect(state.highlightedAnswer()).toBe('quarter');
    replay[2].beforePlaying!();
    expect(state.highlightedAnswer()).toBe('eighths');
    replay[3].beforePlaying!();
    expect(state.highlightedAnswer()).toBeNull();
    await timeoutAsPromise(250);
    expect(state.highlightedAnswer()).toBe('eighths');
  });

  it('changing the click or replay setting applies to the current question right away', async () => {
    const bar: RhythmCellId[] = [
      'quarter-rest',
      'eighths',
      'quarter',
      'quarter',
    ];
    const { state } = await setUpExerciseScreen(
      fixedBarExercise(
        bar,
        { pulseDuringRhythm: true, playAfterCorrectAnswer: true },
        80,
      ),
    );
    const question = () => state.currentQuestion as NotesQuestion<RhythmCellId>;
    const questionId = question().id;
    const hasPulse = () =>
      (question().segments[0].partToPlay as NoteEvent[]).some(
        (event) => !_.isEmpty(event.notes),
      );
    expect(hasPulse()).toBeTrue();
    expect(question().afterCorrectAnswer).toBeDefined();
    expect(state.answer('quarter-rest')).toBeTrue();

    state.updateSettings({
      globalSettings: state.globalSettings(),
      exerciseSettings: {
        ...rhythmExercise.settingsConfig.defaults,
        includedAnswers: _.uniq(bar),
        numberOfSegments: bar.length,
        pulseDuringRhythm: false,
        playAfterCorrectAnswer: false,
      },
    });

    // same question, the answer given so far is kept
    expect(question().id).toBe(questionId);
    expect(state.currentAnswers()[0].answer).toBe('quarter-rest');
    // but it sounds with the new settings
    expect(hasPulse()).toBeFalse();
    expect(question().afterCorrectAnswer).toBeUndefined();
  });

  describe('in learning mode (adaptive)', () => {
    const cardsStorageKey = 'cards_rhythm';
    beforeEach(() => localStorage.removeItem(cardsStorageKey));
    afterEach(() => localStorage.removeItem(cardsStorageKey));

    it('answering still works after a settings change that keeps the question', async () => {
      const bar: RhythmCellId[] = ['quarter', 'eighths', 'quarter-rest'];
      const exercise: Exercise = {
        ...fixedBarExercise(
          bar,
          { pulseDuringRhythm: true, playAfterCorrectAnswer: true },
          80,
        ),
        defaultGlobalSettings: { bpm: 80, adaptive: true },
      };
      const { state, played } = await setUpExerciseScreen(exercise);
      expect(state.globalSettings().adaptive).toBeTrue();
      const questionId = state.currentQuestion.id;

      // opening and closing the settings: the exercise logic (and its learning-mode wrapper) is recreated
      state.updateSettings({
        globalSettings: state.globalSettings(),
        exerciseSettings: {
          ...rhythmExercise.settingsConfig.defaults,
          includedAnswers: _.uniq(bar),
          numberOfSegments: bar.length,
          pulseDuringRhythm: false,
          playAfterCorrectAnswer: true,
        },
      });
      expect(state.currentQuestion.id).toBe(questionId);

      const playedBefore = played.length;
      expect(() => {
        for (const cell of bar) {
          expect(state.answer(cell)).toBeTrue();
        }
      }).not.toThrow();
      expect(state.isQuestionCompleted).toBeTrue();
      await timeoutAsPromise();
      // the replay after the correct answer still runs
      expect(played.length).toBe(playedBefore + 1);
      expect(_.last(played)!.length).toBe(bar.length);
    });
  });

  it('tapping an answer after the question is done plays that cell on the percussion kit', async () => {
    const bar: RhythmCellId[] = ['quarter', 'eighths', 'quarter', 'quarter'];
    const { state } = await setUpExerciseScreen(fixedBarExercise(bar, {}, 80));
    for (const cell of bar) {
      state.answer(cell);
    }
    const player = TestBed.inject(PlayerService);
    const playPartSpy = spyOn(player, 'playPart');
    state.playAnswer({
      answer: 'eighths',
      playOnClick: [
        { notes: rhythmPercussionNotes.hit, time: '0i', duration: '96i' },
      ] as NoteEvent[],
    });
    expect(playPartSpy).toHaveBeenCalledOnceWith(
      jasmine.any(Array),
      RHYTHM_PERCUSSION,
    );
  });
});
