import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FindingRecord, PrFile, ReviewRecord } from "@devdigest/shared";
import prReview from "../../../../../../../../messages/en/prReview.json";
import shell from "../../../../../../../../messages/en/shell.json";
import brief from "../../../../../../../../messages/en/brief.json";
import { DiffTab } from "./DiffTab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const f = (path: string) =>
  ({ path, additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+x" }) as unknown as PrFile;
const files = [f("src/a.ts"), f("src/b.ts"), f("README.md")];

const finding = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Leaky secret",
  file: "src/b.ts",
  start_line: 1,
  end_line: 1,
  rationale: "r",
  suggestion: null,
  confidence: 0.9,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
} as unknown as FindingRecord;
const review = {
  id: "r1",
  kind: "review",
  agent_id: "ag",
  created_at: "2026-01-01T00:00:00Z",
  findings: [finding],
} as unknown as ReviewRecord;

const smartBody = {
  groups: [
    { role: "core", files: [{ path: "src/b.ts" }, { path: "src/a.ts" }] },
    { role: "tests", files: [] },
    { role: "wiring", files: [] },
    { role: "docs", files: [{ path: "README.md" }] },
    { role: "boilerplate", files: [] },
  ],
};

function mockFetch(opts: { smartFails?: boolean } = {}) {
  const fn = vi.fn(async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    const res = (body: unknown, ok = true) =>
      ({ ok, status: ok ? 200 : 500, json: async () => body, text: async () => JSON.stringify(body) }) as Response;
    if (u.endsWith("/smart-diff")) return res(opts.smartFails ? { error: "x" } : smartBody, !opts.smartFails);
    if (u.endsWith("/comments"))
      return res([
        { id: 1, path: "src/a.ts", line: 1, original_line: 1, side: "RIGHT", body: "gh-thread-body", user: "bob",
          created_at: "2026-01-01T00:00:00Z", html_url: "", in_reply_to_id: null, is_outdated: false },
      ]);
    if (init?.method === "POST") return res({ finding });
    return res({});
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function ui(reviews: ReviewRecord[] = [review], focus?: { path: string; line: number | null; seq: number } | null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ prReview, shell, brief }}>
        <DiffTab
          prId="pr1"
          filesCount={3}
          files={files}
          headSha="sha"
          repoFullName="o/r"
          reviews={reviews}
          detailReady
          canComment
          focus={focus}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const pathOrder = () =>
  screen
    .getAllByText(/^(src\/a\.ts|src\/b\.ts|README\.md)$/)
    .map((e) => e.textContent);

describe("DiffTab", () => {
  it("groups by role, then Original order restores GitHub order", async () => {
    mockFetch();
    ui();
    await screen.findByText("Smart Diff · grouped by role");
    await waitFor(() => expect(pathOrder()).toEqual(["src/b.ts", "src/a.ts"]));
    fireEvent.click(screen.getByRole("switch", { name: "Original order" }));
    expect(pathOrder()).toEqual(["src/a.ts", "src/b.ts", "README.md"]);
    expect(screen.getByText("Files changed · 3 files")).toBeInTheDocument();
  });

  it("one toggle hides finding cards together with GitHub threads", async () => {
    mockFetch();
    ui();
    await screen.findByText("Leaky secret");
    await screen.findByText("gh-thread-body");
    fireEvent.click(screen.getByRole("button", { name: "Hide comments (2)" }));
    expect(screen.queryByText("Leaky secret")).toBeNull();
    expect(screen.queryByText("gh-thread-body")).toBeNull();
    expect(screen.getByRole("button", { name: "Show comments (2)" })).toBeInTheDocument();
  });

  it("a dismissed finding gives no dot and no group counter, but stays inline", async () => {
    mockFetch();
    const dismissed = {
      ...review,
      findings: [{ ...finding, dismissed_at: "2026-01-02T00:00:00Z" }],
    } as unknown as ReviewRecord;
    ui([dismissed]);
    await screen.findByText("Leaky secret");
    expect(screen.queryByRole("img", { name: "Has findings" })).toBeNull();
    expect(screen.queryByText("1 file with findings")).toBeNull();
    expect(screen.getAllByText("0 files with findings").length).toBeGreaterThan(0);
  });

  it("accepts a finding inline", async () => {
    const fetchMock = mockFetch();
    ui();
    await screen.findByText("Leaky secret");
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => String(u).endsWith("/findings/f1/accept") && (i as RequestInit)?.method === "POST",
        ),
      ).toBe(true),
    );
  });

  it("falls back to original order with a notice when smart diff fails", async () => {
    mockFetch({ smartFails: true });
    ui();
    expect(await screen.findByText("Couldn't group files by role. Showing original order.")).toBeInTheDocument();
    await waitFor(() => expect(pathOrder()).toEqual(["src/a.ts", "src/b.ts", "README.md"]));
  });

  it("forwards focus in grouped mode, Original order and the smart-diff-failed fallback", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    mockFetch();
    const first = ui([review], { path: "README.md", line: 1, seq: 1 });
    // README.md sits in the collapsed Docs group: focus expands it
    const readme = await screen.findByText("README.md");
    expect(readme.closest("[tabindex='-1']")).toHaveFocus();
    fireEvent.click(screen.getByRole("switch", { name: "Original order" }));
    expect(screen.getByText("README.md").closest("[tabindex='-1']")).toHaveFocus();
    first.unmount();

    mockFetch({ smartFails: true });
    ui([review], { path: "src/a.ts", line: 40, seq: 2 });
    expect(await screen.findByText("Line 40 of src/a.ts is not shown in this diff")).toBeInTheDocument();
  });
});
