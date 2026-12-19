import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { existsSync } from 'fs';
import { join } from 'path';
import sharp from 'sharp';
import { resolveUploadsDir } from '../common/utils/uploads-path';

export type MediaFormat = 'avif' | 'webp' | 'jpeg';

type CachedImage = {
  buffer: Buffer;
  contentType: string;
  etag: string;
};

const FORMAT_CONTENT_TYPE: Record<MediaFormat, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
};

/**
 * Small, bounded in-memory cache. Render instances are ephemeral, so this is
 * intentionally simple: variants are re-generated after a cold start but every
 * repeat view inside the instance is instant.
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly cache = new Map<string, CachedImage>();
  private cacheBytes = 0;
  private readonly maxCacheBytes = 96 * 1024 * 1024;

  resolveFormat(
    requested: string | undefined,
    accept: string | undefined,
  ): MediaFormat {
    const normalized = String(requested ?? 'auto').toLowerCase();
    if (normalized === 'avif' || normalized === 'webp' || normalized === 'jpeg') {
      return normalized;
    }
    const accepts = String(accept ?? '').toLowerCase();
    if (accepts.includes('image/avif')) return 'avif';
    if (accepts.includes('image/webp')) return 'webp';
    return 'jpeg';
  }

  private allowedHosts(): Set<string> {
    const hosts = new Set<string>(['localhost', '127.0.0.1']);
    const candidates = [
      process.env.R2_PUBLIC_URL,
      process.env.MEDIA_ALLOWED_HOSTS,
    ];
    for (const value of candidates) {
      String(value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .forEach((entry) => {
          try {
            hosts.add(new URL(entry).hostname.toLowerCase());
          } catch {
            hosts.add(entry.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase());
          }
        });
    }
    return hosts;
  }

  private isAllowedUrl(rawUrl: string): URL | null {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase();
    if (host.endsWith('.r2.dev')) return url;
    if (this.allowedHosts().has(host)) return url;
    return null;
  }

  /**
   * Loads the original bytes from local uploads (development) or the public
   * CDN URL (production). Only allow-listed hosts are fetched, so the endpoint
   * cannot be used as an open proxy.
   */
  private async loadSource(src: string): Promise<Buffer> {
    const normalized = src.trim();

    if (normalized.startsWith('/uploads/') || normalized.startsWith('uploads/')) {
      const relative = normalized.replace(/^\/+/, '');
      if (relative.includes('..')) {
        throw new NotFoundException('Rasm topilmadi.');
      }
      const localPath = join(resolveUploadsDir(), relative.replace(/^uploads\//, ''));
      if (existsSync(localPath)) {
        const { readFile } = await import('fs/promises');
        return readFile(localPath);
      }

      const publicBase = (process.env.R2_PUBLIC_URL ?? '').replace(/\/+$/, '');
      if (!publicBase) {
        throw new NotFoundException('Rasm topilmadi.');
      }
      return this.fetchBuffer(`${publicBase}/${relative}`);
    }

    const url = this.isAllowedUrl(normalized);
    if (!url) {
      throw new NotFoundException('Rasm manbasi ruxsat etilmagan.');
    }
    return this.fetchBuffer(url.toString());
  }

  private async fetchBuffer(url: string): Promise<Buffer> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'image/*' },
      });
      if (!response.ok) {
        throw new NotFoundException('Rasm topilmadi.');
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType && !contentType.toLowerCase().startsWith('image/')) {
        throw new NotFoundException('Rasm topilmadi.');
      }
      const arrayBuffer = await response.arrayBuffer();
      if (!arrayBuffer || arrayBuffer.byteLength === 0) {
        throw new NotFoundException('Rasm topilmadi.');
      }
      return Buffer.from(arrayBuffer);
    } finally {
      clearTimeout(timeout);
    }
  }

  private remember(key: string, image: CachedImage) {
    const existing = this.cache.get(key);
    if (existing) {
      this.cacheBytes -= existing.buffer.length;
      this.cache.delete(key);
    }
    this.cache.set(key, image);
    this.cacheBytes += image.buffer.length;

    while (this.cacheBytes > this.maxCacheBytes && this.cache.size > 1) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      if (oldest) this.cacheBytes -= oldest.buffer.length;
      this.cache.delete(oldestKey);
    }
  }

  async getOptimizedImage(options: {
    src: string;
    width?: string;
    format?: string;
    quality?: string;
    accept?: string;
  }): Promise<CachedImage> {
    const { src } = options;
    if (!src || !src.trim()) {
      throw new NotFoundException('Rasm manbasi kiritilmadi.');
    }

    const parsedWidth = Number(options.width);
    const width =
      Number.isFinite(parsedWidth) && parsedWidth >= 48
        ? Math.min(Math.round(parsedWidth), 2000)
        : 640;

    const format = this.resolveFormat(options.format, options.accept);
    const parsedQuality = Number(options.quality);
    const defaultQuality = format === 'avif' ? 55 : format === 'webp' ? 72 : 78;
    const quality =
      Number.isFinite(parsedQuality) && parsedQuality >= 40
        ? Math.min(Math.round(parsedQuality), 90)
        : defaultQuality;

    const key = `${src}|${width}|${format}|${quality}`;
    const cached = this.cache.get(key);
    if (cached) {
      // Refresh LRU position.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    const source = await this.loadSource(src);
    const pipeline = sharp(source, { failOn: 'none' })
      .rotate()
      .resize({ width, withoutEnlargement: true, fit: 'inside' });

    let buffer: Buffer;
    if (format === 'avif') {
      buffer = await pipeline.avif({ quality, effort: 4 }).toBuffer();
    } else if (format === 'webp') {
      buffer = await pipeline.webp({ quality, effort: 4 }).toBuffer();
    } else {
      buffer = await pipeline.jpeg({ quality, mozjpeg: true }).toBuffer();
    }

    const image: CachedImage = {
      buffer,
      contentType: FORMAT_CONTENT_TYPE[format],
      etag: `"${createHash('sha1').update(buffer).digest('hex')}"`,
    };
    this.remember(key, image);
    this.logger.debug(
      `optimized ${src} -> ${width}px ${format} (${buffer.length} bytes)`,
    );
    return image;
  }
}
