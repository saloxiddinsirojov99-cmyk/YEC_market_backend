import {
  BuiltPlan,
  BuiltWall,
  CardinalDir,
  PointCm,
  RoomPlanError,
  WallInput,
} from './room-plan.types';

const CARDINALS = new Set<CardinalDir>(['R', 'D', 'L', 'U']);
const CLOSURE_TOLERANCE_CM = 1;
const DIAGONAL_TOLERANCE_CM = 1;

const CARDINAL_DELTA: Record<CardinalDir, PointCm> = {
  R: { x: 1, y: 0 },
  L: { x: -1, y: 0 },
  D: { x: 0, y: 1 },
  U: { x: 0, y: -1 },
};

function axisOf(dir: CardinalDir): 'x' | 'y' {
  return dir === 'R' || dir === 'L' ? 'x' : 'y';
}

function assertPositiveInteger(length: number, seq: number): void {
  if (!Number.isInteger(length) || length <= 0) {
    throw new RoomPlanError(
      'INVALID_WALL',
      `Devor ${seq}: uzunlik butun va musbat santimetr bo'lishi kerak.`,
      { seq, length },
    );
  }
}

/**
 * True when segments ab and cd intersect other than at a shared endpoint.
 */
function segmentsCross(
  a: PointCm,
  b: PointCm,
  c: PointCm,
  d: PointCm,
): boolean {
  const cross = (p: PointCm, q: PointCm, r: PointCm) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

  const o1 = cross(a, b, c);
  const o2 = cross(a, b, d);
  const o3 = cross(c, d, a);
  const o4 = cross(c, d, b);

  const onSegment = (p: PointCm, q: PointCm, r: PointCm) =>
    Math.min(p.x, q.x) <= r.x &&
    r.x <= Math.max(p.x, q.x) &&
    Math.min(p.y, q.y) <= r.y &&
    r.y <= Math.max(p.y, q.y);

  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
      ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  // Collinear overlap beyond a shared endpoint.
  if (o1 === 0 && onSegment(a, b, c) && (c.x !== a.x || c.y !== a.y) && (c.x !== b.x || c.y !== b.y)) return true;
  if (o2 === 0 && onSegment(a, b, d) && (d.x !== a.x || d.y !== a.y) && (d.x !== b.x || d.y !== b.y)) return true;
  if (o3 === 0 && onSegment(c, d, a) && (a.x !== c.x || a.y !== c.y) && (a.x !== d.x || a.y !== d.y)) return true;
  if (o4 === 0 && onSegment(c, d, b) && (b.x !== c.x || b.y !== c.y) && (b.x !== d.x || b.y !== d.y)) return true;
  return false;
}

function validateNoSelfIntersection(points: PointCm[]): void {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent closing pair
      if (segmentsCross(a, b, points[j], points[(j + 1) % n])) {
        throw new RoomPlanError('SELF_INTERSECTING', 'Devorlar bir-birini kesib o\'tadi.');
      }
    }
  }
}

function polygonAreaCm2(points: PointCm[]): number {
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    twice += p.x * q.y - q.x * p.y;
  }
  return Math.abs(twice) / 2;
}

/**
 * Builds a closed integer-cm room plan from vision-shaped wall input or manual input.
 * Pure function: no DB, no network, no side effects.
 */
export function buildRoomPlan(walls: WallInput[]): BuiltPlan {
  if (!Array.isArray(walls) || walls.length < 3) {
    throw new RoomPlanError('EMPTY_PLAN', 'Kamida 3 ta devor kerak.');
  }

  const normalized: WallInput[] = walls.map((w, index) => ({
    ...w,
    seq: w.seq ?? index + 1,
  }));

  for (const w of normalized) {
    if (w.dir === 'CURVE') {
      throw new RoomPlanError(
        'CURVE_NOT_SUPPORTED',
        'Yumaloq devor uchun metraj taklif qilinmaydi; oval gilamlar tavsiya etiladi.',
        { ovalRecommended: true, seq: w.seq },
      );
    }
    if (w.dir !== 'R' && w.dir !== 'D' && w.dir !== 'L' && w.dir !== 'U' && w.dir !== 'S') {
      throw new RoomPlanError('UNSUPPORTED_DIR', `Noto'g'ri yo'nalish: ${w.dir}`, { seq: w.seq });
    }
    if (w.length !== undefined && w.length !== null) {
      assertPositiveInteger(w.length, w.seq!);
    }
  }

  const diagonalIndexes = normalized
    .map((w, i) => (w.dir === 'S' ? i : -1))
    .filter((i) => i >= 0);

  if (diagonalIndexes.length > 1) {
    throw new RoomPlanError(
      'MULTIPLE_DIAGONALS',
      'Ikki va undan ko\'p qiya devor uchun qo\'shimcha o\'lcham kerak.',
      { diagonalCount: diagonalIndexes.length },
    );
  }

  const resolved: BuiltWall[] = normalized.map((w) => ({
    seq: w.seq!,
    dir: w.dir,
    lengthCm: w.length ?? 0,
    dx: 0,
    dy: 0,
    computed: false,
    toward: w.toward,
  }));

  if (diagonalIndexes.length === 1) {
    const idx = diagonalIndexes[0];
    const diag = normalized[idx];
    if (
      !Array.isArray(diag.toward) ||
      diag.toward.length !== 2 ||
      new Set(diag.toward).size !== 2 ||
      !diag.toward.every((d) => CARDINALS.has(d))
    ) {
      throw new RoomPlanError(
        'INVALID_WALL',
        `Devor ${diag.seq}: qiya devor uchun ikkita yo'nalish (toward) kerak, masalan ["R","D"].`,
        { seq: diag.seq },
      );
    }

    let sumDx = 0;
    let sumDy = 0;
    for (let i = 0; i < normalized.length; i++) {
      if (i === idx) continue;
      const w = normalized[i];
      if (w.length === undefined || w.length === null) {
        throw new RoomPlanError(
          'MISSING_DIMENSIONS',
          `Qiya devor mavjud bo'lganda qolgan barcha devorlar uzunligi ma'lum bo'lishi kerak (devor ${w.seq}).`,
          { seq: w.seq },
        );
      }
      const dir = w.dir as CardinalDir;
      const delta = CARDINAL_DELTA[dir];
      resolved[i].dx = delta.x * w.length;
      resolved[i].dy = delta.y * w.length;
      sumDx += resolved[i].dx;
      sumDy += resolved[i].dy;
    }

    const dx = -sumDx;
    const dy = -sumDy;
    if (dx === 0 || dy === 0) {
      throw new RoomPlanError(
        'INVALID_WALL',
        `Devor ${diag.seq}: hisoblangan qiya siljish o'qlardan birida nol.`,
        { seq: diag.seq, dx, dy },
      );
    }
    for (const d of diag.toward) {
      const delta = CARDINAL_DELTA[d];
      if ((delta.x !== 0 && Math.sign(delta.x) !== Math.sign(dx)) ||
          (delta.y !== 0 && Math.sign(delta.y) !== Math.sign(dy))) {
        throw new RoomPlanError(
          'DIAGONAL_LENGTH_MISMATCH',
          `Devor ${diag.seq}: yo'nalish (toward) hisoblangan siljishga mos emas.`,
          { seq: diag.seq, dx, dy, toward: diag.toward },
        );
      }
    }

    const expectedLength = Math.round(Math.hypot(dx, dy));
    if (diag.length !== undefined && diag.length !== null &&
        Math.abs(diag.length - expectedLength) > DIAGONAL_TOLERANCE_CM) {
      throw new RoomPlanError(
        'DIAGONAL_LENGTH_MISMATCH',
        `Devor ${diag.seq}: berilgan uzunlik (${diag.length} sm) hisoblangan uzunlikka (${expectedLength} sm) mos emas.`,
        { seq: diag.seq, givenCm: diag.length, computedCm: expectedLength },
      );
    }

    resolved[idx] = {
      ...resolved[idx],
      lengthCm: expectedLength,
      dx,
      dy,
      computed: diag.length === undefined || diag.length === null,
    };
  } else {
    const missingByAxis: Record<'x' | 'y', number[]> = { x: [], y: [] };
    const knownSumByAxis: Record<'x' | 'y', number> = { x: 0, y: 0 };

    normalized.forEach((w, i) => {
      const dir = w.dir as CardinalDir;
      const axis = axisOf(dir);
      if (w.length === undefined || w.length === null) {
        missingByAxis[axis].push(i);
      } else {
        knownSumByAxis[axis] += (axis === 'x' ? CARDINAL_DELTA[dir].x : CARDINAL_DELTA[dir].y) * w.length;
      }
    });

    for (const axis of ['x', 'y'] as const) {
      if (missingByAxis[axis].length > 1) {
        throw new RoomPlanError(
          'MISSING_DIMENSIONS',
          `${axis === 'x' ? 'Gorizontal' : 'Vertikal'} o'qda bir nechta uzunlik yetishmayapti; mijozdan so'raladi.`,
          { axis, missingSeqs: missingByAxis[axis].map((i) => normalized[i].seq) },
        );
      }
      if (missingByAxis[axis].length === 1) {
        const i = missingByAxis[axis][0];
        const delta = CARDINAL_DELTA[normalized[i].dir as CardinalDir];
        const length = -knownSumByAxis[axis] * (axis === 'x' ? delta.x : delta.y);
        assertPositiveInteger(length, normalized[i].seq!);
        resolved[i].lengthCm = length;
        resolved[i].computed = true;
      }
    }

    for (let i = 0; i < normalized.length; i++) {
      const dir = normalized[i].dir as CardinalDir;
      const delta = CARDINAL_DELTA[dir];
      resolved[i].dx = delta.x * resolved[i].lengthCm;
      resolved[i].dy = delta.y * resolved[i].lengthCm;
    }
  }

  const totalDx = resolved.reduce((sum, w) => sum + w.dx, 0);
  const totalDy = resolved.reduce((sum, w) => sum + w.dy, 0);
  if (Math.abs(totalDx) > CLOSURE_TOLERANCE_CM || Math.abs(totalDy) > CLOSURE_TOLERANCE_CM) {
    throw new RoomPlanError(
      'NOT_CLOSED',
      'Devorlar yopilmayapti: rejani tuzatish kerak.',
      { residualDxCm: totalDx, residualDyCm: totalDy },
    );
  }

  const vertices: PointCm[] = [{ x: 0, y: 0 }];
  for (const w of resolved) {
    const prev = vertices[vertices.length - 1];
    vertices.push({ x: prev.x + w.dx, y: prev.y + w.dy });
  }
  // Snap closing vertex for 1 cm tolerance, then drop duplicate for polygon checks.
  vertices[vertices.length - 1] = { ...vertices[0] };
  const polygon = vertices.slice(0, -1);

  validateNoSelfIntersection(polygon);

  const areaCm2 = polygonAreaCm2(polygon);
  if (areaCm2 <= 0) {
    throw new RoomPlanError('DEGENERATE_AREA', 'Xona yuzasi nolga teng.');
  }

  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  return {
    unit: 'cm',
    walls: resolved,
    vertices,
    areaCm2,
    areaM2: Number((areaCm2 / 10000).toFixed(4)),
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      widthCm: maxX - minX,
      heightCm: maxY - minY,
    },
  };
}
