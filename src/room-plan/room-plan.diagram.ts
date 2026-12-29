import { buildSlices } from './room-plan.cut';
import {
  BuiltPlan,
  CutVariant,
  DiagramRect,
  PlanDiagram,
  PointCm,
  ShortWallRef,
  VariantDiagram,
  WallLabel,
} from './room-plan.types';

const SHORT_WALL_MAX_CM = 50;
const LABEL_BASE_OFFSET_CM = 38;
const LABEL_STEP_CM = 34;
const LABEL_CHAR_WIDTH_CM = 18;
const LABEL_HEIGHT_CM = 30;

function polygonOf(plan: BuiltPlan): PointCm[] {
  return plan.vertices.slice(0, -1);
}

function signedArea(points: PointCm[]): number {
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return twice / 2;
}

function distanceToSegment(p: PointCm, a: PointCm, b: PointCm): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function boxesOverlap(a: DiagramRect, b: DiagramRect): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

function minEdgeDistance(p: PointCm, polygon: PointCm[]): number {
  let min = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    min = Math.min(min, distanceToSegment(p, polygon[i], polygon[(i + 1) % polygon.length]));
  }
  return min;
}

/**
 * Places wall length labels strictly outside the room polygon, never overlapping
 * lines or each other. Walls <= 50 cm get a short number marker and are listed below.
 */
export function buildPlanDiagram(plan: BuiltPlan): PlanDiagram {
  const polygon = polygonOf(plan);
  const orientation = signedArea(polygon) >= 0 ? 1 : -1;
  const placed: DiagramRect[] = [];
  const wallLabels: WallLabel[] = [];
  const shortWalls: ShortWallRef[] = [];
  let shortNumber = 0;

  for (let i = 0; i < polygon.length; i++) {
    const wall = plan.walls[i];
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Outward normal: for clockwise-in-screen-coords (signedArea > 0) it is (dy, -dx).
    const nx = (orientation * dy) / len;
    const ny = (-orientation * dx) / len;
    const mid: PointCm = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

    const short = len <= SHORT_WALL_MAX_CM;
    if (short) {
      shortNumber += 1;
      shortWalls.push({
        number: shortNumber,
        wallSeq: wall.seq,
        dir: wall.dir,
        lengthCm: wall.lengthCm,
        computed: wall.computed,
      });
    }
    const text = short
      ? `#${shortNumber}`
      : `${wall.lengthCm}${wall.computed ? ' (hisoblangan)' : ''}`;
    const width = text.length * LABEL_CHAR_WIDTH_CM + 16;
    const height = LABEL_HEIGHT_CM;

    let x = mid.x;
    let y = mid.y;
    for (let step = 0; step < 16; step++) {
      const offset = LABEL_BASE_OFFSET_CM + step * LABEL_STEP_CM;
      x = mid.x + nx * offset;
      y = mid.y + ny * offset;
      const box: DiagramRect = {
        x: x - width / 2,
        y: y - height / 2,
        width,
        height,
      };
      const clearOfEdges = minEdgeDistance({ x, y }, polygon) > height / 2 + 12;
      if (clearOfEdges && !placed.some((p) => boxesOverlap(box, p))) {
        placed.push(box);
        break;
      }
    }

    wallLabels.push({
      wallSeq: wall.seq,
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
      text,
      computed: wall.computed,
      short,
    });
  }

  return {
    polygon,
    wallLabels,
    shortWalls,
    bounds: {
      minX: plan.bounds.minX,
      maxX: plan.bounds.maxX,
      minY: plan.bounds.minY,
      maxY: plan.bounds.maxY,
    },
  };
}

function mergeRects(rects: DiagramRect[]): DiagramRect[] {
  const merged: DiagramRect[] = [];
  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue;
    const existing = merged.find((m) =>
      Math.abs(m.x - r.x) < 0.5 &&
      Math.abs(m.width - r.width) < 0.5 &&
      Math.abs(m.y + m.height - r.y) < 0.5,
    );
    if (existing) {
      existing.height += r.height;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

export function diagramKeyFor(variant: CutVariant): string {
  return `${variant.role ?? 'VAR'}:${variant.widthCm}:${variant.orientation}:${variant.mode}`;
}

/**
 * Builds the per-variant diagram: room outline, carpet rectangle, colored open
 * areas and hatched cut/trim areas, plus width and cut-length labels.
 */
export function buildVariantDiagram(
  plan: BuiltPlan,
  variant: CutVariant,
): VariantDiagram {
  const alongX = variant.orientation === 'ALONG_X';
  const polygon = polygonOf(plan);
  const slices = buildSlices(plan, variant.orientation);
  const alongStart = alongX ? plan.bounds.minX : plan.bounds.minY;
  const alongSpan = alongX ? plan.bounds.widthCm : plan.bounds.heightCm;
  const base = alongX
    ? plan.bounds.maxY - variant.widthCm
    : plan.bounds.minX;

  const carpet: DiagramRect = alongX
    ? {
        x: alongStart,
        y: base,
        width: variant.cutLengthCm,
        height: variant.widthCm,
      }
    : {
        x: base,
        y: alongStart,
        width: variant.widthCm,
        height: variant.cutLengthCm,
      };

  const openRects: DiagramRect[] = [];
  const cutRects: DiagramRect[] = [];
  for (const slice of slices) {
    const len = slice.to - slice.from;
    const toRect = (lo: number, hi: number): DiagramRect =>
      alongX
        ? { x: slice.from, y: lo, width: len, height: hi - lo }
        : { x: lo, y: slice.from, width: hi - lo, height: len };

    const carpetLo = base;
    const carpetHi = base + variant.widthCm;
    // Uncovered room parts (colored).
    if (slice.min < carpetLo) {
      openRects.push(toRect(slice.min, Math.min(slice.max, carpetLo)));
    }
    if (slice.max > carpetHi) {
      openRects.push(toRect(Math.max(slice.min, carpetHi), slice.max));
    }
    // Carpet parts outside the room (hatched).
    if (carpetLo < slice.min) {
      cutRects.push(toRect(carpetLo, Math.min(carpetHi, slice.min)));
    }
    if (carpetHi > slice.max) {
      cutRects.push(toRect(Math.max(carpetLo, slice.max), carpetHi));
    }
  }
  // 2 cm cut reserve strip along the laid axis.
  const excess = variant.cutLengthCm - alongSpan;
  if (excess > 0) {
    cutRects.push(
      alongX
        ? {
            x: alongStart + alongSpan,
            y: base,
            width: excess,
            height: variant.widthCm,
          }
        : {
            x: base,
            y: alongStart + alongSpan,
            width: variant.widthCm,
            height: excess,
          },
    );
  }

  return {
    room: polygon,
    carpet,
    openParts: mergeRects(openRects),
    cutParts: mergeRects(cutRects),
    widthLabel: `Eni: ${variant.widthCm} sm`,
    lengthLabel: `Uzunligi: ${variant.cutLengthCm} sm (+${variant.reserveCm} sm zaxira)`,
    maxOpenGapCm: variant.openGaps.reduce((m, g) => Math.max(m, g.cm), 0),
  };
}
