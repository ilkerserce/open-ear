import { Component, inject } from '@angular/core';
import { IonicModule } from '@ionic/angular';
import { PlayerService } from '../../../../services/player.service';
import { RHYTHM_PERCUSSION } from '../../../../services/synth-instruments';
import { InfoPanelComponent } from '../../../../shared/components/shared-components/info-panel/info-panel.component';
import { RhythmCellId, rhythmCells } from '../rhythmCells';
import {
  ensureRhythmNotationStyles,
  getRhythmCellLabelHtml,
} from '../rhythmNotation';
import { getCountInAndBarPart } from '../rhythmPlayback';

const EXAMPLE_BPM = 80;

const descriptions: Record<RhythmCellId, string> = {
  quarter: 'Vuruş başına tek ses.',
  eighths: 'Vuruş ikiye bölünür: iki eşit ses.',
  sixteenths: 'Vuruş dörde bölünür: dört hızlı ses.',
  'eighth-sixteenths': 'Önce bir orta ses, sonra iki hızlı ses.',
  'sixteenths-eighth': 'Önce iki hızlı ses, sonra bir orta ses.',
  'dotted-eighth-sixteenth':
    'Uzun-kısa: ilk ses vuruşun dörtte üçü kadar sürer, ikincisi kısa gelir. Sekerek yürümeye benzer.',
  triplet: 'Vuruş üçe bölünür: üç eşit ses. Üstündeki "3" bunu gösterir.',
  'quarter-rest': 'O vuruşta hiç ses yok. Sessizlik de ritmin bir parçasıdır.',
  'eighth-rest-eighth':
    'Vuruşun ilk yarısı sessiz, ses vuruşun tam ortasında gelir.',
};

@Component({
  selector: 'app-rhythm-explanation',
  templateUrl: './rhythm-explanation.component.html',
  styleUrls: ['./rhythm-explanation.component.scss'],
  standalone: true,
  imports: [IonicModule, InfoPanelComponent],
})
export class RhythmExplanationComponent {
  private readonly _player = inject(PlayerService);

  readonly cells = (Object.keys(rhythmCells) as RhythmCellId[]).map(
    (cellId) => ({
      id: cellId,
      name: rhythmCells[cellId].name,
      syllables: rhythmCells[cellId].syllables,
      description: descriptions[cellId],
      labelHtml: getRhythmCellLabelHtml(cellId),
    }),
  );

  constructor() {
    ensureRhythmNotationStyles();
  }

  /**
   * Count-in, then the same cell four times (one bar)
   * */
  play(cellId: RhythmCellId): void {
    this._player.playMultipleParts([
      {
        partOrTime: getCountInAndBarPart([cellId, cellId, cellId, cellId], {
          withPulse: true,
        }),
        instrumentName: RHYTHM_PERCUSSION,
        bpm: EXAMPLE_BPM,
      },
    ]);
  }
}
