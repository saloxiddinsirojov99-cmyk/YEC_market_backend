import {
  closestWidth,
  getProductDimensions,
  pairKey,
  parseSizeString,
  pickDistinct,
  sharesDimension,
  visualKey,
} from './recommendation.util';

describe('recommendation helpers', () => {
  it('parses size strings into centimetre pairs', () => {
    expect(pairKey(parseSizeString('200 sm x 300 sm')!)).toBe('200x300');
    expect(pairKey(parseSizeString('3x4')!)).toBe('300x400');
    expect(pairKey(parseSizeString('2.5x3.5')!)).toBe('250x350');
    expect(pairKey(parseSizeString('150x230 sm')!)).toBe('150x230');
    expect(parseSizeString('ROLL')).toBeNull();
  });

  it('derives dimensions from inventory millimetres and roll widths', () => {
    const ready = getProductDimensions({
      type: 'READY',
      inventoryItems: [{ widthMm: 2000, lengthMm: 3000 }],
    });
    expect(ready.kind).toBe('READY');
    expect(ready.keys).toContain('200x300');

    const roll = getProductDimensions({
      type: 'ROLL',
      rollInventories: [{ widthCm: 200 }, { widthCm: 300 }],
    });
    expect(roll.kind).toBe('ROLL');
    expect(roll.widthsCm).toEqual([200, 300]);
  });

  it('never mixes metraj with ready-made products', () => {
    const ready = getProductDimensions({
      type: 'READY',
      inventoryItems: [{ widthMm: 2000, lengthMm: 3000 }],
    });
    const roll = getProductDimensions({
      type: 'ROLL',
      rollInventories: [{ widthCm: 200 }],
    });
    expect(sharesDimension(ready, roll)).toBe(false);
  });

  it('picks the closest available width', () => {
    expect(closestWidth(300, [80, 200, 400])).toBe(400);
    expect(closestWidth(400, [80, 200, 400])).toBe(400);
    expect(closestWidth(300, [])).toBeNull();
  });

  it('prefers distinct visual keys before filling with duplicates', () => {
    const items = [
      { id: '1', name: 'Antique', designCode: 'P100A' },
      { id: '2', name: 'Antique', designCode: 'P100A' },
      { id: '3', name: 'Antique', designCode: 'P101A' },
    ];
    const picked = pickDistinct(items, 3, visualKey);
    expect(picked.map((item) => item.id)).toEqual(['1', '3', '2']);
  });
});
