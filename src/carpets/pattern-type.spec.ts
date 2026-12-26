import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Test, TestingModule } from '@nestjs/testing';
import { CreateCarpetDto } from './dto/create-carpet.dto';
import { UpdateCarpetDto } from './dto/update-carpet.dto';
import { CarpetsService } from './carpets.service';
import { PrismaService } from '../prisma/prisma.service';
import { CacheService } from '../common/cache.service';
import { CarpetsRepository } from './carpets.repository';
import { CatalogDesignService } from './catalog-design.service';
import { UniversalSearchService } from './universal-search.service';

describe('patternType (HTECH | GULLIK | UNSURE)', () => {
  const createBase = () => ({
    name: 'Antique',
    patternCode: 'Y111C',
    productType: 'METRAJ',
    shape: 'RECTANGLE',
    widthMm: 4000,
    lengthMm: 5000,
    price: 120000,
    type: 'ROLL',
  });

  it('accepts valid values and rejects unknown values in CreateCarpetDto', async () => {
    for (const value of ['HTECH', 'GULLIK', 'UNSURE']) {
      const errors = await validate(
        plainToInstance(CreateCarpetDto, { ...createBase(), patternType: value }),
      );
      expect(errors).toEqual([]);
    }
    const omitted = await validate(plainToInstance(CreateCarpetDto, createBase()));
    expect(omitted).toEqual([]);

    const bad = await validate(
      plainToInstance(CreateCarpetDto, { ...createBase(), patternType: 'FLORAL' }),
    );
    expect(bad.some((e) => e.property === 'patternType')).toBe(true);
  });

  it('accepts valid values and rejects unknown values in UpdateCarpetDto', async () => {
    for (const value of ['HTECH', 'GULLIK', 'UNSURE']) {
      const errors = await validate(
        plainToInstance(UpdateCarpetDto, { patternType: value }),
      );
      expect(errors).toEqual([]);
    }
    const bad = await validate(
      plainToInstance(UpdateCarpetDto, { patternType: 'unknown' }),
    );
    expect(bad.some((e) => e.property === 'patternType')).toBe(true);
  });

  describe('CarpetsService persistence', () => {
    let service: CarpetsService;
    let createdData: any;
    let updateData: any;
    const tx = {
      carpet: { create: jest.fn(), update: jest.fn() },
      inventoryItem: { count: jest.fn(), findMany: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
      inventoryLedger: { create: jest.fn() },
      rollInventory: { create: jest.fn() },
    };
    const prisma: any = {
      carpet: { findUnique: jest.fn(), update: jest.fn() },
      inventoryItem: { findFirst: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      category: { findUnique: jest.fn().mockResolvedValue(null) },
      rollInventory: { create: jest.fn().mockResolvedValue({}) },
      inventoryLedger: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
    };
    const repo: any = {
      getLastCarpetNumber: jest.fn().mockResolvedValue(1),
      create: jest.fn(async (data: any) => {
        createdData = data;
        return { id: 'c1', ...data };
      }),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      createdData = undefined;
      updateData = undefined;
      prisma.$transaction.mockImplementation(async (fn: any) =>
        typeof fn === 'function' ? fn(tx) : [],
      );
      tx.carpet.create.mockImplementation(async (args: any) => args.data);
      tx.carpet.update.mockImplementation(async (args: any) => {
        updateData = args.data;
        return { id: 'c1', patternType: args.data.patternType ?? 'GULLIK' };
      });
      prisma.carpet.findUnique.mockResolvedValue({
        id: 'c1',
        name: 'Antique',
        type: 'ROLL',
        productType: 'METRAJ',
        patternCode: 'Y111C',
        designCode: 'Y111C',
        images: [],
        patternType: 'GULLIK',
        category: null,
      });

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          CarpetsService,
          { provide: PrismaService, useValue: prisma },
          { provide: CacheService, useValue: { get: jest.fn(), set: jest.fn(), delete: jest.fn() } },
          { provide: CarpetsRepository, useValue: repo },
          { provide: CatalogDesignService, useValue: { validateDesignCode: jest.fn().mockResolvedValue(null) } },
          { provide: UniversalSearchService, useValue: { search: jest.fn() } },
        ],
      }).compile();
      service = module.get<CarpetsService>(CarpetsService);
    });

    it('saves patternType on create and defaults to null when omitted', async () => {
      await service.create({ ...createBase(), patternType: 'HTECH' } as any);
      expect(createdData.patternType).toBe('HTECH');

      createdData = undefined;
      await service.create(createBase() as any);
      expect(createdData.patternType).toBeNull();
    });

    it('preserves existing patternType when omitted on update and updates it when sent', async () => {
      await service.update('c1', { price: 130000 } as any);
      expect(updateData).not.toHaveProperty('patternType');

      await service.update('c1', { patternType: 'UNSURE' } as any);
      expect(updateData.patternType).toBe('UNSURE');
    });
  });
});
