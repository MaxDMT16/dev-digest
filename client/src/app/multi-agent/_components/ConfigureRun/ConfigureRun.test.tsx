import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import multiAgent from "../../../../../messages/en/multiAgent.json";
import { ConfigureRun } from "./ConfigureRun";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/multi-agent" }));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ repoId: "r1", repos: [], activeRepo: null, reposLoaded: true }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockReset();
});

const agent = (id: string, name: string, enabled = true) => ({ id, name, description: `${name} description`, enabled });
const AGENTS = [agent("a1", "Security"), agent("a2", "Performance"), agent("a3", "Junior Mentor"), agent("a4", "Retired", false)];
const PULLS = [
  { id: "p1", number: 482, title: "Add rate limiting to public API endpoints" },
  { id: "p2", number: 483, title: "<b>Bold</b> title" },
  { id: null, number: 484, title: "Not imported" },
];
const ESTIMATES = {
  agents: [
    { agent_id: "a1", agent_name: "Security", agent_description: "d", last_run: { run_id: "x", duration_ms: 8200, cost_usd: 0.06, summary: "Two critical exposures" } },
    { agent_id: "a2", agent_name: "Performance", agent_description: "d", last_run: null },
    { agent_id: "a3", agent_name: "Junior Mentor", agent_description: "d", last_run: { run_id: "y", duration_ms: 7000, cost_usd: null, summary: null } },
  ],
};
const LATEST = {
  run: { id: "m0", agents: [{ agent_id: "a1" }, { agent_id: "a3" }, { agent_id: "a4" }] },
};

type Over = { agents?: unknown; post?: () => Response | Promise<Response>; agentsStatus?: number };
const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "x", json: async () => body }) as Response;

function stub(over: Over = {}) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    if (init?.method === "POST") return over.post ? over.post() : json({ multi_agent_run_id: "m9", runs: [] });
    if (path === "/agents") return json(over.agents ?? AGENTS, over.agentsStatus ?? 200);
    if (path === "/repos/r1/pulls") return json(PULLS);
    if (path.endsWith("/agent-estimates")) return json(ESTIMATES);
    if (path.endsWith("/multi-agent-runs/latest")) return json(LATEST);
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function renderRun(initialPrId: string | null = null) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ multiAgent }}>
        <ConfigureRun initialPrId={initialPrId} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const runButton = () => screen.getByRole("button", { name: /Run multi-agent review|Starting/ });

describe("ConfigureRun", () => {
  it("walks from the empty step 2 to a preselected, estimated, startable selection (AC-58..62, 84)", async () => {
    const fetchMock = stub();
    renderRun();
    expect(screen.getByRole("heading", { level: 1, name: "Run a Multi-Agent Review" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Pull request" })).toBeInTheDocument();
    expect(await screen.findByText("Pick a pull request first")).toBeInTheDocument();
    expect(screen.getByText("Choose which PR to review above, then select the agents to run on it.")).toBeInTheDocument();
    expect(runButton()).toBeDisabled();
    expect(runButton()).toHaveTextContent("Run multi-agent review (0)");
    expect(screen.getByText("Select a pull request first.")).toBeInTheDocument();

    const select = await screen.findByRole("combobox", { name: "Pull request" });
    expect(within(select).queryByText(/Not imported/)).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: "p1" } });

    // Rows: the retired (disabled) agent is dropped; summary falls back to the description; unknown metrics are "—".
    const security = await screen.findByRole("checkbox", { name: "Security" });
    expect(screen.queryByRole("checkbox", { name: "Retired" })).not.toBeInTheDocument();
    expect(screen.getByText("Two critical exposures")).toBeInTheDocument();
    expect(screen.getByText("Performance description")).toBeInTheDocument();
    expect(screen.getByText("8.2s · $0.060")).toBeInTheDocument();
    expect(screen.getByText("7.0s · —")).toBeInTheDocument();

    // Preselected from the latest run (a1, a3); estimate = max time, summed cost, partial lower bound.
    expect(security).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: "Junior Mentor" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: "Performance" })).toHaveAttribute("aria-checked", "false");
    expect(runButton()).toHaveTextContent("Run multi-agent review (2)");
    expect(runButton()).toBeEnabled();
    expect(screen.getByText("≈ 8.2s · ≥$0.060 · parallel fan-out")).toBeInTheDocument();

    // 1 selected: disabled with a hint.
    fireEvent.click(screen.getByRole("checkbox", { name: "Junior Mentor" }));
    expect(runButton()).toBeDisabled();
    expect(screen.getByText("Select at least 2 agents.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(runButton()).toHaveTextContent("Run multi-agent review (3)");

    fireEvent.click(runButton());
    await waitFor(() => expect(push).toHaveBeenCalledWith("/multi-agent/m9"));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(post?.[0]).toMatch(/\/pulls\/p1\/multi-agent-runs$/);
    expect(JSON.parse(post?.[1]?.body as string)).toEqual({ agent_ids: ["a1", "a2", "a3"] });
  });

  it("preselects the PR from ?pr= and renders PR titles as text", async () => {
    stub();
    renderRun("p2");
    const select = await screen.findByRole("combobox", { name: "Pull request" });
    await waitFor(() => expect(select).toHaveValue("p2"));
    expect(screen.getByRole("option", { name: "#483 · <b>Bold</b> title" })).toBeInTheDocument();
    // No latest run for p2 is irrelevant here: the rows render for the preselected PR.
    expect(await screen.findByRole("checkbox", { name: "Security" })).toBeInTheDocument();
  });

  it("explains a 409 with a link to the active run, keeping the selection (AC-34)", async () => {
    stub({
      post: () =>
        json({ error: { code: "multi_agent_run_active", message: "busy", details: { active_multi_agent_run_id: "m7" } } }, 409),
    });
    renderRun("p1");
    await screen.findByRole("checkbox", { name: "Security" });
    fireEvent.click(runButton());
    const link = await screen.findByRole("link", { name: "Open the active run" });
    expect(link).toHaveAttribute("href", "/multi-agent/m7");
    expect(screen.getByText(/already in progress/)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("shows the message of a 422 and of a network error and keeps the selection (AC-35)", async () => {
    stub({ post: () => json({ error: { code: "validation_error", message: "Pick 2 to 5 agents" } }, 422) });
    renderRun("p1");
    await screen.findByRole("checkbox", { name: "Security" });
    fireEvent.click(runButton());
    expect(await screen.findByText("Could not start the multi-agent run: Pick 2 to 5 agents")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Security" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: "Junior Mentor" })).toHaveAttribute("aria-checked", "true");
    expect(push).not.toHaveBeenCalled();
    cleanup();

    stub({ post: () => Promise.reject(new TypeError("down")) });
    renderRun("p1");
    await screen.findByRole("checkbox", { name: "Security" });
    fireEvent.click(runButton());
    expect(await screen.findByText(/Cannot reach the DevDigest engine/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Security" })).toHaveAttribute("aria-checked", "true");
  });

  it("blocks more than 5 agents with a hint", async () => {
    const six = ["a1", "a2", "a3", "a4", "a5", "a6"].map((id) => agent(id, `Agent ${id}`));
    stub({ agents: six });
    renderRun("p1");
    await screen.findByRole("checkbox", { name: "Agent a1" });
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(runButton()).toHaveTextContent("(6)");
    expect(runButton()).toBeDisabled();
    expect(screen.getByText("At most 5 agents can run together.")).toBeInTheDocument();
  });

  it("shows an empty state with a link to /agents when no agent is enabled (AC-37)", async () => {
    stub({ agents: [agent("a4", "Retired", false)] });
    renderRun("p1");
    expect(await screen.findByText("No enabled agents")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Agents" })).toHaveAttribute("href", "/agents");
  });

  it("shows a loading status and an error with its own retry button", async () => {
    stub({ agentsStatus: 500, agents: { error: { message: "boom" } } });
    renderRun("p1");
    expect(screen.getByRole("status", { name: "Loading agents" })).toBeInTheDocument();
    expect(await screen.findByText(/Could not load the agents/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
