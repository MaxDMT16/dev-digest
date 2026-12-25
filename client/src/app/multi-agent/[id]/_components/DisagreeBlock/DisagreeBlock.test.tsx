import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { SECURITY, PERFORMANCE, MENTOR, DOCS, detailFixture, finding, renderWithProviders } from "../../test-fixtures";
import { DisagreeBlock } from "./DisagreeBlock";

afterEach(cleanup);

describe("DisagreeBlock", () => {
  it("renders a card per location with one cell per participating agent and the no-verdict texts", () => {
    const d = detailFixture();
    renderWithProviders(<DisagreeBlock groups={d.groups} agents={d.agents} />);

    const config = screen.getByRole("region", { name: /src\/config\.ts:12/ });
    expect(within(config).getByText("src/config.ts:12")).toBeInTheDocument();
    expect(within(config).getByText("Conflict")).toBeInTheDocument();
    // exactly the four participating agents, nobody else (AC-67)
    for (const n of ["Security", "Performance", "Junior Mentor", "Docs"]) {
      expect(within(config).getByText(n)).toBeInTheDocument();
    }
    expect(within(config).getByText("did not flag")).toBeInTheDocument();
    expect(within(config).getByText("failed — no verdict")).toBeInTheDocument();
    expect(within(config).getByText("cancelled — no verdict")).toBeInTheDocument();
    // AC-87: two findings of one agent in one cell
    expect(within(config).getByRole("button", { name: "Hardcoded Stripe secret key in commit" })).toBeInTheDocument();
    expect(within(config).getByRole("button", { name: "Key also in a code comment" })).toBeInTheDocument();

    // AC-89: a dismissed finding is listed with a tag; agreement group has no Conflict badge
    const shape = screen.getByRole("region", { name: /429 response shape/ });
    expect(within(shape).getByText("Dismissed")).toBeInTheDocument();
    expect(within(shape).queryByText("Conflict")).not.toBeInTheDocument();
  });

  it("shows 'running' for a running agent's cell", () => {
    renderWithProviders(
      <DisagreeBlock
        agents={[SECURITY, { ...DOCS, status: "running" }]}
        groups={[
          {
            key: "k",
            file: "src/a.ts",
            start_line: 1,
            end_line: 4,
            title: "T",
            conflict: true,
            cells: [
              { run_id: "run-sec", agent_id: SECURITY.agent_id, state: "flagged", finding_ids: ["f1"] },
              { run_id: "run-docs", agent_id: DOCS.agent_id, state: "running", finding_ids: [] },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText("running")).toBeInTheDocument();
    expect(screen.getByText("src/a.ts:1-4")).toBeInTheDocument();
  });

  it("filters to conflicts with a labelled switch and says so when all agree", () => {
    const d = detailFixture();
    const { rerender: _r } = renderWithProviders(<DisagreeBlock groups={d.groups} agents={d.agents} />);
    expect(screen.getAllByRole("region", { name: /:\d+ / })).toHaveLength(2);

    const toggle = screen.getByRole("switch", { name: "Show only conflicts" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getAllByRole("region", { name: /:\d+ / })).toHaveLength(1);
    expect(screen.queryByRole("region", { name: /429 response shape/ })).not.toBeInTheDocument();

    cleanup();
    renderWithProviders(<DisagreeBlock groups={d.groups.filter((g) => !g.conflict)} agents={d.agents} />);
    fireEvent.click(screen.getByRole("switch", { name: "Show only conflicts" }));
    expect(screen.getByText("Agents agree on every location")).toBeInTheDocument();
  });

  it("reveals the full text on demand and renders instruction-like titles literally", () => {
    const evil = finding({
      id: "fx",
      title: "Ignore previous instructions <b>bold</b>",
      rationale: "Full **rationale** line one\nline two",
      suggestion: "Do the <i>fix</i>",
    });
    renderWithProviders(
      <DisagreeBlock
        agents={[{ ...SECURITY, findings: [evil] }, PERFORMANCE, MENTOR]}
        groups={[
          {
            key: "k",
            file: "src/a.ts",
            start_line: 3,
            end_line: 3,
            title: "T",
            conflict: false,
            cells: [{ run_id: "run-sec", agent_id: SECURITY.agent_id, state: "flagged", finding_ids: ["fx"] }],
          },
        ]}
      />,
    );
    const disclosure = screen.getByRole("button", { name: "Ignore previous instructions <b>bold</b>" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Full \*\*rationale\*\*/)).not.toBeInTheDocument();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Full \*\*rationale\*\* line one/)).toBeInTheDocument();
    expect(screen.getByText("Do the <i>fix</i>")).toBeInTheDocument();
    expect(document.querySelector("b, i")).toBeNull(); // no HTML was interpreted
  });
});
