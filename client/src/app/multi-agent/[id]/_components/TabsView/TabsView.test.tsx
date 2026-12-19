import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { DOCS, F1, MENTOR, PERFORMANCE, SECURITY, finding, renderWithProviders } from "../../test-fixtures";
import { TabsView } from "./TabsView";

const AGENTS = [SECURITY, PERFORMANCE, MENTOR, DOCS];

function mount(onViewTrace = vi.fn(), agents = AGENTS) {
  return renderWithProviders(
    <TabsView agents={agents} prId="pr1" repoFullName="acme/payments-api" headSha="abc123" onViewTrace={onViewTrace} />,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => ({ finding: F1 }) })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TabsView", () => {
  it("has a tablist with aria-selected, scores, a summary card and a working tab switch", () => {
    const onViewTrace = vi.fn();
    mount(onViewTrace);

    const list = screen.getByRole("tablist", { name: "Agents" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs).toHaveLength(4);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-selected", "false");
    expect(within(tabs[0] as HTMLElement).getByText("38")).toBeInTheDocument();
    expect(within(tabs[1] as HTMLElement).getByText("64")).toBeInTheDocument();
    expect(within(tabs[2] as HTMLElement).getByText("Failed")).toBeInTheDocument(); // no score: status text

    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText("Two critical exposures: a committed live key.")).toBeInTheDocument();
    expect(within(panel).getByText(/8\.2s/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "View trace of Security" }));
    expect(onViewTrace).toHaveBeenCalledWith("run-sec");

    fireEvent.click(tabs[1] as HTMLElement);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Performance looks fine.")).toBeInTheDocument();
    expect(screen.getByText("429 response shape")).toBeInTheDocument();

    // arrow keys move between tabs
    fireEvent.keyDown(tabs[1] as HTMLElement, { key: "ArrowRight" });
    expect(tabs[2]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Provider timeout after 60s")).toBeInTheDocument();
  });

  it("expands a finding to rationale, fix, Accept/Dismiss; Learn is disabled with a hint; no Reply", async () => {
    mount();
    // the first finding is expanded by default
    expect(screen.getByText(/literal string starting with/)).toBeInTheDocument();
    expect(screen.getByText("Suggested fix")).toBeInTheDocument();
    expect(screen.getByText("98% conf")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /reply/i })).not.toBeInTheDocument();

    const learn = screen.getByRole("button", { name: "Learn" });
    expect(learn).toBeDisabled();
    expect(learn).toHaveAccessibleDescription("coming with Memory");

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const [url, init] = vi.mocked(fetch).mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/findings/f1/accept");
    expect(init.method).toBe("POST");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some((c) => String(c[0]).includes("/findings/f1/dismiss"))).toBe(true));
  });

  it("opens the eval case editor for an accepted finding (draft request) and shows 'No findings' for an empty agent", async () => {
    const accepted = finding({ ...F1, accepted_at: "2026-12-19T10:00:00Z" });
    mount(vi.fn(), [{ ...SECURITY, findings: [accepted] }, { ...PERFORMANCE, findings: [], findings_count: 0 }]);
    fireEvent.click(screen.getByRole("button", { name: "Turn into eval case" }));
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.some((c) => String(c[0]).includes("/findings/f1/eval-case-draft"))).toBe(true),
    );
    cleanup();
    mount(vi.fn(), [{ ...PERFORMANCE, findings: [], findings_count: 0 }, SECURITY]);
    expect(screen.getByText("No findings")).toBeInTheDocument();
  });
});
