import { RoomPlanVisionService, LOW_CONFIDENCE_THRESHOLD } from './vision.service';
import { parseVisionWalls } from './vision-wall.schema';
import { WallVisionProvider } from './vision-provider.interface';

const VALID_JSON = JSON.stringify({
  unit: 'cm',
  walls: [
    { seq: 1, dir: 'R', length: 700, confidence: 0.97 },
    { seq: 2, dir: 'D', length: 350, confidence: 0.62 },
    { seq: 3, dir: 'L', length: 700, confidence: 0.91 },
    { seq: 4, dir: 'U', length: 350, confidence: 0.88 },
  ],
});

function createProvider(responses: string[]): WallVisionProvider {
  let i = 0;
  return {
    name: 'TEST_PROVIDER',
    model: 'test-model',
    extractWallsJson: jest.fn().mockImplementation(async () => responses[i++] ?? VALID_JSON),
  };
}

describe('vision walls', () => {
  const originalFlags = {
    enabled: process.env.ROOM_PLAN_VISION_ENABLED,
    plan: process.env.ROOM_PLAN_ENABLED,
  };
  afterEach(() => {
    if (originalFlags.enabled === undefined) delete process.env.ROOM_PLAN_VISION_ENABLED;
    else process.env.ROOM_PLAN_VISION_ENABLED = originalFlags.enabled;
    if (originalFlags.plan === undefined) delete process.env.ROOM_PLAN_ENABLED;
    else process.env.ROOM_PLAN_ENABLED = originalFlags.plan;
  });

  it('validates walls-only JSON and rejects computed fields', () => {
    expect(parseVisionWalls(VALID_JSON).walls).toHaveLength(4);
    expect(() => parseVisionWalls('{bad json')).toThrow(expect.objectContaining({ code: 'INVALID_VISION_JSON' }));
    expect(() => parseVisionWalls(JSON.stringify({
      unit: 'cm',
      areaM2: 24.5,
      walls: [
        { seq: 1, dir: 'R', length: 100, confidence: 0.9 },
        { seq: 2, dir: 'D', length: 100, confidence: 0.9 },
        { seq: 3, dir: 'L', length: 100, confidence: 0.9 },
      ],
    }))).toThrow(expect.objectContaining({ code: 'INVALID_VISION_JSON' }));
  });

  it('retries once on invalid JSON and marks low confidence walls', async () => {
    process.env.ROOM_PLAN_VISION_ENABLED = 'true';
    process.env.ROOM_PLAN_ENABLED = 'true';
    const provider = createProvider(['not-json', VALID_JSON]);
    const service = new RoomPlanVisionService(provider);
    const result = await service.extractWalls({ buffer: Buffer.from('img'), mimeType: 'image/jpeg' }, '127.0.0.1');
    expect(provider.extractWallsJson).toHaveBeenCalledTimes(2);
    expect(result.lowConfidenceSeqs).toEqual([2]);
    expect(result.walls[1].confidence!).toBeLessThan(LOW_CONFIDENCE_THRESHOLD);
  });

  it('falls back to manual after one retry and limits to 5 requests per hour', async () => {
    process.env.ROOM_PLAN_VISION_ENABLED = 'true';
    process.env.ROOM_PLAN_ENABLED = 'true';
    const provider = createProvider(['bad', 'bad', VALID_JSON, VALID_JSON, VALID_JSON, VALID_JSON, VALID_JSON]);
    const service = new RoomPlanVisionService(provider);

    await expect(
      service.extractWalls({ buffer: Buffer.from('img'), mimeType: 'image/jpeg' }, '10.0.0.1'),
    ).rejects.toThrow(expect.objectContaining({ code: 'INVALID_VISION_JSON' }));
    expect(provider.extractWallsJson).toHaveBeenCalledTimes(2);

    for (let i = 0; i < 5; i++) {
      await service.extractWalls({ buffer: Buffer.from('img'), mimeType: 'image/jpeg' }, '10.0.0.2');
    }
    await expect(
      service.extractWalls({ buffer: Buffer.from('img'), mimeType: 'image/jpeg' }, '10.0.0.2'),
    ).rejects.toThrow(expect.objectContaining({ code: 'VISION_RATE_LIMIT' }));
  });
});
