import { RoomPlanError, WallInput } from './room-plan.types';

const DIRS = new Set(['R', 'D', 'L', 'U', 'S', 'CURVE']);
const CARDINALS = new Set(['R', 'D', 'L', 'U']);

export interface VisionWallsResult {
  unit: 'cm';
  walls: WallInput[];
  raw: unknown;
}

/**
 * Strict validation of the vision JSON. Only walls are accepted:
 * no area, price, carpet dimensions or other computed fields.
 */
export function parseVisionWalls(rawText: string): VisionWallsResult {
  let parsed: any;
  try {
    parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
  } catch {
    throw new RoomPlanError('INVALID_VISION_JSON', 'Vision javobi JSON emas.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RoomPlanError('INVALID_VISION_JSON', 'Vision javobi obyekt emas.');
  }
  if (parsed.unit !== 'cm') {
    throw new RoomPlanError('INVALID_VISION_JSON', 'Vision birligi faqat "cm" bo‘lishi mumkin.');
  }
  if (!Array.isArray(parsed.walls) || parsed.walls.length < 3 || parsed.walls.length > 40) {
    throw new RoomPlanError('INVALID_VISION_JSON', 'Devorlar ro‘yxati 3–40 ta bo‘lishi kerak.');
  }

  // Reject any computed / pricing / carpet fields from the model.
  const forbidden = Object.keys(parsed).filter((k) => k !== 'unit' && k !== 'walls');
  if (forbidden.length > 0) {
    throw new RoomPlanError('INVALID_VISION_JSON', 'Vision javobida ruxsat etilmagan maydonlar bor.', {
      forbidden,
    });
  }

  const walls: WallInput[] = parsed.walls.map((w: any, i: number) => {
    if (!w || typeof w !== 'object' || Array.isArray(w)) {
      throw new RoomPlanError('INVALID_VISION_JSON', `Devor ${i + 1}: noto‘g‘ri format.`);
    }
    if (typeof w.dir !== 'string' || !DIRS.has(w.dir)) {
      throw new RoomPlanError('INVALID_VISION_JSON', `Devor ${i + 1}: noto‘g‘ri yo‘nalish.`);
    }
    const allowedKeys = new Set(['seq', 'dir', 'length', 'toward', 'confidence']);
    const extra = Object.keys(w).filter((k) => !allowedKeys.has(k));
    if (extra.length > 0) {
      throw new RoomPlanError('INVALID_VISION_JSON', `Devor ${i + 1}: ruxsat etilmagan maydon.`, { extra });
    }
    if (w.length !== null && w.length !== undefined &&
        (!Number.isInteger(w.length) || w.length <= 0)) {
      throw new RoomPlanError('INVALID_VISION_JSON', `Devor ${i + 1}: uzunlik butun musbat sm bo‘lishi kerak.`);
    }
    if (w.dir === 'S') {
      if (!Array.isArray(w.toward) || w.toward.length !== 2 ||
          new Set(w.toward).size !== 2 || !w.toward.every((d: any) => CARDINALS.has(d))) {
        throw new RoomPlanError('INVALID_VISION_JSON', `Devor ${i + 1}: S uchun ikkita yo‘nalish kerak.`);
      }
    }
    if (w.confidence !== undefined &&
        (typeof w.confidence !== 'number' || w.confidence < 0 || w.confidence > 1)) {
      throw new RoomPlanError('INVALID_VISION_JSON', `Devor ${i + 1}: confidence 0..1 bo‘lishi kerak.`);
    }
    return {
      seq: Number.isInteger(w.seq) ? w.seq : i + 1,
      dir: w.dir,
      length: w.length ?? null,
      toward: w.toward,
      confidence: w.confidence,
    };
  });

  return { unit: 'cm', walls, raw: parsed };
}
