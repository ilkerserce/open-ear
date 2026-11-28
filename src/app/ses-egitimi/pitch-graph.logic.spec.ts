import {
  DEFAULT_LAYOUT,
  GraphLayout,
  classifyDeviation,
  cursorX,
  deviationCents,
  expandViewToInclude,
  freeReadoutFor,
  laneHeight,
  laneLabels,
  meanDeviationText,
  noteName,
  noteNameWithLetter,
  octaveNoteText,
  octavesAway,
  otherOctaveReadout,
  pitchToY,
  readoutFor,
  timeToX,
  viewAround,
  visibleTimeRange,
  yToPitch,
} from './pitch-graph.logic';

describe('pitch graph logic', () => {
  const layout: GraphLayout = { ...DEFAULT_LAYOUT, width: 346, height: 300 };

  describe('pitch → y', () => {
    const view = { low: 48, high: 59 }; // 12 lanes, 25 px each

    it('gives every semitone one lane of equal height; a note sits in the middle of its lane', () => {
      expect(laneHeight(view, 300)).toBe(25);
      expect(pitchToY(59, view, 300)).toBe(12.5); // top lane
      expect(pitchToY(48, view, 300)).toBe(287.5); // bottom lane
      expect(pitchToY(59.5, view, 300)).toBe(0);
      expect(pitchToY(47.5, view, 300)).toBe(300);
    });

    it('is linear in cents: +50 cents is half a lane higher (smaller y)', () => {
      expect(pitchToY(52.5, view, 300)).toBeCloseTo(
        pitchToY(52, view, 300) - 12.5,
        6,
      );
      expect(pitchToY(52.3, view, 300)).toBeCloseTo(
        pitchToY(52, view, 300) - 7.5,
        6,
      );
    });

    it('y → pitch is the inverse', () => {
      for (const midi of [48, 50.37, 55.5, 59.49]) {
        expect(yToPitch(pitchToY(midi, view, 300), view, 300)).toBeCloseTo(
          midi,
          9,
        );
      }
    });
  });

  describe('time → x (right to left)', () => {
    const now = 10_000;

    it('puts "now" at the cursor, the past left and the future right of it', () => {
      expect(timeToX(now, now, layout)).toBe(cursorX(layout));
      expect(timeToX(now - 1000, now, layout)).toBeLessThan(cursorX(layout));
      expect(timeToX(now + 1000, now, layout)).toBeGreaterThan(cursorX(layout));
    });

    it('shows exactly pastSeconds of the past between the labels and the cursor', () => {
      expect(timeToX(now - layout.pastSeconds * 1000, now, layout)).toBeCloseTo(
        layout.gutter,
        6,
      );
      const range = visibleTimeRange(now, layout);
      expect(range.from).toBeCloseTo(now - 4000, 6);
      expect(timeToX(range.to, now, layout)).toBeCloseTo(layout.width, 6);
      expect(range.to).toBeGreaterThan(now + 2000); // upcoming targets are seen > 2 s ahead
    });

    it('scrolls: the same moment moves left as time goes on', () => {
      const t = 9_500;
      expect(timeToX(t, now + 500, layout)).toBeLessThan(
        timeToX(t, now, layout),
      );
      // by the same distance as "now" moves
      expect(
        timeToX(t, now, layout) - timeToX(t, now + 500, layout),
      ).toBeCloseTo(
        timeToX(now + 500, now, layout) - timeToX(now, now, layout),
        6,
      );
    });
  });

  describe('lane labels', () => {
    it('lists every lane from top to bottom with Turkish names; sharps and octaves marked', () => {
      const labels = laneLabels({ low: 47, high: 60 }); // Si2 … Do4
      expect(labels.length).toBe(14);
      expect(labels.map((l) => l.name)).toEqual([
        'Do',
        'Si',
        'La♯',
        'La',
        'Sol♯',
        'Sol',
        'Fa♯',
        'Fa',
        'Mi',
        'Re♯',
        'Re',
        'Do♯',
        'Do',
        'Si',
      ]);
      expect(
        labels.filter((l) => l.isOctaveStart).map((l) => [l.midi, l.octave]),
      ).toEqual([
        [60, 4],
        [48, 3],
      ]);
      expect(labels.filter((l) => l.isSharp).map((l) => l.name)).toEqual([
        'La♯',
        'Sol♯',
        'Fa♯',
        'Re♯',
        'Do♯',
      ]);
    });

    it('names notes with their letter and octave for the range text', () => {
      expect(noteName(57)).toBe('La');
      expect(noteName(61)).toBe('Do♯');
      expect(noteNameWithLetter(45)).toBe('La (A2)');
      expect(noteNameWithLetter(62)).toBe('Re (D4)');
    });
  });

  describe('colour by deviation', () => {
    const cases: [number, number, string][] = [
      [0, 50, 'good'],
      [50, 50, 'good'],
      [-50, 50, 'good'],
      [50.01, 50, 'close'],
      [100, 50, 'close'],
      [-100, 50, 'close'],
      [100.01, 50, 'off'],
      [30, 30, 'good'],
      [30.5, 30, 'close'],
      [60, 30, 'close'],
      [-60.5, 30, 'off'],
      [15, 15, 'good'],
      [-15.2, 15, 'close'],
      [30, 15, 'close'],
      [31, 15, 'off'],
      // floating point noise at the boundary counts inside
      [(52.3 - 52) * 100, 30, 'good'],
    ];
    for (const [cents, tolerance, expected] of cases) {
      it(`${cents} cents with ±${tolerance} is ${expected}`, () => {
        expect(classifyDeviation(cents, tolerance)).toBe(expected as any);
      });
    }
  });

  describe('deviation from the target', () => {
    it('is the plain difference when octaves matter', () => {
      expect(deviationCents(52.2, 52, false)).toBeCloseTo(20, 6);
      expect(deviationCents(40, 52, false)).toBeCloseTo(-1200, 6);
    });

    it('octave-agnostic: the nearest octave of the target counts', () => {
      expect(deviationCents(40.1, 52, true)).toBeCloseTo(10, 6);
      expect(deviationCents(64 - 0.3, 52, true)).toBeCloseTo(-30, 6);
    });

    it('octave-agnostic around B/C: B a little high is close to C, C a little low is close to B', () => {
      // target C4 (60); B3 sung +80 cents (59.8) is 20 cents flat of C
      expect(deviationCents(59.8, 60, true)).toBeCloseTo(-20, 6);
      // and of C5 (72) too
      expect(deviationCents(59.8, 72, true)).toBeCloseTo(-20, 6);
      // target B3 (59); C4 sung −30 cents (59.7) → +70 cents
      expect(deviationCents(59.7, 59, true)).toBeCloseTo(70, 6);
      // target B2 (47) and C5 sung slightly flat (71.9): 90 cents sharp of B
      expect(deviationCents(71.9, 47, true)).toBeCloseTo(90, 6);
      // a tritone is the furthest: never more than 600 cents away
      expect(Math.abs(deviationCents(66, 60, true))).toBeCloseTo(600, 6);
      expect(Math.abs(deviationCents(65.9, 60, true))).toBeLessThanOrEqual(600);
    });
  });

  describe('readout', () => {
    it('in tolerance: cents and "tam!"', () => {
      expect(readoutFor(8, 30)).toEqual({
        text: '+8 sent · tam yerinde',
        hint: 'tam!',
        cls: 'good',
      });
      expect(readoutFor(-30, 30).hint).toBe('tam!');
    });

    it('a little high or low: "+38 sent · biraz tiz" / "biraz alçalt"', () => {
      expect(readoutFor(38, 30)).toEqual({
        text: '+38 sent · biraz tiz',
        hint: 'biraz alçalt',
        cls: 'close',
      });
      expect(readoutFor(-18.4, 15)).toEqual({
        text: '−18 sent · biraz pes',
        hint: 'biraz yükselt',
        cls: 'close',
      });
      expect(readoutFor(-70, 15)).toEqual({
        text: '−70 sent · biraz pes',
        hint: 'biraz yükselt',
        cls: 'off',
      });
    });

    it('a note or more away: how many notes, and which way to go', () => {
      expect(readoutFor(210, 50)).toEqual({
        text: 'Hedefin 2 nota üstünde',
        hint: 'alçalt',
        cls: 'off',
      });
      expect(readoutFor(-100, 50)).toEqual({
        text: 'Hedefin 1 nota altında',
        hint: 'yükselt',
        cls: 'close',
      });
    });
  });

  describe('view', () => {
    it('shows the notes with margin and at least 13 lanes', () => {
      const view = viewAround([55], 5);
      expect(view.high - view.low).toBeGreaterThanOrEqual(12);
      expect(view.low).toBeLessThanOrEqual(50);
      expect(view.high).toBeGreaterThanOrEqual(60);
      expect(viewAround([48, 55, 60, 64], 2)).toEqual({ low: 46, high: 66 });
    });

    it('grows to include a voice outside it, and never shrinks', () => {
      const view = { low: 50, high: 62 };
      expect(expandViewToInclude(view, [55])).toEqual(view);
      expect(expandViewToInclude(view, [43.2])).toEqual({ low: 42, high: 62 });
      expect(expandViewToInclude(view, [70.6])).toEqual({ low: 50, high: 72 });
      expect(expandViewToInclude(view, [NaN])).toEqual(view);
    });
  });

  describe('words for the voice', () => {
    it('octave note only when the voice really is the target in another octave', () => {
      // target Do (48), the user sings Sol (55): NOT "an octave up… doğru sayılır" (the trace is red)
      expect(
        octaveNoteText(55, 48, deviationCents(55, 48, true), 30),
      ).toBeNull();
      expect(
        octaveNoteText(54, 48, deviationCents(54, 48, true), 50),
      ).toBeNull();
      // Mi (52) for Do: a few semitones off, the octave is the target's own
      expect(octavesAway(52, 48)).toBe(0);
      expect(
        octaveNoteText(52, 48, deviationCents(52, 48, true), 50),
      ).toBeNull();
      // Do an octave up, 10 cents sharp: counted, and said so
      expect(octavesAway(60.1, 48)).toBe(1);
      expect(octaveNoteText(60.1, 48, 10, 30)).toBe(
        'Hedefin bir oktav üstünde söylüyorsun; bu da doğru sayılır.',
      );
      expect(octaveNoteText(35.8, 60, -20, 50)).toBe(
        'Hedefin 2 oktav altında söylüyorsun; bu da doğru sayılır.',
      );
      // the same pitch class but the run compares in another octave (cents 'off'): nothing
      expect(octaveNoteText(60, 48, -1200, 30)).toBeNull();
      // the target's own octave: nothing to say
      expect(octaveNoteText(48.1, 48, 10, 30)).toBeNull();
    });

    it('without a target: the nearest note, never "tam!"', () => {
      expect(freeReadoutFor(8, 50)).toEqual({
        text: '+8 sent',
        hint: 'notanın tam ortasında',
        cls: 'good',
      });
      expect(freeReadoutFor(-42, 30).hint).toBe('notadan biraz pes');
      expect(freeReadoutFor(42, 30).hint).toBe('notadan biraz tiz');
      expect(freeReadoutFor(42, 30).hint).not.toContain('tam!');
    });

    it('the right note in another octave than the round compares in: says so', () => {
      expect(otherOctaveReadout(1190)).toEqual({
        text: 'Bir oktav yukarıdasın — bu turda ilk söylediğin oktavda kal',
        hint: 'alçalt',
        cls: 'off',
      });
      expect(otherOctaveReadout(-1210).text).toBe(
        'Bir oktav aşağıdasın — bu turda ilk söylediğin oktavda kal',
      );
      expect(otherOctaveReadout(-2400).text).toContain('2 oktav aşağıdasın');
    });

    it('describes the average deviation in words', () => {
      expect(meanDeviationText(12.4)).toBe('+12 sent (biraz tiz)');
      expect(meanDeviationText(-18)).toBe('−18 sent (biraz pes)');
      expect(meanDeviationText(3)).toBe('+3 sent (neredeyse tam)');
    });
  });
});
