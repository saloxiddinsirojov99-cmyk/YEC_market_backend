import {
  getProductDimensions,
  metrajItemsPerGroup,
  resolveMetrajTargets,
} from './recommendation.util';

const ready = (size: string) =>
  getProductDimensions({ type: 'READY', size });

describe('resolveMetrajTargets (Part 4 - metraj widths)', () => {
  it('4x6 keeps only the 400 cm group', () => {
    expect(resolveMetrajTargets(ready('4x6'))).toEqual([400]);
  });

  it('2x3 gives the 200 cm and 300 cm groups', () => {
    expect(resolveMetrajTargets(ready('2x3'))).toEqual([200, 300]);
  });

  it('3x4 gives the 300 cm and 400 cm groups', () => {
    expect(resolveMetrajTargets(ready('3x4'))).toEqual([300, 400]);
  });

  it('drops every side wider than 4 m', () => {
    expect(resolveMetrajTargets(ready('4x7'))).toEqual([400]);
    expect(resolveMetrajTargets(ready('5x7'))).toEqual([]);
  });

  it('keeps the fixed 3 m / 4 m groups for roll products', () => {
    const roll = getProductDimensions({
      type: 'ROLL',
      rollInventories: [{ widthCm: 200 }],
    });
    expect(resolveMetrajTargets(roll)).toEqual([300, 400]);
  });

  it('returns no targets when the product has no usable size', () => {
    expect(
      resolveMetrajTargets(getProductDimensions({ type: 'READY' })),
    ).toEqual([]);
  });

  it('does not duplicate a square target', () => {
    expect(resolveMetrajTargets(ready('4x4'))).toEqual([400]);
  });
});

describe('metrajItemsPerGroup', () => {
  it('shows 4 items for a single group and 2 per group for two', () => {
    expect(metrajItemsPerGroup(1)).toBe(4);
    expect(metrajItemsPerGroup(2)).toBe(2);
  });
});
