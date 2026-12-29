import { calculateCutVariants, selectRecommendations } from './room-plan.cut';
import { buildPlanDiagram, buildVariantDiagram } from './room-plan.diagram';
import { buildRoomPlan } from './room-plan.geometry';
import { PointCm } from './room-plan.types';

function pointInPolygon(p: PointCm, polygon: PointCm[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    const intersect =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distanceToSegment(p: PointCm, a: PointCm, b: PointCm): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const exampleWalls = [
  { seq: 1, dir: 'R' as const, length: 600 },
  { seq: 2, dir: 'D' as const, length: 50 },
  { seq: 3, dir: 'R' as const, length: 300 },
  { seq: 4, dir: 'D' as const, length: 28 },
  { seq: 5, dir: 'R' as const, length: 100 },
  { seq: 6, dir: 'D' as const, length: 300 },
  { seq: 7, dir: 'L' as const, length: 1000 },
  { seq: 8, dir: 'U' as const, length: null },
];

describe('room plan diagrams', () => {
  const plan = buildRoomPlan(exampleWalls);

  it('places every wall label outside the room, clear of lines and other labels', () => {
    const diagram = buildPlanDiagram(plan);
    expect(diagram.wallLabels).toHaveLength(plan.walls.length);
    expect(diagram.shortWalls.map((s) => s.lengthCm)).toEqual([50, 28]);
    expect(diagram.wallLabels.filter((l) => l.short).map((l) => l.text)).toEqual(['#1', '#2']);

    for (const label of diagram.wallLabels) {
      const p = { x: label.x, y: label.y };
      expect(pointInPolygon(p, diagram.polygon)).toBe(false);
      for (let i = 0; i < diagram.polygon.length; i++) {
        expect(
          distanceToSegment(p, diagram.polygon[i], diagram.polygon[(i + 1) % diagram.polygon.length]),
        ).toBeGreaterThan(20);
      }
    }

    const boxes = diagram.wallLabels.map((l) => ({
      x: l.x - (l.text.length * 18 + 16) / 2,
      y: l.y - 15,
      width: l.text.length * 18 + 16,
      height: 30,
    }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width &&
          a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }
    }
  });

  it('builds variant diagram with carpet, colored open part and hatched cut part', () => {
    const widths = [80, 100, 120, 150, 200, 250, 300, 350, 400, 500].map((widthCm) => ({
      widthCm,
      availableLengthCm: 3000,
      minPricePerM2: 100000,
    }));
    const selected = selectRecommendations(
      calculateCutVariants(plan, widths, { patternType: 'HTECH' }),
    );
    expect(selected.length).toBeGreaterThan(0);

    const first = buildVariantDiagram(plan, selected[0]);
    expect(first.room).toEqual(buildPlanDiagram(plan).polygon);
    expect(first.carpet).toMatchObject({ height: selected[0].widthCm, width: 1002 });
    expect(first.widthLabel).toContain(`${selected[0].widthCm} sm`);
    expect(first.lengthLabel).toContain('1002 sm');
    expect(first.cutParts.length).toBeGreaterThan(0); // includes +2 cm reserve

    const open = selected.find((v) => v.role === 'OPEN_LE_80');
    if (open) {
      const diagram = buildVariantDiagram(plan, open);
      expect(diagram.openParts.length).toBeGreaterThan(0);
      expect(diagram.maxOpenGapCm).toBeLessThanOrEqual(80);
    }
  });
});
