import { Test, TestingModule } from '@nestjs/testing';
import { CarpetsService } from './carpets.service';
import { PrismaService } from '../prisma/prisma.service';
import { CacheService } from '../common/cache.service';
import { CarpetsRepository } from './carpets.repository';
import { CatalogDesignService } from './catalog-design.service';
import { UniversalSearchService } from './universal-search.service';

describe('m2 price batch update', () => {
  let service: CarpetsService;
  let tx: jest.Mock;
  let batchSizes: number[];
  let currentCount: number;

  // Distinct sizes create distinct piece prices, so every carpet produces
  // both a carpet update group and an inventory update group.
  const carpetRow = (id: string, price = 100, index = 0) => ({
    id,
    name: 'Test',
    type: 'READY',
    price,
    inventoryItems: [
      {
        size: `${200 + index}x300`,
        widthMm: 2000 + index * 10,
        lengthMm: 3000,
      },
    ],
    category: null,
  });

  const count = () => {
    currentCount += 1;
    return Promise.resolve();
  };

  const txClient = {
    carpet: { updateMany: jest.fn(count) },
    inventoryItem: { updateMany: jest.fn(count) },
    rollInventory: { updateMany: jest.fn(count) },
  };

  const prisma = {
    carpet: {
      findMany: jest.fn(),
      update: jest.fn(() => Promise.resolve()),
      updateMany: jest.fn(() => Promise.resolve()),
    },
    rollInventory: { updateMany: jest.fn(() => Promise.resolve()) },
    inventoryItem: { updateMany: jest.fn(() => Promise.resolve()) },
    carpetName: { updateMany: jest.fn(() => Promise.resolve()) },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    batchSizes = [];
    currentCount = 0;
    tx = prisma.$transaction as jest.Mock;
    tx.mockImplementation(async (fn: any) => {
      if (typeof fn !== 'function') return [];
      currentCount = 0;
      const result = await fn(txClient);
      batchSizes.push(currentCount);
      return result;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CarpetsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CacheService, useValue: { get: jest.fn(), set: jest.fn() } },
        { provide: CarpetsRepository, useValue: {} },
        { provide: CatalogDesignService, useValue: {} },
        { provide: UniversalSearchService, useValue: { search: jest.fn() } },
      ],
    }).compile();

    service = module.get<CarpetsService>(CarpetsService);
  });

  it('groups statements and runs batches of at most 100 with a 30s transaction timeout', async () => {
    prisma.carpet.findMany.mockResolvedValue(
      Array.from({ length: 250 }, (_, index) => carpetRow(`c${index}`, 100, index)),
    );

    const result = await service.updateM2PriceByNames({
      names: ['Test'],
      m2Price: 1000,
    } as any);

    // 250 carpets x 2 grouped statements = 500 statements -> 5 batches.
    expect(batchSizes).toHaveLength(5);
    for (const size of batchSizes) expect(size).toBeLessThanOrEqual(100);
    expect(tx.mock.calls[0][1]).toEqual({ timeout: 30000, maxWait: 10000 });
    expect(result.updatedCount).toBe(250);
  });

  it('collapses a whole collection into a handful of bulk statements', async () => {
    // Same size for every carpet -> one price group.
    prisma.carpet.findMany.mockResolvedValue(
      Array.from({ length: 279 }, (_, index) => ({
        ...carpetRow(`c${index}`),
        inventoryItems: [{ size: '200x300', widthMm: 2000, lengthMm: 3000 }],
      })),
    );

    await service.updateM2PriceByNames({ names: ['Test'], m2Price: 1000 } as any);

    expect(batchSizes).toEqual([2]);
    expect(txClient.carpet.updateMany).toHaveBeenCalledTimes(1);
    expect(txClient.carpet.updateMany.mock.calls[0][0].where.id.in).toHaveLength(279);
  });

  it('retries a transiently failing batch and finishes the whole update', async () => {
    prisma.carpet.findMany.mockResolvedValue(
      Array.from({ length: 150 }, (_, index) => carpetRow(`c${index}`, 100, index)),
    );
    tx.mockRejectedValueOnce(new Error('pool timeout'));

    await expect(
      service.updateM2PriceByNames({ names: ['Test'], m2Price: 1000 } as any),
    ).resolves.toMatchObject({ updatedCount: 150 });

    // 3 batches + 1 retry of the first one.
    expect(tx).toHaveBeenCalledTimes(4);
  });

  it('reports the failing batch with its real reason after retries', async () => {
    prisma.carpet.findMany.mockResolvedValue(
      Array.from({ length: 250 }, (_, index) => carpetRow(`c${index}`, 100, index)),
    );
    tx.mockResolvedValueOnce(undefined).mockRejectedValue(
      new Error('Transaction expired'),
    );

    let caught: any = null;
    try {
      await service.updateM2PriceByNames({ names: ['Test'], m2Price: 1000 } as any);
    } catch (error) {
      caught = error;
    }

    expect(caught?.message).toMatch(/2\/5-batchda/);
    expect(caught?.getResponse?.().diagnostics).toMatchObject({
      requestId: expect.any(String),
      httpStatus: 422,
      prismaCode: 'UNKNOWN',
      errorType: 'Error',
      batch: 2,
      batches: 5,
      statementFrom: 100,
      statementTo: 199,
      reason: 'Transaction expired',
    });

    // First batch committed, the second one failed all 3 attempts.
    expect(tx).toHaveBeenCalledTimes(4);
  });

  it('skips carpet writes when the price is already correct', async () => {
    // 200x300 = 6 m², so 1000 so'm/m² means a 6000 so'm piece price.
    prisma.carpet.findMany.mockResolvedValue([carpetRow('c1', 6000)]);

    await service.updateM2PriceByNames({ names: ['Test'], m2Price: 1000 } as any);

    expect(txClient.carpet.updateMany).not.toHaveBeenCalled();
    expect(txClient.inventoryItem.updateMany).toHaveBeenCalled();
    expect(batchSizes).toEqual([1]);
  });
});
