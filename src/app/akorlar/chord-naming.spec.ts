import { chordLibrary, findChord } from './chord-library';
import {
  chordName,
  normalizeSearch,
  searchChords,
  spellNoteInChord,
  spellingTurkish,
  spellingTurkishShort,
} from './chord-naming';

describe('chord-naming', () => {
  const name = (id: string) => chordName(findChord(id)!);
  const first = (query: string) => searchChords(query, chordLibrary())[0]?.id;

  describe('chordName', () => {
    it('G♯ (Sol diyez majör), with A♭ as the other spelling', () => {
      const n = name('G#');
      expect(`${n.symbol} (${n.turkish})`).toBe('G♯ (Sol diyez majör)');
      expect(`${n.aliasSymbol} (${n.aliasTurkish})`).toBe(
        'A♭ (La bemol majör)',
      );
      expect(n.full).toBe('G♯ / A♭ (Sol diyez / La bemol majör)');
    });

    it('white-key roots have one spelling', () => {
      expect(name('G').full).toBe('G (Sol majör)');
      expect(name('Am').full).toBe('Am (La minör)');
      expect(name('Am').aliasSymbol).toBeUndefined();
    });

    it('names every chord type in Turkish', () => {
      expect(name('G7').full).toBe('G7 (Sol yedili)');
      expect(name('Cmaj7').full).toBe('Cmaj7 (Do majör yedili)');
      expect(name('Em7').full).toBe('Em7 (Mi minör yedili)');
      expect(name('Bdim').full).toBe('Bdim (Si eksik)');
      expect(name('Bdim7').full).toBe('Bdim7 (Si eksik yedili)');
      expect(name('Bm7b5').full).toBe('Bm7♭5 (Si yarım eksik)');
      expect(name('Caug').full).toBe('Caug (Do artık)');
      expect(name('Dsus2').full).toBe('Dsus2 (Re asılı 2’li)');
      expect(name('Asus4').full).toBe('Asus4 (La asılı 4’lü)');
      expect(name('E5').full).toBe('E5 (Mi beşli, power akor)');
      expect(name('Cadd9').full).toBe('Cadd9 (Do majör, 9 eklenmiş)');
      expect(name('Eb').full).toBe('E♭ / D♯ (Mi bemol / Re diyez majör)');
      expect(name('Bbm').full).toBe('B♭m / A♯m (Si bemol / La diyez minör)');
      expect(name('C#m').full).toBe('C♯m / D♭m (Do diyez / Re bemol minör)');
      expect(name('F#7').full).toBe('F♯7 / G♭7 (Fa diyez / Sol bemol yedili)');
    });

    it('slash chords: "D/F♯ (Re majör, basta Fa diyez)"', () => {
      expect(name('D/F#').full).toBe('D/F♯ (Re majör, basta Fa diyez)');
      expect(name('Am/G').full).toBe('Am/G (La minör, basta Sol)');
      expect(name('A/G#').full).toBe('A/G♯ (La majör, basta Sol diyez)');
    });
  });

  describe('spellNoteInChord', () => {
    const notes = (id: string, pcs: number[]) =>
      pcs.map((pc) =>
        spellingTurkishShort(spellNoteInChord(pc, findChord(id)!)),
      );

    it('spells chord tones by their degree', () => {
      expect(notes('G', [7, 11, 2])).toEqual(['Sol', 'Si', 'Re']);
      expect(notes('Cm', [0, 3, 7])).toEqual(['Do', 'Mi♭', 'Sol']);
      expect(notes('Eb', [3, 7, 10])).toEqual(['Mi♭', 'Sol', 'Si♭']);
      expect(notes('D', [2, 6, 9])).toEqual(['Re', 'Fa♯', 'La']);
      expect(notes('Bdim7', [11, 2, 5, 8])).toEqual(['Si', 'Re', 'Fa', 'La♭']);
    });

    it('avoids B♯, E♯ and double accidentals', () => {
      // G♯ major: G♯ B♯ D♯ → the B♯ is written as Do
      expect(notes('G#', [8, 0, 3])).toEqual(['Sol♯', 'Do', 'Re♯']);
      // C♯ aug: C♯ E♯ G♯♯ → Do♯ Fa La
      expect(notes('C#aug', [1, 5, 9])).toEqual(['Do♯', 'Fa', 'La']);
    });

    it('keeps the slash chord bass as written', () => {
      expect(spellingTurkish(spellNoteInChord(6, findChord('D/F#')!))).toBe(
        'Fa diyez',
      );
      expect(spellingTurkish(spellNoteInChord(1, findChord('A/C#')!))).toBe(
        'Do diyez',
      );
    });
  });

  describe('normalizeSearch', () => {
    it('is case-, diacritic- and space-insensitive; ♯ = #, ♭ = b', () => {
      expect(normalizeSearch('La Minör')).toBe('laminor');
      expect(normalizeSearch('G♯')).toBe('g#');
      expect(normalizeSearch('A♭')).toBe('ab');
      expect(normalizeSearch('  Sol  DİYEZ ')).toBe('soldiyez');
    });

    it('lower-cases Turkish İ/ı correctly', () => {
      expect(normalizeSearch('Sİ')).toBe('si');
      expect(normalizeSearch('SI')).toBe('si');
      expect(normalizeSearch('sı')).toBe('si');
      expect(normalizeSearch('DIYEZ')).toBe('diyez');
      expect(normalizeSearch('EKSİK YEDİLİ')).toBe('eksikyedili');
    });
  });

  describe('searchChords', () => {
    it('finds chords however they are written', () => {
      expect(first('G#')).toBe('G#');
      expect(first('g♯')).toBe('G#');
      expect(first('g diyez')).toBe('G#');
      expect(first('Ab')).toBe('G#');
      expect(first('a♭')).toBe('G#');
      expect(first('La bemol')).toBe('G#');
      expect(first('Sol diyez')).toBe('G#');
      expect(first('sol diyez majör')).toBe('G#');
      expect(first('Am')).toBe('Am');
      expect(first('La minör')).toBe('Am');
      expect(first('la minor')).toBe('Am');
      expect(first('LA MİNÖR')).toBe('Am');
      expect(first('sol7')).toBe('G7');
      expect(first('Sol yedili')).toBe('G7');
      expect(first('D/F#')).toBe('D/F#');
      expect(first('d/f♯')).toBe('D/F#');
      expect(first('d/gb')).toBe('D/F#');
      expect(first('re/fa diyez')).toBe('D/F#');
      expect(first('Bb')).toBe('Bb');
      expect(first('A#')).toBe('Bb');
      expect(first('si')).toBe('B');
      expect(first('SI')).toBe('B');
      expect(first('Sİ EKSİK')).toBe('Bdim');
      expect(first('g#m7')).toBe('G#m7');
      expect(first('Bm7b5')).toBe('Bm7b5');
      expect(first('bm7♭5')).toBe('Bm7b5');
    });

    it('understands Turkish note names with # / ♯ / b', () => {
      expect(first('Fa#')).toBe('F#');
      expect(first('Do#')).toBe('C#');
      expect(first('Sol#')).toBe('G#');
      expect(first('Sol♯')).toBe('G#');
      expect(first('La#')).toBe('Bb');
      expect(first('Re#')).toBe('Eb');
      expect(first('Solb')).toBe('F#');
      expect(first('Lab')).toBe('G#');
      expect(first('Sib')).toBe('Bb');
      expect(first('Mib')).toBe('Eb');
      expect(first('Reb')).toBe('C#');
      expect(first('sol#m')).toBe('G#m');
      expect(first('fa#7')).toBe('F#7');
      expect(first('sibm')).toBe('Bbm');
      expect(first('re/fa#')).toBe('D/F#');
    });

    it('"sol diyez" lists the G♯ chords', () => {
      const results = searchChords('sol diyez', chordLibrary());
      expect(results.length).toBeGreaterThanOrEqual(18);
      expect(results.slice(0, 18).every((e) => e.spec.root === 8)).toBeTrue();
    });

    it('"sol" lists G first, then the other G chords', () => {
      const results = searchChords('sol', chordLibrary());
      expect(results[0].id).toBe('G');
      expect(results.slice(0, 5).every((e) => e.spec.root === 7)).toBeTrue();
    });

    it('finds nothing for nonsense and for an empty query', () => {
      expect(searchChords('xyz', chordLibrary())).toEqual([]);
      expect(searchChords('   ', chordLibrary())).toEqual([]);
    });
  });
});
