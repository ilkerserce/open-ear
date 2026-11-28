/**
 * Draws the live pitch graph on a 2D canvas (no Angular). Coordinates are CSS pixels; the caller
 * scales the context for devicePixelRatio.
 */
import {
  GraphLayout,
  GraphView,
  cursorX,
  laneHeight,
  laneLabels,
  noteName,
  pitchToY,
  timeToX,
  visibleTimeRange,
} from '../pitch-graph.logic';
import { TraceClass, TracePoint } from '../voice-trace';

export interface GraphNote {
  midi: number;
  start: number;
  end: number;
}

export interface GraphSnapshot {
  view: GraphView;
  /** The user's voice (only guarded frames). */
  trace: readonly TracePoint[];
  /** Notes to sing; the tolerance zone around each is shaded. */
  targets: readonly GraphNote[];
  /** Notes the app plays ("Dinle…"), drawn apart from the voice. */
  references: readonly GraphNote[];
  toleranceCents: number;
  /** Also outline the targets this many semitones away (the octave the user sings in); 0 = none. */
  ghostOffset: number;
  /** Draw as of this time instead of "now" (results: a resize must not scroll them away). */
  frozenAt?: number | null;
  /** Layout changes (results: no future, the whole round in view). */
  layout?: Partial<Pick<GraphLayout, 'cursorFraction' | 'pastSeconds'>>;
}

export const GRAPH_COLORS = {
  background: '#fbfaff',
  sharpLane: '#f1eef8',
  laneLine: '#e6e2ef',
  octaveLine: '#c9c1dc',
  label: '#6b6880',
  sharpLabel: '#a29fb3',
  cursor: '#b9b3c9',
  targetZone: 'rgba(45, 211, 111, 0.20)',
  targetZoneCurrent: 'rgba(45, 211, 111, 0.34)',
  targetLine: '#1f9d52',
  targetLabel: '#17703b',
  reference: 'rgba(120, 124, 140, 0.35)',
  referenceBorder: 'rgba(100, 104, 120, 0.7)',
  trace: {
    good: '#1f9d52',
    close: '#e69500',
    off: '#e03e45',
    free: '#8a44f0',
  } satisfies Record<TraceClass, string>,
} as const;

const FONT =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
/** Points further apart than this (ms) are not connected (a gap). */
const MAX_JOIN_MS = 130;
/** Pitch jumps larger than this (semitones) are not connected. */
const MAX_JOIN_SEMITONES = 1.5;

/** Lanes, octave marks and labels: they only change with the size or the view (cached). */
export function drawBackground(
  ctx: CanvasRenderingContext2D,
  layout: GraphLayout,
  view: GraphView,
): void {
  const { width, height, gutter } = layout;
  ctx.fillStyle = GRAPH_COLORS.background;
  ctx.fillRect(0, 0, width, height);
  const lane = laneHeight(view, height);
  const fontSize = Math.max(9, Math.min(13, lane * 0.72));
  const showSharpLabels = lane >= 13;
  ctx.textBaseline = 'middle';
  for (const label of laneLabels(view)) {
    const yCenter = pitchToY(label.midi, view, height);
    const yTop = yCenter - lane / 2;
    if (label.isSharp) {
      ctx.fillStyle = GRAPH_COLORS.sharpLane;
      ctx.fillRect(gutter, yTop, width - gutter, lane);
    }
    // the line under each lane; under every Do a stronger one (a new octave starts)
    ctx.fillStyle = label.isOctaveStart
      ? GRAPH_COLORS.octaveLine
      : GRAPH_COLORS.laneLine;
    ctx.fillRect(
      label.isOctaveStart ? 0 : gutter,
      yTop + lane - (label.isOctaveStart ? 1.5 : 0.5),
      width,
      label.isOctaveStart ? 1.5 : 1,
    );
    if (label.isSharp && !showSharpLabels) {
      continue;
    }
    ctx.fillStyle = label.isSharp
      ? GRAPH_COLORS.sharpLabel
      : GRAPH_COLORS.label;
    ctx.font = `${label.isOctaveStart ? '700 ' : ''}${label.isSharp ? fontSize - 1 : fontSize}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(label.name, 6, yCenter);
    if (label.isOctaveStart) {
      const nameWidth = ctx.measureText(label.name).width;
      ctx.font = `${Math.max(8, fontSize - 3)}px ${FONT}`;
      ctx.fillStyle = GRAPH_COLORS.sharpLabel;
      ctx.fillText(
        String(label.octave),
        6 + nameWidth + 2,
        yCenter + fontSize * 0.25,
      );
    }
  }
  ctx.fillStyle = GRAPH_COLORS.laneLine;
  ctx.fillRect(gutter - 1, 0, 1, height);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Everything that moves: references, targets, the "now" line and the voice. */
export function drawForeground(
  ctx: CanvasRenderingContext2D,
  layout: GraphLayout,
  snapshot: GraphSnapshot,
  now: number,
): void {
  const { width, height, gutter } = layout;
  const { view } = snapshot;
  const lane = laneHeight(view, height);
  const visible = visibleTimeRange(now, layout);
  const x = (t: number) => timeToX(t, now, layout);
  const y = (m: number) => pitchToY(m, view, height);

  ctx.save();
  ctx.beginPath();
  ctx.rect(gutter, 0, width - gutter, height);
  ctx.clip();

  // the app's own notes ("Dinle…"): grey blocks
  for (const note of snapshot.references) {
    if (note.end < visible.from || note.start > visible.to) continue;
    const x0 = Math.max(gutter, x(note.start));
    const x1 = Math.min(width, x(note.end));
    roundRect(ctx, x0, y(note.midi) - lane * 0.35, x1 - x0, lane * 0.7, 4);
    ctx.fillStyle = GRAPH_COLORS.reference;
    ctx.fill();
    ctx.strokeStyle = GRAPH_COLORS.referenceBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // targets: tolerance zone + the exact pitch line + the note name
  const zone = snapshot.toleranceCents / 100;
  for (const target of snapshot.targets) {
    if (target.end < visible.from || target.start > visible.to) continue;
    const x0 = Math.max(gutter - 2, x(target.start));
    const x1 = Math.min(width + 2, x(target.end));
    const current = now >= target.start && now < target.end;
    const offsets = snapshot.ghostOffset ? [0, snapshot.ghostOffset] : [0];
    for (const offset of offsets) {
      const midi = target.midi + offset;
      const top = y(midi + zone);
      const bottom = y(midi - zone);
      if (offset === 0) {
        ctx.fillStyle = current
          ? GRAPH_COLORS.targetZoneCurrent
          : GRAPH_COLORS.targetZone;
        ctx.fillRect(x0, top, x1 - x0, bottom - top);
        ctx.fillStyle = GRAPH_COLORS.targetLine;
        ctx.fillRect(x0, y(midi) - 1, x1 - x0, 2);
      } else {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = GRAPH_COLORS.targetLine;
        ctx.lineWidth = 1;
        ctx.strokeRect(x0, top, x1 - x0, bottom - top);
        ctx.setLineDash([]);
      }
    }
    if (x1 - x0 > 22) {
      ctx.font = `700 ${Math.max(10, Math.min(13, lane * 0.8))}px ${FONT}`;
      ctx.fillStyle = GRAPH_COLORS.targetLabel;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        noteName(target.midi),
        Math.max(x0, gutter) + 4,
        y(target.midi + zone) - 2,
      );
    }
  }

  // "now"
  const cx = cursorX(layout);
  ctx.fillStyle = GRAPH_COLORS.cursor;
  ctx.fillRect(cx - 0.75, 0, 1.5, height);

  // the voice: a line, broken at gaps and jumps, each piece coloured by its deviation
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const points = snapshot.trace;
  let previous: TracePoint | null = null;
  let last: TracePoint | null = null;
  for (const point of points) {
    if (point.time < visible.from - MAX_JOIN_MS || point.time > now + 50) {
      previous = null;
      continue;
    }
    if (point.midi === null) {
      previous = null;
      continue;
    }
    const joined =
      previous !== null &&
      point.time - previous.time <= MAX_JOIN_MS &&
      Math.abs(point.midi - previous.midi!) <= MAX_JOIN_SEMITONES;
    ctx.strokeStyle = GRAPH_COLORS.trace[point.cls];
    ctx.fillStyle = GRAPH_COLORS.trace[point.cls];
    if (joined) {
      ctx.beginPath();
      ctx.moveTo(x(previous!.time), y(previous!.midi!));
      ctx.lineTo(x(point.time), y(point.midi));
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x(point.time), y(point.midi), 1.9, 0, 2 * Math.PI);
      ctx.fill();
    }
    previous = point;
    last = point;
  }
  // the newest point gets a dot, so the user sees where they are right now
  if (last && now - last.time < 250) {
    ctx.beginPath();
    ctx.arc(x(last.time), y(last.midi!), 5.5, 0, 2 * Math.PI);
    ctx.fillStyle = GRAPH_COLORS.trace[last.cls];
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  ctx.restore();
}
