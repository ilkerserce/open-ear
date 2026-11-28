import { SecurityContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DomSanitizer } from '@angular/platform-browser';
import * as _ from 'lodash';
import { NoteEvent } from '../../../services/player.service';
import {
  RHYTHM_PERCUSSION,
  rhythmPercussionNotes,
} from '../../../services/synth-instruments';
import Exercise, {
  IncludedAnswersControlDescriptor,
  NotesQuestion,
  flatAnswerList,
} from '../../exercise-logic';
import { toGetter } from '../../utility';
import { exerciseSmokeTest } from '../testing-utility/test-exercise.spec';
import {
  RhythmCellId,
  UNITS_PER_BEAT,
  allRhythmCellIds,
  getCellLength,
  getCellOnsets,
  rhythmCells,
} from './rhythmCells';
import {
  RhythmExerciseSettings,
  getRandomRhythmBar,
  getRhythmQuestionId,
  parseRhythmQuestionId,
  rhythmExercise,
} from './rhythmExercise';
import {
  ensureRhythmNotationStyles,
  getRhythmCellLabelHtml,
  getRhythmNotationSvg,
} from './rhythmNotation';
import {
  TONE_PPQ,
  getCellPart,
  getCountIn,
  getCountInBeats,
} from './rhythmPlayback';

const defaults = rhythmExercise.settingsConfig.defaults;

function settingsWith(
  overrides: Partial<RhythmExerciseSettings>,
): RhythmExerciseSettings {
  return { ...defaults, ...overrides };
}

function ticksOf(time: NoteEvent['time']): number {
  const match = /^(\d+)i$/.exec(String(time));
  if (!match) {
    throw new Error(`Expected a time in ticks, got ${time}`);
  }
  return +match[1];
}

/** Length of a part the way PlayerService computes it: max(time + duration) */
function partLengthInTicks(part: NoteEvent[]): number {
  return _.max(part.map((e) => ticksOf(e.time) + ticksOf(e.duration)))!;
}

function soundingNotes(event: NoteEvent): string[] {
  return _.flatten([event.notes]);
}

describe('rhythmExercise', () => {
  exerciseSmokeTest(rhythmExercise);

  describe('cells', () => {
    allRhythmCellIds.forEach((cellId) => {
      it(`${cellId} should last exactly one beat`, () => {
        expect(getCellLength(cellId)).toBe(UNITS_PER_BEAT);
      });
    });

    it('should have the expected onsets (in 1/12 of a beat)', () => {
      const expected: Record<RhythmCellId, number[]> = {
        quarter: [0],
        eighths: [0, 6],
        sixteenths: [0, 3, 6, 9],
        'eighth-sixteenths': [0, 6, 9],
        'sixteenths-eighth': [0, 3, 6],
        'dotted-eighth-sixteenth': [0, 9],
        triplet: [0, 4, 8],
        'quarter-rest': [],
        'eighth-rest-eighth': [6],
      };
      for (const cellId of allRhythmCellIds) {
        expect(getCellOnsets(cellId))
          .withContext(cellId)
          .toEqual(expected[cellId]);
      }
    });
  });

  describe('default settings', () => {
    it('should start beginners with quarter, two eighths and quarter rest, 4 beats', () => {
      expect(defaults.includedAnswers).toEqual([
        'quarter',
        'eighths',
        'quarter-rest',
      ]);
      expect(defaults.numberOfSegments).toBe(4);
      expect(defaults.pulseDuringRhythm).toBeTrue();
      expect(defaults.playAfterCorrectAnswer).toBeTrue();
    });

    it('should default to a calmer tempo and hide settings that do nothing here', () => {
      expect(rhythmExercise.defaultGlobalSettings).toEqual({ bpm: 80 });
      expect(rhythmExercise.hiddenGlobalSettings).toEqual(
        jasmine.arrayWithExactContents(['instrument', 'playCadence']),
      );
    });

    it('should offer all cells in the "included answers" setting', () => {
      const control = rhythmExercise.settingsConfig.controls.find(
        (c) => c.key === 'includedAnswers',
      )!;
      const descriptor = toGetter(control.descriptor)(
        defaults,
      ) as IncludedAnswersControlDescriptor;
      expect(descriptor.label).toBe('Dahil edilen ritim kalıpları');
      expect(flatAnswerList(descriptor.answerList)).toEqual(
        jasmine.arrayWithExactContents(allRhythmCellIds),
      );
    });

    it('should have a 1-8 beats slider', () => {
      const control = rhythmExercise.settingsConfig.controls.find(
        (c) => c.key === 'numberOfSegments',
      )!;
      expect(toGetter(control.descriptor)(defaults)).toEqual(
        jasmine.objectContaining({
          controlType: 'slider',
          label: 'Vuruş sayısı',
          min: 1,
          max: 8,
        }),
      );
    });
  });

  describe('question generation', () => {
    const includedOptions: RhythmCellId[][] = [
      defaults.includedAnswers,
      allRhythmCellIds,
      ['triplet', 'dotted-eighth-sixteenth'],
      ['sixteenths'],
      ['quarter-rest', 'eighth-rest-eighth'],
    ];

    for (const includedAnswers of includedOptions) {
      for (let numberOfBeats = 1; numberOfBeats <= 8; numberOfBeats++) {
        it(`bars of ${numberOfBeats} beats with [${includedAnswers}] fill exactly ${numberOfBeats} beats with included cells only`, () => {
          const logic = rhythmExercise.logic(
            settingsWith({ includedAnswers, numberOfSegments: numberOfBeats }),
          );
          for (let i = 0; i < 30; i++) {
            const question = logic.getQuestion() as NotesQuestion<RhythmCellId>;
            expect(question.segments.length).toBe(numberOfBeats);
            const totalTicks = _.sum(
              question.segments.map((segment) =>
                partLengthInTicks(segment.partToPlay as NoteEvent[]),
              ),
            );
            expect(totalTicks).toBe(numberOfBeats * TONE_PPQ);
            for (const segment of question.segments) {
              expect(includedAnswers).toContain(segment.rightAnswer);
              expect(partLengthInTicks(segment.partToPlay as NoteEvent[])).toBe(
                TONE_PPQ,
              );
            }
            expect(logic.isQuestionValid!(question)).toBeTrue();
          }
        });
      }
    }

    it('should eventually use every included cell', () => {
      const bar = _.flatten(
        _.times(50, () => getRandomRhythmBar(allRhythmCellIds, 8)),
      );
      expect(_.uniq(bar)).toEqual(
        jasmine.arrayWithExactContents(allRhythmCellIds),
      );
    });

    it('should not produce a completely silent bar when a sounding cell is included', () => {
      for (let i = 0; i < 300; i++) {
        const bar = getRandomRhythmBar(['quarter-rest', 'quarter'], 1);
        expect(bar).toEqual(['quarter']);
      }
    });

    it('should throw a Turkish error when nothing is included', () => {
      expect(() => getRandomRhythmBar([], 4)).toThrowError(
        'En az bir ritim kalıbı seçmelisin.',
      );
    });

    it('should play with the synthesized percussion, after a count-in', () => {
      const question = rhythmExercise
        .logic(defaults)
        .getQuestion() as NotesQuestion<RhythmCellId>;
      expect(question.instrument).toBe(RHYTHM_PERCUSSION);
      expect(question.leadIn).toEqual(getCountIn(4));
      expect(question.cadence).toBeUndefined();
      expect(question.info).toBe(
        '4 tıklık sayımdan sonra 4 vuruşluk ritim çalınır',
      );
    });

    it('should be recreated from its id with the current settings', () => {
      const bar: RhythmCellId[] = ['triplet', 'quarter-rest', 'sixteenths'];
      const id = getRhythmQuestionId(bar);
      expect(parseRhythmQuestionId(id)).toEqual(bar);
      expect(parseRhythmQuestionId('rhythm:quarter,bogus')).toBeNull();
      expect(parseRhythmQuestionId('something-else')).toBeNull();

      const logic = rhythmExercise.logic(
        settingsWith({ pulseDuringRhythm: false }),
      );
      const question = logic.getQuestionById!(
        id,
      ) as NotesQuestion<RhythmCellId>;
      expect(question.id).toBe(id);
      expect(question.segments.map((s) => s.rightAnswer)).toEqual(bar);
      expect(question.segments[0].partToPlay).toEqual(
        getCellPart('triplet', { withPulse: false }),
      );
    });

    it('isQuestionValid should reject questions that do not match the settings', () => {
      const logic = rhythmExercise.logic(defaults);
      const valid = logic.getQuestionById!(
        getRhythmQuestionId(['quarter', 'eighths', 'quarter', 'quarter-rest']),
      )!;
      const wrongLength = logic.getQuestionById!(
        getRhythmQuestionId(['quarter', 'eighths']),
      )!;
      const notIncluded = logic.getQuestionById!(
        getRhythmQuestionId(['quarter', 'triplet', 'quarter', 'quarter']),
      )!;
      expect(logic.isQuestionValid!(valid)).toBeTrue();
      expect(logic.isQuestionValid!(wrongLength)).toBeFalse();
      expect(logic.isQuestionValid!(notIncluded)).toBeFalse();
    });

    it('should replay the bar after a correct answer, highlighting each cell, only when enabled', () => {
      const bar: RhythmCellId[] = ['quarter', 'eighths', 'quarter-rest'];
      const id = getRhythmQuestionId(bar);
      const withReplay = rhythmExercise.logic(
        settingsWith({ playAfterCorrectAnswer: true }),
      ).getQuestionById!(id) as NotesQuestion<RhythmCellId>;
      expect(withReplay.afterCorrectAnswer).toEqual(
        bar.map((cellId) => ({
          partToPlay: getCellPart(cellId, { withPulse: true }),
          answerToHighlight: cellId,
        })),
      );
      const withoutReplay = rhythmExercise.logic(
        settingsWith({ playAfterCorrectAnswer: false }),
      ).getQuestionById!(id) as NotesQuestion<RhythmCellId>;
      expect(withoutReplay.afterCorrectAnswer).toBeUndefined();
    });
  });

  describe('count-in', () => {
    it('should be 4 clicks (3 for a 3-beat bar), however long the bar is', () => {
      expect([1, 2, 3, 4, 5, 6, 7, 8].map(getCountInBeats)).toEqual([
        4, 4, 3, 4, 4, 4, 4, 4,
      ]);
      const longBar = rhythmExercise
        .logic(settingsWith({ numberOfSegments: 8 }))
        .getQuestion() as NotesQuestion<RhythmCellId>;
      expect(longBar.leadIn!.length).toBe(4);
      expect(longBar.info).toBe(
        '4 tıklık sayımdan sonra 8 vuruşluk ritim çalınır',
      );
    });

    it('should click on every beat with an accent on the first', () => {
      const countIn = getCountIn(4);
      expect(countIn.map((e) => ticksOf(e.time))).toEqual([0, 192, 384, 576]);
      expect(countIn.map((e) => e.notes)).toEqual([
        rhythmPercussionNotes.accentClick,
        rhythmPercussionNotes.click,
        rhythmPercussionNotes.click,
        rhythmPercussionNotes.click,
      ]);
      expect(countIn[0].velocity!).toBeGreaterThan(countIn[1].velocity!);
      expect(partLengthInTicks(countIn)).toBe(4 * TONE_PPQ);
    });
  });

  describe('cell parts', () => {
    it('rests should produce no sound, but still last a beat', () => {
      const restPart = getCellPart('quarter-rest', { withPulse: false });
      expect(_.flatMap(restPart, soundingNotes)).toEqual([]);
      expect(partLengthInTicks(restPart)).toBe(TONE_PPQ);

      const eighthRestPart = getCellPart('eighth-rest-eighth', {
        withPulse: false,
      });
      expect(
        eighthRestPart
          .filter((e) => soundingNotes(e).length)
          .map((e) => ticksOf(e.time)),
      ).toEqual([96]);
    });

    it('the pulse click should be on the beat and distinct from the rhythm sound', () => {
      const part = getCellPart('eighths', { withPulse: true });
      const clicks = part.filter(
        (e) => e.notes === rhythmPercussionNotes.click,
      );
      const hits = part.filter((e) => e.notes === rhythmPercussionNotes.hit);
      expect(clicks.map((e) => ticksOf(e.time))).toEqual([0]);
      expect(hits.map((e) => ticksOf(e.time))).toEqual([0, 96]);
      expect(rhythmPercussionNotes.click).not.toBe(rhythmPercussionNotes.hit);
    });
  });

  describe('answers', () => {
    it('should only show included cells', () => {
      const answerList = toGetter(rhythmExercise.logic(defaults).answerList)();
      expect(flatAnswerList(answerList)).toEqual(
        jasmine.arrayWithExactContents(defaults.includedAnswers),
      );
    });

    it('labels should contain notation, Turkish name and syllables', () => {
      const answerList = toGetter(
        rhythmExercise.logic(
          settingsWith({ includedAnswers: allRhythmCellIds }),
        ).answerList,
      )();
      const answerConfigs = Array.from(
        Exercise.getAnswerListIterator(answerList),
      );
      expect(answerConfigs.length).toBe(allRhythmCellIds.length);
      for (const answerConfig of answerConfigs) {
        const cell = rhythmCells[answerConfig.answer as RhythmCellId];
        expect(answerConfig.displayLabel).toBe(getRhythmCellLabelHtml(cell.id));
        expect(answerConfig.displayLabel).toContain(
          `rhythm-notation--${cell.id}`,
        );
        expect(answerConfig.displayLabel).toContain(
          `aria-label="${cell.name}"`,
        );
        expect(answerConfig.displayLabel).toContain(`>${cell.syllables}<`);
        // tapping a button after answering plays that cell
        expect(answerConfig.playOnClick).toEqual(
          getCellPart(cell.id, { withPulse: true }),
        );
      }
    });

    it('Turkish syllables', () => {
      expect(
        allRhythmCellIds.map((id) => [id, rhythmCells[id].syllables]),
      ).toEqual([
        ['quarter', 'ta'],
        ['eighths', 'ti-ti'],
        ['sixteenths', 'tika-tika'],
        ['eighth-sixteenths', 'ti-tika'],
        ['sixteenths-eighth', 'tika-ti'],
        ['dotted-eighth-sixteenth', 'tim-ka'],
        ['triplet', 'tri-o-le'],
        ['quarter-rest', 'sus'],
        ['eighth-rest-eighth', '(sus) ti'],
      ]);
    });

    it('labels should survive Angular HTML sanitizing unchanged', () => {
      const sanitizer = TestBed.inject(DomSanitizer);
      // (the sanitizer writes non-ASCII letters as entities, so compare the resulting DOM)
      const toDom = (html: string) => {
        const template = document.createElement('template');
        template.innerHTML = html;
        return template.innerHTML;
      };
      for (const cellId of allRhythmCellIds) {
        const html = getRhythmCellLabelHtml(cellId);
        expect(toDom(sanitizer.sanitize(SecurityContext.HTML, html)!)).toBe(
          toDom(html),
        );
      }
    });
  });

  describe('notation', () => {
    function countElements(cellId: RhythmCellId) {
      const doc = new DOMParser().parseFromString(
        getRhythmNotationSvg(cellId).svg,
        'image/svg+xml',
      );
      expect(doc.querySelector('parsererror')).withContext(cellId).toBeNull();
      const count = (selector: string) => doc.querySelectorAll(selector).length;
      return {
        heads: count('.head'),
        stems: count('.stem'),
        beams: count('.beam'),
        flags: count('.flag'),
        dots: count('.dot'),
        rests: count('.rest'),
        tuplets: count('.tuplet'),
      };
    }

    const expected: Record<RhythmCellId, ReturnType<typeof countElements>> = {
      quarter: {
        heads: 1,
        stems: 1,
        beams: 0,
        flags: 0,
        dots: 0,
        rests: 0,
        tuplets: 0,
      },
      eighths: {
        heads: 2,
        stems: 2,
        beams: 1,
        flags: 0,
        dots: 0,
        rests: 0,
        tuplets: 0,
      },
      sixteenths: {
        heads: 4,
        stems: 4,
        beams: 2,
        flags: 0,
        dots: 0,
        rests: 0,
        tuplets: 0,
      },
      'eighth-sixteenths': {
        heads: 3,
        stems: 3,
        beams: 2,
        flags: 0,
        dots: 0,
        rests: 0,
        tuplets: 0,
      },
      'sixteenths-eighth': {
        heads: 3,
        stems: 3,
        beams: 2,
        flags: 0,
        dots: 0,
        rests: 0,
        tuplets: 0,
      },
      'dotted-eighth-sixteenth': {
        heads: 2,
        stems: 2,
        beams: 2,
        flags: 0,
        dots: 1,
        rests: 0,
        tuplets: 0,
      },
      triplet: {
        heads: 3,
        stems: 3,
        beams: 1,
        flags: 0,
        dots: 0,
        rests: 0,
        tuplets: 1,
      },
      'quarter-rest': {
        heads: 0,
        stems: 0,
        beams: 0,
        flags: 0,
        dots: 0,
        rests: 1,
        tuplets: 0,
      },
      'eighth-rest-eighth': {
        heads: 1,
        stems: 1,
        beams: 0,
        flags: 1,
        dots: 0,
        rests: 1,
        tuplets: 0,
      },
    };

    allRhythmCellIds.forEach((cellId) => {
      it(`${cellId} should be drawn with the right symbols`, () => {
        expect(countElements(cellId)).toEqual(expected[cellId]);
      });
    });

    it('should not use text or Unicode music symbols', () => {
      for (const cellId of allRhythmCellIds) {
        const { svg } = getRhythmNotationSvg(cellId);
        expect(svg).not.toContain('<text');
        expect(/[\u{1D100}-\u{1D1FF}♩-♯]/u.test(svg)).toBeFalse();
      }
    });

    it('should inject the stylesheet once, without any external URL', () => {
      ensureRhythmNotationStyles();
      ensureRhythmNotationStyles();
      const styles = document.querySelectorAll('style#rhythm-notation-styles');
      expect(styles.length).toBe(1);
      const css = styles[0].textContent!;
      for (const cellId of allRhythmCellIds) {
        expect(css).toContain(`.rhythm-notation--${cellId}`);
      }
      const urls = css.match(/url\("[^"]*"\)/g)!;
      expect(urls.length).toBe(allRhythmCellIds.length * 2);
      for (const url of urls) {
        expect(url.startsWith('url("data:image/svg+xml,')).toBeTrue();
      }
      expect(css).not.toMatch(/https?:/);
    });

    it('should keep its size inside an answer cell, and hide the caption in the answered boxes', () => {
      ensureRhythmNotationStyles();
      // same specificity as the answer cell's compiled `::ng-deep * {width: 100%}`
      const cellStyle = document.createElement('style');
      cellStyle.textContent =
        '.answer-cell[data-test-cell] *{width:100%;margin:0;}';
      document.head.appendChild(cellStyle);
      const container = document.createElement('div');
      container.innerHTML =
        `<div class="answer-cell" data-test-cell style="width:200px">${getRhythmCellLabelHtml('quarter')}</div>` +
        `<app-answer-indication>${getRhythmCellLabelHtml('triplet')}</app-answer-indication>`;
      document.body.appendChild(container);
      try {
        const notation = container.querySelector(
          '.answer-cell .rhythm-notation',
        )!;
        const { width, height } = notation.getBoundingClientRect();
        const { width: svgWidth, height: svgHeight } =
          getRhythmNotationSvg('quarter');
        expect(height).toBe(40);
        expect(width).toBeCloseTo((40 * svgWidth) / svgHeight, 0);
        expect(
          getComputedStyle(
            container.querySelector('.answer-cell .rhythm-label__caption')!,
          ).display,
        ).toBe('block');
        expect(
          getComputedStyle(
            container.querySelector(
              'app-answer-indication .rhythm-label__caption',
            )!,
          ).display,
        ).toBe('none');
      } finally {
        container.remove();
        cellStyle.remove();
      }
    });
  });
});
