import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { makeView } from '../test/views';
import MarketPanel, { type Slot } from './MarketPanel';

const NOW = Date.parse('2026-11-28T12:07:30Z');

function render(slot: Partial<Slot>, online = true) {
  const full: Slot = {
    symbol: 'GBPUSD-OTC',
    timeframe: '5m',
    result: null,
    error: '',
    errorCode: null,
    loading: false,
    updated: NOW,
    ...slot,
  };

  return renderToStaticMarkup(
    <MarketPanel slot={full} index={0} now={NOW} online={online} onConfigure={() => undefined} showChart={false} history={[]} />,
  );
}

describe('MarketPanel', () => {
  it('shows direction, lifecycle state, strategy version and validity from the backend', () => {
    const html = render({ result: { view: makeView({ action: 'CALL', lifecycle: { waitCategory: null } }), raw: {} } });

    expect(html).toContain('<div class="tp-action">CALL</div>');
    expect(html).toContain('Candidato publicado na tolerância');
    expect(html).toContain('v0.1.0-experimental');
    expect(html).toContain('Motor experimental');
    expect(html).toContain('Entrada teórica (não realizada)');
    expect(html).toContain('2 min 30 s'); // expiration countdown from the backend time
    expect(html).toContain('Aguardando o fechamento do próximo candle');
  });

  it('explains a WAIT with the failed rules and the M15 context', () => {
    const html = render({ result: { view: makeView(), raw: {} } });

    expect(html).toContain('data-kind="STRATEGY_NOT_ALIGNED"');
    expect(html).toContain('RSI 14 fora da faixa de CALL');
    expect(html).toContain('Tendência neutra (M15)');
    expect(html).toContain('alinhado ao fechamento M5');
  });

  it('shows unavailable indicators as a dash, never as a number', () => {
    const html = render({ result: { view: makeView(), raw: {} } });
    const macd = html.split('data-indicator="macd"')[1].split('</div>')[0];

    expect(macd).toContain('<strong>—</strong>');
    expect(html).toContain('Filtro adicional · pendente de aprovação (N.8)');
  });

  it('flags a warming-up EMA 200 and an M15 without data as non-conclusive', () => {
    const view = makeView({
      analysis: {
        indicators: { ema200: 1.26 },
        indicatorQuality: { ema200Convergence: 'WARMING_UP', ema200SeedWeight: 0.55 },
        decision: { waitCategory: 'DATA', actionability: 'M15_CONTEXT_DATA_INSUFFICIENT' },
        contextM15: { state: 'UPDATED', trend: 'NEUTRAL', neutralCause: 'DATA_INSUFFICIENT' },
      },
      lifecycle: { waitCategory: 'DATA', state: 'WAIT_DATA_INSUFFICIENT', failedConditions: ['M15_DATA_INSUFFICIENT'] },
    });
    const html = render({ result: { view, raw: {} } });

    expect(html).toContain('EMA 200 em aquecimento');
    expect(html).toContain('Dados M15 insuficientes — sem conclusão de mercado');
    expect(html).toContain('isso não é uma leitura de tendência');
    expect(html).toContain('data-kind="M15_DATA_INSUFFICIENT"');
  });

  it('never shows an action for an old analysis or while offline', () => {
    const old = render({ result: { view: makeView({ action: 'CALL', dataState: 'AWAITING_NEW_CANDLE' }), raw: {} } });
    const offline = render({ result: { view: makeView({ action: 'CALL' }), raw: {} } }, false);

    expect(old).toContain('<div class="tp-action">—</div>');
    expect(old).toContain('data-kind="DATA_STALE"');
    expect(offline).toContain('<div class="tp-action">—</div>');
    expect(offline).toContain('data-kind="BROWSER_OFFLINE"');
  });

  it('shows the unsupported asset and backend failures honestly', () => {
    expect(render({ symbol: 'EURUSD-OTC', error: 'x', errorCode: 'STRATEGY_NOT_AVAILABLE_FOR_SYMBOL' })).toContain('data-kind="UNSUPPORTED_ASSET"');
    const down = render({ timeframe: '1m', symbol: 'EURUSD-OTC', error: 'Backend TradePulse inacessível.', errorCode: 'BACKEND_UNREACHABLE' });
    expect(down).toContain('data-kind="BACKEND_UNREACHABLE"');
    expect(down).toContain('Indisponível');
  });
});
