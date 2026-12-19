import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { DOCS, MENTOR, PERFORMANCE, SECURITY, renderWithProviders } from "../../test-fixtures";
import { agentIdentity, identityColor } from "@/lib/multi-agent";
import { ColumnsView } from "./ColumnsView";

/** The colour string as the DOM reports it (jsdom normalises hex to rgb()). */
const domColor = (css: string) => {
  const probe = document.createElement("span");
  probe.style.color = css;
  return probe.style.color;
};

afterEach(cleanup);

describe("ColumnsView", () => {
  it("shows one column per agent with status text, score, cards, trace link and count; failed keeps the others intact", () => {
    const onViewTrace = vi.fn();
    renderWithProviders(<ColumnsView agents={[SECURITY, PERFORMANCE, MENTOR, DOCS]} onViewTrace={onViewTrace} />);

    const security = screen.getByRole("region", { name: "Security" });
    expect(within(security).getByText("Done")).toBeInTheDocument();
    expect(within(security).getByText(/8\.2s/)).toBeInTheDocument();
    expect(within(security).getByText("$0.060")).toBeInTheDocument();
    expect(within(security).getByText("38")).toBeInTheDocument(); // score ring
    expect(within(security).getByText("Hardcoded Stripe secret key in commit")).toBeInTheDocument();
    expect(within(security).getAllByText("src/config.ts:12")).toHaveLength(2); // two findings at that line
    expect(within(security).getByText("Critical")).toBeInTheDocument();
    expect(within(security).getByText("3 findings")).toBeInTheDocument();
    // dismissed findings are still shown, marked
    expect(within(security).getByText("Dismissed")).toBeInTheDocument();

    expect(within(screen.getByRole("region", { name: "Performance" })).getByText("1 finding")).toBeInTheDocument();

    // AC-51: error text in the failed column, no score ring, no card
    const mentor = screen.getByRole("region", { name: "Junior Mentor" });
    expect(within(mentor).getByText("Failed")).toBeInTheDocument();
    expect(within(mentor).getByText("Provider timeout after 60s")).toBeInTheDocument();
    expect(mentor).toHaveTextContent("— · —"); // unknown duration / cost, never 0
    expect(within(mentor).queryByText(/\$0/)).not.toBeInTheDocument();

    const docs = screen.getByRole("region", { name: "Docs" });
    expect(within(docs).getByText("Cancelled")).toBeInTheDocument();

    fireEvent.click(within(security).getByRole("button", { name: "View trace of Security" }));
    expect(onViewTrace).toHaveBeenCalledWith("run-sec");
    expect(within(security).getByRole("button", { name: /View trace/ })).toHaveTextContent("View trace");
  });

  it("shows 'No findings' for a done agent without findings and a running hint for a running one", () => {
    renderWithProviders(
      <ColumnsView
        agents={[
          { ...PERFORMANCE, findings: [], findings_count: 0 },
          { ...DOCS, status: "running" },
        ]}
        onViewTrace={() => {}}
      />,
    );
    expect(within(screen.getByRole("region", { name: "Performance" })).getByText("No findings")).toBeInTheDocument();
    const docs = screen.getByRole("region", { name: "Docs" });
    expect(within(docs).getByText("Running")).toBeInTheDocument();
    expect(within(docs).getByText(/Findings appear when this agent finishes/)).toBeInTheDocument();
  });

  it("AC-31/AC-79: each column shows the decorative identity icon derived from the agent id, next to the agent name as text", () => {
    renderWithProviders(<ColumnsView agents={[SECURITY, PERFORMANCE]} onViewTrace={() => {}} />);
    for (const a of [SECURITY, PERFORMANCE]) {
      const name = a.agent_name ?? "";
      const column = screen.getByRole("region", { name });
      // identity is conveyed by text too: the name is visible, not only the icon
      expect(within(column).getByText(name)).toBeVisible();
      const icon = column.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(icon).not.toBeNull();
      expect(icon.querySelector("svg")).not.toBeNull();
      expect(icon.style.color).toBe(domColor(identityColor(agentIdentity(a.agent_id))));
    }
    // deterministic: the same id always maps to the same identity (the picker uses the same helper)
    expect(agentIdentity(SECURITY.agent_id)).toEqual(agentIdentity(SECURITY.agent_id));
  });
});
