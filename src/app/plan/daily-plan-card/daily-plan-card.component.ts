import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import { filter } from 'rxjs';
import { ExerciseService } from '../../exercise/exercise.service';
import { PlayerService } from '../../services/player.service';
import { CURRICULUM, routeForExercise } from '../curriculum';
import { DailyPlanService, PlanBlockView, PlanView } from '../daily-plan.service';
import { TARGET_MINUTE_OPTIONS, TargetMinutes } from '../plan.model';

/**
 * Ana sayfanın en üstündeki "Bugünün antrenmanı" kartı.
 * Plan yerel gün boyunca saklanır; sayfaya her dönüldüğünde ve uygulama
 * yeniden görünür olduğunda bölümlerin durumu (ve gün değiştiyse plan) yenilenir.
 */
@Component({
  selector: 'app-daily-plan-card',
  templateUrl: './daily-plan-card.component.html',
  styleUrls: ['./daily-plan-card.component.scss'],
  standalone: true,
  imports: [IonicModule, RouterLink],
})
export class DailyPlanCardComponent implements OnInit {
  private readonly _planService = inject(DailyPlanService);
  private readonly _exerciseService = inject(ExerciseService);
  private readonly _player = inject(PlayerService);
  private readonly _router = inject(Router);
  private readonly _destroyRef = inject(DestroyRef);

  readonly targetOptions = TARGET_MINUTE_OPTIONS;
  readonly view = signal<PlanView | null>(null);
  readonly settingsOpen = signal(false);
  /** Süren yükleme sayısı (çakışan işlemlerde bayrak erken kapanmasın). */
  private readonly _pending = signal(0);
  readonly busy = computed(() => this._pending() > 0);
  /** İlk yükleme başarısız olduysa (kart yerine iskelet sonsuza dek kalmasın). */
  readonly loadFailed = signal(false);

  readonly firstIncompleteIndex = computed(
    () => this.view()?.blocks.findIndex((b) => !b.progress.complete) ?? -1,
  );

  private readonly _onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      this.reload();
    }
  };

  ngOnInit(): void {
    this.reload();
    // Ana sayfa önbellekte kalır; bir alıştırmadan dönünce ilerlemeyi güncelle.
    this._router.events
      .pipe(
        filter(
          (e): e is NavigationEnd =>
            e instanceof NavigationEnd && /^\/home(\?|#|$)/.test(e.urlAfterRedirects),
        ),
        takeUntilDestroyed(this._destroyRef),
      )
      .subscribe(() => this.reload());
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this._destroyRef.onDestroy(() =>
      document.removeEventListener('visibilitychange', this._onVisibilityChange),
    );
  }

  exerciseName(id: string): string {
    return (
      this._exerciseService.getExercise(id)?.name ??
      CURRICULUM.find((s) => s.exerciseId === id)?.title ??
      id
    );
  }

  /** Bölümün açılacağı adres: çerçeve alıştırması ya da müfredattaki ayrı sayfa. */
  routeFor(id: string): string {
    return routeForExercise(id);
  }

  async reload(): Promise<void> {
    await this._apply(this._planService.getTodayPlan());
  }

  async regenerate(): Promise<void> {
    await this._apply(this._planService.regeneratePlan());
  }

  async setTarget(value: unknown): Promise<void> {
    const minutes = Number(value) as TargetMinutes;
    if (
      this.view()?.readOnly ||
      !TARGET_MINUTE_OPTIONS.includes(minutes) ||
      minutes === this.view()?.targetMinutes
    ) {
      return;
    }
    await this._apply(this._planService.setTargetMinutes(minutes));
  }

  toggleSettings(): void {
    this.settingsOpen.update((open) => !open);
  }

  // Sesin başlayabilmesi için kullanıcı dokunuşunda çağrılmalı (alıştırma kartıyla aynı).
  initAudioPlayer(): void {
    this._player.init();
  }

  /** Ekran okuyucu için tam metin: ad, durum, neden ve (görünüyorsa) ipucu. */
  blockLabel(blockView: PlanBlockView, hintVisible: boolean): string {
    const { block, progress } = blockView;
    const status = progress.complete
      ? 'tamamlandı'
      : `${block.questions} sorudan ${progress.done} tanesi çözüldü`;
    const parts = [
      `${this.exerciseName(block.exerciseId)}${block.optional ? ' (isteğe bağlı)' : ''}, ${status}`,
      block.reason,
    ];
    if (hintVisible && block.hint) {
      parts.push(`İpucu: ${block.hint}`);
    }
    return parts.join('. ');
  }

  private async _apply(pending: Promise<PlanView>): Promise<void> {
    this._pending.update((n) => n + 1);
    try {
      this.view.set(await pending);
      this.loadFailed.set(false);
    } catch (e) {
      console.error('Günlük plan yüklenemedi', e);
      if (!this.view()) {
        this.loadFailed.set(true);
      }
    } finally {
      this._pending.update((n) => n - 1);
    }
  }
}
