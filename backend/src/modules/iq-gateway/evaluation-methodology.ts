/**
 * Experimental evaluation methodology (block A.7).
 *
 * PROVISIONAL: the definitive financial rule for entry, expiration and
 * classification is decision N.1 and is still pending. Every evaluation is
 * stored with ``version`` so results produced by different methodologies are
 * never mixed. Nothing here is an executed operation or a profit.
 */

export type TheoreticalOutcome = "FAVORABLE" | "UNFAVORABLE" | "DRAW";

export type EvaluationMethodology = {
  version: string;
  status: "EXPERIMENTAL";
  description: string;
  referencePrice: string;
  settlementPrice: string;
  rules: Record<"CALL" | "PUT", string>;
  draw: string;
  exclusions: string[];
};

export const EXPERIMENTAL_METHODOLOGY: EvaluationMethodology = {
  version: "exp-close-to-close-1candle@1",
  status: "EXPERIMENTAL",
  description:
    "Compares the close of the reference candle with the close of the next candle (the entry candle, which closes at the theoretical expiration).",
  referencePrice: "Close of the reference candle (theoretical entry price, ADR-0003).",
  settlementPrice: "Close of the candle that opens at the theoretical entry and closes at the theoretical expiration.",
  rules: {
    CALL: "FAVORABLE if settlement > reference, UNFAVORABLE if settlement < reference.",
    PUT: "FAVORABLE if settlement < reference, UNFAVORABLE if settlement > reference.",
  },
  draw: "DRAW if settlement == reference.",
  exclusions: [
    "WAIT is never evaluated.",
    "Late candidates (published after the provisional tolerance) are never evaluated.",
    "Invalid publications are never evaluated.",
    "A missing settlement candle produces UNAVAILABLE, never a result.",
  ],
};

export function theoreticalOutcome(
  direction: "CALL" | "PUT",
  referencePrice: number,
  settlementPrice: number,
): TheoreticalOutcome {
  if (settlementPrice === referencePrice) {
    return "DRAW";
  }

  const up = settlementPrice > referencePrice;
  return (direction === "CALL") === up ? "FAVORABLE" : "UNFAVORABLE";
}
