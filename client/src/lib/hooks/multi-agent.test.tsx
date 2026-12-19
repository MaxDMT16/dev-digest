/* multi-agent.ts hooks — polling while running (AC-45), start invalidation, and the
   useFindingAction invalidation of the multi-agent results (AC-57). fetch is stubbed. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMultiAgentRun, useRecentMultiAgentRuns, useStartMultiAgentRun } from "./multi-agent";
import { useFindingAction } from "./reviews";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

const urls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map((c) => String(c[0]).replace(/^https?:\/\/[^/]+/, ""));

describe("multi-agent hooks", () => {
  it("polls the run every 3 s while running and stops once finished", async () => {
    vi.useFakeTimers();
    let status: "running" | "finished" = "running";
    const fetchMock = vi.fn(async (_url: string) => json({ id: "m1", status, agents: [], groups: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useMultiAgentRun("m1"), { wrapper });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data?.status).toBe("running");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    status = "finished";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current.data?.status).toBe("finished");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(urls(fetchMock)[0]).toBe("/multi-agent-runs/m1");
  });

  it("polls the recent list only while one of its runs is running", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string) => json({ items: [{ id: "m1", status: "finished" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const { wrapper } = makeWrapper();
    renderHook(() => useRecentMultiAgentRuns(), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("start posts the agent ids and invalidates the list, latest, active and PR runs keys", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      json({ multi_agent_run_id: "m9", runs: [] }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { qc, wrapper } = makeWrapper();
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useStartMultiAgentRun(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ prId: "pr1", agentIds: ["a", "b"] });
    });

    expect(urls(fetchMock)).toEqual(["/pulls/pr1/multi-agent-runs"]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ agent_ids: ["a", "b"] });
    const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
    expect(keys).toEqual(
      expect.arrayContaining([
        '["multi-agent-runs"]',
        '["multi-agent-run-latest","pr1"]',
        '["pr-active-runs","pr1"]',
        '["pr-runs","pr1"]',
      ]),
    );
  });

  it("useFindingAction also invalidates the multi-agent-run prefix", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ finding: { id: "f1" } })));
    const { qc, wrapper } = makeWrapper();
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useFindingAction(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ findingId: "f1", action: "accept", prId: "pr1" });
    });

    const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
    expect(keys).toContain('["multi-agent-run"]');
    expect(keys).toContain('["reviews","pr1"]');
  });
});
