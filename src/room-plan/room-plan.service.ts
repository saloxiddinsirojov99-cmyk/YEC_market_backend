import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertRollWidths,
  calculateCutVariants,
  explainRejectedWidths,
  filterVariantsByConsent,
  selectRecommendations,
} from './room-plan.cut';
import { buildPlanDiagram, buildVariantDiagram, diagramKeyFor } from './room-plan.diagram';
import { buildRoomPlan } from './room-plan.geometry';
import { CalculateRoomPlanDto } from './dto/calculate-room-plan.dto';
import {
  CalculatePlanResult,
  PatternType,
  RollProductOption,
  RollWidthOption,
  RoomPlanError,
} from './room-plan.types';

const TEST_WIDTHS_CM = [250, 300, 350, 500];

@Injectable()
export class RoomPlanService {
  constructor(private readonly prisma: PrismaService) {}

  isEnabled(): boolean {
    return process.env.ROOM_PLAN_ENABLED === 'true';
  }

  private isTestWidthsEnabled(): boolean {
    return process.env.ROOM_PLAN_TEST_WIDTHS === 'true';
  }

  private assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new NotFoundException('Xona rejasi xizmati hozircha faol emas.');
    }
  }

  /**
   * Distinct roll widths and available stock, read-only from existing roll_inventories.
   * Legacy rows with 0 price / sub-50 cm widths are excluded.
   * When ROOM_PLAN_TEST_WIDTHS=true, adds 250/300/350/500 cm without DB writes.
   */
  async getRollWidths(): Promise<RollWidthOption[]> {
    const rows = await this.prisma.rollInventory.groupBy({
      by: ['widthCm'],
      where: {
        widthCm: { gte: 50 },
        pricePerM2: { gt: 0 },
      },
      _sum: {
        currentLengthCm: true,
        reservedLengthCm: true,
      },
      _min: {
        pricePerM2: true,
      },
      orderBy: { widthCm: 'asc' },
    });

    const real = rows
      .map((row) => ({
        widthCm: row.widthCm,
        availableLengthCm:
          (row._sum.currentLengthCm ?? 0) - (row._sum.reservedLengthCm ?? 0),
        minPricePerM2: Number(row._min.pricePerM2 ?? 0),
        isTest: false,
      }))
      .filter((r) => r.availableLengthCm > 0);

    if (!this.isTestWidthsEnabled()) return real;

    const existing = new Set(real.map((r) => r.widthCm));
    const avgPrice = real.length
      ? Math.round(real.reduce((s, r) => s + r.minPricePerM2, 0) / real.length)
      : 0;
    const maxLength = real.reduce((m, r) => Math.max(m, r.availableLengthCm), 0);
    const extra = TEST_WIDTHS_CM.filter((w) => !existing.has(w)).map((widthCm) => ({
      widthCm,
      availableLengthCm: maxLength,
      minPricePerM2: avgPrice,
      isTest: true,
    }));

    return [...real, ...extra].sort((a, b) => a.widthCm - b.widthCm);
  }

  async getRollProducts(): Promise<RollProductOption[]> {
    const carpets = await this.prisma.carpet.findMany({
      where: {
        type: 'ROLL',
        rollInventories: {
          some: {
            widthCm: { gte: 50 },
            pricePerM2: { gt: 0 },
          },
        },
      },
      select: {
        id: true,
        name: true,
        patternType: true,
        rollInventories: {
          where: {
            widthCm: { gte: 50 },
            pricePerM2: { gt: 0 },
          },
          select: {
            widthCm: true,
            pricePerM2: true,
            currentLengthCm: true,
            reservedLengthCm: true,
          },
          orderBy: { widthCm: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
      take: 100,
    });

    return carpets
      .map((c) => {
        const byWidth = new Map<number, { pricePerM2: number; availableLengthCm: number }>();
        for (const r of c.rollInventories) {
          const avail = (r.currentLengthCm ?? 0) - (r.reservedLengthCm ?? 0);
          if (avail <= 0) continue;
          const prev = byWidth.get(r.widthCm);
          const price = Number(r.pricePerM2 ?? 0);
          if (!prev) {
            byWidth.set(r.widthCm, { pricePerM2: price, availableLengthCm: avail });
          } else {
            byWidth.set(r.widthCm, {
              pricePerM2: Math.min(prev.pricePerM2, price),
              availableLengthCm: prev.availableLengthCm + avail,
            });
          }
        }
        return {
          id: c.id,
          name: c.name,
          patternType: c.patternType ?? null,
          widths: Array.from(byWidth.entries())
            .map(([widthCm, v]) => ({ widthCm, ...v }))
            .sort((a, b) => a.widthCm - b.widthCm),
        };
      })
      .filter((c) => c.widths.length > 0);
  }

  async calculate(dto: CalculateRoomPlanDto): Promise<CalculatePlanResult> {
    this.assertEnabled();
    let plan;
    let rollWidths: RollWidthOption[];
    let priceIsExact = false;
    let selectedProductName: string | null = null;
    let resolvedPatternType: PatternType = dto.patternType ?? 'UNSURE';

    try {
      plan = buildRoomPlan(dto.walls);
      if (dto.carpetId) {
        const carpet = await this.prisma.carpet.findUnique({
          where: { id: dto.carpetId },
          select: {
            id: true,
            name: true,
            patternType: true,
            rollInventories: {
              where: { widthCm: { gte: 50 }, pricePerM2: { gt: 0 } },
              select: {
                widthCm: true,
                pricePerM2: true,
                currentLengthCm: true,
                reservedLengthCm: true,
              },
            },
          },
        });
        if (!carpet) {
          throw new NotFoundException('Tanlangan mahsulot topilmadi.');
        }
        selectedProductName = carpet.name;
        priceIsExact = true;
        if (!dto.patternType && carpet.patternType) {
          const upper = carpet.patternType.toUpperCase();
          if (upper === 'HTECH' || upper === 'GULLIK') {
            resolvedPatternType = upper;
          }
        }
        const byWidth = new Map<number, RollWidthOption>();
        for (const r of carpet.rollInventories) {
          const avail = (r.currentLengthCm ?? 0) - (r.reservedLengthCm ?? 0);
          if (avail <= 0) continue;
          const prev = byWidth.get(r.widthCm);
          const price = Number(r.pricePerM2 ?? 0);
          if (!prev) {
            byWidth.set(r.widthCm, {
              widthCm: r.widthCm,
              availableLengthCm: avail,
              minPricePerM2: price,
              isTest: false,
            });
          } else {
            prev.availableLengthCm += avail;
            prev.minPricePerM2 = Math.min(prev.minPricePerM2, price);
          }
        }
        rollWidths = Array.from(byWidth.values()).sort((a, b) => a.widthCm - b.widthCm);
      } else {
        rollWidths = await this.getRollWidths();
      }
      assertRollWidths(rollWidths);
    } catch (err) {
      if (err instanceof RoomPlanError) {
        throw new BadRequestException({
          success: false,
          code: err.code,
          message: err.message,
          details: err.details ?? null,
        });
      }
      throw err;
    }

    const allVariants = filterVariantsByConsent(
      calculateCutVariants(plan, rollWidths, {
        patternType: resolvedPatternType,
        patternConsent: dto.patternConsent === true,
      }),
      dto.patternConsent === true,
    );
    const testWidthSet = new Set(
      rollWidths.filter((w) => w.isTest).map((w) => w.widthCm),
    );
    const variants = selectRecommendations(allVariants).map((v) => ({
      ...v,
      isTestWidth: testWidthSet.has(v.widthCm),
      diagramKey: diagramKeyFor(v),
    }));
    const rejectedWidths = explainRejectedWidths(plan, rollWidths, variants);

    const variantDiagrams: CalculatePlanResult['variantDiagrams'] = {};
    for (const v of variants) {
      variantDiagrams[v.diagramKey!] = buildVariantDiagram(plan, v);
    }

    return {
      plan,
      planDiagram: buildPlanDiagram(plan),
      rollWidths: rollWidths.map((w) => w.widthCm),
      testWidths: Array.from(testWidthSet),
      priceIsExact,
      selectedProductName,
      rejectedWidths,
      variants,
      variantDiagrams,
    };
  }
}
