import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CartPreviewDto } from './dto/cart-preview.dto';
import { UpdateCartItemDto, UpsertCartItemDto } from './dto/cart-item.dto';

@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  async preview(dto: CartPreviewDto) {
    const carpetIds = [...new Set(dto.items.map((item) => item.carpetId))];

    const carpets = await this.prisma.carpet.findMany({
      where: { id: { in: carpetIds } },
      include: { category: true },
    });

    if (carpets.length !== carpetIds.length) {
      throw new BadRequestException("Ba'zi gilamlar topilmadi.");
    }

    const items = dto.items.map((item) => {
      const carpet = carpets.find((c) => c.id === item.carpetId);
      if (!carpet) {
        throw new BadRequestException(`Gilam topilmadi: ${item.carpetId}`);
      }

      const unitPrice = Number(carpet.price);
      const subtotal = unitPrice * item.quantity;

      return {
        carpet,
        quantity: item.quantity,
        unitPrice,
        subtotal,
      };
    });

    const total = items.reduce((sum, item) => sum + item.subtotal, 0);

    return { items, total };
  }

  private mapCartRow(row: any) {
    const carpet = row.carpet;
    const rawPrice =
      row.price != null ? Number(row.price) : Number(carpet.price || 0);
    const disc = Math.min(99, Math.max(0, Number(carpet.discountPercent || 0)));
    const finalPrice =
      row.price != null
        ? rawPrice
        : disc > 0
          ? Math.round(rawPrice * (1 - disc / 100))
          : rawPrice;
    const originalPrice =
      row.originalPrice != null ? Number(row.originalPrice) : rawPrice;

    const firstInv = carpet.inventoryItems?.[0];
    const fallbackSize = firstInv
      ? firstInv.size ||
        `${Math.round(firstInv.widthMm / 10)}x${Math.round(firstInv.lengthMm / 10)}`
      : undefined;

    return {
      id: row.id,
      carpetId: row.carpetId,
      name: carpet.name,
      price: finalPrice,
      originalPrice,
      productDiscountPercent: disc,
      image: carpet.images?.[0] || undefined,
      size: row.size || fallbackSize,
      material: carpet.material || undefined,
      quantity: row.quantity,
      widthCm: row.widthCm ?? undefined,
      lengthCm: row.lengthCm ?? undefined,
    };
  }

  async getUserCart(userId: string) {
    const rows = await this.prisma.cartItem.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: {
        carpet: {
          include: {
            inventoryItems: {
              where: { inventoryStatus: 'ACTIVE' },
              take: 1,
            },
          },
        },
      },
    });

    return { items: rows.map((row) => this.mapCartRow(row)) };
  }

  async addItemForUser(userId: string, dto: UpsertCartItemDto) {
    const carpet = await this.prisma.carpet.findUnique({
      where: { id: dto.carpetId },
      include: {
        inventoryItems: {
          where: { inventoryStatus: 'ACTIVE' },
          take: 1,
        },
        rollInventories: {
          take: 1,
        },
      },
    });

    if (!carpet || carpet.isArchived) {
      throw new NotFoundException('Gilam topilmadi.');
    }

    const quantity = Math.max(1, dto.quantity ?? 1);
    const firstInv = carpet.inventoryItems?.[0];
    const firstRoll = carpet.rollInventories?.[0];

    const widthCm =
      dto.widthCm ??
      (firstInv
        ? Math.round(firstInv.widthMm / 10)
        : firstRoll
          ? firstRoll.widthCm
          : null);
    const lengthCm =
      dto.lengthCm ??
      (firstInv
        ? Math.round(firstInv.lengthMm / 10)
        : firstRoll
          ? Math.min(100, firstRoll.currentLengthCm)
          : null);
    const size =
      dto.size ??
      (widthCm && lengthCm
        ? `${widthCm}x${lengthCm}`
        : firstInv?.size ?? null);

    const existing = await this.prisma.cartItem.findFirst({
      where: {
        userId,
        carpetId: dto.carpetId,
        widthCm: widthCm ?? null,
        lengthCm: lengthCm ?? null,
      },
    });

    const basePrice = Number(carpet.price || 0);
    const disc = Math.min(99, Math.max(0, Number(carpet.discountPercent || 0)));
    const computedPrice =
      dto.price ??
      (disc > 0 ? Math.round(basePrice * (1 - disc / 100)) : basePrice);
    const computedOriginal = dto.originalPrice ?? basePrice;

    if (existing) {
      const updated = await this.prisma.cartItem.update({
        where: { id: existing.id },
        data: {
          quantity: existing.quantity + quantity,
          size: size ?? existing.size,
          price: computedPrice,
          originalPrice: computedOriginal,
        },
        include: {
          carpet: {
            include: {
              inventoryItems: {
                where: { inventoryStatus: 'ACTIVE' },
                take: 1,
              },
            },
          },
        },
      });
      return this.mapCartRow(updated);
    }

    const created = await this.prisma.cartItem.create({
      data: {
        userId,
        carpetId: dto.carpetId,
        quantity,
        widthCm,
        lengthCm,
        size,
        price: computedPrice,
        originalPrice: computedOriginal,
      },
      include: {
        carpet: {
          include: {
            inventoryItems: {
              where: { inventoryStatus: 'ACTIVE' },
              take: 1,
            },
          },
        },
      },
    });

    return this.mapCartRow(created);
  }

  async updateItemForUser(userId: string, dto: UpdateCartItemDto) {
    const existing = await this.prisma.cartItem.findFirst({
      where: {
        userId,
        carpetId: dto.carpetId,
        widthCm: dto.widthCm ?? null,
        lengthCm: dto.lengthCm ?? null,
      },
    });

    if (!existing) {
      throw new NotFoundException('Savatdagi mahsulot topilmadi.');
    }

    const updated = await this.prisma.cartItem.update({
      where: { id: existing.id },
      data: {
        quantity:
          dto.quantity !== undefined ? Math.max(1, dto.quantity) : undefined,
        lengthCm: dto.newLengthCm ?? undefined,
        size: dto.size ?? undefined,
        price: dto.price ?? undefined,
        originalPrice: dto.originalPrice ?? undefined,
      },
      include: {
        carpet: {
          include: {
            inventoryItems: {
              where: { inventoryStatus: 'ACTIVE' },
              take: 1,
            },
          },
        },
      },
    });

    return this.mapCartRow(updated);
  }

  async removeItemForUser(
    userId: string,
    carpetId: string,
    widthCm?: number,
    lengthCm?: number,
  ) {
    await this.prisma.cartItem.deleteMany({
      where: {
        userId,
        carpetId,
        widthCm: widthCm ?? null,
        lengthCm: lengthCm ?? null,
      },
    });
    return { removed: true };
  }

  async clearUserCart(userId: string) {
    await this.prisma.cartItem.deleteMany({
      where: { userId },
    });
    return { cleared: true };
  }
}
