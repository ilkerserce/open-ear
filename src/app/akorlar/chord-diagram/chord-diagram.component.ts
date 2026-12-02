import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { ChordEntry } from '../chord-library';
import { Voicing } from '../chord-theory';
import { diagramAriaLabel, layoutDiagram } from './chord-diagram.logic';

/**
 * A standard chord box as inline SVG: 6 strings (thick low Mi on the left unless `mirrored`),
 * frets, finger numbers in the dots, barres as bars, × / ○ above the strings, the base fret
 * label, and under the box the note each string sounds plus the string names.
 */
@Component({
  selector: 'app-chord-diagram',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./chord-diagram.component.scss'],
  template: `
    @if (layout(); as l) {
      <svg
        [attr.viewBox]="'0 0 ' + l.width + ' ' + l.height"
        [attr.aria-label]="ariaLabel()"
        [attr.data-mirrored]="mirrored()"
        role="img"
        data-test="chord-diagram"
      >
        <!-- frets -->
        @for (y of l.fretLineYs; track $index) {
          <line
            class="fret"
            [class.nut]="$first && l.baseFret === 1"
            [attr.x1]="l.left"
            [attr.x2]="l.right"
            [attr.y1]="y"
            [attr.y2]="y"
            [attr.data-test]="$first && l.baseFret === 1 ? 'nut' : null"
          />
        }
        <!-- strings -->
        @for (c of l.columns; track c.string) {
          <line
            class="string"
            [attr.x1]="c.x"
            [attr.x2]="c.x"
            [attr.y1]="l.top"
            [attr.y2]="l.bottom"
            [attr.stroke-width]="c.strokeWidth"
          />
          @if (c.marker) {
            <text
              class="marker"
              [class.muted]="c.marker === '×'"
              [attr.x]="c.x"
              [attr.y]="l.markerY"
              [attr.data-string]="c.string"
              data-test="marker"
            >
              {{ c.marker }}
            </text>
          }
          <text
            class="note"
            [class.root]="c.isRoot"
            [attr.x]="c.x"
            [attr.y]="l.noteY"
            [attr.data-string]="c.string"
            data-test="note"
          >
            {{ c.note ?? '' }}
          </text>
          <text
            class="string-name"
            [attr.x]="c.x"
            [attr.y]="l.stringNameY"
            data-test="string-name"
          >
            {{ c.stringName }}
          </text>
          <text class="string-letter" [attr.x]="c.x" [attr.y]="l.letterY">
            {{ c.letter }}
          </text>
        }
        @if (l.baseFretLabel) {
          <text
            class="base-fret"
            [attr.x]="l.baseFretLabelX"
            [class.start]="l.baseFretLabelAnchor === 'start'"
            [attr.y]="l.baseFretLabelY"
            data-test="base-fret"
          >
            <tspan class="number">{{ l.baseFret }}.</tspan>
            <tspan class="word" [attr.x]="l.baseFretLabelX" dy="13">
              perde
            </tspan>
          </text>
        }
        <!-- barres -->
        @for (b of l.barres; track $index) {
          <g
            [attr.data-fret]="b.fret"
            [attr.data-from]="b.fromString"
            [attr.data-to]="b.toString"
            data-test="barre"
          >
            <rect
              class="barre"
              [attr.x]="b.x"
              [attr.y]="b.y"
              [attr.width]="b.width"
              [attr.height]="b.height"
              [attr.rx]="b.height / 2"
            />
            <text
              class="finger"
              [attr.x]="b.x + b.width / 2"
              [attr.y]="b.y + b.height / 2 + 5"
            >
              {{ b.finger }}
            </text>
          </g>
        }
        <!-- fingers -->
        @for (d of l.dots; track d.string) {
          <g
            [attr.data-string]="d.string"
            [attr.data-fret]="d.fret"
            [attr.data-finger]="d.finger"
            data-test="dot"
          >
            <circle
              class="dot"
              [class.root]="d.isRoot"
              [attr.cx]="d.x"
              [attr.cy]="d.y"
              [attr.r]="l.dotRadius"
            />
            <text class="finger" [attr.x]="d.x" [attr.y]="d.y + 5">
              {{ d.finger }}
            </text>
          </g>
        }
      </svg>
    }
  `,
})
export class ChordDiagramComponent {
  readonly voicing = input.required<Voicing>();
  readonly chord = input.required<Pick<ChordEntry, 'spec' | 'bassName'>>();
  readonly mirrored = input(false);
  /** Spoken before the string list, e.g. "G (Sol majör), konum 1/4". */
  readonly label = input('');

  readonly layout = computed(() =>
    layoutDiagram(this.voicing(), this.chord(), this.mirrored()),
  );
  readonly ariaLabel = computed(() => {
    const strings = diagramAriaLabel(this.voicing(), this.chord());
    const label = this.label();
    return label ? `${label}. ${strings}` : strings;
  });
}
