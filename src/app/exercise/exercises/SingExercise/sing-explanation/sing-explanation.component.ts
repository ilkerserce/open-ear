import { Component } from '@angular/core';
import { InfoPanelComponent } from '../../../../shared/components/shared-components/info-panel/info-panel.component';

/** What both "Söyle" explanations share: headphones, privacy and tips. */
@Component({
  selector: 'app-sing-tips',
  standalone: true,
  imports: [InfoPanelComponent],
  template: `
    <app-info-panel>
      <b>Kulaklık takman önerilir.</b> Böylece mikrofon piyanoyu değil yalnızca
      seni duyar. Kulaklıksız da çalışır: uygulama kendi çaldığı sesi dinlememek
      için o ses bitene kadar bekler. Yine de kulaklıkla daha güvenilir sonuç
      alırsın.
    </app-info-panel>
    <p>
      Uygulama mikrofonu yalnızca sesinin ne kadar kalın ya da ince olduğunu
      anlamak için kullanır. Ses kaydedilmez ve hiçbir yere gönderilmez.
    </p>
    <h2>İpuçları</h2>
    <ul>
      <li>Sessiz bir yerde dene.</li>
      <li>
        "Aaa" ya da "Laa" diye, düz ve rahat bir sesle söyle; sesi yarım saniye
        kadar tut.
      </li>
      <li>
        <b>Pes</b>, sesin olması gerekenden biraz kalın demektir: sesini biraz
        incelt. <b>Tiz</b>, biraz ince demektir: sesini biraz kalınlaştır.
      </li>
      <li>
        Notayı kendi sesine uygun yükseklikte söyleyebilirsin. Erkekler
        kadınlardan daha kalın söyler; ikisi de doğru sayılır.
      </li>
      <li>
        Zorlanırsan Akort sayfasını aç: söylediğin notanın adını ve pes mi tiz
        mi olduğunu orada canlı görebilirsin.
      </li>
    </ul>
  `,
})
export class SingTipsComponent {}

@Component({
  selector: 'app-sing-back-explanation',
  standalone: true,
  imports: [SingTipsComponent],
  template: `
    <p>Bu alıştırmada <b>sen söylersin</b>, uygulama dinler.</p>
    <ol>
      <li>Piyano bir nota çalar. Dikkatle dinle.</li>
      <li>Ekranda <b>"Şimdi söyle!"</b> yazınca aynı notayı sesinle söyle.</li>
      <li>
        Uygulama sesini mikrofonla dinler ve sonucu yazar:
        <b>Doğru!</b>, <b>Biraz pes</b>, <b>Biraz tiz</b> ya da
        <b>Farklı bir nota söyledin</b>.
      </li>
    </ol>
    <p>
      Olmazsa tekrar dene ya da notayı tekrar dinle. Başlamak için önce
      <b>Mikrofonu aç</b> düğmesine dokun.
    </p>
    <app-sing-tips />
  `,
})
export class SingBackExplanationComponent {}

@Component({
  selector: 'app-sing-degree-explanation',
  standalone: true,
  imports: [SingTipsComponent],
  template: `
    <p>
      Bu alıştırmada önce birkaç akor çalınır (kadans). Bu akorlar bir "ev"
      sesi, yani tonu kulağına yerleştirir.
    </p>
    <p>
      Sonra ekranda bir <b>derece</b> yazar, örneğin <b>3</b> (ya da Hareketli
      Do gösteriminde <b>Mi</b>). Hiçbir nota çalınmaz: o sesi kafanda canlandır
      ve sesinle söyle. Uygulama, söylediğin sesin bu tonda hangi dereceye denk
      geldiğini kontrol eder.
    </p>
    <p>
      <b>1</b> tonun ana sesidir, eve dönmüş gibi hissettiren ses. "Do, Re, Mi"
      diye sayarsan 1 = Do, 2 = Re, 3 = Mi olur.
    </p>
    <p>
      <b>İpucu:</b> İçinden 1'den başlayarak "Do, Re, Mi…" diye say; hedef
      dereceye gelince o sesi yüksek sesle söyle. Doğru söylediğinde uygulama o
      notayı çalar, kendi sesinle karşılaştırabilirsin.
    </p>
    <app-sing-tips />
  `,
})
export class SingDegreeExplanationComponent {}
