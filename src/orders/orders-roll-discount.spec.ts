import { OrdersService } from './orders.service';

describe('OrdersService ROLL discount consistency', () => {
  function createService(overrides?: {
    discountPercent?: number;
    pricePerM2?: number;
    promoDiscountPercent?: number;
  }) {
    const discountPercent = overrides?.discountPercent ?? 20;
    const pricePerM2 = overrides?.pricePerM2 ?? 150000;
    const promoDiscountPercent = overrides?.promoDiscountPercent ?? 0;

    let capturedOrderCreateArg: any = null;

    const tx = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          telegramChatId: null,
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      carpet: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'carpet-roll-1',
            name: 'Htech Metraj',
            designCode: 'HT-01',
            barcode: 'BC-1',
            price: pricePerM2,
            discountPercent,
            type: 'ROLL',
            stock: 100,
            images: ['https://example.com/1.jpg'],
            inventoryItems: [],
            isArchived: false,
          },
        ]),
      },
      rollInventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'roll-inv-1',
          carpetId: 'carpet-roll-1',
          widthCm: 200,
          currentLengthCm: 1000,
          reservedLengthCm: 0,
          pricePerM2,
        }),
      },
      promoCode: {
        findUnique: jest.fn().mockResolvedValue(
          promoDiscountPercent > 0
            ? {
                id: 'promo-1',
                code: 'SALE10',
                type: 'DISCOUNT',
                discountPercent: promoDiscountPercent,
                minOrderAmount: 0,
                isActive: true,
                expiresAt: null,
                maxUses: null,
                usedCount: 0,
                perUserLimit: null,
              }
            : null,
        ),
        update: jest.fn().mockResolvedValue({}),
      },
      promoCodeUsage: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
      inventoryLedger: {
        create: jest.fn().mockResolvedValue({}),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
      recommendationSettings: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      depositTier: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      order: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation((arg: any) => {
          capturedOrderCreateArg = arg;
          return Promise.resolve({
            id: 'order-1',
            orderNumber: 1001,
            createdAt: new Date(),
            ...arg.data,
            customer: {
              id: 'user-1',
              name: 'Test User',
              email: 'test@example.com',
              phone: '+998901234567',
              role: 'USER',
            },
            items: arg.data.items.create.map((it: any, idx: number) => ({
              id: `order-item-${idx}`,
              ...it,
              carpet: {
                id: it.carpetId,
                name: 'Htech Metraj',
                type: 'ROLL',
                category: null,
              },
              rollAllocation: null,
            })),
          });
        }),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
      orderItemRoll: {
        create: jest.fn().mockResolvedValue({ id: 'oir-1' }),
      },
      cartItem: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const prisma = {
      $transaction: jest.fn().mockImplementation((cb: any) => cb(tx)),
      user: { findMany: jest.fn().mockResolvedValue([]) },
      order: { findUnique: jest.fn().mockResolvedValue(null) },
    } as any;

    const noop = () => ({});
    const service = new OrdersService(
      prisma,
      { sendOrderNotification: jest.fn() } as any,
      {
        sendOrderNotification: jest.fn().mockResolvedValue(undefined),
        notifyAdmins: jest.fn().mockResolvedValue(undefined),
        isBotReady: jest.fn().mockReturnValue(false),
      } as any,
      { get: jest.fn() } as any,
      {
        sendToUser: jest.fn(),
        notifyAdmins: jest.fn().mockResolvedValue(undefined),
      } as any,
      {} as any,
      { reserveRollLength: jest.fn().mockResolvedValue(undefined) } as any,
      {
        sendOrderSms: jest.fn(),
        sendSms: jest.fn().mockResolvedValue(undefined),
      } as any,
      {
        validateAndReserveSlot: jest.fn().mockResolvedValue('2026-12-26'),
        releaseSlot: jest.fn().mockResolvedValue(undefined),
      } as any,
      { log: jest.fn().mockResolvedValue(undefined) } as any,
    );

    return {
      service,
      getCapturedOrderCreate: () => capturedOrderCreateArg,
    };
  }

  const baseDto: any = {
    customerName: 'Test User',
    phone: '+998901234567',
    address: 'Toshkent',
    locationLat: 41.3111,
    locationLng: 69.2797,
    locationText: 'Toshkent',
    paymentMethod: 'CASH',
    deliveryDateString: '2026-12-26',
    termsAccepted: true,
    items: [
      {
        carpetId: 'carpet-roll-1',
        quantity: 1,
        widthCm: 200,
        lengthCm: 300,
      },
    ],
  };

  it('applies carpet discountPercent to ROLL OrderItem.price so it matches order total', async () => {
    const { service, getCapturedOrderCreate } = createService({
      discountPercent: 20,
      pricePerM2: 150000,
    });

    await service.create('user-1', baseDto);

    const createdData = getCapturedOrderCreate().data;
    // 200x300 = 6 m2; 150000 * 0.8 = 120000/m2; 6 * 120000 = 720000
    expect(createdData.items.create[0].price).toBe(720000);
    expect(createdData.items.create[0].pricePerM2).toBe(150000);
    expect(createdData.items.create[0].selectedArea).toBe(6);
    expect(createdData.remainingAmount).toBe(720000);
  });

  it('keeps full price for ROLL when discountPercent is 0', async () => {
    const { service, getCapturedOrderCreate } = createService({
      discountPercent: 0,
      pricePerM2: 150000,
    });

    await service.create('user-1', baseDto);

    const createdData = getCapturedOrderCreate().data;
    expect(createdData.items.create[0].price).toBe(900000);
    expect(createdData.remainingAmount).toBe(900000);
  });

  it('applies both carpet discount and promo discount to ROLL OrderItem.price', async () => {
    const { service, getCapturedOrderCreate } = createService({
      discountPercent: 20,
      pricePerM2: 150000,
      promoDiscountPercent: 10,
    });

    await service.create('user-1', { ...baseDto, promoCode: 'SALE10' });

    const createdData = getCapturedOrderCreate().data;
    // 150000 * 0.8 = 120000; 120000 * 0.9 = 108000; 6 * 108000 = 648000
    expect(createdData.items.create[0].price).toBe(648000);
    expect(createdData.remainingAmount).toBe(648000);
  });
});
