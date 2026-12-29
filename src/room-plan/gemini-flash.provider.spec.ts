import { Logger } from '@nestjs/common';
import axios from 'axios';
import sharp from 'sharp';
import {
  GEMINI_FALLBACK_MODEL,
  GEMINI_FLASH_MODEL,
  GeminiFlashVisionProvider,
  VISION_TIMEOUT_MS,
} from './gemini-flash.provider';
import { RoomPlanError } from './room-plan.types';

describe('GeminiFlashVisionProvider', () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.ROOM_PLAN_VISION_MODEL;

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.ROOM_PLAN_VISION_MODEL;
    else process.env.ROOM_PLAN_VISION_MODEL = originalModel;
  });

  it('resizes large photos before upload while keeping a readable JPEG', async () => {
    process.env.GEMINI_API_KEY = 'SECRET_TEST_KEY_NEVER_LOG';
    delete process.env.ROOM_PLAN_VISION_MODEL;
    const raw = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: '#ffffff' },
    }).jpeg({ quality: 95 }).toBuffer();

    const post = jest.spyOn(axios, 'post').mockResolvedValue({
      data: { candidates: [{ content: { parts: [{ text: '{"unit":"cm","walls":[]}' }] } }] },
    } as any);

    const provider = new GeminiFlashVisionProvider();
    await provider.extractWallsJson({ buffer: raw, mimeType: 'image/jpeg' });

    expect(provider.model).toBe(GEMINI_FLASH_MODEL);
    expect(post).toHaveBeenCalledTimes(1);
    const [url, body, config] = post.mock.calls[0];
    expect(url).toContain(GEMINI_FLASH_MODEL);
    expect(config?.timeout).toBe(VISION_TIMEOUT_MS);
    const encoded: string = body.contents[0].parts[1].inline_data.data;
    const sent = Buffer.from(encoded, 'base64');
    const meta = await sharp(sent).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(2048);
    expect(sent.length).toBeLessThan(raw.length);
  });

  it('reports elapsed wait, timeout and retry hint on timeout without leaking the key', async () => {
    process.env.GEMINI_API_KEY = 'SECRET_TEST_KEY_NEVER_LOG';
    const img = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#eeeeee' } })
      .jpeg().toBuffer();
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(axios, 'post').mockRejectedValue(
      Object.assign(new Error('timeout'), { isAxiosError: true, code: 'ECONNABORTED', response: undefined }),
    );

    const provider = new GeminiFlashVisionProvider();
    let caught: any;
    let settled = false;
    const pending = provider
      .extractWallsJson({ buffer: img, mimeType: 'image/jpeg' })
      .catch((err) => {
        caught = err;
      })
      .finally(() => {
        settled = true;
      });
    while (!settled) {
      await jest.advanceTimersByTimeAsync(2000);
    }
    await pending;
    expect(caught).toBeInstanceOf(RoomPlanError);
    expect(caught.code).toBe('VISION_FAILED');
    expect(caught.message).toContain('AI hozir band');
    expect(caught.message).toContain('Qayta urinib ko‘ring');
    expect(caught.message).not.toContain('SECRET_TEST_KEY_NEVER_LOG');
    const warnLog = warnSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(warnLog).toMatch(/vision exhausted after \d+ms/);
    expect(warnLog).not.toContain('SECRET_TEST_KEY_NEVER_LOG');
  });
});
