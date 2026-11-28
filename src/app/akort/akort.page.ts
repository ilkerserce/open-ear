import { DecimalPipe } from '@angular/common';
import { Component, OnDestroy, computed, inject } from '@angular/core';
import { Config, IonicModule } from '@ionic/angular';
import { TuningStatus, tuningStatus } from '../services/pitch/note-naming';
import {
  MicErrorKind,
  PitchDetectionService,
} from '../services/pitch/pitch-detection.service';
import {
  SelfTestNoteResult,
  TunerSelfTestService,
} from '../services/pitch/tuner-self-test.service';
import { PlayerService } from '../services/player.service';

const STATUS_TEXT: Record<TuningStatus, { label: string; hint: string }> = {
  flat: { label: 'Pes', hint: 'Ses biraz düşük' },
  'in-tune': { label: 'Tam', hint: 'Ses tam yerinde' },
  sharp: { label: 'Tiz', hint: 'Ses biraz yüksek' },
};

const MIC_ERROR_TEXT: Record<MicErrorKind, { title: string; body: string[] }> =
  {
    denied: {
      title: 'Mikrofon izni verilmedi',
      body: [
        'Akort aleti sesi duyabilmek için mikrofona ihtiyaç duyar. Ses kaydedilmez ve hiçbir yere gönderilmez.',
        'İzni tarayıcının site ayarlarından verebilirsin: adres çubuğundaki kilit ya da ayar simgesine dokun, Mikrofon için "İzin ver"i seç ve sayfayı yenile.',
        'iPhone\'da: Ayarlar > Safari > Mikrofon bölümünden "Sor" ya da "İzin Ver"i seç, sonra sayfayı yenile.',
      ],
    },
    unsupported: {
      title: 'Bu tarayıcı mikrofonu desteklemiyor',
      body: [
        "Telefonunda Chrome'un ya da Safari'nin güncel sürümüyle açmayı dene.",
      ],
    },
    insecure: {
      title: 'Mikrofon bu adreste kullanılamıyor',
      body: [
        'Tarayıcılar mikrofonu yalnızca güvenli (https:// ile başlayan) adreslerde açar. Uygulamayı https:// ile başlayan adresinden aç.',
      ],
    },
    'no-device': {
      title: 'Mikrofon bulunamadı',
      body: [
        'Cihazında çalışan bir mikrofon olduğundan emin ol ve tekrar dene.',
      ],
    },
    busy: {
      title: 'Mikrofon açılamadı',
      body: [
        'Başka bir uygulama (örneğin bir arama ya da ses kaydı) mikrofonu kullanıyor olabilir. Onu kapatıp tekrar dene.',
      ],
    },
    unknown: {
      title: 'Mikrofon açılamadı',
      body: ['Sayfayı yenileyip tekrar dene.'],
    },
  };

@Component({
  selector: 'app-akort',
  templateUrl: './akort.page.html',
  styleUrls: ['./akort.page.scss'],
  standalone: true,
  imports: [IonicModule, DecimalPipe],
})
export class AkortPage implements OnDestroy {
  readonly pitch = inject(PitchDetectionService);
  readonly selfTest = inject(TunerSelfTestService);
  private readonly _player = inject(PlayerService);
  // iOS mode shows a text next to the back icon (defaults to English "Back")
  readonly backButtonText =
    inject(Config).get('mode') === 'ios' ? 'Geri' : null;

  readonly reading = this.pitch.reading;
  readonly tuning = computed(() => {
    const reading = this.reading();
    return reading ? tuningStatus(reading.cents) : null;
  });
  readonly statusText = computed(() => {
    const tuning = this.tuning();
    return tuning ? STATUS_TEXT[tuning] : null;
  });
  readonly waitingText = computed(() => {
    switch (this.pitch.status()) {
      case 'listening':
        return 'Dinliyorum… Bir nota çal ya da söyle.';
      case 'starting':
        return 'Mikrofon açılıyor… İzin istenirse "İzin ver"e dokun.';
      default:
        return "Başlat'a dokun, sonra bir nota çal ya da söyle.";
    }
  });
  readonly roundedCents = computed(() => {
    const reading = this.reading();
    return reading ? Math.round(reading.cents) : null;
  });
  /** Deviation as shown to the user, e.g. "+12", "−7", "0". */
  readonly centsText = computed(() => {
    const cents = this.roundedCents();
    if (cents === null) {
      return '';
    }
    return cents > 0 ? `+${cents}` : cents < 0 ? `−${-cents}` : '0';
  });
  /** Needle position, 0% = −50 cents, 50% = in tune, 100% = +50 cents. */
  readonly needlePercent = computed(() => {
    const reading = this.reading();
    const cents = reading ? Math.max(-50, Math.min(50, reading.cents)) : 0;
    return 50 + cents;
  });
  readonly micError = computed(() => {
    const error = this.pitch.error();
    return error ? MIC_ERROR_TEXT[error] : null;
  });
  readonly selfTestSummary = computed(() => {
    if (this.selfTest.state() !== 'done') {
      return null;
    }
    const results = this.selfTest.results();
    if (results.every((r) => r.outcome === 'correct')) {
      return {
        ok: true,
        text: 'Harika! Akort aleti bu cihazda doğru çalışıyor.',
      };
    }
    if (results.every((r) => r.outcome === 'not-heard')) {
      return {
        ok: false,
        text: 'Hiçbir nota duyulmadı. Telefonun sesini açıp tekrar dene. iPhone kullanıyorsan sessiz mod düğmesinin kapalı olduğundan emin ol.',
      };
    }
    return {
      ok: false,
      text: 'Bazı notalar doğru duyulmadı. Sesi biraz daha açıp sessiz bir yerde tekrar dene.',
    };
  });
  /** A method (not computed): PlayerService.isReady is not a signal. */
  selfTestProgress(): string | null {
    const index = this.selfTest.currentIndex();
    if (this.selfTest.state() !== 'running') {
      return null;
    }
    if (index < 0) {
      return 'Mikrofon açılıyor…';
    }
    if (index === 0 && !this._player.isReady) {
      return 'Piyano sesleri yükleniyor, ilk seferde biraz sürebilir…';
    }
    const note = this.selfTest.notes[index];
    return `Çalınıyor: ${note.turkishName} (${note.letterName}) – ${index + 1}/${this.selfTest.notes.length}`;
  }

  toggleListening(): void {
    if (
      this.pitch.status() === 'listening' ||
      this.pitch.status() === 'starting'
    ) {
      this.selfTest.cancel();
      this.pitch.stop();
    } else {
      // must run synchronously inside the tap (iOS)
      this.pitch.start();
    }
  }

  runSelfTest(): void {
    this.selfTest.run();
  }

  resultText(result: SelfTestNoteResult): string {
    switch (result.outcome) {
      case 'correct':
        return 'Doğru duyuldu';
      case 'wrong':
        return `Yanlış: ${result.heard!.turkishName} (${result.heard!.letterName}) duyuldu`;
      case 'not-heard':
        return 'Duyulmadı';
    }
  }

  resultIcon(result: SelfTestNoteResult): string {
    return result.outcome === 'correct'
      ? 'checkmark-circle'
      : result.outcome === 'wrong'
        ? 'close-circle'
        : 'help-circle';
  }

  ionViewWillLeave(): void {
    this._release();
  }

  ngOnDestroy(): void {
    this._release();
  }

  private _release(): void {
    this.selfTest.cancel();
    this.pitch.stop();
  }
}
