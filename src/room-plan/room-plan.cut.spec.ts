import {
  assertRollWidths,
  calculateCutServiceFee,
  calculateCutVariants,
  filterVariantsByConsent,
  selectRecommendations,
} from './room-plan.cut';
import { buildRoomPlan } from './room-plan.geometry';
import { RollWidthOption, RoomPlanError, WallInput } from './room-plan.types';

const stepRoom: WallInput[] = [
  { seq: 1, dir: 'R', length: 600 },
  { seq: 2, dir: 'D', length: 50 },
  { seq: 3, dir: 'R', length: 300 },
  { seq: 4, dir: 'D', length: 28 },
  { seq: 5, dir: 'R', length: 100 },
  { seq: 6, dir: 'D', length: 300 },
  { seq: 7, dir: 'L', length: 1000 },
  { seq: 8, dir: 'U', length: null },
];

const allWidths = [80, 100, 120, 150, 200, 250, 300, 350, 400, 500];
const rolls = (pricePerM2 = 100000): RollWidthOption[] =>
  allWidths.map((widthCm) => ({
    widthCm,
    availableLengthCm: 3000,
    minPricePerM2: pricePerM2,
  }));

describe('calculateCutVariants', () => {
  const plan = buildRoomPlan(stepRoom);

  it('computes the design example variants for 4 m, 3.5 m and 3 m', () => {
    const variants = calculateCutVariants(plan, rolls(), { patternType: 'HTECH' });

    const full400 = variants.find(
      (v) => v.widthCm === 400 && v.orientation === 'ALONG_X' && v.mode === 'FULL',
    );
    expect(full400).toMatchObject({
      cutLengthCm: 1002,
      paidAreaM2: 40.08,
      scrapAreaM2: 4.56,
      openAreaM2: 0,
      requiresPatternConsent: false,
      reserveTight: false, // 400 - 378 = 22 cm spare
    });

    const shaped350 = variants.find(
      (v) => v.widthCm === 350 && v.orientation === 'ALONG_X' && v.mode === 'SHAPED',
    );
    expect(shaped350).toMatchObject({
      paidAreaM2: 35.07,
      recommended: true,
      shapeCut: true,
      requiresPatternConsent: false,
    });

    const open300 = variants.find(
      (v) => v.widthCm === 300 && v.orientation === 'ALONG_X' && v.mode === 'OPEN',
    );
    expect(open300).toMatchObject({
      paidAreaM2: 30.06,
      shapeCut: false,
      requiresPatternConsent: false,
    });
    expect(open300?.openGaps.map((g) => g.cm)).toEqual([28, 78]);
    expect(open300?.openGaps.every((g) => g.side === 'TOP')).toBe(true);
  });

  it('puts HTECH shaped cut first', () => {
    const variants = calculateCutVariants(plan, rolls(), { patternType: 'HTECH' });
    expect(variants[0]).toMatchObject({
      mode: 'SHAPED',
      recommended: true,
      requiresPatternConsent: false,
    });
  });

  it('never allows GULLIK/UNSURE/empty shaped cut without consent', () => {
    for (const patternType of ['GULLIK', 'UNSURE', undefined, null] as const) {
      const withoutConsent = filterVariantsByConsent(
        calculateCutVariants(plan, rolls(), { patternType: patternType ?? undefined }),
        false,
      );
      expect(withoutConsent.some((v) => v.shapeCut)).toBe(false);
      expect(withoutConsent.some((v) => v.requiresPatternConsent)).toBe(false);
      // Straight rectangular FULL / OPEN variants remain available.
      expect(withoutConsent.length).toBeGreaterThan(0);

      const withConsent = filterVariantsByConsent(
        calculateCutVariants(plan, rolls(), {
          patternType: patternType ?? undefined,
          patternConsent: true,
        }),
        true,
      );
      expect(withConsent.some((v) => v.shapeCut && v.requiresPatternConsent)).toBe(true);
    }
  });

  it('tries every roll width from DB on both axes and respects available stock', () => {
    const variants = calculateCutVariants(plan, rolls(), { patternType: 'HTECH' });
    expect(new Set(variants.map((v) => v.widthCm))).toEqual(new Set(allWidths));
    expect(new Set(variants.map((v) => v.orientation))).toEqual(
      new Set(['ALONG_X', 'ALONG_Y']),
    );

    const shortRolls: RollWidthOption[] = [
      { widthCm: 400, availableLengthCm: 300, minPricePerM2: 100000 },
      { widthCm: 200, availableLengthCm: 1002, minPricePerM2: 100000 },
    ];
    const short = calculateCutVariants(plan, shortRolls);
    expect(new Set(short.map((v) => v.widthCm))).toEqual(new Set([200]));
  });

  it('flags tight reserve (398 cm room, 400 cm roll) for master check', () => {
    const narrow = buildRoomPlan([
      { dir: 'R', length: 398 },
      { dir: 'D', length: 300 },
      { dir: 'L', length: 398 },
      { dir: 'U', length: 300 },
    ]);
    const variants = calculateCutVariants(
      narrow,
      [{ widthCm: 400, availableLengthCm: 1000, minPricePerM2: 100000 }],
    );
    const full = variants.find((v) => v.mode === 'FULL' && v.orientation === 'ALONG_Y');
    expect(full?.reserveTight).toBe(true);
  });

  it('charges 300 000 so\'m up to 5 000 000 and 0 above it', () => {
    expect(calculateCutServiceFee(4_999_999)).toBe(300_000);
    expect(calculateCutServiceFee(5_000_000)).toBe(300_000);
    expect(calculateCutServiceFee(5_000_001)).toBe(0);
  });

  it('selects at most 3 recommendations: narrowest full, next full, open <= 80 cm', () => {
    const room700x350 = buildRoomPlan([
      { dir: 'R', length: 700 },
      { dir: 'D', length: 350 },
      { dir: 'L', length: 700 },
      { dir: 'U', length: 350 },
    ]);
    const widths = [...[80, 100, 120, 150, 200, 400], ...[250, 300, 350, 500]];
    const variants = calculateCutVariants(
      room700x350,
      widths.map((widthCm) => ({
        widthCm,
        availableLengthCm: 3000,
        minPricePerM2: 100000,
      })),
      { patternType: 'HTECH' },
    );
    const selected = selectRecommendations(variants);

    expect(selected).toHaveLength(3);
    expect(selected[0]).toMatchObject({
      role: 'BEST_FULL',
      widthCm: 350,
      orientation: 'ALONG_X',
      cutLengthCm: 702,
      reserveTight: true,
      openAreaM2: 0,
    });
    expect(selected[1]).toMatchObject({
      role: 'NEXT_FULL',
      widthCm: 400,
      openAreaM2: 0,
    });
    expect(selected[2]).toMatchObject({ role: 'OPEN_LE_80', widthCm: 300 });
    expect(selected[2].openGaps.every((g) => g.cm <= 80)).toBe(true);
    // Widths 80..250 (open gap > 80 cm) and 500 never appear.
    expect(selected.every((v) => ![80, 100, 120, 150, 200, 250, 500].includes(v.widthCm))).toBe(true);
  });

  it('rejects empty roll width list', () => {
    expect(() => assertRollWidths([])).toThrow(
      expect.objectContaining({ code: 'NO_ROLL_WIDTHS' }),
    );
  });
});
