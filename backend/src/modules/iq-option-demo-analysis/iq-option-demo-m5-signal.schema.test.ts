import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { decisionDiagnostics } from "../iq-gateway/live-analysis.service";
import { iqOptionDemoM5SignalResponseSchema } from "./iq-option-demo-m5-signal.schema";

// Real output of the Python M5 + M15 engine on SYNTHETIC candles
// (quant-engine/scripts/generate_m5_contract_fixture.py).
const fixture = JSON.parse(
  readFileSync(path.join(__dirname, "__fixtures__", "m5-signal-a3.synthetic.json"), "utf8"),
) as Record<string, unknown>;

describe("M5 signal contract after A.3/A.4", () => {
  it("accepts the payload the Python engine really produces", () => {
    const parsed = iqOptionDemoM5SignalResponseSchema.parse(fixture);

    expect(parsed.decision.action).toBe("WAIT");
    expect(parsed.decision.actionBlock).toBe("EXPERIMENTAL_ENGINE_ACTION_FIXED_TO_WAIT");
    expect(parsed.decision.waitCategory).toBe("STRATEGY_FILTER");
    expect(parsed.decision.failedConditions).toContain("RSI_OUTSIDE_CALL_RANGE");
    expect(parsed.dataQuality.requestedClosedCandles).toBe(999);
    expect(parsed.indicatorQuality?.ema200Convergence).toBe("CONVERGED");
    expect(parsed.contextM15?.neutralCause).toBe("DATA_INSUFFICIENT");
    expect(parsed.contextM15?.dataQuality.gapCount).toBe(1);
    expect(parsed.contextM15?.alignment?.referenceCloseTime).toBe(parsed.latestClosedCandle.closeTime);
  });

  it("still accepts a pre-A.3 payload without the new fields", () => {
    const legacy = structuredClone(fixture) as Record<string, any>;
    delete legacy.indicatorQuality;
    delete legacy.decision.actionBlock;
    delete legacy.decision.waitCategory;
    delete legacy.decision.failedConditions;
    legacy.dataQuality = { requiredClosedCandles: 250, receivedClosedCandles: 260, candlesContiguous: true };
    for (const key of ["neutralCause", "conditions", "swings", "alignment", "indicatorQuality"]) {
      delete legacy.contextM15[key];
    }
    legacy.contextM15.dataQuality = legacy.dataQuality;

    expect(() => iqOptionDemoM5SignalResponseSchema.parse(legacy)).not.toThrow();
  });

  it("accepts the new M15 data-insufficient actionability", () => {
    const payload = structuredClone(fixture) as Record<string, any>;
    payload.decision.actionability = "M15_CONTEXT_DATA_INSUFFICIENT";
    payload.decision.waitCategory = "DATA";

    expect(iqOptionDemoM5SignalResponseSchema.parse(payload).decision.waitCategory).toBe("DATA");
  });

  it("exposes WAIT category, failed rules and M15 cause in the publication diagnostics", () => {
    expect(decisionDiagnostics(fixture)).toMatchObject({
      actionability: "NO_CANDIDATE",
      waitCategory: "STRATEGY_FILTER",
      failedConditions: expect.arrayContaining(["RSI_OUTSIDE_CALL_RANGE"]),
      indicatorQuality: { ema200Convergence: "CONVERGED" },
      contextM15: { neutralCause: "DATA_INSUFFICIENT", alignment: { discardedCandlesClosedAfterReference: 0 } },
    });
  });
});
