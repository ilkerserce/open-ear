import { ChordEntry, chordLibrary, findChord } from './chord-library';
import { chordName } from './chord-naming';
import {
  CHORD_TYPE_IDS,
  CHORD_TYPE_TONES,
  MUTED,
  Voicing,
  deriveBarres,
  isPassingSlashChord,
  lowestFret,
  validateNotes,
  validatePlayability,
} from './chord-theory';

const shape = (v: Voicing) =>
  v.frets.map((f) => (f === MUTED ? 'x' : String(f))).join(f10(v) ? '-' : '');
const f10 = (v: Voicing) => v.frets.some((f) => f > 9);

/**
 * The shipped chord data (guitar-chords.data.ts). The user cannot check chord shapes, so EVERY
 * voicing is checked here: right notes and a playable fingering.
 */
describe('guitar chord data', () => {
  const library = chordLibrary();
  const all = (
    [] as Array<{ entry: ChordEntry; voicing: Voicing; i: number }>
  ).concat(
    ...library.map((entry) =>
      entry.voicings.map((voicing, i) => ({ entry, voicing, i })),
    ),
  );

  it('ships a substantial set of voicings', () => {
    expect(all.length).toBeGreaterThan(800);
  });

  it('every shipped voicing has the right notes (only chord tones, all required tones, root or named bass lowest)', () => {
    const failures = all
      .map(({ entry, voicing, i }) => ({
        where: `${entry.id} #${i + 1} ${shape(voicing)}`,
        errors: validateNotes(voicing, entry.spec),
      }))
      .filter((f) => f.errors.length);
    expect(failures).toEqual([]);
  });

  it('every shipped voicing is playable (fingers 1-4, barres, at most 4 frets)', () => {
    const failures = all
      .map(({ entry, voicing, i }) => ({
        where: `${entry.id} #${i + 1} ${shape(voicing)}`,
        result: validatePlayability(voicing),
      }))
      .filter((f) => f.result.errors.length || f.result.stretch);
    expect(failures).toEqual([]);
  });

  it('covers all 12 roots × 18 chord types with 2-5 positions each', () => {
    expect(CHORD_TYPE_IDS.length).toBe(18);
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPE_IDS) {
        const entry = library.find(
          (e) =>
            e.spec.root === root &&
            e.spec.type === type &&
            e.spec.bass === undefined,
        );
        expect(entry).withContext(`${root} ${type}`).toBeDefined();
        expect(entry!.voicings.length)
          .withContext(`${entry!.id}`)
          .toBeGreaterThanOrEqual(2);
        expect(entry!.voicings.length).toBeLessThanOrEqual(5);
      }
    }
  });

  it('has the common slash chords', () => {
    for (const id of [
      'D/F#',
      'G/B',
      'C/E',
      'C/G',
      'Am/G',
      'Em/D',
      'D/A',
      'F/C',
    ]) {
      const entry = findChord(id);
      expect(entry).withContext(id).toBeDefined();
      expect(entry!.voicings.length).withContext(id).toBeGreaterThanOrEqual(2);
    }
    expect(library.filter((e) => e.spec.bass !== undefined).length).toBe(25);
  });

  it('slash chords have a chord tone in the bass, or are classic passing chords', () => {
    for (const entry of library.filter((e) => e.spec.bass !== undefined)) {
      const interval = (entry.spec.bass! - entry.spec.root + 12) % 12;
      const tones = CHORD_TYPE_TONES[entry.spec.type];
      const chordTone = [...tones.required, ...tones.optional].includes(
        interval,
      );
      expect(chordTone || isPassingSlashChord(entry.spec))
        .withContext(entry.id)
        .toBeTrue();
    }
    for (const id of [
      'D/C',
      'G/F#',
      'G/F',
      'Am/G',
      'A/G',
      'A/G#',
      'Em/D',
      'F/E',
    ]) {
      expect(findChord(id)).withContext(id).toBeDefined();
    }
  });

  it('misleading slash chords are not shipped', () => {
    const dropped = [
      'E/G',
      'Em/G#',
      'E/F',
      'E/F#',
      'E/D#',
      'Em/F',
      'Em/F#',
      'Em/D#',
      'Em/C#',
      'C/F',
      'E/C#',
      'D/Bb',
      'D/B',
      'A/F',
      'F/G',
      'F/D',
      'G/E',
    ];
    for (const id of dropped) {
      expect(findChord(id)).withContext(id).toBeUndefined();
    }
  });

  it('has unique ids and no duplicate voicings within a chord', () => {
    const ids = library.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of library) {
      const shapes = entry.voicings.map((v) => v.frets.join());
      expect(new Set(shapes).size).withContext(entry.id).toBe(shapes.length);
    }
  });

  it('lists the open position first, then positions up the neck', () => {
    for (const entry of library) {
      const lows = entry.voicings.map((v) => lowestFret(v.frets));
      const sorted = [...lows].sort((a, b) => a - b);
      expect(lows).withContext(entry.id).toEqual(sorted);
    }
  });

  describe('canonical beginner shapes (exact)', () => {
    const cases: Array<[string, string, string]> = [
      // id, frets, fingers
      ['C', 'x32010', '032010'],
      ['G', '320003', '210003'],
      ['D', 'xx0232', '000132'],
      ['Em', '022000', '023000'],
      ['Am', 'x02210', '002310'],
      ['E', '022100', '023100'],
      ['A', 'x02220', '001230'],
      ['Dm', 'xx0231', '000231'],
      ['F', '133211', '134211'],
      ['B7', 'x21202', '021304'],
      ['Cmaj7', 'x32000', '032000'],
      ['G7', '320001', '320001'],
      ['E7', '020100', '020100'],
      ['Asus4', 'x02230', '001230'],
    ];
    for (const [id, frets, fingers] of cases) {
      it(`${id} is ${frets}`, () => {
        const first = findChord(id)!.voicings[0];
        expect(shape(first)).toBe(frets);
        expect(first.fingers.join('')).toBe(fingers);
      });
    }

    it('F is a full barre at the 1st fret', () => {
      expect(deriveBarres(findChord('F')!.voicings[0])).toEqual([
        { fret: 1, finger: 1, fromString: 0, toString: 5 },
      ]);
    });

    it('beginner chords have no barre (except F)', () => {
      for (const id of ['C', 'G', 'D', 'Em', 'Am', 'E', 'A', 'Dm']) {
        expect(deriveBarres(findChord(id)!.voicings[0]))
          .withContext(id)
          .toEqual([]);
      }
    });
  });

  it('known movable shapes are where they should be', () => {
    // Bm: A-shape barre at the 2nd fret
    expect(findChord('Bm')!.voicings.map(shape)).toContain('x24432');
    // C major barre (A-shape) at the 3rd fret, 6th string not played
    expect(findChord('C')!.voicings.map(shape)).toContain('x35553');
    // D/F#
    expect(findChord('D/F#')!.voicings.map(shape)).toContain('200232');
  });

  it('every chord has a name', () => {
    for (const entry of library) {
      const name = chordName(entry);
      expect(name.symbol).withContext(entry.id).toBeTruthy();
      expect(name.turkish).withContext(entry.id).toBeTruthy();
    }
  });
});
