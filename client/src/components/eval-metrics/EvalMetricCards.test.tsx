import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { EvalMetricDeltas, EvalRunSummary } from "@devdigest/shared";
import evalMessages from "../../../messages/en/eval.json";
import { EvalMetricCards } from "./EvalMetricCards";

afterEach(cleanup);

const RUN = {
  passed_count: 17,
  case_count: 20,
  metrics: { recall: 0.82, precision: 0.91, citation_accuracy: null, invalid_citations: 0, unexpected_findings: 0 },
} as EvalRunSummary;

function renderCards(latest: EvalRunSummary | null, deltas: EvalMetricDeltas | null) {
  render(
    <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
      <EvalMetricCards latest={latest} deltas={deltas} />
    </NextIntlClientProvider>,
  );
}

describe("EvalMetricCards (AC-37, AC-54, AC-55)", () => {
  it("shows values, signed deltas with an accessible label, n/a for null and cases passed", () => {
    renderCards(RUN, { recall: 0.04, precision: -0.02, citation_accuracy: null });
    const recall = screen.getByRole("group", { name: "Recall" });
    expect(within(recall).getByText("82%")).toBeInTheDocument();
    expect(within(recall).getByText("+4pp")).toBeInTheDocument();
    expect(within(recall).getByRole("img", { name: "up 4pp against the previous run" })).toBeInTheDocument();
    const precision = screen.getByRole("group", { name: "Precision" });
    expect(within(precision).getByText("91%")).toBeInTheDocument();
    expect(within(precision).getByRole("img", { name: "down 2pp against the previous run" })).toBeInTheDocument();
    // null metric is text, never 0%, and its delta has no number.
    const citation = screen.getByRole("group", { name: "Citation accuracy" });
    expect(within(citation).getByText("n/a")).toBeInTheDocument();
    expect(within(citation).getByText("no comparison available")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Cases passed" })).getByText("17/20")).toBeInTheDocument();
  });

  it("shows n/a everywhere when there is no completed run", () => {
    renderCards(null, null);
    expect(screen.getAllByText("n/a")).toHaveLength(4);
  });
});
