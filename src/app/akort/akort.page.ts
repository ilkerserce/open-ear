import { DecimalPipe } from '@angular/common';
import { Component, OnDestroy, computed, inject } from '@angular/core';
import { Config, IonicModule } from '@ionic/angular';
import {
  MicErrorTextOptions,
  getMicErrorText,
} from '../services/pitch/mic-error-text';
import { TuningStatus, tuningStatus } from '../services/pitch/note-naming';
import { PitchDetectionService } from '../services/pitch/pitch-detection.service';
import {
  SelfTestNoteResult,
  TunerSelfTestService,
} from '../services/pitch/tuner-self-test.service';

const STATUS_TEXT: Record<TuningStatus, { label: string; hint: string }> = {
  flat: { label: 'Pes', hint: 'Ses biraz düşük' },
  'in-tune': { label: 'Tam', hint: 'Ses tam yerinde' },
  sharp: { label: 'Tiz', hint: 'Ses biraz yüksek' },
};

const MIC_ERROR_OPTIONS: MicErrorTextOptions = {
  purpose: 'Akort aleti sesi duyabilmek için mikrofona ihtiyaç duyar.',
  tapStart: "Başlat'a",
};

/** "+12", "−7", "0" */
function formatCents(cents: number): string {
  const rounded = Math.round(cents);
  return rounded > 0 ? `+${rounded}` : rounded < 0 ? `−${-rounded}` : '0';
}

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
  // iOS mode shows a text next to the back icon (defaults to English "Back")
  readonly backButtonText =
    inject(Config).get('mode') === 'ios' ? 'Geri' : null;

  readonly reading = this.pitch.reading;
  readonly roundedCents = computed(() => {
    const reading = this.reading();
    return reading ? Math.round(reading.cents) : null;
  });
  /** Judged on the rounded value, so the label always matches the number shown. */
  readonly tuning = computed(() => {
    const cents = this.roundedCents();
    return cents === null ? null : tuningStatus(cents);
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
  /** Deviation as shown to the user, e.g. "+12", "−7", "0". */
  readonly centsText = computed(() => {
    const cents = this.roundedCents();
    return cents === null ? '' : formatCents(cents);
  });
  /**
   * For screen readers: changes only when the note or the Pes/Tam/Tiz status changes, not on
   * every analysis.
   */
  readonly announcement = computed(() => {
    const reading = this.reading();
    const status = this.statusText();
    return reading && status ? `${reading.turkishName}, ${status.label}` : '';
  });
  /** Needle position, 0% = −50 cents, 50% = in tune, 100% = +50 cents. */
  readonly needlePercent = computed(() => {
    const reading = this.reading();
    const cents = reading ? Math.max(-50, Math.min(50, reading.cents)) : 0;
    return 50 + cents;
  });
  readonly micError = computed(() => {
    const error = this.pitch.error();
    return error ? getMicErrorText(error, MIC_ERROR_OPTIONS) : null;
  });
  readonly selfTestSummary = computed(() => {
    switch (this.selfTest.state()) {
      case 'mic-error':
        return {
          ok: false,
          text: 'Test için mikrofon gerekiyor. Yukarıdaki açıklamaya göz at.',
        };
      case 'mic-lost':
        return {
          ok: false,
          text: 'Test yarıda kaldı: mikrofon kapandı (örneğin uygulamadan çıkıldı ya da mikrofon bağlantısı kesildi). Tekrar dene.',
        };
      case 'error':
        return {
          ok: false,
          text: 'Test tamamlanamadı: piyano sesleri yüklenemedi ya da çalınamadı. Tekrar dene; sorun sürerse sayfayı yenile.',
        };
      case 'done':
        break;
      default:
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
  readonly selfTestProgress = computed(() => {
    if (this.selfTest.state() !== 'running') {
      return null;
    }
    switch (this.selfTest.phase()) {
      case 'loading':
        return 'Piyano sesleri yükleniyor, ilk seferde biraz sürebilir…';
      case 'playing': {
        const index = this.selfTest.currentIndex();
        const note = this.selfTest.notes[Math.max(0, index)];
        return `Çalınıyor: ${note.turkishName} (${note.letterName}) – ${index + 1}/${this.selfTest.notes.length}`;
      }
      default:
        return 'Mikrofon açılıyor…';
    }
  });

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
        switch (result.reason) {
          case 'wrong-note':
            return `Yanlış: ${result.heard!.turkishName} (${result.heard!.letterName}) duyuldu`;
          case 'off-pitch':
            return `Yanlış: nota doğru ama ses ${formatCents(result.cents!)} sent kaymış duyuldu (en fazla ±20 olmalı)`;
          case 'unsteady':
            return 'Yanlış: ses kararsız duyuldu';
          default:
            return 'Yanlış: ses net duyulamadı';
        }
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

  ionViewWillEnter(): void {
    // don't greet the user with an old error from a previous visit
    this.pitch.clearError();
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
