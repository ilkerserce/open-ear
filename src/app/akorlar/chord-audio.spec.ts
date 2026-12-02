import {
  ARPEGGIO_GAP_SECONDS,
  ChordPlayer,
  STRUM_GAP_SECONDS,
  pluckEvents,
} from './chord-audio';
import { findChord } from './chord-library';
import { MUTED } from './chord-theory';
import { FakeGuitarSynth } from './testing/fake-guitar-synth';

describe('chord-audio', () => {
  describe('pluckEvents', () => {
    it('strums C (x32010) low to high at real pitch, skipping the muted 6th string', () => {
      const events = pluckEvents(findChord('C')!.voicings[0], 'strum');
      // C3 E3 G3 C4 E4
      expect(events.map((e) => e.midi)).toEqual([48, 52, 55, 60, 64]);
      expect(events.map((e) => e.string)).toEqual([1, 2, 3, 4, 5]);
      events.forEach((e, i) =>
        expect(e.offset).toBeCloseTo(i * STRUM_GAP_SECONDS, 6),
      );
      expect(STRUM_GAP_SECONDS).toBeGreaterThanOrEqual(0.03);
      expect(STRUM_GAP_SECONDS).toBeLessThanOrEqual(0.04);
    });

    it('G (320003): all six strings, G2 B2 D3 G3 B3 G4', () => {
      expect(
        pluckEvents(findChord('G')!.voicings[0], 'strum').map((e) => e.midi),
      ).toEqual([43, 47, 50, 55, 59, 67]);
    });

    it('arpeggio plays the same notes one by one, further apart', () => {
      const voicing = {
        frets: [MUTED, MUTED, 0, 2, 3, 2],
        fingers: [0, 0, 0, 1, 3, 2],
      };
      const events = pluckEvents(voicing, 'arpeggio');
      expect(events.map((e) => e.midi)).toEqual([50, 57, 62, 66]);
      expect(events.map((e) => e.offset)).toEqual(
        [0, 1, 2, 3].map((i) => i * ARPEGGIO_GAP_SECONDS),
      );
    });

    it('a barre chord up the neck sounds where it is played', () => {
      const bm = findChord('Bm')!.voicings.find((v) => v.frets[0] === 7)!;
      // 7-9-9-7-7-7: B2 F#3 B3 D4 F#4 B4
      expect(pluckEvents(bm, 'strum').map((e) => e.midi)).toEqual([
        47, 54, 59, 62, 66, 71,
      ]);
    });
  });

  describe('ChordPlayer', () => {
    let synth: FakeGuitarSynth;
    let created: number;
    let player: ChordPlayer;

    beforeEach(() => {
      created = 0;
      player = new ChordPlayer(() => {
        created++;
        synth = new FakeGuitarSynth();
        return synth;
      });
    });

    it('creates the synth only when asked to play, then plucks in order', async () => {
      expect(created).toBe(0);
      const duration = await player.play(findChord('Am')!.voicings[0], 'strum');
      expect(created).toBe(1);
      expect(synth.started).toBe(1);
      // x02210: A2 E3 A3 C4 E4
      expect(synth.plucks.map((p) => p.midi)).toEqual([45, 52, 57, 60, 64]);
      expect(synth.plucks.map((p) => p.string)).toEqual([1, 2, 3, 4, 5]);
      const times = synth.plucks.map((p) => p.time);
      expect(times[0]).toBeGreaterThanOrEqual(synth.time);
      for (let i = 1; i < times.length; i++) {
        expect(times[i] - times[i - 1]).toBeCloseTo(STRUM_GAP_SECONDS, 6);
      }
      expect(duration).toBeGreaterThan(0);
    });

    it('reuses the synth and stops the previous strum first', async () => {
      await player.play(findChord('C')!.voicings[0], 'strum');
      const first = synth;
      await player.play(findChord('G')!.voicings[0], 'arpeggio');
      expect(created).toBe(1);
      expect(first.stopped).toBe(2);
    });

    it('release() stops and disposes; a later play creates a new synth', async () => {
      await player.play(findChord('C')!.voicings[0], 'strum');
      const first = synth;
      player.release();
      expect(first.stopped).toBeGreaterThanOrEqual(2);
      expect(first.disposed).toBe(1);
      player.release(); // nothing left to release
      expect(first.disposed).toBe(1);
      await player.play(findChord('C')!.voicings[0], 'strum');
      expect(created).toBe(2);
    });

    it('does not pluck if released while audio was starting', async () => {
      const promise = player.play(findChord('C')!.voicings[0], 'strum');
      player.release();
      expect(await promise).toBeNull();
      expect(synth.plucks).toEqual([]);
    });
  });
});
