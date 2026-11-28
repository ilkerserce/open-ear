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
 * A horizontal "Pes – Tam – Tiz" bar: a needle shows how far (−50…+50 cents) a sound is from the
 * nearest (or the target) note, with a green zone for "in tune". Purely presentational, so any
 * screen that listens to the microphone can use it (Söyle; later voice training).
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

  readonly tuning = computed((): Tuning | null => {
    const cents = this.cents();
    return cents === null ? null : tuningOf(cents, this.inTuneCents());
  });

  readonly needlePercent = computed(
    () => 50 + Math.max(-50, Math.min(50, this.cents() ?? 0)),
  );

  readonly roundedCents = computed(() => {
    const cents = this.cents();
    return cents === null ? null : Math.round(cents);
  });
}
