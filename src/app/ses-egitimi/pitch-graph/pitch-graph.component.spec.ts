import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  DEFAULT_LAYOUT,
  GraphLayout,
  pitchToY,
  timeToX,
} from '../pitch-graph.logic';
import { TracePoint } from '../voice-trace';
import { PitchGraphComponent } from './pitch-graph.component';
import { GRAPH_COLORS, GraphSnapshot } from './pitch-graph.render';

@Component({
  standalone: true,
  imports: [PitchGraphComponent],
  template: `<div style="width: 300px; height: 200px">
    <app-pitch-graph [source]="source" [active]="active()"></app-pitch-graph>
  </div>`,
})
class HostComponent {
  readonly active = signal(false);
  snapshot: GraphSnapshot = {
    view: { low: 48, high: 60 },
    trace: [],
    targets: [],
    references: [],
    toleranceCents: 50,
    ghostOffset: 0,
  };
  readonly source = () => this.snapshot;
}

function hex(color: string): [number, number, number] {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

describe('PitchGraphComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let graph: PitchGraphComponent;
  const layout: GraphLayout = { ...DEFAULT_LAYOUT, width: 300, height: 200 };

  function create(ratio = 1) {
    spyOnProperty(window, 'devicePixelRatio').and.returnValue(ratio);
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
    graph = fixture.debugElement.query(
      By.directive(PitchGraphComponent),
    ).componentInstance;
  }

  function canvas(): HTMLCanvasElement {
    return fixture.nativeElement.querySelector('canvas');
  }

  /** Colour at a CSS pixel. */
  function pixel(x: number, y: number, ratio = 1): [number, number, number] {
    const data = canvas()
      .getContext('2d')!
      .getImageData(Math.floor(x * ratio), Math.floor(y * ratio), 1, 1).data;
    return [data[0], data[1], data[2]];
  }

  const near = (a: number[], b: number[], tolerance = 40) =>
    a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

  afterEach(() => fixture?.destroy());

  it('sizes the canvas for the device pixel ratio (crisp on phones), capped at 3', () => {
    create(2);
    expect(canvas().width).toBe(600);
    expect(canvas().height).toBe(400);
  });

  it('never uses more than 3 device pixels per CSS pixel', () => {
    create(4);
    expect(canvas().width).toBe(900);
  });

  it('draws the voice where it is: at its pitch, left of "now", coloured by its class', () => {
    create(2);
    const now = 50_000;
    const trace: TracePoint[] = [];
    for (let t = now - 2000; t <= now; t += 40) {
      trace.push({ time: t, midi: 55, cls: t < now - 1000 ? 'off' : 'good' });
    }
    host.snapshot = { ...host.snapshot, trace };
    graph.drawNow(now);
    const y = pitchToY(55, host.snapshot.view, 200);
    expect(
      near(
        pixel(timeToX(now - 500, now, layout), y, 2),
        hex(GRAPH_COLORS.trace.good),
      ),
    )
      .withContext('recent part: green')
      .toBeTrue();
    expect(
      near(
        pixel(timeToX(now - 1500, now, layout), y, 2),
        hex(GRAPH_COLORS.trace.off),
      ),
    )
      .withContext('older part: red')
      .toBeTrue();
    // nothing drawn a lane above
    expect(
      near(
        pixel(timeToX(now - 500, now, layout), y - 20, 2),
        hex(GRAPH_COLORS.trace.good),
      ),
    ).toBeFalse();
  });

  it('leaves gaps where there was no clear pitch', () => {
    create();
    const now = 50_000;
    const trace: TracePoint[] = [];
    for (let t = now - 2000; t <= now; t += 40) {
      const gap = t > now - 1300 && t < now - 700;
      trace.push({ time: t, midi: gap ? null : 52, cls: 'free' });
    }
    host.snapshot = { ...host.snapshot, trace };
    graph.drawNow(now);
    const y = pitchToY(52, host.snapshot.view, 200);
    const color = hex(GRAPH_COLORS.trace.free);
    expect(near(pixel(timeToX(now - 1600, now, layout), y), color)).toBeTrue();
    expect(near(pixel(timeToX(now - 1000, now, layout), y), color)).toBeFalse();
    expect(near(pixel(timeToX(now - 300, now, layout), y), color)).toBeTrue();
  });

  it('shades the target and its tolerance zone; upcoming targets are right of "now"', () => {
    create();
    const now = 50_000;
    host.snapshot = {
      ...host.snapshot,
      targets: [{ midi: 50, start: now + 500, end: now + 1500 }],
    };
    graph.drawNow(now);
    const x = timeToX(now + 1000, now, layout);
    const centre = pixel(x, pitchToY(50, host.snapshot.view, 200));
    expect(near(centre, hex(GRAPH_COLORS.targetLine), 50)).toBeTrue();
    // inside the zone (+35 cents): tinted green, outside (+80 cents): plain lane
    const inZone = pixel(x, pitchToY(50.35, host.snapshot.view, 200));
    const outside = pixel(x, pitchToY(50.8, host.snapshot.view, 200));
    expect(inZone[1]).toBeGreaterThan(inZone[0]);
    expect(outside[1]).toBeLessThanOrEqual(outside[0] + 5);
  });

  it('animates only while active and cancels the animation frame when stopped or destroyed', async () => {
    create();
    const cancel = spyOn(window, 'cancelAnimationFrame').and.callThrough();
    const draw = spyOn(graph, 'drawNow').and.callThrough();
    expect(graph.isAnimating).toBeFalse();
    host.active.set(true);
    fixture.detectChanges();
    expect(graph.isAnimating).toBeTrue();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(draw.calls.count()).toBeGreaterThan(1);
    host.active.set(false);
    fixture.detectChanges();
    expect(graph.isAnimating).toBeFalse();
    expect(cancel).toHaveBeenCalled();

    host.active.set(true);
    fixture.detectChanges();
    expect(graph.isAnimating).toBeTrue();
    cancel.calls.reset();
    fixture.destroy();
    expect(cancel).toHaveBeenCalled();
    expect(graph.isAnimating).toBeFalse();
    const calls = draw.calls.count();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(draw.calls.count()).toBe(calls);
  });

  it('results: drawn as of the end of the run, so a later redraw (resize, rotation) shows the same', () => {
    create();
    const end = 50_000;
    host.snapshot = {
      ...host.snapshot,
      trace: Array.from({ length: 70 }, (_, i) => ({
        time: end - 3000 + i * 40,
        midi: 52,
        cls: 'good' as const,
      })),
      targets: [{ midi: 52, start: end - 3200, end: end - 200 }],
      frozenAt: end,
      layout: { cursorFraction: 1, pastSeconds: 4 },
    };
    const image = () =>
      Array.from(canvas().getContext('2d')!.getImageData(0, 0, 300, 200).data);
    graph.drawNow(end + 10);
    const first = image();
    graph.drawNow(end + 60_000); // a minute later
    expect(image()).toEqual(first);
    // the whole sung part is in view (no future part: the cursor is at the right edge)
    const frozen: GraphLayout = {
      ...layout,
      cursorFraction: 1,
      pastSeconds: 4,
    };
    const x = timeToX(end - 1500, end, frozen);
    expect(x).toBeGreaterThan(layout.gutter);
    expect(
      near(
        pixel(x, pitchToY(52, host.snapshot.view, 200)),
        hex(GRAPH_COLORS.trace.good),
      ),
    ).toBeTrue();
  });
});
