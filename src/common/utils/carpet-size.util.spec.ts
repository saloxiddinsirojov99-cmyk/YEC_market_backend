import {
  formatCarpetSize,
  formatDimension,
  formatMeterageDimension,
  formatRollSize,
  parseReadySizeToMm,
} from './carpet-size.util';

describe('carpet-size.util', () => {
  describe('formatDimension (READY, always metres)', () => {
    it('converts centimetres to metres and trims zeros', () => {
      expect(formatDimension('250x600')).toBe('2.5x6');
      expect(formatDimension('2.50')).toBe('2.5');
      expect(formatDimension('6.00')).toBe('6');
    });

    it('accepts unit suffixes, X and comma decimals', () => {
      expect(formatDimension('200 SM X 300 SM')).toBe('2x3');
      expect(formatDimension('2,5x3,5')).toBe('2.5x3.5');
      expect(formatDimension('200cm x 300cm')).toBe('2x3');
    });

    it('keeps already-metre values untouched', () => {
      expect(formatDimension('2x3')).toBe('2x3');
    });
  });

  describe('formatRollSize / formatMeterageDimension (METRAJ)', () => {
    it('shows roll widths in cm', () => {
      expect(formatRollSize(80)).toBe('80 sm');
      expect(formatMeterageDimension('120 sm')).toBe('120 sm');
    });

    it('uses metres for whole metres and values above 5 m', () => {
      expect(formatRollSize(400)).toBe('4 m');
      expect(formatMeterageDimension(2500)).toBe('25 m');
      expect(formatRollSize(600)).toBe('6 m');
    });

    it('returns empty string when no number is present', () => {
      expect(formatRollSize('ROLL')).toBe('');
    });
  });

  describe('formatCarpetSize dispatcher', () => {
    it('routes ready and roll sizes', () => {
      expect(formatCarpetSize('250x600', false)).toBe('2.5x6');
      expect(formatCarpetSize(80, true)).toBe('80 sm');
      expect(formatCarpetSize('ROLL', true)).toBe('ROLL');
    });
  });

  describe('parseReadySizeToMm', () => {
    it('parses any accepted READY format to millimetres', () => {
      expect(parseReadySizeToMm('250x600')).toEqual({
        widthMm: 2500,
        lengthMm: 6000,
      });
      expect(parseReadySizeToMm('200 SM X 300 SM')).toEqual({
        widthMm: 2000,
        lengthMm: 3000,
      });
      expect(parseReadySizeToMm('2,5x3,5')).toEqual({
        widthMm: 2500,
        lengthMm: 3500,
      });
    });

    it('returns zeros for single/invalid values', () => {
      expect(parseReadySizeToMm('ROLL')).toEqual({ widthMm: 0, lengthMm: 0 });
      expect(parseReadySizeToMm('')).toEqual({ widthMm: 0, lengthMm: 0 });
    });
  });
});
