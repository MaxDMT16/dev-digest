/* smart-diff hooks — gated fetch and refresh-on-settle. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { type ReactNode } from "react";
import { useSmartDiff, useRefreshOnRunsSettled } from "./smart-diff";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

function setup() {
  const fetchMock = vi.fn(async () => json({ groups: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper, fetchMock };
}

describe("useSmartDiff", () => {
  it("does not fetch until ready, then fetches the smart-diff endpoint", async () => {
    const { wrapper, fetchMock } = setup();
    const { rerender } = renderHook(({ ready }) => useSmartDiff("pr-1", "sha1", ready), {
      wrapper,
      initialProps: { ready: false },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();

    rerender({ ready: true });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toMatch(/\/pulls\/pr-1\/smart-diff$/);
  });
});

describe("useRefreshOnRunsSettled", () => {
  it("invalidates reviews and smart-diff only on true -> false", () => {
    const { wrapper, qc } = setup();
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { rerender } = renderHook(({ running }) => useRefreshOnRunsSettled("pr-1", running), {
      wrapper,
      initialProps: { running: false },
    });
    expect(spy).not.toHaveBeenCalled();

    rerender({ running: true });
    expect(spy).not.toHaveBeenCalled();

    rerender({ running: false });
    const keys = spy.mock.calls.map(([f]) => (f as { queryKey: unknown[] }).queryKey);
    expect(keys).toEqual([
      ["reviews", "pr-1"],
      ["smart-diff", "pr-1"],
    ]);

    rerender({ running: false });
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
