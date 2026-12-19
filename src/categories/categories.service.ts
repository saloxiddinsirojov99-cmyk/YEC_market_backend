import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

/** Transient database errors worth a bounded retry. */
const TRANSIENT_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);
const CACHE_TTL_MS = 60_000;

@Injectable()
export class CategoriesService {
  private readonly logger = new Logger(CategoriesService.name);
  private cache: { data: unknown; expiresAt: number } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private invalidateCache() {
    this.cache = null;
  }

  private isTransient(error: unknown): boolean {
    return TRANSIENT_CODES.has(String((error as any)?.code ?? ''));
  }

  /**
   * Bounded retry with exponential backoff and jitter. Only transient
   * connection errors are retried, so a failing request never turns into a
   * retry storm that hurts the rest of the pool.
   */
  private async withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        if (!this.isTransient(error) || attempt === attempts - 1) throw error;
        const backoff = 250 * 2 ** attempt + Math.floor(Math.random() * 150);
        this.logger.warn(
          `DB transient error (${(error as any)?.code ?? 'unknown'}), retry ${attempt + 1}/${attempts - 1} in ${backoff}ms`,
        );
        await new Promise((resolve) => setTimeout(resolve, backoff));
      }
    }
    throw lastError;
  }

  async create(dto: CreateCategoryDto) {
    const existing = await this.prisma.category.findUnique({
      where: { name: dto.name },
    });

    if (existing) {
      throw new ConflictException('Kategoriya allaqachon mavjud.');
    }

    const created = await this.prisma.category.create({ data: dto });
    this.invalidateCache();
    return created;
  }

  async findAll() {
    if (this.cache && this.cache.expiresAt > Date.now()) {
      return this.cache.data;
    }

    const data = await this.withRetry(() =>
      this.prisma.category.findMany({
        orderBy: [{ soldCount: 'desc' }, { createdAt: 'desc' }],
        include: {
          _count: {
            select: { carpets: true },
          },
        },
      }),
    );

    this.cache = { data, expiresAt: Date.now() + CACHE_TTL_MS };
    return data;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    await this.ensureExists(id);
    const updated = await this.prisma.category.update({
      where: { id },
      data: dto,
    });
    this.invalidateCache();
    return updated;
  }

  async remove(id: string) {
    await this.ensureExists(id);

    const linkedCarpets = await this.prisma.carpet.count({
      where: { categoryId: id },
    });

    if (linkedCarpets > 0) {
      throw new ConflictException(
        "Bu kategoriyada gilamlar bor. Avval gilamlarni boshqa kategoriyaga o'tkazing yoki o'chiring.",
      );
    }

    const removed = await this.prisma.category.delete({ where: { id } });
    this.invalidateCache();
    return removed;
  }

  private async ensureExists(id: string): Promise<void> {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) {
      throw new NotFoundException('Kategoriya topilmadi.');
    }
  }
}
