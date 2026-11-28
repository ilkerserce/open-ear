import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  effect,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { DEFAULT_LAYOUT, GraphLayout, GraphView } from '../pitch-graph.logic';
import {
  GraphSnapshot,
  drawBackground,
  drawForeground,
} from './pitch-graph.render';

/** Phones with 3× screens get 3× pixels; more costs time without a visible gain. */
export const MAX_PIXEL_RATIO = 3;

/**
 * The live pitch graph: semitone lanes, targets and the user's voice, scrolling right to left.
 * Draws on requestAnimationFrame (outside Angular) only while `active`; otherwise it draws once
 * when something changes. The animation frame is always cancelled when the graph is destroyed.
 */
@Component({
  selector: 'app-pitch-graph',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<canvas
    #canvas
    [attr.aria-label]="label()"
    role="img"
    data-test="pitch-graph-canvas"
  ></canvas>`,
  styles: [
    `
      :host {
        display: block;
        position: relative;
        width: 100%;
        height: 100%;
        overflow: hidden;
        border-radius: 12px;
        touch-action: pan-y;
      }
      canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
    `,
  ],
})
export class PitchGraphComponent implements AfterViewInit, OnDestroy {
  /** Called once per drawn frame with performance.now(). */
  readonly source = input.required<(now: number) => GraphSnapshot>();
  readonly active = input(false);
  readonly label = input('Ses grafiği');

  private readonly _zone = inject(NgZone);
  private readonly _host = inject(ElementRef<HTMLElement>);
  private readonly _canvas =
    viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  private _raf: number | null = null;
  private _resizeObserver: ResizeObserver | null = null;
  private _size = { width: 0, height: 0, ratio: 1 };
  private _background: HTMLCanvasElement | null = null;
  private _backgroundKey = '';
  private _destroyed = false;
  private _viewReady = false;

  constructor() {
    effect(() => {
      const active = this.active();
      this.source();
      if (!this._viewReady) {
        return;
      }
      if (active) {
        this._startLoop();
      } else {
        this._stopLoop();
        this.drawNow();
      }
    });
  }

  /** True while the animation loop runs. */
  get isAnimating(): boolean {
    return this._raf !== null;
  }

  ngAfterViewInit(): void {
    this._viewReady = true;
    this._measure();
    if (typeof ResizeObserver !== 'undefined') {
      this._zone.runOutsideAngular(() => {
        this._resizeObserver = new ResizeObserver(() => {
          this._measure();
          if (!this.isAnimating) {
            this.drawNow();
          }
        });
        this._resizeObserver.observe(this._host.nativeElement);
      });
    }
    if (this.active()) {
      this._startLoop();
    } else {
      this.drawNow();
    }
  }

  ngOnDestroy(): void {
    this._destroyed = true;
    this._stopLoop();
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._background = null;
  }

  /** Draws one frame now (also used by tests). */
  drawNow(now: number = performance.now()): void {
    if (this._destroyed || !this._viewReady) {
      return;
    }
    const canvas = this._canvas().nativeElement;
    const ctx = canvas.getContext('2d');
    if (!ctx || this._size.width === 0) {
      return;
    }
    const snapshot = this.source()(now);
    const layout: GraphLayout = {
      ...DEFAULT_LAYOUT,
      ...snapshot.layout,
      width: this._size.width,
      height: this._size.height,
    };
    const ratio = this._size.ratio;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this._backgroundFor(layout, snapshot.view), 0, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawForeground(ctx, layout, snapshot, snapshot.frozenAt ?? now);
  }

  private _backgroundFor(
    layout: GraphLayout,
    view: GraphView,
  ): HTMLCanvasElement {
    const { width, height, ratio } = this._size;
    const key = `${width}x${height}@${ratio}:${view.low}-${view.high}`;
    if (!this._background || this._backgroundKey !== key) {
      const background = this._background ?? document.createElement('canvas');
      background.width = Math.round(width * ratio);
      background.height = Math.round(height * ratio);
      const ctx = background.getContext('2d')!;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawBackground(ctx, layout, view);
      this._background = background;
      this._backgroundKey = key;
    }
    return this._background;
  }

  private _measure(): void {
    const canvas = this._canvas().nativeElement;
    const rect = this._host.nativeElement.getBoundingClientRect();
    const ratio = Math.min(
      MAX_PIXEL_RATIO,
      Math.max(
        1,
        (typeof window !== 'undefined' && window.devicePixelRatio) || 1,
      ),
    );
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (
      width === this._size.width &&
      height === this._size.height &&
      ratio === this._size.ratio
    ) {
      return;
    }
    this._size = { width, height, ratio };
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
  }

  private _startLoop(): void {
    if (this._raf !== null || this._destroyed) {
      return;
    }
    this._zone.runOutsideAngular(() => {
      const frame = (now: number) => {
        if (this._destroyed) {
          this._raf = null;
          return;
        }
        this._raf = requestAnimationFrame(frame);
        this.drawNow(now);
      };
      this._raf = requestAnimationFrame(frame);
    });
  }

  private _stopLoop(): void {
    if (this._raf !== null) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
  }
}
