import { Inject, Injectable } from '@nestjs/common';
import { RoomPlanError } from './room-plan.types';
import { VisionImageInput, WallVisionProvider } from './vision-provider.interface';
import { parseVisionWalls, VisionWallsResult } from './vision-wall.schema';

export const WALL_VISION_PROVIDER = 'WALL_VISION_PROVIDER';
const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_HOUR = 5;
export const LOW_CONFIDENCE_THRESHOLD = 0.75;
const IMAGE_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedImage {
  clientKey: string;
  image: VisionImageInput;
  expiresAt: number;
}

@Injectable()
export class RoomPlanVisionService {
  private readonly hits = new Map<string, number[]>();
  /** Keeps the last uploaded image in memory so "retry" does not re-upload it. */
  private cachedImage: CachedImage | null = null;

  constructor(
    @Inject(WALL_VISION_PROVIDER)
    private readonly provider: WallVisionProvider,
  ) {}

  isEnabled(): boolean {
    return process.env.ROOM_PLAN_VISION_ENABLED === 'true';
  }

  private assertRateLimit(key: string): void {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= MAX_REQUESTS_PER_HOUR) {
      throw new RoomPlanError(
        'VISION_RATE_LIMIT',
        'Soatlik rasm yuklash limiti (5 ta) tugadi. Qo‘lda chizishga o‘ting.',
        { limit: MAX_REQUESTS_PER_HOUR, windowHours: 1 },
      );
    }
    recent.push(now);
    this.hits.set(key, recent);
  }

  async extractWalls(
    image: VisionImageInput,
    clientKey: string,
  ): Promise<VisionWallsResult & { provider: string; model: string; lowConfidenceSeqs: number[] }> {
    if (!this.isEnabled()) {
      throw new RoomPlanError('VISION_DISABLED', 'Rasm yuklash faqat lokalda faol.');
    }
    const key = clientKey || 'local';
    this.assertRateLimit(key);
    // Cache in memory only (never on disk), one entry per service instance.
    this.cachedImage = { clientKey: key, image, expiresAt: Date.now() + IMAGE_CACHE_TTL_MS };

    let result: VisionWallsResult | null = null;
    let lastError: RoomPlanError | null = null;
    for (const retry of [false, true]) {
      try {
        const json = await this.provider.extractWallsJson(image, { retry });
        result = parseVisionWalls(json);
        break;
      } catch (err) {
        lastError = err instanceof RoomPlanError
          ? err
          : new RoomPlanError('VISION_FAILED', 'Vision javobi qayta ishlanmadi.');
        // Retry once only for schema/JSON errors; provider/network errors go straight to manual.
        if (lastError.code !== 'INVALID_VISION_JSON') break;
      }
    }
    if (!result) throw lastError!;

    return this.formatResult(result);
  }

  /** Retries using the cached image — no new file upload and no extra rate-limit hit. */
  async retryExtractWalls(
    clientKey: string,
  ): Promise<VisionWallsResult & { provider: string; model: string; lowConfidenceSeqs: number[] }> {
    if (!this.isEnabled()) {
      throw new RoomPlanError('VISION_DISABLED', 'Rasm yuklash faqat lokalda faol.');
    }
    const cached = this.cachedImage;
    if (!cached || cached.clientKey !== (clientKey || 'local') || cached.expiresAt < Date.now()) {
      throw new RoomPlanError(
        'VISION_NO_FILE',
        'Saqlangan rasm muddati tugadi; qayta yuklash kerak.',
      );
    }
    let result: VisionWallsResult | null = null;
    let lastError: RoomPlanError | null = null;
    for (const retry of [false, true]) {
      try {
        result = parseVisionWalls(await this.provider.extractWallsJson(cached.image, { retry }));
        break;
      } catch (err) {
        lastError = err instanceof RoomPlanError
          ? err
          : new RoomPlanError('VISION_FAILED', 'AI hozir band. Qayta urinib ko‘ring.');
        if (lastError.code !== 'INVALID_VISION_JSON') break;
      }
    }
    if (!result) throw lastError!;
    return this.formatResult(result);
  }

  private formatResult(result: VisionWallsResult) {
    return {
      ...result,
      provider: this.provider.name,
      model: this.provider.model,
      lowConfidenceSeqs: result.walls
        .filter((w) => typeof w.confidence === 'number' && w.confidence < LOW_CONFIDENCE_THRESHOLD)
        .map((w) => w.seq!),
    };
  }
}
