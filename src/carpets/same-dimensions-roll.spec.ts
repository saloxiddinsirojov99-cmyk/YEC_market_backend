import { Test, TestingModule } from '@nestjs/testing';
import { CarpetsService } from './carpets.service';
import { PrismaService } from '../prisma/prisma.service';
import { CacheService } from '../common/cache.service';
import { CarpetsRepository } from './carpets.repository';
import { CatalogDesignService } from './catalog-design.service';
import { UniversalSearchService } from './universal-search.service';

describe('findSameDimensionRecommendations for ROLL', () => {
  let service: CarpetsService;
  let findManyWhere: any;
  const opened = {
    id: 'opened',
    name: 'Antique',
    designCode: 'Y117A',
    images: ['/images/antique/Y117A.jpg'],
    type: 'ROLL',
    productType: 'METRAJ',
    patternType: 'HTECH',
    isArchived: false,
    description: null,
    rollInventories: [{ widthCm: 400, currentLengthCm: 1000, reservedLengthCm: 0 }],
    inventoryItems: [],
    _count: { inventoryItems: 0 },
  };

  const row = (i: number, widthCm: number, patternType: string | null) => ({
    id: `c${i}`,
    name: 'Antique',
    designCode: `D${i}`,
    images: [`/images/design/D${i}.jpg`],
    type: 'ROLL',
    productType: 'METRAJ',
    patternType,
    price: 75000,
    material: 'Micro-polyester',
    discountPercent: 0,
    isArchived: false,
    description: null,
    rollInventories: [{ widthCm, currentLengthCm: 1000, reservedLengthCm: 0, pricePerM2: 75000 }],
    inventoryItems: [],
    _count: { inventoryItems: 0 },
  });

  const prisma: any = {
    carpet: {
      findUnique: jest.fn().mockResolvedValue(opened),
      count: jest.fn().mockResolvedValue(100),
      findMany: jest.fn(),
    },
    rollInventory: { groupBy: jest.fn().mockResolvedValue([]) },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CarpetsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CacheService, useValue: { get: jest.fn(), set: jest.fn(), delete: jest.fn() } },
        { provide: CarpetsRepository, useValue: {} },
        { provide: CatalogDesignService, useValue: {} },
        { provide: UniversalSearchService, useValue: { search: jest.fn() } },
      ],
    }).compile();
    service = module.get<CarpetsService>(CarpetsService);
  });

  it('returns up to 10 distinct-image rolls, same width + same patternType first', async () => {
    const rows = [
      row(1, 400, 'GULLIK'), // same width, other pattern
      row(2, 400, 'HTECH'),  // same width, same pattern -> must be first
      row(3, 200, 'HTECH'),  // other width, same pattern
      { ...row(4, 400, 'HTECH'), images: ['/images/antique/Y117A.jpg'] }, // same image -> excluded
    ];
    for (let i = 5; i <= 20; i++) {
      rows.push(row(i, 200, i % 2 ? 'GULLIK' : 'HTECH'));
    }
    prisma.carpet.findMany.mockImplementation(async (args: any) => {
      findManyWhere = args.where;
      return rows;
    });

    const result = await service.findSameDimensionRecommendations('opened', 10);
    expect(result.items).toHaveLength(10);
    expect(result.items[0].id).toBe('c2');
    expect(result.items.every((r: any) => r.images[0] !== '/images/antique/Y117A.jpg')).toBe(true);
    expect(new Set(result.items.map((r: any) => r.images[0])).size).toBe(10);
    // Price & material must be present (same source as catalog/product page)
    expect(result.items.every((r: any) => Number(r.price) > 0)).toBe(true);
    expect(result.items.every((r: any) => typeof r.material === 'string' && r.material.length > 0)).toBe(true);
    expect(result.items.every((r: any) => Number(r.rollInventories?.[0]?.pricePerM2) > 0)).toBe(true);
    // ROLL path no longer restricts DB query to width=400 only
    expect(JSON.stringify(findManyWhere)).not.toContain('widthCm');
  });

  it('still returns a card when only one other roll exists', async () => {
    prisma.carpet.findMany.mockResolvedValue([row(1, 400, 'HTECH')]);
    const result = await service.findSameDimensionRecommendations('opened', 10);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe('c1');
  });

  it('does not fabricate a price when the DB value is truly missing', async () => {
    const missing = { ...row(1, 400, 'HTECH'), price: 0, material: '', rollInventories: [{ widthCm: 400, currentLengthCm: 1000, reservedLengthCm: 0, pricePerM2: 0 }] };
    prisma.carpet.findMany.mockResolvedValue([missing]);
    const result = await service.findSameDimensionRecommendations('opened', 10);
    expect(result.items).toHaveLength(1);
    expect(Number(result.items[0].price)).toBe(0);
    expect(result.items[0].material).toBe('');
  });
});
