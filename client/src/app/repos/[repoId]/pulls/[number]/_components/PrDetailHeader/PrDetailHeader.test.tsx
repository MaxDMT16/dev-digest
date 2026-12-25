import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor, act } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import prReview from "../../../../../../../../messages/en/prReview.json";
import type { PrDetail } from "@/lib/types";
import { PrDetailHeader } from "./PrDetailHeader";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const pr = {
  number: 482,
  title: "Add rate limiting",
  author: "marisa",
  branch: "feat/x",
  base: "main",
  additions: 1,
  deletions: 2,
  status: "open",
  files_count: 3,
} as unknown as PrDetail;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function renderHeader(latest: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/multi-agent-runs/latest")) return json({ run: latest });
      if (url.endsWith("/agents")) return json([]);
      return json({ agents: [] });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ prReview }}>
        <PrDetailHeader
          pr={pr}
          prId="pr1"
          tab="overview"
          findingsCount={0}
          onSetTab={vi.fn()}
          onRunStart={vi.fn()}
          onRunsStarted={vi.fn()}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PrDetailHeader", () => {
  it("shows the latest multi-agent run link only when one exists", async () => {
    const { unmount } = renderHeader(null);
    expect(screen.getByRole("button", { name: /Run Review/ })).toBeTruthy();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole("link", { name: "Latest multi-agent run" })).toBeNull();
    unmount();

    renderHeader({ id: "m7" });
    const link = await screen.findByRole("link", { name: "Latest multi-agent run" });
    expect(link.getAttribute("href")).toBe("/multi-agent/m7");
  });
});
