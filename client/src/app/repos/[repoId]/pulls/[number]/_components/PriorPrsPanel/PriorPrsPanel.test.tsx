import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { PrHistory } from "@devdigest/shared";
import blast from "../../../../../../../../messages/en/blast.json";
import brief from "../../../../../../../../messages/en/brief.json";
import { PriorPrsPanel } from "./PriorPrsPanel";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

const item = (n: number, over = {}) => ({
  pr_number: n,
  title: `Fix thing ${n}`,
  merged_at: "2026-11-02T10:00:00Z",
  author: "alice",
  files_overlap: ["src/users.ts", "src/pay.ts"],
  notes: "",
  ...over,
});

function setup(res: PrHistory | Response) {
  const fetchMock = vi.fn(async () => ("ok" in res ? (res as Response) : json(res)));
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ blast, brief }}>
        <PriorPrsPanel prId="pr-1" headSha="sha" repoFullName="acme/payments-api" ready />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const header = () => screen.findByRole("button", { name: /Prior PRs touching these files/ });

describe("PriorPrsPanel", () => {
  it("shows the count in the header and is collapsed by default; click expands", async () => {
    setup({ history: [item(41), item(42)] });
    const btn = await header();
    await waitFor(() => expect(btn.textContent).toContain("2"));
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/Fix thing 41/)).toBeNull();
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/Fix thing 41/)).toBeTruthy();
  });

  it("renders a PR link and overlap file tags", async () => {
    setup({ history: [item(41)] });
    fireEvent.click(await header());
    const link = screen.getByRole("link", { name: /#41 Fix thing 41/ });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/payments-api/pull/41");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("src/users.ts")).toBeTruthy();
    expect(screen.getByText("src/pay.ts")).toBeTruthy();
    expect(screen.getByText(/alice/)).toBeTruthy();
    expect(screen.getByText(/merged Nov 2, 2026/)).toBeTruthy();
  });

  it("shows the empty text when there is no history", async () => {
    setup({ history: [] });
    fireEvent.click(await header());
    expect(await screen.findByText("No prior PRs overlap these files.")).toBeTruthy();
  });

  it("explains a degraded no_token response", async () => {
    setup({ history: [], degraded: true, reason: "no_token" });
    fireEvent.click(await header());
    expect(await screen.findByText(/Connect a GitHub token/)).toBeTruthy();
  });

  it("explains a degraded github_error response", async () => {
    setup({ history: [], degraded: true, reason: "github_error" });
    fireEvent.click(await header());
    expect(await screen.findByText(/GitHub is unavailable/)).toBeTruthy();
  });

  it("shows a compact message when the request fails, without throwing", async () => {
    setup(json({ error: "boom" }, 500));
    fireEvent.click(await header());
    expect(await screen.findByText("Couldn't load prior PRs.")).toBeTruthy();
  });
});
