import { buildRoomPlan } from './room-plan.geometry';
import { RoomPlanError, WallInput } from './room-plan.types';

const stepRoom: WallInput[] = [
  { seq: 1, dir: 'R', length: 600, confidence: 0.97 },
  { seq: 2, dir: 'D', length: 50, confidence: 0.62 },
  { seq: 3, dir: 'R', length: 300, confidence: 0.95 },
  { seq: 4, dir: 'D', length: 28, confidence: 0.91 },
  { seq: 5, dir: 'R', length: 100, confidence: 0.93 },
  { seq: 6, dir: 'D', length: 300, confidence: 0.94 },
  { seq: 7, dir: 'L', length: 1000, confidence: 0.96 },
  { seq: 8, dir: 'U', length: null, confidence: 0 },
];

describe('buildRoomPlan', () => {
  it('builds the design example (35.52 m²) and marks the computed wall', () => {
    const plan = buildRoomPlan(stepRoom);
    expect(plan.areaM2).toBe(35.52);
    expect(plan.bounds).toMatchObject({
      minX: 0,
      maxX: 1000,
      minY: 0,
      maxY: 378,
      widthCm: 1000,
      heightCm: 378,
    });
    expect(plan.walls[7]).toMatchObject({
      seq: 8,
      dir: 'U',
      lengthCm: 378,
      computed: true,
    });
    expect(plan.walls.filter((w) => w.computed)).toHaveLength(1);
  });

  it('rejects a shape that does not close', () => {
    const walls: WallInput[] = [
      { dir: 'R', length: 600 },
      { dir: 'D', length: 400 },
      { dir: 'L', length: 600 },
      { dir: 'U', length: 300 },
    ];
    expect(() => buildRoomPlan(walls)).toThrow(RoomPlanError);
    try {
      buildRoomPlan(walls);
    } catch (err) {
      const e = err as RoomPlanError;
      expect(e.code).toBe('NOT_CLOSED');
      expect(e.details).toMatchObject({ residualDxCm: 0, residualDyCm: 100 });
    }
  });

  it('computes exactly one missing wall per axis and asks when two are missing', () => {
    const oneMissingEach = buildRoomPlan([
      { dir: 'R', length: 400 },
      { dir: 'D', length: 300 },
      { dir: 'L', length: null },
      { dir: 'U', length: null },
    ]);
    expect(oneMissingEach.walls.filter((w) => w.computed)).toHaveLength(2);

    expect(() => buildRoomPlan([
      { dir: 'R', length: 400 },
      { dir: 'D', length: null },
      { dir: 'L', length: 400 },
      { dir: 'U', length: null },
    ])).toThrow(expect.objectContaining({ code: 'MISSING_DIMENSIONS' }));
  });

  it('rejects zero, negative, and non-integer walls', () => {
    for (const length of [0, -10, 12.5]) {
      expect(() => buildRoomPlan([
        { dir: 'R', length },
        { dir: 'D', length: 300 },
        { dir: 'L', length: 400 },
        { dir: 'U', length: 300 },
      ])).toThrow(expect.objectContaining({ code: 'INVALID_WALL' }));
    }
  });

  it('rejects self-intersecting / overlapping walls', () => {
    const walls: WallInput[] = [
      { dir: 'R', length: 400 },
      { dir: 'D', length: 400 },
      { dir: 'L', length: 600 },
      { dir: 'U', length: 600 },
      { dir: 'R', length: 600 },
      { dir: 'L', length: 400 },
      { dir: 'D', length: 200 },
    ];
    expect(() => buildRoomPlan(walls)).toThrow(
      expect.objectContaining({ code: 'SELF_INTERSECTING' }),
    );
  });

  it('derives a single diagonal from remaining walls and checks its length', () => {
    const plan = buildRoomPlan([
      { dir: 'R', length: 400 },
      { dir: 'D', length: 300 },
      { dir: 'S', toward: ['L', 'U'], length: 500 },
    ]);
    expect(plan.areaM2).toBe(6);
    expect(plan.walls[2]).toMatchObject({
      dx: -400,
      dy: -300,
      lengthCm: 500,
      computed: false,
    });

    expect(() => buildRoomPlan([
      { dir: 'R', length: 400 },
      { dir: 'D', length: 300 },
      { dir: 'S', toward: ['L', 'U'], length: 480 },
    ])).toThrow(expect.objectContaining({ code: 'DIAGONAL_LENGTH_MISMATCH' }));
  });

  it('asks for extra measurement when there are two or more diagonals', () => {
    expect(() => buildRoomPlan([
      { dir: 'R', length: 400 },
      { dir: 'D', length: 300 },
      { dir: 'S', toward: ['L', 'U'], length: 500 },
      { dir: 'S', toward: ['L', 'U'], length: 500 },
    ])).toThrow(expect.objectContaining({ code: 'MULTIPLE_DIAGONALS' }));
  });

  it('rejects curved walls and recommends oval carpets', () => {
    expect(() => buildRoomPlan([
      { dir: 'R', length: 400 },
      { dir: 'CURVE' },
      { dir: 'L', length: 400 },
    ])).toThrow(expect.objectContaining({
      code: 'CURVE_NOT_SUPPORTED',
      details: { ovalRecommended: true, seq: 2 },
    }));
  });
});
