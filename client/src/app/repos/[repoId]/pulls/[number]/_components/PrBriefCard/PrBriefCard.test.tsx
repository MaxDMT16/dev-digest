import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { PrBriefRecord, PrBriefResponse, ReviewRecord } from "@devdigest/shared";
import brief from "../../../../../../../../messages/en/brief.json";
import { PrBriefCard } from "./PrBriefCard";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, statusText: "", json: async () => body }) as Response;

const RECORD: PrBriefRecord = {
  summary: "Adds a limiter. <b>not bold</b>",
  risks: [
    { kind: "security", title: "Secret-like value", explanation: "Key looks real.", severity: "high", file_refs: ["src/config.ts:12"] },
    { kind: "perf", title: "Redis hop", explanation: "Extra latency.", severity: "medium", file_refs: ["src/a.ts:20-30"] },
    { kind: "misc", title: "Minor", explanation: "Eh.", severity: "low", file_refs: [] },
  ],
  review_focus: [
    { file: "src/config.ts", line: 12, reason: "new secret" },
    { file: "src/server.ts", line: 14, reason: "caller of config" },
  ],
  inputs: [{ input: "documents", status: "missing", reason: "none_attached" }],
  head_sha: "1234567890abcdef",
  model: "m",
  tokens_in: 8200,
  tokens_out: 1300,
  cost_usd: null,
  generated_at: "2026-12-06T00:00:00Z",
};

const review = {
  kind: "review",
  verdict: "request_changes",
  score: 62,
  created_at: "2026-12-01T00:00:00Z",
  findings: [
    { severity: "CRITICAL", dismissed_at: null },
    { severity: "WARNING", dismissed_at: null },
    { severity: "CRITICAL", dismissed_at: "x" },
  ],
} as unknown as ReviewRecord;

const FILES = [{ path: "src/config.ts", additions: 1, deletions: 0 }, { path: "src/a.ts", additions: 1, deletions: 0 }];

type Reply = () => Response | Promise<Response>;

function setup(opts: { get?: PrBriefResponse; post?: Reply; reviews?: ReviewRecord[] } = {}) {
  // Like the server: a successful POST is what later GETs return.
  let stored: PrBriefResponse = opts.get ?? { brief: null, stale: false };
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const res = await (opts.post ?? (() => json({ brief: RECORD, stale: false })))();
      if (res.ok) stored = (await res.json()) as PrBriefResponse;
      return res;
    }
    return json(stored);
  });
  vi.stubGlobal("fetch", fetchMock);
  const onNavigateToFile = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ brief }}>
        <PrBriefCard prId="pr-1" headSha="h1" ready files={FILES} reviews={opts.reviews} onNavigateToFile={onNavigateToFile}>
          <div>child-content</div>
        </PrBriefCard>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  const posts = () => fetchMock.mock.calls.filter((c) => c[1]?.method === "POST").length;
  return { onNavigateToFile, posts };
}

describe("PrBriefCard", () => {
  it("offers Generate, shows a skeleton with disabled controls while pending, then the brief without reload", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { posts } = setup({ post: async () => { await gate; return json({ brief: RECORD, stale: false }); }, reviews: [review] });

    const card = screen.getByRole("region", { name: brief.card.title });
    expect(within(card).getByText("child-content")).toBeTruthy();
    const generate = await within(card).findByRole("button", { name: brief.card.generate });
    fireEvent.click(generate);

    expect(await within(card).findByTestId("brief-loading")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: brief.card.generate })).toBeNull();
    release();

    // summary is plain text, HTML shown literally (AC-3)
    expect(await within(card).findByText("Adds a limiter. <b>not bold</b>")).toBeTruthy();
    expect(card.querySelector("b")).toBeNull();
    expect(posts()).toBe(1);
    // cost line: tokens in -> out, unknown cost (AC-43)
    expect(within(card).getByText("8.2K → 1.3K tokens · cost unknown")).toBeTruthy();
    // verdict line (AC-41): dismissed finding excluded
    expect(within(card).getByText(/Latest review: Request changes · 2 findings, 1 blocker/)).toBeTruthy();
    // missing inputs (AC-6)
    expect(within(card).getByText(/Project documents: missing \(no documents attached\)/)).toBeTruthy();
    expect(within(card).getByRole("button", { name: brief.card.refresh })).toBeTruthy();
  });

  it("renders a stored brief with zero POSTs, severity labels, order, expand, navigation and not-in-diff", async () => {
    const { onNavigateToFile, posts } = setup({ get: { brief: RECORD, stale: true } });
    const card = screen.getByRole("region", { name: brief.card.title });
    await within(card).findByText(/Adds a limiter/);
    expect(posts()).toBe(0);

    // stale notice with 7-char sha (AC-40)
    expect(within(card).getByText(/earlier commit \(1234567\)/)).toBeTruthy();

    // no reviews -> no verdict line (AC-42)
    expect(within(card).queryByText(/Latest review/)).toBeNull();

    // severity not colour-only (AC-10)
    expect(within(card).getByRole("img", { name: brief.risks.severity.high })).toBeTruthy();
    expect(within(card).getByRole("img", { name: brief.risks.severity.medium })).toBeTruthy();
    expect(within(card).getByRole("img", { name: brief.risks.severity.low })).toBeTruthy();

    // focus block: count, order (AC-14), first in the row before risks
    const focusHeading = within(card).getByRole("heading", { name: new RegExp(brief.focus.title) });
    const riskHeading = within(card).getByRole("heading", { name: brief.risks.title });
    expect(focusHeading.compareDocumentPosition(riskHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(focusHeading).getByText("2")).toBeTruthy();
    const focusButtons = within(card).getAllByRole("button", { name: /new secret|caller of config/ });
    expect(focusButtons.map((b) => b.getAttribute("title"))).toEqual(["src/config.ts:12", "src/server.ts:14"]);

    // keyboard-reachable buttons (AC-20) and navigation (AC-16)
    focusButtons[0]!.focus();
    expect(document.activeElement).toBe(focusButtons[0]);
    fireEvent.click(focusButtons[0]!);
    expect(onNavigateToFile).toHaveBeenLastCalledWith("src/config.ts", 12);

    // file not in the diff (AC-18): stays, no navigation, status beside the item
    onNavigateToFile.mockClear();
    fireEvent.click(focusButtons[1]!);
    expect(onNavigateToFile).not.toHaveBeenCalled();
    expect(within(card).getByRole("status").textContent).toBe("File not in this PR's diff");

    // risk range ref navigates with the first line (AC-13)
    fireEvent.click(within(card).getByRole("button", { name: "src/a.ts:20-30" }));
    expect(onNavigateToFile).toHaveBeenLastCalledWith("src/a.ts", 20);

    // expand toggles the explanation (AC-12)
    expect(within(card).queryByText("Key looks real.")).toBeNull();
    const expand = within(card).getAllByRole("button", { name: brief.risks.expand })[0]!;
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    expect(within(card).getByText("Key looks real.")).toBeTruthy();
    expect(within(card).getAllByRole("button", { name: brief.risks.collapse })[0]!.getAttribute("aria-expanded")).toBe("true");
  });

  it("shows empty states and omits the inputs list when nothing is missing", async () => {
    setup({ get: { brief: { ...RECORD, risks: [], review_focus: [], inputs: [], cost_usd: 0.014 }, stale: false } });
    const card = screen.getByRole("region", { name: brief.card.title });
    expect(await within(card).findByText(brief.noRisks)).toBeTruthy();
    expect(within(card).getByText(brief.focus.empty)).toBeTruthy();
    expect(within(card).queryByText(brief.inputs.title)).toBeNull();
    expect(within(card).getByText("8.2K → 1.3K tokens · $0.014")).toBeTruthy();
  });

  it("keeps the old brief when a refresh fails, offers retry, and replaces it on success", async () => {
    let fail = true;
    const { posts } = setup({
      get: { brief: RECORD, stale: false },
      post: () => (fail ? json({ error: { code: "internal", message: "boom" } }, 500) : json({ brief: { ...RECORD, summary: "Fresh summary" }, stale: false })),
    });
    const card = screen.getByRole("region", { name: brief.card.title });
    fireEvent.click(await within(card).findByRole("button", { name: brief.card.refresh }));
    expect((await within(card).findByRole("alert")).textContent).toContain(brief.card.error);
    expect(within(card).getByText(/Adds a limiter/)).toBeTruthy();

    fail = false;
    fireEvent.click(within(card).getByRole("button", { name: brief.card.retry }));
    expect(await within(card).findByText("Fresh summary")).toBeTruthy();
    await waitFor(() => expect(within(card).queryByRole("alert")).toBeNull());
    expect(posts()).toBe(2);
  });

  it("names the Risk Brief model when the API key is missing (config_error)", async () => {
    setup({ post: () => json({ error: { code: "config_error", message: "no key" } }, 400) });
    const card = screen.getByRole("region", { name: brief.card.title });
    fireEvent.click(await within(card).findByRole("button", { name: brief.card.generate }));
    const alert = await within(card).findByRole("alert");
    expect(alert.textContent).toContain("Risk Brief");
    expect(within(card).getByRole("button", { name: brief.card.retry })).toBeTruthy();
  });

  it("while a refresh is pending the skeleton replaces the brief body and the refresh button is disabled (AC-5)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    setup({
      get: { brief: RECORD, stale: false },
      post: async () => {
        await gate;
        return json({ brief: { ...RECORD, summary: "Fresh summary" }, stale: false });
      },
    });
    const card = screen.getByRole("region", { name: brief.card.title });
    await within(card).findByText(/Adds a limiter/);
    const refresh = within(card).getByRole("button", { name: brief.card.refresh });
    expect((refresh as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(refresh);

    // The header stays rendered (brief is still known), so the button is present and disabled.
    expect(await within(card).findByTestId("brief-loading")).toBeTruthy();
    expect((within(card).getByRole("button", { name: brief.card.refresh }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(card).queryByText(/Adds a limiter/)).toBeNull();
    expect(within(card).queryByText(brief.focus.title, { exact: false })).toBeNull();
    expect(within(card).queryByRole("heading", { name: brief.risks.title })).toBeNull();
    expect(within(card).queryByText("Secret-like value")).toBeNull();

    release();
    expect(await within(card).findByText("Fresh summary")).toBeTruthy();
    expect(within(card).queryByTestId("brief-loading")).toBeNull();
    expect((within(card).getByRole("button", { name: brief.card.refresh }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("a risk file ref outside the PR diff does not navigate and shows the not-in-diff status beside that risk (AC-18)", async () => {
    const rec: PrBriefRecord = {
      ...RECORD,
      risks: [
        { kind: "security", title: "Ghost risk", explanation: "x", severity: "high", file_refs: ["src/missing.ts:3"] },
        { kind: "perf", title: "Other risk", explanation: "y", severity: "low", file_refs: ["src/a.ts:20"] },
      ],
    };
    const { onNavigateToFile } = setup({ get: { brief: rec, stale: false } });
    const card = screen.getByRole("region", { name: brief.card.title });
    await within(card).findByText("Ghost risk");
    fireEvent.click(within(card).getByRole("button", { name: "src/missing.ts:3" }));
    expect(onNavigateToFile).not.toHaveBeenCalled();
    const status = within(card).getByRole("status");
    expect(status.textContent).toBe("File not in this PR's diff");
    // status sits in the same risk item as the ghost ref, not the other one
    const item = within(card).getByText("Ghost risk").closest("li")!;
    expect(within(item).getByRole("status")).toBe(status);

    // a ref that IS in the diff navigates and clears the notice
    fireEvent.click(within(card).getByRole("button", { name: "src/a.ts:20" }));
    expect(onNavigateToFile).toHaveBeenLastCalledWith("src/a.ts", 20);
  });

  it("focus items, risk refs and the expand control are native type=button elements, focusable, and expand toggles aria-expanded (AC-20; Enter/Space activation is browser behaviour, not simulated)", async () => {
    setup({ get: { brief: RECORD, stale: false } });
    const card = screen.getByRole("region", { name: brief.card.title });
    await within(card).findByText(/Adds a limiter/);

    const controls = [
      ...within(card).getAllByRole("button", { name: /new secret|caller of config/ }),
      within(card).getByRole("button", { name: "src/config.ts:12" }),
      within(card).getByRole("button", { name: "src/a.ts:20-30" }),
      ...within(card).getAllByRole("button", { name: brief.risks.expand }),
    ];
    for (const el of controls) {
      expect(el.tagName).toBe("BUTTON");
      expect(el.getAttribute("type")).toBe("button");
      expect((el as HTMLButtonElement).disabled).toBe(false);
      expect(el.getAttribute("tabindex")).not.toBe("-1");
      el.focus();
      expect(document.activeElement).toBe(el);
    }

    const expand = within(card).getAllByRole("button", { name: brief.risks.expand })[0]!;
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expand);
    const collapse = within(card).getAllByRole("button", { name: brief.risks.collapse })[0]!;
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapse);
    expect(within(card).getAllByRole("button", { name: brief.risks.expand })[0]!.getAttribute("aria-expanded")).toBe("false");
  });
});
