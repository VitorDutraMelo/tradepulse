import { createHash } from "node:crypto";

import { z } from "zod";

import { EXPERIMENTAL_METHODOLOGY } from "../iq-gateway/evaluation-methodology";

/**
 * Pre-registered backtest protocol (A.8.1), approved values by default.
 * Its SHA-256 is stored with the run; one run per protocol + dataset set.
 */
export const PROTOCOL_SCHEMA = "tradepulse.backtest.protocol/1";

export const BASELINES = ["ALWAYS_CALL", "ALWAYS_PUT", "PREVIOUS_CANDLE", "RANDOM"] as const;
export type Baseline = (typeof BASELINES)[number];

export const protocolSchema = z
  .object({
    schema: z.literal(PROTOCOL_SCHEMA),
    strategy: z.enum(["M1", "M5"]),
    methodologyVersion: z.literal(EXPERIMENTAL_METHODOLOGY.version),
    payout: z.object({
      /** Theoretical scenario, never the real historical payout. */
      primary: z.number().gt(0).lt(2),
      sensitivity: z.array(z.number().gt(0).lt(2)).max(5),
      kind: z.literal("THEORETICAL_SCENARIO"),
    }),
    drawRule: z.object({
      /** REFUND: a draw returns the stake (0); LOSS: a draw loses the stake (-1). */
      primaryModel: z.enum(["REFUND", "LOSS"]),
      /** The IQ Option draw rule is not confirmed: results stay a hypothesis. */
      confirmed: z.literal(false),
    }),
    alpha: z.number().gt(0).lt(0.5),
    power: z.number().gt(0.5).lt(1),
    minimumEffect: z.number().gt(0).lt(0.5),
    holdoutFraction: z.number().gt(0).lt(1),
    baselines: z.array(z.enum(BASELINES)).min(1),
    randomSeed: z.number().int().min(0),
    maxUnavailableFraction: z.number().min(0).max(1),
    maxGapFraction: z.number().min(0).max(1),
  })
  .strict();

export type Protocol = z.infer<typeof protocolSchema>;

export function defaultProtocol(strategy: "M1" | "M5"): Protocol {
  return {
    schema: PROTOCOL_SCHEMA,
    strategy,
    methodologyVersion: EXPERIMENTAL_METHODOLOGY.version,
    payout: { primary: 0.85, sensitivity: [0.8, 0.9], kind: "THEORETICAL_SCENARIO" },
    drawRule: { primaryModel: "REFUND", confirmed: false },
    alpha: 0.05,
    power: 0.8,
    minimumEffect: 0.05,
    holdoutFraction: 0.3,
    baselines: [...BASELINES],
    randomSeed: 20261201,
    maxUnavailableFraction: 0.05,
    maxGapFraction: 0.05,
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function protocolHash(protocol: Protocol): string {
  return createHash("sha256").update(canonical(protocol)).digest("hex");
}
