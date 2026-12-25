import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CiRunsResponse } from "@devdigest/shared";
import ci from "../../../../../messages/en/ci.json";
import { ciInstallation, ciNotice, ciRun, ciRunsResponse } from "@/components/ci-runs-table/fixtures";
import { CiRunsView } from "./CiRunsView";

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "x", json: async () => body }) as Response;

function renderView(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(handler);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ ci }} timeZone="UTC" now={new Date("2026-12-19T12:00:00Z")}>
        <CiRunsView />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}
const serve = (data: CiRunsResponse) => renderView(async () => json(data));
const calls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => `${(c[1] as RequestInit | undefined)?.method ?? "GET"} ${String(c[0]).replace("http://localhost:3001", "")}`);

describe("CiRunsView", () => {
  it("shows a loading status, then runs and notices from all agents (AC-91, 111)", async () => {
    serve(
      ciRunsResponse({
        runs: [ciRun()],
        notices: [ciNotice()],
        installations: [ciInstallation()],
      }),
    );
    expect(screen.getByRole("status", { name: "Loading CI runs" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "CI Runs" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "CI runs" });
    expect(within(table).getByText("succeeded")).toBeInTheDocument();
    expect(within(table).getByText("GitHub run conclusion: failure")).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Agent" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading CI runs" })).not.toBeInTheDocument();
  });

  it("explains how to export when nothing is installed (AC-84) and says no runs yet when something is (AC-95)", async () => {
    serve(ciRunsResponse());
    expect(await screen.findByText("No agent is exported to CI yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to agents" })).toHaveAttribute("href", "/agents");
    expect(screen.queryByText("No CI runs yet")).not.toBeInTheDocument();
    cleanup();

    serve(ciRunsResponse({ installations: [ciInstallation()] }));
    expect(await screen.findByText("No CI runs yet")).toBeInTheDocument();
    expect(screen.queryByText("No agent is exported to CI yet")).not.toBeInTheDocument();
  });

  it("shows a banner per repository with an unhealthy GitHub check (AC-77, AC-78)", async () => {
    serve(
      ciRunsResponse({
        runs: [ciRun()],
        installations: [
          ciInstallation({
            id: "i1",
            repo_id: "r1",
            repo_full_name: "acme/payments-api",
            check: { state: "rate_limited", last_success_at: "2026-12-19T11:00:00Z", next_check_at: "2026-12-19T12:30:00Z" },
          }),
          ciInstallation({ id: "i2", repo_id: "r2", repo_full_name: "acme/billing", check: { state: "github_unavailable", last_success_at: null, next_check_at: null } }),
          ciInstallation({ id: "i3", repo_id: "r3", repo_full_name: "acme/ledger", check: { state: "no_token", last_success_at: null, next_check_at: null } }),
          ciInstallation({ id: "i4", repo_id: "r4", repo_full_name: "acme/vault", check: { state: "no_access", last_success_at: null, next_check_at: null } }),
          ciInstallation({ id: "i5", repo_id: "r5", repo_full_name: "acme/fine" }),
        ],
      }),
    );
    expect(await screen.findByText(/GitHub rate limit reached for acme\/payments-api, next check at .*12:30/)).toBeInTheDocument();
    expect(screen.getByText(/Last successful check: .*11:00/)).toBeInTheDocument();
    expect(screen.getByText(/GitHub is unavailable for acme\/billing/)).toBeInTheDocument();
    expect(screen.getByText(/No GitHub token is configured, so runs for acme\/ledger/)).toBeInTheDocument();
    expect(screen.getByText(/no access to acme\/vault/)).toBeInTheDocument();
    expect(screen.queryByText(/acme\/fine/)).not.toBeInTheDocument();
  });

  it("shows the error with its own Retry button that refetches (AC-92, E4)", async () => {
    let fail = true;
    const fetchMock = renderView(async () =>
      fail
        ? json({ error: { code: "ci_runner_bundle_missing", message: "x" } }, 503)
        : json(ciRunsResponse({ installations: [ciInstallation()] })),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Run `cd agent-runner && pnpm build` and retry.");
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No CI runs yet")).toBeInTheDocument();
    expect(calls(fetchMock).filter((c) => c === "GET /ci/runs")).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Refresh forces a sync and reloads the runs (AC-70)", async () => {
    const fetchMock = renderView(async (url) =>
      url.endsWith("/ci/sync")
        ? json({ checked: 1, ingested: 1, rejected: 0, host: { state: "ok", last_success_at: null, next_check_at: null } })
        : json(ciRunsResponse({ installations: [ciInstallation()] })),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(calls(fetchMock)).toContain("POST /ci/sync"));
    const sync = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/ci/sync"));
    expect(JSON.parse(String(sync?.[1]?.body))).toEqual({ force: true });
    await waitFor(() => expect(calls(fetchMock).filter((c) => c === "GET /ci/runs")).toHaveLength(2));
  });
});
