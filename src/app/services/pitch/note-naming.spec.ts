import {
  frequencyToMidi,
  frequencyToNoteInfo,
  midiToFrequency,
  midiToNoteInfo,
  noteNameToMidi,
  tuningStatus,
} from './note-naming';

describe('note-naming', () => {
  it('445 Hz is La / A4, about +19.6 cents', () => {
    const info = frequencyToNoteInfo(445);
    expect(info.turkishName).toBe('La');
    expect(info.letterName).toBe('A4');
    expect(info.scientificName).toBe('A4');
    expect(info.midi).toBe(69);
    expect(info.cents).toBeCloseTo(19.56, 1);
    expect(tuningStatus(info.cents)).toBe('sharp');
  });

  it('261.63 Hz is Do / C4, about 0 cents', () => {
    const info = frequencyToNoteInfo(261.63);
    expect(info.turkishName).toBe('Do');
    expect(info.letterName).toBe('C4');
    expect(info.midi).toBe(60);
    expect(Math.abs(info.cents)).toBeLessThan(0.1);
    expect(tuningStatus(info.cents)).toBe('in-tune');
  });

  it('440 Hz is exactly A4 = MIDI 69 (A4 = 440 Hz reference)', () => {
    expect(frequencyToMidi(440)).toBe(69);
    expect(midiToFrequency(69)).toBe(440);
    expect(frequencyToNoteInfo(440).cents).toBe(0);
  });

  it('names every pitch class with sharps (Turkish fixed-do and letters)', () => {
    const turkish: string[] = [];
    const letters: string[] = [];
    for (let midi = 60; midi < 72; midi++) {
      turkish.push(midiToNoteInfo(midi).turkishName);
      letters.push(midiToNoteInfo(midi).letterName);
    }
    expect(turkish).toEqual([
      'Do',
      'Do♯',
      'Re',
      'Re♯',
      'Mi',
      'Fa',
      'Fa♯',
      'Sol',
      'Sol♯',
      'La',
      'La♯',
      'Si',
    ]);
    expect(letters).toEqual([
      'C4',
      'C♯4',
      'D4',
      'D♯4',
      'E4',
      'F4',
      'F♯4',
      'G4',
      'G♯4',
      'A4',
      'A♯4',
      'B4',
    ]);
    expect(midiToNoteInfo(61).scientificName).toBe('C#4');
  });

  it('gets octaves right around the B/C boundary', () => {
    expect(frequencyToNoteInfo(246.94).letterName).toBe('B3');
    expect(frequencyToNoteInfo(82.41).letterName).toBe('E2');
    expect(frequencyToNoteInfo(1046.5).letterName).toBe('C6');
    expect(frequencyToNoteInfo(27.5).letterName).toBe('A0');
  });

  it('rounds to the nearest note, cents always within ±50', () => {
    // 50 cents below A4 rounds to either G#4 or A4, never further
    for (let f = 200; f < 1000; f *= 1.013) {
      const info = frequencyToNoteInfo(f);
      expect(Math.abs(info.cents)).toBeLessThanOrEqual(50.0001);
      expect(midiToFrequency(info.midi + info.cents / 100)).toBeCloseTo(f, 6);
    }
    const slightlyFlat = frequencyToNoteInfo(440 * Math.pow(2, -30 / 1200));
    expect(slightlyFlat.letterName).toBe('A4');
    expect(slightlyFlat.cents).toBeCloseTo(-30, 6);
    expect(tuningStatus(slightlyFlat.cents)).toBe('flat');
  });

  it('uses ±5 cents as the "in tune" window', () => {
    expect(tuningStatus(-5)).toBe('in-tune');
    expect(tuningStatus(5)).toBe('in-tune');
    expect(tuningStatus(-5.1)).toBe('flat');
    expect(tuningStatus(5.1)).toBe('sharp');
  });

  it('parses note names', () => {
    expect(noteNameToMidi('C4')).toBe(60);
    expect(noteNameToMidi('A4')).toBe(69);
    expect(noteNameToMidi('C#4')).toBe(61);
    expect(noteNameToMidi('D♭4')).toBe(61);
    expect(noteNameToMidi('Bb2')).toBe(46);
    expect(noteNameToMidi('A0')).toBe(21);
    expect(noteNameToMidi('H4')).toBeNull();
  });
});
