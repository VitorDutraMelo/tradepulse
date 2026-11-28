import { describe, expect, it } from 'vitest';

import { chartGeometry } from './CandlestickChart';
import { normalizeClosedCandles, type IqCandle } from './iqHistory';

function candle(minute: number, closed = true) {
  return {
    timestamp: new Date(Date.UTC(2026, 10, 28, 12, minute)).toISOString(),
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.15,
    volume: 0,
    closed,
  };
}

describe('chart data', () => {
  it('keeps only closed candles, ordered, and rejects duplicates', () => {
    const parsed = normalizeClosedCandles([candle(10), candle(5), candle(15, false)]);
    expect(parsed.map((item) => item.timestamp)).toEqual([candle(5).timestamp, candle(10).timestamp]);
    expect(() => normalizeClosedCandles([candle(5), candle(5)])).toThrow(/duplicados/);
  });

  it('places candles on a real time axis and leaves holes empty', () => {
    const candles = normalizeClosedCandles([candle(0), candle(5), candle(20)]) as IqCandle[];
    const geometry = chartGeometry(candles, '5m')!;

    expect(geometry.slots).toBe(5);
    expect(geometry.missingSlots).toBe(2);
    const x = candles.map((item) => geometry.x(item.timestamp));
    expect(x[1] - x[0]).toBeCloseTo(geometry.step);
    expect(x[2] - x[1]).toBeCloseTo(3 * geometry.step);
  });

  it('draws nothing without candles', () => {
    expect(chartGeometry([], '1m')).toBeNull();
  });
});
