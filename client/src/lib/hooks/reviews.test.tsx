/* reviews mutations — each must also invalidate the smart-diff cache. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { type ReactNode } from "react";
import { useDeleteReview, useDeleteRun, useFindingAction } from "./reviews";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) as Response),
  );
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const spy = vi.spyOn(qc, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  const keys = () => spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown[] }).queryKey));
  return { wrapper, keys };
}

describe("smart-diff invalidation", () => {
  it("useFindingAction", async () => {
    const { wrapper, keys } = setup();
    const { result } = renderHook(() => useFindingAction(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ findingId: "f1", action: "dismiss", prId: "pr-1" });
    });
    await waitFor(() => expect(keys()).toContain(JSON.stringify(["smart-diff", "pr-1"])));
    expect(keys()).toContain(JSON.stringify(["reviews", "pr-1"]));
  });

  it("useDeleteRun", async () => {
    const { wrapper, keys } = setup();
    const { result } = renderHook(() => useDeleteRun("pr-1"), { wrapper });
    await act(async () => {
      await result.current.mutateAsync("run-1");
    });
    await waitFor(() => expect(keys()).toContain(JSON.stringify(["smart-diff", "pr-1"])));
  });

  it("useDeleteReview", async () => {
    const { wrapper, keys } = setup();
    const { result } = renderHook(() => useDeleteReview("pr-1"), { wrapper });
    await act(async () => {
      await result.current.mutateAsync("rev-1");
    });
    await waitFor(() => expect(keys()).toContain(JSON.stringify(["smart-diff", "pr-1"])));
  });
});
