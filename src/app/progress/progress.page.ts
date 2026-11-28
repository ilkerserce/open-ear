import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AlertController, Config, IonicModule } from '@ionic/angular';
import { ExerciseService } from '../exercise/exercise.service';
import { ContentPaddingDirective } from '../shared/components/shared-components/content-padding.directive';
import { DailyStats, Streak, fromDayKey, toDayKey } from './progress.model';
import { PROGRESS_NOW, ProgressService } from './progress.service';
import { STANDALONE_ACTIVITY_NAMES } from './standalone-activities';

export interface ExerciseRow {
  id: string;
  name: string;
  questions: number;
  accuracyPercent: number;
  lastPracticedText: string;
  trend: {
    icon: string;
    color: string;
    text: string;
  };
}

export interface ChartBar {
  x: number;
  width: number;
  /** y of the top of the whole bar (all questions) */
  totalY: number;
  totalHeight: number;
  correctY: number;
  correctHeight: number;
  label: string | null;
  description: string;
}

const CHART_WIDTH = 300;
const CHART_PLOT_HEIGHT = 110;
const CHART_LABEL_HEIGHT = 18;
const CHART_TOP_PADDING = 12;
export const CHART_HEIGHT =
  CHART_TOP_PADDING + CHART_PLOT_HEIGHT + CHART_LABEL_HEIGHT;

const MIN_DELTA_TO_NOTICE = 0.02;

export function formatMinutes(ms: number): string {
  if (ms <= 0) {
    return '0';
  }
  if (ms < 60_000) {
    return '<1';
  }
  return `${Math.round(ms / 60_000)}`;
}

export function toPercent(ratio: number): number {
  return Math.round(ratio * 100);
}

@Component({
  selector: 'app-progress',
  templateUrl: './progress.page.html',
  styleUrls: ['./progress.page.scss'],
  standalone: true,
  imports: [IonicModule, ContentPaddingDirective, RouterLink],
})
export class ProgressPage {
  private readonly _progress = inject(ProgressService);
  private readonly _exerciseService = inject(ExerciseService);
  private readonly _alertController = inject(AlertController);
  private readonly _now = inject(PROGRESS_NOW);

  // iOS mode shows a text next to the back icon (defaults to English "Back")
  readonly backButtonText =
    inject(Config).get('mode') === 'ios' ? 'Geri' : null;

  readonly chartWidth = CHART_WIDTH;
  readonly chartHeight = CHART_HEIGHT;
  readonly baselineY = CHART_TOP_PADDING + CHART_PLOT_HEIGHT;
  readonly topY = CHART_TOP_PADDING;

  readonly loaded = signal(false);
  readonly hasData = signal(false);
  readonly today = signal<DailyStats | null>(null);
  readonly streak = signal<Streak>({
    current: 0,
    longest: 0,
    practicedToday: false,
  });
  readonly rangeDays = signal<7 | 30>(7);
  private readonly _daily = signal<DailyStats[]>([]);
  readonly exerciseRows = signal<ExerciseRow[]>([]);

  readonly todayQuestions = computed(() => this.today()?.questions ?? 0);
  readonly todayAccuracyText = computed(() => {
    const accuracy = this.today()?.accuracy;
    return accuracy === null || accuracy === undefined
      ? '–'
      : `%${toPercent(accuracy)}`;
  });
  readonly todayMinutesText = computed(() =>
    formatMinutes(this.today()?.practiceMs ?? 0),
  );

  readonly streakHint = computed(() => {
    const streak = this.streak();
    if (streak.current === 0) {
      return 'Bugün çalışarak yeni bir seri başlat.';
    }
    if (!streak.practicedToday) {
      return 'Seriyi korumak için bugün de çalış.';
    }
    return 'Harika, bugün de çalıştın!';
  });

  readonly chartMax = computed(() =>
    Math.max(1, ...this._daily().map((d) => d.questions)),
  );

  readonly rangeTotalQuestions = computed(() =>
    this._daily().reduce((sum, d) => sum + d.questions, 0),
  );

  readonly chartSummary = computed(
    () =>
      `Son ${this.rangeDays()} günde toplam ${this.rangeTotalQuestions()} soru çözdün.`,
  );

  readonly bars = computed((): ChartBar[] => {
    const days = this._daily();
    const max = this.chartMax();
    const slot = CHART_WIDTH / Math.max(days.length, 1);
    const width = slot * 0.62;
    const formatter = new Intl.DateTimeFormat('tr-TR', { weekday: 'short' });
    const longFormatter = new Intl.DateTimeFormat('tr-TR', {
      day: 'numeric',
      month: 'long',
    });
    return days.map((day, i) => {
      const date = fromDayKey(day.date);
      const totalHeight = (day.questions / max) * CHART_PLOT_HEIGHT;
      const correctHeight = (day.correctFirstTry / max) * CHART_PLOT_HEIGHT;
      let label: string | null = null;
      if (days.length <= 7) {
        label = formatter.format(date);
      } else if ((days.length - 1 - i) % 5 === 0) {
        label = `${date.getDate()}`;
      }
      return {
        x: i * slot + (slot - width) / 2,
        width,
        totalHeight,
        totalY: CHART_TOP_PADDING + CHART_PLOT_HEIGHT - totalHeight,
        correctHeight,
        correctY: CHART_TOP_PADDING + CHART_PLOT_HEIGHT - correctHeight,
        label,
        description: `${longFormatter.format(date)}: ${day.questions} soru, ${day.correctFirstTry} tanesi ilk denemede doğru`,
      };
    });
  });

  readonly hasAnyDataInRange = computed(() => this.rangeTotalQuestions() > 0);

  /** Ionic calls this every time the page becomes active (including the first time). */
  ionViewWillEnter(): void {
    this.refresh();
  }

  setRange(value: unknown): void {
    const days = Number(value) === 30 ? 30 : 7;
    this.rangeDays.set(days);
    this._loadDaily();
  }

  async refresh(): Promise<void> {
    const todayKey = toDayKey(this._now());
    const [hasData, today, streak] = await Promise.all([
      this._progress.hasAnyData(),
      this._progress.getDailyStats(todayKey, todayKey),
      this._progress.getStreak(),
    ]);
    this.hasData.set(hasData);
    this.today.set(today[0] ?? null);
    this.streak.set(streak);
    await Promise.all([this._loadDaily(), this._loadExercises()]);
    this.loaded.set(true);
  }

  async confirmReset(): Promise<void> {
    const alert = await this._alertController.create({
      header: 'Verileri sıfırla',
      message:
        'Tüm ilerleme kayıtların bu cihazdan silinecek. Bu işlem geri alınamaz. Emin misin?',
      buttons: [
        { text: 'Vazgeç', role: 'cancel' },
        {
          text: 'Evet, sil',
          role: 'destructive',
          handler: () => {
            this._progress.reset().then(() => this.refresh());
          },
        },
      ],
    });
    await alert.present();
  }

  private async _loadDaily(): Promise<void> {
    this._daily.set(await this._progress.getRecentDailyStats(this.rangeDays()));
  }

  private async _loadExercises(): Promise<void> {
    const nameById = new Map([
      // ayrı sayfalar (örn. Ses Eğitimi); aynı id'li bir alıştırma varsa onun adı geçerli
      ...Object.entries(STANDALONE_ACTIVITY_NAMES),
      ...this._exerciseService
        .getExerciseList()
        .map((e): [string, string] => [e.id, e.name]),
    ]);
    const all = await this._progress.getAllExerciseStats();
    const todayKey = toDayKey(this._now());
    const rows: ExerciseRow[] = [];
    for (const stats of all) {
      const name = nameById.get(stats.exerciseId);
      if (!name || stats.accuracy === null) {
        continue; // silinmiş/bilinmeyen alıştırma
      }
      const trend = await this._progress.getExerciseTrend(stats.exerciseId);
      rows.push({
        id: stats.exerciseId,
        name,
        questions: stats.questions,
        accuracyPercent: toPercent(stats.accuracy),
        lastPracticedText: stats.lastPracticedAt
          ? this._relativeDay(toDayKey(stats.lastPracticedAt), todayKey)
          : '',
        trend: this._trendInfo(trend.accuracyDelta),
      });
    }
    rows.sort((a, b) => b.questions - a.questions);
    this.exerciseRows.set(rows);
  }

  private _trendInfo(delta: number | null): ExerciseRow['trend'] {
    if (delta === null) {
      return {
        icon: 'time-outline',
        color: 'medium',
        text: 'Gidişat için henüz yeterli veri yok',
      };
    }
    const points = Math.abs(toPercent(delta));
    if (delta >= MIN_DELTA_TO_NOTICE) {
      return {
        icon: 'trending-up-outline',
        color: 'success',
        text: `Geçen haftaya göre ${points} puan arttı`,
      };
    }
    if (delta <= -MIN_DELTA_TO_NOTICE) {
      return {
        icon: 'trending-down-outline',
        color: 'warning',
        text: `Geçen haftaya göre ${points} puan azaldı`,
      };
    }
    return {
      icon: 'remove-outline',
      color: 'medium',
      text: 'Geçen haftayla aşağı yukarı aynı',
    };
  }

  private _relativeDay(dayKey: string, todayKey: string): string {
    const diffDays = Math.round(
      (fromDayKey(todayKey).getTime() - fromDayKey(dayKey).getTime()) /
        86_400_000,
    );
    if (diffDays <= 0) {
      return 'Son çalışma: bugün';
    }
    if (diffDays === 1) {
      return 'Son çalışma: dün';
    }
    return `Son çalışma: ${diffDays} gün önce`;
  }
}
