import { Test, TestingModule } from '@nestjs/testing';
import { CategoriesService } from './categories.service';
import { PrismaService } from '../prisma/prisma.service';

describe('CategoriesService resilience', () => {
  let service: CategoriesService;

  const prisma = {
    category: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    carpet: { count: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CategoriesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get<CategoriesService>(CategoriesService);
  });

  it('retries a transient database error and then returns data', async () => {
    prisma.category.findMany
      .mockRejectedValueOnce(Object.assign(new Error('pool timeout'), { code: 'P2024' }))
      .mockResolvedValue([{ id: '1' }]);

    await expect(service.findAll()).resolves.toEqual([{ id: '1' }]);
    expect(prisma.category.findMany).toHaveBeenCalledTimes(2);
  });

  it('does not retry a permanent error', async () => {
    prisma.category.findMany.mockRejectedValue(
      Object.assign(new Error('foreign key'), { code: 'P2003' }),
    );

    await expect(service.findAll()).rejects.toThrow('foreign key');
    expect(prisma.category.findMany).toHaveBeenCalledTimes(1);
  });

  it('caches the list and invalidates it after a write', async () => {
    prisma.category.findMany.mockResolvedValue([{ id: '1' }]);
    prisma.category.findUnique.mockResolvedValue(null);
    prisma.category.create.mockResolvedValue({ id: '2' });

    await service.findAll();
    await service.findAll();
    expect(prisma.category.findMany).toHaveBeenCalledTimes(1);

    await service.create({ name: 'New' } as any);
    await service.findAll();
    expect(prisma.category.findMany).toHaveBeenCalledTimes(2);
  });
});
