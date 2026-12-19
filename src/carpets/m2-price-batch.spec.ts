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

  const carpetRow = (id: string, price = 100) => ({
    id,
    name: 'Test',
    type: 'READY',
    price,
    inventoryItems: [{ size: '200x300', widthMm: 2000, lengthMm: 3000 }],
    category: null,
  });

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
    tx = prisma.$transaction as jest.Mock;
    tx.mockResolvedValue([]);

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

  it('splits a large collection into batches of at most 50 statements', async () => {
    prisma.carpet.findMany.mockResolvedValue(
      Array.from({ length: 250 }, (_, index) => carpetRow(`c${index}`)),
    );

    const result = await service.updateM2PriceByNames({
      names: ['Test'],
      m2Price: 1000,
    } as any);

    // 250 carpets x 2 statements = 500 statements -> 10 batches.
    expect(tx).toHaveBeenCalledTimes(10);
    for (const call of tx.mock.calls) {
      expect(call[0].length).toBeLessThanOrEqual(50);
    }
    expect(result.updatedCount).toBe(250);
  });

  it('retries a transiently failing batch and finishes the whole update', async () => {
    prisma.carpet.findMany.mockResolvedValue(
      Array.from({ length: 100 }, (_, index) => carpetRow(`c${index}`)),
    );
    // 200 statements -> 4 batches; the first attempt of batch 1 fails once.
    tx.mockRejectedValueOnce(new Error('pool timeout')).mockResolvedValue([]);

    await expect(
      service.updateM2PriceByNames({ names: ['Test'], m2Price: 1000 } as any),
    ).resolves.toMatchObject({ updatedCount: 100 });

    expect(tx).toHaveBeenCalledTimes(5);
  });

  it('reports the failing batch with its real reason after retries', async () => {
    prisma.carpet.findMany.mockResolvedValue(
      Array.from({ length: 250 }, (_, index) => carpetRow(`c${index}`)),
    );
    tx.mockResolvedValueOnce([]).mockRejectedValue(new Error('database timeout'));

    let caught: any = null;
    try {
      await service.updateM2PriceByNames({ names: ['Test'], m2Price: 1000 } as any);
    } catch (error) {
      caught = error;
    }

    expect(caught?.message).toMatch(/2\/10-batchda/);
    expect(caught?.getResponse?.().diagnostics).toMatchObject({
      requestId: expect.any(String),
      httpStatus: 422,
      prismaCode: 'UNKNOWN',
      errorType: 'Error',
      batch: 2,
      batches: 10,
      statementFrom: 50,
      statementTo: 99,
      reason: 'database timeout',
    });

    // First batch committed, the second one failed all 3 attempts.
    expect(tx).toHaveBeenCalledTimes(4);
  });

  it('skips carpet writes when the price is already correct', async () => {
    // 200x300 = 6 m², so 1000 so'm/m² means a 6000 so'm piece price.
    prisma.carpet.findMany.mockResolvedValue([carpetRow('c1', 6000)]);

    await service.updateM2PriceByNames({ names: ['Test'], m2Price: 1000 } as any);

    expect(prisma.carpet.update).not.toHaveBeenCalled();
    expect(prisma.inventoryItem.updateMany).toHaveBeenCalled();
    expect(tx).toHaveBeenCalledTimes(1);
  });
});
