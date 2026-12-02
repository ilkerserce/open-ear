import {
  MUTED,
  Voicing,
  baseFretOf,
  deriveBarres,
  isPassingSlashChord,
  powerChordVoicings,
  soundingMidi,
  validateNotes,
  validatePlayability,
  validateVoicing,
} from './chord-theory';

/** "x32010" + "032010" → Voicing (single-digit frets only). */
function v(frets: string, fingers: string): Voicing {
  return {
    frets: [...frets].map((c) => (c === 'x' ? MUTED : Number(c))),
    fingers: [...fingers].map(Number),
  };
}

describe('chord-theory', () => {
  describe('soundingMidi', () => {
    it('uses standard tuning E2 A2 D3 G3 B3 E4, one semitone per fret', () => {
      expect(soundingMidi([0, 0, 0, 0, 0, 0])).toEqual([
        40, 45, 50, 55, 59, 64,
      ]);
      // C major x32010: C3 E3 G3 C4 E4
      expect(soundingMidi([MUTED, 3, 2, 0, 1, 0])).toEqual([
        null,
        48,
        52,
        55,
        60,
        64,
      ]);
    });
  });

  describe('validateNotes', () => {
    it('accepts correct open chords', () => {
      expect(
        validateNotes(v('x32010', '032010'), { root: 0, type: 'major' }),
      ).toEqual([]);
      expect(
        validateNotes(v('x02210', '002310'), { root: 9, type: 'minor' }),
      ).toEqual([]);
      expect(
        validateNotes(v('320001', '320001'), { root: 7, type: '7' }),
      ).toEqual([]);
    });

    it('rejects a note that is not in the chord', () => {
      // C major with a D on the B string (x32030)
      expect(
        validateNotes(v('x32030', '032040'), { root: 0, type: 'major' }),
      ).toContain('interval 2 is not a chord tone');
    });

    it('requires the third, the defining 7th/6th/9th and the altered fifth', () => {
      // power chord shape is not a major chord
      expect(
        validateNotes(v('x355xx', '013400'), { root: 0, type: 'major' }),
      ).toContain('required interval 4 is missing');
      // C major is not C7
      expect(
        validateNotes(v('x32010', '032010'), { root: 0, type: '7' }),
      ).toContain('required interval 10 is missing');
      // B minor is not B dim (needs the ♭5)
      expect(
        validateNotes(
          { frets: [MUTED, 2, 4, 4, 3, 2], fingers: [0, 1, 3, 4, 2, 1] },
          { root: 11, type: 'dim' },
        ),
      ).toContain('interval 7 is not a chord tone');
    });

    it('allows the fifth to be left out of seventh chords, not out of triads', () => {
      // C7 without G: x3231x → C E Bb C (fifth missing): fine
      expect(
        validateNotes(v('x3231x', '032410'), { root: 0, type: '7' }),
      ).toEqual([]);
      // C major without G: x32x1x → C E C: not a full triad
      expect(
        validateNotes(v('x32x1x', '032010'), { root: 0, type: 'major' }),
      ).toContain('required interval 7 is missing');
    });

    it('power chords are root and fifth only', () => {
      expect(
        validateNotes(v('022xxx', '012000'), { root: 4, type: '5' }),
      ).toEqual([]);
      expect(
        validateNotes(v('022100', '023100'), { root: 4, type: '5' }),
      ).toContain('interval 4 is not a chord tone');
    });

    it('wants the root lowest, or the named bass for slash chords', () => {
      // C/G shape played as "C"
      expect(
        validateNotes(v('332010', '342010'), { root: 0, type: 'major' }),
      ).toContain('lowest note is not the root');
      expect(
        validateNotes(v('332010', '342010'), {
          root: 0,
          type: 'major',
          bass: 7,
        }),
      ).toEqual([]);
      // D/F#: 2x0232 with F# in the bass
      expect(
        validateNotes(v('2x0232', '100132'), {
          root: 2,
          type: 'major',
          bass: 6,
        }),
      ).toEqual([]);
      expect(
        validateNotes(v('xx0232', '000132'), {
          root: 2,
          type: 'major',
          bass: 6,
        }),
      ).toContain('lowest note is not the named bass');
    });
  });

  describe('slash chords', () => {
    it('need a chord tone in the bass', () => {
      // E/G: a G♮ under the G♯ of E major
      expect(
        validateNotes(v('322100', '423100'), {
          root: 4,
          type: 'major',
          bass: 7,
        }),
      ).toContain('the bass is not a chord tone');
      // E/G♯ is fine
      expect(
        validateNotes(v('422100', '423100'), {
          root: 4,
          type: 'major',
          bass: 8,
        }),
      ).toEqual([]);
    });

    it('except the classic passing chords (G/F♯, Am/G, …)', () => {
      expect(
        isPassingSlashChord({ root: 7, type: 'major', bass: 6 }),
      ).toBeTrue();
      expect(
        isPassingSlashChord({ root: 4, type: 'major', bass: 7 }),
      ).toBeFalse();
      // G/F♯: 2x0003
      expect(
        validateNotes(v('2x0003', '100002'), {
          root: 7,
          type: 'major',
          bass: 6,
        }),
      ).toEqual([]);
    });
  });

  describe('validatePlayability', () => {
    it('accepts the F barre chord', () => {
      const f = v('133211', '134211');
      expect(validatePlayability(f)).toEqual({ errors: [], stretch: false });
      expect(deriveBarres(f)).toEqual([
        { fret: 1, finger: 1, fromString: 0, toString: 5 },
      ]);
    });

    it('needs a finger 1-4 on every fretted string and none on open ones', () => {
      expect(validatePlayability(v('x32010', '030010')).errors).toContain(
        'string 2: fretted without a finger 1-4',
      );
      expect(validatePlayability(v('x32010', '032011')).errors).toContain(
        'string 5: open/muted but has finger 1',
      );
      expect(
        validatePlayability(v('x32010', '052010')).errors.length,
      ).toBeGreaterThan(0);
    });

    it('rejects one finger on two frets', () => {
      expect(validatePlayability(v('x32010', '022010')).errors).toContain(
        'finger 2 on two different frets',
      );
    });

    it('rejects a barre over an open, muted or lower string', () => {
      expect(validatePlayability(v('3x3333', '101111')).errors).toContain(
        'string 1 is open, muted or fretted below the barre at fret 3',
      );
      expect(
        validatePlayability(v('303333', '101111')).errors.length,
      ).toBeGreaterThan(0);
      expect(validatePlayability(v('133111', '134121')).errors).toContain(
        'string 4 is under the barre but has another finger',
      );
    });

    it('wants higher fingers on the same or higher frets', () => {
      expect(validatePlayability(v('x32010', '012030')).errors).toContain(
        'finger 3 is on a lower fret than finger 2',
      );
    });

    it('flags a 5-fret span and rejects wider ones', () => {
      expect(
        validatePlayability({
          frets: [MUTED, 3, 5, 5, 7, MUTED],
          fingers: [0, 1, 2, 3, 4, 0],
        }),
      ).toEqual({ errors: [], stretch: true });
      expect(
        validatePlayability({
          frets: [MUTED, 3, 5, 5, 8, MUTED],
          fingers: [0, 1, 2, 3, 4, 0],
        }).errors,
      ).toContain('spans 6 frets');
    });
  });

  it('baseFretOf: 1 within the first 4 frets, else the lowest fretted fret', () => {
    expect(baseFretOf([MUTED, 3, 2, 0, 1, 0])).toBe(1);
    expect(baseFretOf([1, 3, 3, 2, 1, 1])).toBe(1);
    expect(baseFretOf([MUTED, 3, 5, 5, 5, 3])).toBe(3);
    expect(baseFretOf([0, 0, 0, 0, 0, 0])).toBe(1);
  });

  describe('powerChordVoicings', () => {
    it('builds valid root-5th-octave shapes for every root', () => {
      for (let root = 0; root < 12; root++) {
        const voicings = powerChordVoicings(root);
        expect(voicings.length).toBe(3);
        for (const voicing of voicings) {
          expect(validateVoicing(voicing, { root, type: '5' }))
            .withContext(`root ${root} ${voicing.frets}`)
            .toEqual([]);
        }
      }
    });

    it('E5 is the open 0-2-2 shape, F5 the 1-3-3 shape', () => {
      expect(powerChordVoicings(4)[0]).toEqual({
        frets: [0, 2, 2, MUTED, MUTED, MUTED],
        fingers: [0, 1, 2, 0, 0, 0],
      });
      expect(powerChordVoicings(5)[0]).toEqual({
        frets: [1, 3, 3, MUTED, MUTED, MUTED],
        fingers: [1, 3, 4, 0, 0, 0],
      });
    });
  });
});
