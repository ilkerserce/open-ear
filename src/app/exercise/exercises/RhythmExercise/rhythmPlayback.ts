import * as _ from 'lodash';
import { NoteEvent } from '../../../services/player.service';
import { rhythmPercussionNotes } from '../../../services/synth-instruments';
import { RhythmCellId, UNITS_PER_BEAT, rhythmCells } from './rhythmCells';

/**
 * Tone.js default "pulses per quarter note".
 * Times are written in ticks ("<n>i") so they are exact (also for triplets)
 * and follow the transport tempo (the BPM setting).
 * */
export const TONE_PPQ = 192;
const TICKS_PER_UNIT = TONE_PPQ / UNITS_PER_BEAT; // 16
const TICKS_PER_BEAT = TONE_PPQ;

export const rhythmVelocities = {
  hit: 1,
  countIn: 0.6,
  countInAccent: 0.9,
  pulse: 0.3,
} as const;

function ticks(n: number): string {
  return `${n}i`;
}

/**
 * A standard "1, 2, 3, 4" count-in, whatever the length of the bar,
 * so long bars don't make the user wait (8 clicks would be 6 s at 80 BPM).
 * A 3-beat bar (3/4 meter) gets a 3-click count-in, as musicians would count it.
 * */
export function getCountInBeats(numberOfBeats: number): number {
  return numberOfBeats === 3 ? 3 : 4;
}

/**
 * Metronome clicks before the rhythm. The first click is accented.
 * */
export function getCountIn(numberOfBeats: number): NoteEvent[] {
  return Array.from(
    { length: getCountInBeats(numberOfBeats) },
    (_, beat): NoteEvent => ({
      notes:
        beat === 0
          ? rhythmPercussionNotes.accentClick
          : rhythmPercussionNotes.click,
      time: ticks(beat * TICKS_PER_BEAT),
      duration: ticks(TICKS_PER_BEAT),
      velocity:
        beat === 0 ? rhythmVelocities.countInAccent : rhythmVelocities.countIn,
    }),
  );
}

/**
 * The events of a single beat. The part always lasts exactly one beat,
 * so consecutive beats line up without gaps, whatever the cell is.
 * */
export function getCellPart(
  cellId: RhythmCellId,
  options: {
    withPulse: boolean;
    /** Start the cell this many beats after the start of the part (default 0) */
    offsetInBeats?: number;
  },
): NoteEvent[] {
  const offsetInTicks = (options.offsetInBeats ?? 0) * TICKS_PER_BEAT;
  const events: NoteEvent[] = [];
  let position = 0;
  for (const symbol of rhythmCells[cellId].symbols) {
    if (symbol.kind === 'note') {
      events.push({
        notes: rhythmPercussionNotes.hit,
        time: ticks(offsetInTicks + position * TICKS_PER_UNIT),
        duration: ticks(symbol.duration * TICKS_PER_UNIT),
        velocity: rhythmVelocities.hit,
      });
    }
    position += symbol.duration;
  }

  // A soft click on the beat, or a silent placeholder that keeps the beat's full length (e.g. for rests)
  events.push({
    notes: options.withPulse ? rhythmPercussionNotes.click : [],
    time: ticks(offsetInTicks),
    duration: ticks(TICKS_PER_BEAT),
    velocity: rhythmVelocities.pulse,
  });

  return events;
}

/**
 * A count-in followed by the given cells, as a single part (used for listening examples)
 * */
export function getCountInAndBarPart(
  bar: RhythmCellId[],
  options: { withPulse: boolean },
): NoteEvent[] {
  const countIn = getCountIn(bar.length);
  return [
    ...countIn,
    ..._.flatMap(bar, (cellId, beat) =>
      getCellPart(cellId, {
        ...options,
        offsetInBeats: countIn.length + beat,
      }),
    ),
  ];
}
