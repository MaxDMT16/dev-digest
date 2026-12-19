import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { MultiAgentRunDetail } from "@devdigest/shared";
import { MODE_STORAGE_KEY } from "../../constants";
import { detailFixture, installMemoryStorage, renderWithProviders, runningFixture } from "../../test-fixtures";
import { MultiAgentResultsView } from "./MultiAgentResultsView";

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children, crumb }: { children: React.ReactNode; crumb?: { label: string }[] }) => (
    <div>
      <nav aria-label="breadcrumb">{crumb?.map((c) => <span key={c.label}>{c.label}</span>)}</nav>
      {children}
    </div>
  ),
}));
vi.mock("@/components/run-trace-drawer", () => ({
  default: ({ runId, running, onClose }: { runId: string; running?: boolean; onClose: () => void }) => (
    <div role="dialog" aria-label="Trace stub">
      {`run=${runId} running=${String(!!running)}`}
      <button onClick={onClose}>Close trace</button>
    </div>
  ),
}));

let stored: MultiAgentRunDetail;
let status = 200;
const calls: string[] = [];

beforeEach(() => {
  installMemoryStorage();
  stored = detailFixture();
  status = 200;
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/findings/") && init?.method === "POST") {
        const id = url.split("/findings/")[1]!.split("/")[0]!;
        const action = url.endsWith("/accept") ? "accepted_at" : "dismissed_at";
        stored = {
          ...stored,
          agents: stored.agents.map((a) => ({
            ...a,
            findings: a.findings.map((f) => (f.id === id ? { ...f, [action]: "2026-12-19T11:00:00Z" } : f)),
          })),
        };
        return { ok: true, status: 200, json: async () => ({ finding: {} }) };
      }
      if (status !== 200) {
        return { ok: false, status, statusText: "x", json: async () => ({ error: { message: "nope" } }) };
      }
      return { ok: true, status: 200, json: async () => stored };
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MultiAgentResultsView", () => {
  it("shows the header, columns, disagree block and opens the trace drawer for the clicked agent", async () => {
    renderWithProviders(<MultiAgentResultsView id="ma1" />);
    expect(screen.getByRole("status", { name: "Loading multi-agent run" })).toBeInTheDocument();

    expect(await screen.findByText("Add rate limiting to public API endpoints")).toBeInTheDocument();
    const crumb = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(within(crumb).getByText("Multi-Agent Review")).toBeInTheDocument();
    expect(within(crumb).getByText("#482")).toBeInTheDocument();
    expect(screen.getByText("this PR through every enabled agent in parallel")).toBeInTheDocument();
    expect(screen.getByText(/4 agents · parallel fan-out · 7\.3s total/)).toBeInTheDocument();
    expect(screen.getByText("$0.180")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Security" })).toBeInTheDocument(); // Columns by default
    expect(screen.getByRole("heading", { name: "Where agents disagree" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View trace of Security" }));
    expect(screen.getByRole("dialog", { name: "Trace stub" })).toHaveTextContent("run=run-sec running=false");
    fireEvent.click(screen.getByRole("button", { name: "Close trace" }));
    expect(screen.queryByRole("dialog", { name: "Trace stub" })).not.toBeInTheDocument();
  });

  it("marks elapsed time and partial cost, and passes running to the drawer for a running agent", async () => {
    stored = runningFixture();
    renderWithProviders(<MultiAgentResultsView id="ma1" />);
    expect(await screen.findByText(/3\.1s so far/)).toBeInTheDocument();
    expect(screen.getByText("≥$0.110")).toBeInTheDocument();
    const docs = screen.getByRole("region", { name: "Docs" });
    expect(within(docs).getByText("Running")).toBeInTheDocument();
    fireEvent.click(within(docs).getByRole("button", { name: "View trace of Docs" }));
    expect(screen.getByRole("dialog", { name: "Trace stub" })).toHaveTextContent("run=run-docs running=true");
    expect(screen.getAllByText("running")).toHaveLength(2); // its cell in both location groups
  });

  it("persists the mode in localStorage and restores it after remount; accepting shows in both modes with groups unchanged", async () => {
    const first = renderWithProviders(<MultiAgentResultsView id="ma1" />);
    await screen.findByRole("radiogroup", { name: "View mode" });
    fireEvent.click(screen.getByRole("radio", { name: "Tabs" }));
    expect(window.localStorage.getItem(MODE_STORAGE_KEY)).toBe("tabs");
    expect(screen.getByRole("tablist", { name: "Agents" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Accept" })); // first finding is expanded
    await waitFor(() => expect(calls.some((c) => c.includes("POST") && c.includes("/findings/f1/accept"))).toBe(true));
    // the refetch brings the accepted state; group membership did not change
    expect(await screen.findAllByText("Accepted")).not.toHaveLength(0);
    expect(screen.getAllByRole("region", { name: /:\d+ / })).toHaveLength(2);

    first.unmount();
    renderWithProviders(<MultiAgentResultsView id="ma1" />);
    await waitFor(() => expect(screen.getByRole("tablist", { name: "Agents" })).toBeInTheDocument());
    expect(screen.getByRole("radio", { name: "Tabs" })).toHaveAttribute("aria-checked", "true");
    // the same accepted state is visible in Columns too
    fireEvent.click(screen.getByRole("radio", { name: "Columns" }));
    expect(screen.getByRole("region", { name: "Security" })).toBeInTheDocument();
    expect(screen.getAllByText("Accepted").length).toBeGreaterThan(0);
  });

  it("shows not-found with a link on 404, and an error with retry otherwise", async () => {
    status = 404;
    renderWithProviders(<MultiAgentResultsView id="missing" />);
    expect(await screen.findByText("Multi-agent run not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Multi-Agent Review" })).toHaveAttribute("href", "/multi-agent");
    cleanup();

    status = 500;
    renderWithProviders(<MultiAgentResultsView id="ma1" />);
    const alert = await screen.findByRole("alert", {}, { timeout: 4000 });
    expect(alert).toHaveTextContent("Could not load this multi-agent run.");
    status = 200;
    fireEvent.click(within(alert).getByRole("button", { name: /retry|try again/i }));
    expect(await screen.findByText("Add rate limiting to public API endpoints")).toBeInTheDocument();
  });
});
