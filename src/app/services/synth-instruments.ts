import * as Tone from 'tone';
import { Note } from 'tone/Tone/core/type/NoteUnits';
import { NormalRange, Seconds, Time } from 'tone/Tone/core/type/Units';

/**
 * Instruments synthesized with Tone.js at runtime (no sample files, no network).
 * They are not offered in the instrument picker; an exercise asks for one explicitly
 * (see `NotesQuestion.instrument`).
 * */
export const RHYTHM_PERCUSSION = 'rhythm-percussion';

export type SynthInstrumentName = typeof RHYTHM_PERCUSSION;

/**
 * The "notes" understood by the rhythm percussion kit.
 * Any other note is played as a drum hit.
 * */
export const rhythmPercussionNotes = {
  /** The rhythm itself: a short drum hit */
  hit: 'D4',
  /** Metronome click */
  click: 'G6',
  /** Accented metronome click (first beat of the count-in) */
  accentClick: 'C7',
} as const satisfies Record<string, Note>;

export interface TriggerableInstrument {
  triggerAttackRelease(
    notes: Note | Note[],
    duration: Time,
    time?: Time,
    velocity?: NormalRange,
  ): unknown;
}

export function isSynthInstrumentName(
  name: string,
): name is SynthInstrumentName {
  return name === RHYTHM_PERCUSSION;
}

const HIT_LENGTH: Seconds = 0.05;
const CLICK_LENGTH: Seconds = 0.015;
// two triggers of the same sound closer than this are the same event (the shortest note is ~75 ms)
const SAME_TIME_WINDOW: Seconds = 0.001;

/**
 * Percussion kit with two clearly different sounds:
 * - a metronome click: a very short, high pure tone (accent is higher and louder)
 * - a drum hit: a pitched "membrane" thump with a short noise snap on top
 * All sounds are kept short so that even sixteenth notes at fast tempos don't blur.
 * */
export class RhythmPercussionKit implements TriggerableInstrument {
  private readonly _output = new Tone.Volume(-4).toDestination();
  private readonly _body = new Tone.MembraneSynth({
    pitchDecay: 0.015,
    octaves: 4,
    oscillator: { type: 'sine' },
    envelope: {
      attack: 0.001,
      decay: 0.045,
      sustain: 0,
      release: 0.02,
    },
  }).connect(this._output);
  private readonly _snapFilter = new Tone.Filter(2500, 'bandpass').connect(
    this._output,
  );
  private readonly _snap = new Tone.NoiseSynth({
    noise: { type: 'white' },
    volume: -8,
    envelope: {
      attack: 0.001,
      decay: 0.025,
      sustain: 0,
      release: 0.01,
    },
  }).connect(this._snapFilter);
  private readonly _click = new Tone.Synth({
    oscillator: { type: 'sine' },
    volume: -6,
    envelope: {
      attack: 0.001,
      decay: 0.02,
      sustain: 0,
      release: 0.01,
    },
  }).connect(this._output);

  triggerAttackRelease(
    notes: Note | Note[],
    _duration: Time,
    time?: Time,
    velocity: NormalRange = 1,
  ): void {
    const noteList: Note[] = Array.isArray(notes) ? notes : [notes];
    const seconds: Seconds =
      time === undefined ? this._click.now() : this._click.toSeconds(time);
    for (const note of noteList) {
      const isClick =
        note === rhythmPercussionNotes.click ||
        note === rhythmPercussionNotes.accentClick;
      if (this._isRepeatedTrigger(isClick ? 'click' : 'hit', seconds)) {
        continue;
      }
      if (isClick) {
        this._click.triggerAttackRelease(note, CLICK_LENGTH, seconds, velocity);
      } else {
        this._body.triggerAttackRelease(note, HIT_LENGTH, seconds, velocity);
        this._snap.triggerAttackRelease(HIT_LENGTH, seconds, velocity);
      }
    }
  }

  private readonly _lastStartTime = new Map<'click' | 'hit', Seconds>();

  /**
   * Tone.js (14.7) can fire the same Transport tick twice when it lands exactly on a clock
   * update boundary. Playing the same sound twice at the same moment would be louder,
   * and Tone throws for a second start at the same time on one synth. So the repeat is ignored.
   * */
  private _isRepeatedTrigger(voice: 'click' | 'hit', seconds: Seconds) {
    const last = this._lastStartTime.get(voice);
    if (last !== undefined && Math.abs(seconds - last) < SAME_TIME_WINDOW) {
      return true;
    }
    this._lastStartTime.set(voice, seconds);
    return false;
  }
}

export function createSynthInstrument(
  name: SynthInstrumentName,
): TriggerableInstrument {
  switch (name) {
    case RHYTHM_PERCUSSION:
      return new RhythmPercussionKit();
  }
}
