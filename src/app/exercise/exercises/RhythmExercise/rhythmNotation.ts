import {
  RhythmCellId,
  RhythmSymbol,
  allRhythmCellIds,
  rhythmCells,
} from './rhythmCells';

/**
 * Draws one-beat rhythm cells as small SVG pictures (note heads, stems, beams,
 * flags, dots, the triplet "3" and rests) - no music font or Unicode music
 * symbols are needed, so it renders the same on every phone.
 *
 * Answer labels are rendered with [innerHTML], which strips <svg>. So the label
 * is a plain <span> with a CSS class, and the SVG is applied as a CSS mask
 * filled with `currentColor`. This way the notation automatically takes the
 * text color of wherever it is shown (answer buttons, right / wrong states,
 * dark mode, the answered boxes at the top, the settings page).
 * */

/** The top of the drawing is above y=0, to make room for the triplet "3" above the beam */
const VIEWBOX_TOP = -4.5;
export const NOTATION_VIEWBOX_HEIGHT = 46 - VIEWBOX_TOP;

const HEAD_Y = 38;
const HEAD_RX = 5;
const HEAD_RY = 3.6;
const STEM_OFFSET = 4.3;
const STEM_TOP = 12;
const STEM_WIDTH = 1.5;
const BEAM_THICKNESS = 3.5;
const SECONDARY_BEAM_TOP = STEM_TOP + 6.5;
const NOTE_SPACING = 13;
const FIRST_X = 7;
const DOT_EXTRA_SPACE = 3;
const SIXTEENTH_STUB_LENGTH = 5;
const TUPLET_TOP = -3;
const TUPLET_HEIGHT = 12;
const TUPLET_STROKE_WIDTH = 1.8;

const beamableValues: RhythmSymbol['value'][] = [
  'eighth',
  'sixteenth',
  'dotted-eighth',
  'triplet-eighth',
];

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface RhythmNotationSvg {
  svg: string;
  width: number;
  height: number;
}

export function getRhythmNotationSvg(cellId: RhythmCellId): RhythmNotationSvg {
  const symbols = rhythmCells[cellId].symbols;
  const elements: string[] = [];
  let maxX = 0;
  const extend = (x: number) => (maxX = Math.max(maxX, x));

  // horizontal positions
  const xs: number[] = [];
  let x = FIRST_X;
  for (const symbol of symbols) {
    xs.push(x);
    x +=
      NOTE_SPACING + (symbol.value === 'dotted-eighth' ? DOT_EXTRA_SPACE : 0);
  }

  const noteIndexes = symbols
    .map((symbol, i) => (symbol.kind === 'note' ? i : -1))
    .filter((i) => i !== -1);
  const beamedIndexes = noteIndexes.filter((i) =>
    beamableValues.includes(symbols[i].value),
  );
  const isBeamed = beamedIndexes.length >= 2;
  const stemX = (i: number) => xs[i] + STEM_OFFSET;

  symbols.forEach((symbol, i) => {
    const cx = xs[i];
    if (symbol.kind === 'rest') {
      if (symbol.value === 'quarter') {
        // quarter rest: thin stroke, thick diagonal, thin stroke, then a hook
        const stroke = (d: string, width: number) =>
          `<path d="${d}" fill="none" stroke="#000" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
        elements.push(
          `<g class="rest">` +
            stroke(`M${round(cx - 2)} 13.5 L${round(cx + 3)} 20`, 1.6) +
            stroke(`M${round(cx + 3)} 20 L${round(cx - 1.5)} 26.5`, 3.6) +
            stroke(`M${round(cx - 1.5)} 26.5 L${round(cx + 3)} 32.5`, 1.8) +
            stroke(
              `M${round(cx + 3)} 32.5 C${round(cx - 1)} 30.5 ${round(cx - 3.8)} 34.5 ${round(cx + 0.5)} 39.5`,
              2.4,
            ) +
            `</g>`,
        );
        extend(cx + 5);
      } else {
        // eighth rest: a small ball with a slanted stem (like a "7")
        elements.push(
          `<g class="rest">` +
            `<circle cx="${round(cx - 2)}" cy="22" r="2.4" fill="#000"/>` +
            `<path d="M${round(cx - 1.5)} 23.8 Q${round(cx + 1.5)} 24.6 ${round(cx + 4)} 20 L${round(cx + 0.5)} 37" fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>` +
            `</g>`,
        );
        extend(cx + 4.8);
      }
      return;
    }

    // note head (filled, slightly tilted) and stem
    elements.push(
      `<ellipse class="head" cx="${round(cx)}" cy="${HEAD_Y}" rx="${HEAD_RX}" ry="${HEAD_RY}" transform="rotate(-20 ${round(cx)} ${HEAD_Y})" fill="#000"/>`,
      `<rect class="stem" x="${round(stemX(i) - STEM_WIDTH / 2)}" y="${STEM_TOP}" width="${STEM_WIDTH}" height="${HEAD_Y - 1 - STEM_TOP}" fill="#000"/>`,
    );
    extend(cx + HEAD_RX + 0.5);

    if (symbol.value === 'dotted-eighth') {
      elements.push(
        `<circle class="dot" cx="${round(cx + 8.5)}" cy="${HEAD_Y - 1.5}" r="1.6" fill="#000"/>`,
      );
      extend(cx + 10.1);
    }

    // a lone eighth / sixteenth gets a flag
    if (!isBeamed && symbol.value !== 'quarter') {
      const sx = stemX(i);
      elements.push(
        `<path class="flag" d="M${round(sx - 0.7)} ${STEM_TOP} C${round(sx + 1)} 17 ${round(sx + 7)} 19 ${round(sx + 5.5)} 28 C${round(sx + 5.2)} 22.5 ${round(sx + 3)} 20 ${round(sx - 0.7)} 19 Z" fill="#000"/>`,
      );
      extend(sx + 7);
    }
  });

  if (isBeamed) {
    const first = beamedIndexes[0];
    const last = beamedIndexes[beamedIndexes.length - 1];
    const left = stemX(first) - STEM_WIDTH / 2;
    const right = stemX(last) + STEM_WIDTH / 2;
    elements.push(beam(left, right, STEM_TOP));
    extend(right);

    // secondary beams for sixteenths
    let run: number[] = [];
    const flushRun = () => {
      if (run.length >= 2) {
        elements.push(
          beam(
            stemX(run[0]) - STEM_WIDTH / 2,
            stemX(run[run.length - 1]) + STEM_WIDTH / 2,
            SECONDARY_BEAM_TOP,
          ),
        );
      } else if (run.length === 1) {
        // a single sixteenth in a beamed group: short stub pointing to its neighbour
        const i = run[0];
        const pointsLeft = i !== first;
        const sx = stemX(i);
        elements.push(
          pointsLeft
            ? beam(
                sx - SIXTEENTH_STUB_LENGTH,
                sx + STEM_WIDTH / 2,
                SECONDARY_BEAM_TOP,
              )
            : beam(
                sx - STEM_WIDTH / 2,
                sx + SIXTEENTH_STUB_LENGTH,
                SECONDARY_BEAM_TOP,
              ),
        );
      }
      run = [];
    };
    for (const i of beamedIndexes) {
      if (symbols[i].value === 'sixteenth') {
        run.push(i);
      } else {
        flushRun();
      }
    }
    flushRun();

    // triplet "3" above the beam (a flat-top "3": top bar, diagonal, round lower bowl)
    if (beamedIndexes.some((i) => symbols[i].value === 'triplet-eighth')) {
      const cx = (stemX(first) + stemX(last)) / 2;
      const x = (dx: number) => round(cx + dx);
      const y = (fraction: number) =>
        round(TUPLET_TOP + fraction * TUPLET_HEIGHT);
      elements.push(
        `<path class="tuplet" d="M${x(-3.6)} ${y(0)} H${x(3.1)} L${x(-0.6)} ${y(0.4)} Q${x(4.2)} ${y(0.4)} ${x(4.2)} ${y(0.69)} Q${x(4.2)} ${y(1)} ${x(-0.3)} ${y(1)} Q${x(-3.1)} ${y(1)} ${x(-4.2)} ${y(0.86)}" fill="none" stroke="#000" stroke-width="${TUPLET_STROKE_WIDTH}" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
  }

  const width = round(maxX + 2);
  const height = NOTATION_VIEWBOX_HEIGHT;
  return {
    width,
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${VIEWBOX_TOP} ${width} ${height}" width="${width}" height="${height}">${elements.join('')}</svg>`,
  };
}

function beam(left: number, right: number, top: number): string {
  return `<rect class="beam" x="${round(left)}" y="${top}" width="${round(right - left)}" height="${BEAM_THICKNESS}" fill="#000"/>`;
}

function cssClassOf(cellId: RhythmCellId): string {
  return `rhythm-notation--${cellId}`;
}

function toCssDataUrl(svg: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * HTML used as the display label of a cell.
 * Only uses elements and attributes that survive Angular's HTML sanitizer.
 * */
export function getRhythmCellLabelHtml(cellId: RhythmCellId): string {
  const cell = rhythmCells[cellId];
  return (
    `<span class="rhythm-label">` +
    `<span class="rhythm-notation ${cssClassOf(cellId)}" role="img" aria-label="${cell.name}"></span>` +
    `<span class="rhythm-label__caption">${cell.syllables}</span>` +
    `</span>`
  );
}

export function getRhythmNotationCss(): string {
  const cellRules = allRhythmCellIds.map((cellId) => {
    const { svg, width, height } = getRhythmNotationSvg(cellId);
    const url = toCssDataUrl(svg);
    return `.rhythm-label .rhythm-notation.${cssClassOf(cellId)}{--rhythm-aspect:${round(width / height)};-webkit-mask-image:${url};mask-image:${url};}`;
  });

  return [
    `.rhythm-label{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;line-height:1.1;--rhythm-notation-height:40px;}`,
    // the class is doubled to beat the answer button's `::ng-deep * {width: 100%}` rule
    `.rhythm-label .rhythm-notation.rhythm-notation{display:block;flex:none;margin:0;height:var(--rhythm-notation-height);width:calc(var(--rhythm-notation-height) * var(--rhythm-aspect));background-color:currentColor;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;-webkit-mask-size:contain;mask-size:contain;}`,
    `.rhythm-label .rhythm-label__caption{display:block;width:auto;font-size:0.8em;text-transform:none;letter-spacing:0;white-space:nowrap;}`,
    // answer buttons grow to fit notation + caption
    `ion-button:has(.rhythm-label){height:auto;min-height:60px;--padding-top:4px;--padding-bottom:4px;}`,
    // answer rows have a fixed height for one line of text; let them grow with the buttons
    `app-answers-row:has(.rhythm-label){height:auto;min-height:60px;}`,
    // the small "answered" boxes above the buttons only show the notation
    `app-answer-indication .rhythm-label{--rhythm-notation-height:31px;}`,
    `app-answer-indication .rhythm-label .rhythm-label__caption{display:none;}`,
    ...cellRules,
  ].join('\n');
}

const STYLE_ELEMENT_ID = 'rhythm-notation-styles';

/**
 * Adds the notation stylesheet to the page once (it's generated from the cell definitions above).
 * */
export function ensureRhythmNotationStyles(): void {
  if (typeof document === 'undefined') {
    return;
  }
  if (document.getElementById(STYLE_ELEMENT_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = getRhythmNotationCss();
  document.head.appendChild(style);
}
