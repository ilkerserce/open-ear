import { Component } from '@angular/core';
import { IonicModule } from '@ionic/angular';
import { NoteEvent } from '../../services/player.service';
import { CollapsibleComponent } from '../../shared/components/shared-components/collapsible/collapsible.component';
import { InfoPanelComponent } from '../../shared/components/shared-components/info-panel/info-panel.component';
import { PlayOnClickDirective } from '../../shared/components/shared-components/play-on-click.directive';
import {
  Chord,
  ChordSymbol,
  IV_V_I_CADENCE_IN_C,
  TriadPosition,
} from '../utility/music/chords';
import { RomanNumeralSymbolComponent } from './ChordInKeyExercise/chord-in-key-explanation/roman-numeral-symbol.component';

@Component({
  selector: 'app-chords-shared-explanation',
  standalone: true,
  imports: [
    CollapsibleComponent,
    InfoPanelComponent,
    IonicModule,
    RomanNumeralSymbolComponent,
    PlayOnClickDirective,
  ],
  template: `
    <app-info-panel>
      <b>İpucu!</b> Her akorun kendine özgü bir gerilim/çözülme hissi vardır.
      <app-roman-numeral-symbol symbol="I" />
      akoru en dingin hissi verir;
      <app-roman-numeral-symbol symbol="V" />
      akorunda ise gerilim vardır, bir yere gitmek "ister".
    </app-info-panel>

    <p>
      <b>Not!</b> Bu uygulama <b>slash (bölü) akorlar için kendine özgü bir
      gösterim</b> kullanır. Bu gösterim, klasik Romen rakamı analizi ile caz
      akor sembollerinin birleşimidir. Bu gösterimde
      <app-roman-numeral-symbol symbol="I/3" />
      C majörde "C/E" demektir. Ayrıntılar aşağıda.
    </p>

    <p>
      <b>Ayarlarda daha karmaşık akorlar seçmek için</b> istediğin bas notasına
      sahip üç sesli akora basılı tut. Açılan pencerede aynı bas notasına sahip
      başka birçok akoru seçebilirsin. Alıştırma sırasında kısa bir dokunuş
      varsayılan akoru seçer; basılı tutup kaydırarak diğerlerini
      seçebilirsin.
    </p>

    <app-collapsible>
      <h2>Üç sesli akorlar ve Romen rakamları</h2>
      <p>Üç sesli akorlar, 3'lü aralıklarla üst üste dizilen 3 notadan oluşur.</p>
      <p>Örneğin C majör tonunda şu akoru kurabiliriz:</p>
      <app-info-panel><b>C</b> D <b>E</b> F <b>G</b> A B</app-info-panel>
      <p>
        Birinci dereceden (tonik notadan) başlayarak kurulduğu için
        <b
          >bu akora
          <app-roman-numeral-symbol symbol="I" />
          (bir) akoru denir</b
        >.
        <app-roman-numeral-symbol symbol="I" />
        akoru en "dinlenmiş" akordur ve hiç gerilim taşımaz.
      </p>
      <ion-button [color]="'light'" [appPlayOnClick]="cadenceAndIChord">
        Kadans + &nbsp;<app-roman-numeral-symbol symbol="I" />&nbsp; akoru
      </ion-button>
      <p>
        5. dereceden de bir üç sesli akor kurarak 'V' (beş) akorunu elde
        edebiliriz. Bu akorun nasıl gerilim taşıdığına ve toniğe çözülmek
        istediğine dikkat et.
      </p>
      <ion-button [color]="'light'" [appPlayOnClick]="cadenceAndVChord">
        Kadans + &nbsp;<app-roman-numeral-symbol symbol="V" />&nbsp; akoru
      </ion-button>
      <p>
        Akorun verdiği his tona bağlı olduğundan, akorları herhangi bir tondaki
        derecelerine göre Romen rakamlarıyla gösteririz.
      </p>
      <p>
        Minör akorları küçük harfle (
        <app-roman-numeral-symbol symbol="ii" />
        ,
        <app-roman-numeral-symbol symbol="iii" />
        ve
        <app-roman-numeral-symbol symbol="vi" />
        ), eksik akorları ise dim ile (
        <app-roman-numeral-symbol symbol="viidim" />
        ) gösterdiğimize dikkat et.
      </p>

      <h2>Ek sesler ve çevrimler</h2>
      <p>
        Romen rakamı analizi esas olarak klasik müzik düşünülerek geliştirildi;
        bu yüzden caz gibi modern müzik türlerinde karşılaşılan daha karmaşık
        akorları ifade etmekte pek başarılı değildir. Bu eksikliği gidermek için
        uygulama, ek sesleri ve çevrimleri yazarken cazdan ödünç alınmış kendine
        özgü bir gösterim kullanır.
      </p>
      <ul>
        <li>
          Ek sesler cazdaki gibi yazılır. Örneğin:
          <app-roman-numeral-symbol symbol="I6" />
          C majörde C6 (C-E-G-A) demektir; C/E (1. çevrimdeki C) DEĞİL.
        </li>
        <li>
          Çevrimler, bölü (/) işaretinin ardından bas notasının derecesi
          yazılarak gösterilir. Örneğin:
          <app-roman-numeral-symbol symbol="I/3" />
          C majörde C/E demektir (basta E olacak şekilde E-C-E-G).
          <app-roman-numeral-symbol symbol="I" />
          bunun birinci akor (C) olduğunu, /3 ise basta 3. derecenin (E)
          bulunduğunu gösterir.
        </li>
      </ul>
    </app-collapsible>
  `,
  styles: ``,
})
export class ChordsSharedExplanationComponent {
  getChordExample(
    chordSymbol: ChordSymbol,
    position: TriadPosition,
  ): NoteEvent[] {
    return [
      ...IV_V_I_CADENCE_IN_C,
      {
        notes: [],
        duration: '4n',
      },
      {
        notes: new Chord(chordSymbol).getVoicing({
          position: position,
        }),
        velocity: 0.3,
        duration: '1n',
      },
    ];
  }

  readonly cadenceAndIChord: NoteEvent[] = this.getChordExample(
    'C',
    TriadPosition.Octave,
  );

  readonly cadenceAndVChord: NoteEvent[] = this.getChordExample(
    'G',
    TriadPosition.Third,
  );
}
