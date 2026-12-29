import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RoomPlanService } from './room-plan.service';

const sampleWalls = [
  { dir: 'R' as const, length: 600 },
  { dir: 'D' as const, length: 50 },
  { dir: 'R' as const, length: 300 },
  { dir: 'D' as const, length: 28 },
  { dir: 'R' as const, length: 100 },
  { dir: 'D' as const, length: 300 },
  { dir: 'L' as const, length: 1000 },
  { dir: 'U' as const, length: null },
];

function createService(rows: any[] = [
  {
    widthCm: 200,
    _sum: { currentLengthCm: 5000, reservedLengthCm: 500 },
    _min: { pricePerM2: { toString: () => '150000' } },
  },
  {
    widthCm: 400,
    _sum: { currentLengthCm: 25000, reservedLengthCm: 0 },
    _min: { pricePerM2: { toString: () => '265000' } },
  },
]) {
  const prisma = {
    rollInventory: {
      groupBy: jest.fn().mockResolvedValue(rows),
    },
  } as any;
  return { service: new RoomPlanService(prisma), prisma };
}

describe('RoomPlanService', () => {
  const originalFlag = process.env.ROOM_PLAN_ENABLED;

  afterEach(() => {
    if (originalFlag === undefined) delete process.env.ROOM_PLAN_ENABLED;
    else process.env.ROOM_PLAN_ENABLED = originalFlag;
  });

  it('returns 404 when feature flag is off', async () => {
    process.env.ROOM_PLAN_ENABLED = 'false';
    const { service } = createService();
    await expect(service.calculate({ walls: sampleWalls })).rejects.toThrow(NotFoundException);
  });

  it('reads roll widths from DB and computes variants when enabled', async () => {
    process.env.ROOM_PLAN_ENABLED = 'true';
    const { service, prisma } = createService();
    const result = await service.calculate({
      walls: sampleWalls,
      patternType: 'HTECH',
    });

    expect(prisma.rollInventory.groupBy).toHaveBeenCalledTimes(1);
    expect(result.plan.areaM2).toBe(35.52);
    expect(result.rollWidths).toEqual([200, 400]);
    expect(result.variants.length).toBeGreaterThan(0);
    expect(result.variants[0].recommended).toBe(true);
    expect(result.variants.every((v) => v.widthCm === 200 || v.widthCm === 400)).toBe(true);
  });

  it('returns structured BadRequest for invalid geometry', async () => {
    process.env.ROOM_PLAN_ENABLED = 'true';
    const { service } = createService();
    await expect(service.calculate({
      walls: [
        { dir: 'R', length: 400 },
        { dir: 'D', length: 400 },
        { dir: 'L', length: 400 },
        { dir: 'U', length: 300 },
      ],
    })).rejects.toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'NOT_CLOSED' }),
      }),
    );
  });

  it('returns structured BadRequest when no roll widths exist', async () => {
    process.env.ROOM_PLAN_ENABLED = 'true';
    const { service } = createService([]);
    try {
      await service.calculate({ walls: sampleWalls });
      fail('expected BadRequestException');
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'NO_ROLL_WIDTHS',
      });
    }
  });
});
