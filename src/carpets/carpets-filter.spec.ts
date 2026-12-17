import { Test, TestingModule } from '@nestjs/testing';
import { CarpetsService } from './carpets.service';
import { PrismaService } from '../prisma/prisma.service';
import { CacheService } from '../common/cache.service';
import { CarpetsRepository } from './carpets.repository';
import { CatalogDesignService } from './catalog-design.service';
import { UniversalSearchService } from './universal-search.service';

describe('Carpets Filter Regression Tests', () => {
  let carpetsService: CarpetsService;

  const mockPrisma = {
    carpet: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    carpetLike: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn().mockImplementation((promises) => Promise.all(promises)),
  };

  const mockCache = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
  };

  const mockRepo = {};
  const mockCatalog = {};
  const mockUniversalSearch = { search: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CarpetsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CacheService, useValue: mockCache },
        { provide: CarpetsRepository, useValue: mockRepo },
        { provide: CatalogDesignService, useValue: mockCatalog },
        { provide: UniversalSearchService, useValue: mockUniversalSearch },
      ],
    }).compile();

    carpetsService = module.get<CarpetsService>(CarpetsService);
    jest.clearAllMocks();
  });

  it('should filter by kind="returned" using type RETURN_ROLL and RETURN_READY (not non-existent isReturned field)', async () => {
    await carpetsService.findAll({ kind: 'returned', page: 1, limit: 10 });

    expect(mockPrisma.carpet.findMany).toHaveBeenCalled();
    const callArgs = mockPrisma.carpet.findMany.mock.calls[0][0];
    const whereAnd = callArgs.where.AND;

    // Must NOT contain { isReturned: true }
    const hasInvalidField = whereAnd.some((cond: any) => 'isReturned' in cond);
    expect(hasInvalidField).toBe(false);

    // Must contain type: { in: ['RETURN_ROLL', 'RETURN_READY'] }
    const typeCond = whereAnd.find(
      (cond: any) => cond.type && cond.type.in && cond.type.in.includes('RETURN_ROLL'),
    );
    expect(typeCond).toBeDefined();
    expect(typeCond.type.in).toEqual(['RETURN_ROLL', 'RETURN_READY']);
  });

  it('should filter by kind="normal" using type READY and ROLL', async () => {
    await carpetsService.findAll({ kind: 'normal', page: 1, limit: 10 });

    const callArgs = mockPrisma.carpet.findMany.mock.calls[0][0];
    const whereAnd = callArgs.where.AND;

    // Must NOT contain { isReturned: false }
    const hasInvalidField = whereAnd.some((cond: any) => 'isReturned' in cond);
    expect(hasInvalidField).toBe(false);

    // Must contain type: { in: ['READY', 'ROLL'] }
    const typeCond = whereAnd.find(
      (cond: any) => cond.type && cond.type.in && cond.type.in.includes('READY'),
    );
    expect(typeCond).toBeDefined();
    expect(typeCond.type.in).toEqual(['READY', 'ROLL']);
  });

  it('should filter by kind="normal_ready" using type READY', async () => {
    await carpetsService.findAll({ kind: 'normal_ready', page: 1, limit: 10 });

    const callArgs = mockPrisma.carpet.findMany.mock.calls[0][0];
    const whereAnd = callArgs.where.AND;

    const typeCond = whereAnd.find((cond: any) => cond.type === 'READY');
    expect(typeCond).toBeDefined();
  });

  it('should filter by kind="normal_roll" using type ROLL', async () => {
    await carpetsService.findAll({ kind: 'normal_roll', page: 1, limit: 10 });

    const callArgs = mockPrisma.carpet.findMany.mock.calls[0][0];
    const whereAnd = callArgs.where.AND;

    const typeCond = whereAnd.find((cond: any) => cond.type === 'ROLL');
    expect(typeCond).toBeDefined();
  });
});

describe('Sold-out visibility and admin access', () => {
  let carpetsService: CarpetsService;

  const mockPrisma = {
    carpet: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    $transaction: jest.fn().mockImplementation((promises) => Promise.all(promises)),
  };

  const soldOutCarpet = {
    id: 'c1',
    name: 'Sold',
    type: 'READY',
    productType: 'READY',
    isArchived: false,
    description: null,
    images: [],
    inventoryItems: [],
    rollInventories: [],
    _count: { inventoryItems: 2 },
    category: null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CarpetsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CacheService, useValue: { get: jest.fn(), set: jest.fn() } },
        { provide: CarpetsRepository, useValue: {} },
        { provide: CatalogDesignService, useValue: {} },
        { provide: UniversalSearchService, useValue: { search: jest.fn() } },
      ],
    }).compile();

    carpetsService = module.get<CarpetsService>(CarpetsService);
    jest.spyOn(carpetsService, 'transformCarpetResponse').mockImplementation(
      (carpet: any) => carpet,
    );
    jest.clearAllMocks();
  });

  it('ignores showAll=true for customers so sold items stay hidden', async () => {
    await carpetsService.findAll({ showAll: true, page: 1, limit: 10 }, undefined, 'CUSTOMER');

    const whereAnd = mockPrisma.carpet.findMany.mock.calls[0][0].where.AND;
    const visibility = whereAnd.find(
      (cond: any) => cond.isArchived === false && Array.isArray(cond.OR),
    );
    expect(visibility).toBeDefined();
    expect(
      visibility.OR.some((cond: any) => cond.type?.in?.includes('READY')),
    ).toBe(true);
  });

  it('honours showAll=true for administrators', async () => {
    await carpetsService.findAll({ showAll: true, page: 1, limit: 10 }, undefined, 'SUPERADMIN');

    const whereAnd = mockPrisma.carpet.findMany.mock.calls[0][0].where.AND;
    const visibility = whereAnd.find(
      (cond: any) => cond.isArchived === false && Array.isArray(cond.OR),
    );
    expect(visibility).toBeUndefined();
  });

  it('hides a sold-out carpet from customers on the detail endpoint', async () => {
    mockPrisma.carpet.findUnique.mockResolvedValue(soldOutCarpet);

    await expect(
      carpetsService.findOne('c1', undefined, 'CUSTOMER'),
    ).rejects.toThrow('Gilam topilmadi.');
  });

  it('lets administrators open a sold-out carpet', async () => {
    mockPrisma.carpet.findUnique.mockResolvedValue(soldOutCarpet);

    await expect(
      carpetsService.findOne('c1', undefined, 'ADMIN'),
    ).resolves.toMatchObject({ id: 'c1' });
  });

  it('keeps a roll with remaining stock visible for customers', async () => {
    mockPrisma.carpet.findUnique.mockResolvedValue({
      ...soldOutCarpet,
      type: 'ROLL',
      productType: 'METRAJ',
      rollInventories: [{ currentLengthCm: 400, reservedLengthCm: 100 }],
      _count: { inventoryItems: 0 },
    });

    await expect(
      carpetsService.findOne('r1', undefined, 'CUSTOMER'),
    ).resolves.toMatchObject({ id: 'c1' });
  });

  it('hides a roll whose every roll has no remaining length', async () => {
    mockPrisma.carpet.findUnique.mockResolvedValue({
      ...soldOutCarpet,
      type: 'ROLL',
      productType: 'METRAJ',
      rollInventories: [{ currentLengthCm: 50, reservedLengthCm: 50 }],
      _count: { inventoryItems: 0 },
    });

    await expect(
      carpetsService.findOne('r2', undefined, 'CUSTOMER'),
    ).rejects.toThrow('Gilam topilmadi.');
  });

  it('treats RETURN_ROLL and productType METRAJ as rolls', () => {
    expect(carpetsService.isRollCarpet({ type: 'RETURN_ROLL' })).toBe(true);
    expect(carpetsService.isRollCarpet({ productType: 'METRAJ' })).toBe(true);
    expect(carpetsService.isRollCarpet({ type: 'READY', productType: 'READY' })).toBe(false);
  });
});
