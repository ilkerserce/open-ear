import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';

export type Tuning = 'flat' | 'in-tune' | 'sharp';

/** "Pes" / "Tam" / "Tiz" for a deviation in cents, with ±inTuneCents counting as "Tam". */
export function tuningOf(cents: number, inTuneCents: number): Tuning {
  const rounded = Math.round(cents);
  return rounded < -inTuneCents
    ? 'flat'
    : rounded > inTuneCents
      ? 'sharp'
      : 'in-tune';
}

/**
 * A horizontal "Pes – Tam – Tiz" bar: a needle shows how far (by default −50…+50 cents) a sound is
 * from the nearest (or the target) note, with a green zone for "in tune". Purely presentational, so
 * any screen that listens to the microphone can use it (Söyle; later voice training).
 */
@Component({
  selector: 'app-pitch-meter',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pitch-meter.component.html',
  styleUrls: ['./pitch-meter.component.scss'],
})
export class PitchMeterComponent {
  /** Deviation in cents; null when there is nothing to show (the needle is hidden). */
  readonly cents = input<number | null>(null);
  /** Half the width of the green zone in cents. */
  readonly inTuneCents = input(25);
  /**
   * The bar shows −rangeCents…+rangeCents (the needle stops at the ends). Use more than 50 when
   * the distance to a target note is shown, so a wide green zone (e.g. ±50) still has room around it.
   */
  readonly rangeCents = input(50);

  /** Left edge and width of the green zone, in % of the bar. */
  readonly zoneLeftPercent = computed(() => this._percent(-this.inTuneCents()));
  readonly zoneWidthPercent = computed(
    () => (100 * this.inTuneCents()) / this.rangeCents(),
  );

  readonly tuning = computed((): Tuning | null => {
    const cents = this.cents();
    return cents === null ? null : tuningOf(cents, this.inTuneCents());
  });

  readonly needlePercent = computed(() => this._percent(this.cents() ?? 0));

  readonly roundedCents = computed(() => {
    const cents = this.cents();
    return cents === null ? null : Math.round(cents);
  });

  private _percent(cents: number): number {
    const range = this.rangeCents();
    const clamped = Math.max(-range, Math.min(range, cents));
    return 50 + (50 * clamped) / range;
  }
}
