import { fromMinorUnits, toMinorUnits, toNumber } from './money';

describe('money', () => {
  it('converts major units to minor units without floating point drift', () => {
    expect(toMinorUnits('48500.00', 'USD')).toBe(4_850_000);
    expect(toMinorUnits('0.29', 'USD')).toBe(29); // 0.29 * 100 = 28.999999999999996 in floats
    expect(toMinorUnits('19.995', 'BDT')).toBe(2000);
  });

  it('converts minor units back to major units', () => {
    expect(fromMinorUnits(4_850_000, 'USD').toString()).toBe('48500');
  });

  it('serialises decimals as numbers and keeps null', () => {
    expect(toNumber('125000.50')).toBe(125000.5);
    expect(toNumber(null)).toBeNull();
  });
});
