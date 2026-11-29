import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { PrIntentRecord } from "@devdigest/shared";
import brief from "../../../../../../../../messages/en/brief.json";
import { useAutoDeriveIntent } from "@/lib/hooks/intent";
import { IntentPanel } from "./IntentPanel";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function record(over: Partial<PrIntentRecord> = {}): PrIntentRecord {
  return {
    pr_id: "pr-1",
    intent: "Let users reset their password by email.",
    in_scope: ["Reset endpoint", "Email template"],
    out_of_scope: ["SSO"],
    risk_areas: ["Auth", "Email delivery"],
    confidence: "high",
    sources: [
      { kind: "title", ref: "title", status: "used" },
      { kind: "body", ref: "body", status: "used" },
      { kind: "external", ref: "notion.so", status: "unfetched" },
    ],
    model: "m",
    tokens_in: 1,
    tokens_out: 1,
    cost_usd: null,
    head_sha: "abcdef1234567",
    derived_at: "2026-11-29T00:00:00.000Z",
    ...over,
  };
}

function json(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as Response;
}

function AutoDerive({ prId }: { prId: string }) {
  useAutoDeriveIntent(prId, true);
  return null;
}

function setup(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
  sha = "abcdef1234567",
  auto = false,
) {
  const fetchMock = vi.fn(fetchImpl);
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ brief }}>
        {auto && <AutoDerive prId="pr-1" />}
        <IntentPanel prId="pr-1" prHeadSha={sha} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const isPost = (init?: RequestInit) => init?.method === "POST";

describe("IntentPanel", () => {
  it("shows a skeleton while loading", () => {
    setup(() => new Promise(() => {}));
    expect(screen.getByTestId("intent-loading")).toBeInTheDocument();
  });

  it("renders the populated intent", async () => {
    setup(async () => json({ intent: record() }));
    expect(await screen.findByText("Let users reset their password by email.")).toBeInTheDocument();
    expect(screen.getByText("High confidence")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "In scope" })).toHaveTextContent("Reset endpoint");
    expect(screen.getByRole("list", { name: "Out of scope" })).toHaveTextContent("SSO");
    expect(screen.getByText("Auth")).toBeInTheDocument();
    expect(screen.getByText("Email delivery")).toBeInTheDocument();
    expect(screen.getByText("Sources: title, body")).toBeInTheDocument();
    expect(screen.getByText("Not fetched: notion.so")).toBeInTheDocument();
    expect(screen.queryByText(/Low confidence:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/earlier commit/)).not.toBeInTheDocument();
  });

  it("shows the low-confidence hint", async () => {
    setup(async () => json({ intent: record({ confidence: "low" }) }));
    expect(await screen.findByText(/Low confidence: the description/)).toBeInTheDocument();
  });

  it("shows the stale hint when head_sha differs", async () => {
    setup(async () => json({ intent: record() }), "ffffff0000000");
    expect(await screen.findByText(/earlier commit \(abcdef1\)/)).toBeInTheDocument();
  });

  it("shows the empty state and derives on click", async () => {
    const fetchMock = setup(async (_u, init) =>
      isPost(init) ? json(record()) : json({ intent: null }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Derive intent" }));
    expect(await screen.findByText("Let users reset their password by email.")).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => isPost(init))!;
    expect(String(post[0])).toContain("/pulls/pr-1/intent");
    expect(JSON.parse(String(post[1]?.body))).toEqual({ force: false });
  });

  it("shows the deriving state while the POST is pending", async () => {
    setup((_u, init) => (isPost(init) ? new Promise(() => {}) : Promise.resolve(json({ intent: null }))));
    fireEvent.click(await screen.findByRole("button", { name: "Derive intent" }));
    expect(await screen.findByText("Deriving intent…")).toBeInTheDocument();
  });

  it("shows the error message and retries with force false", async () => {
    let posts = 0;
    const fetchMock = setup(async (_u, init) => {
      if (!isPost(init)) return json({ intent: null });
      posts += 1;
      return posts === 1 ? json({ error: { message: "Model unavailable" } }, 502) : json(record());
    });
    fireEvent.click(await screen.findByRole("button", { name: "Derive intent" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Let users reset their password by email.")).toBeInTheDocument();
    const bodies = fetchMock.mock.calls.filter(([, i]) => isPost(i)).map(([, i]) => JSON.parse(String(i?.body)));
    expect(bodies).toEqual([{ force: false }, { force: false }]);
  });

  it("Regenerate posts force true and is disabled while pending", async () => {
    const fetchMock = setup((_u, init) =>
      isPost(init) ? new Promise(() => {}) : Promise.resolve(json({ intent: record() })),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate" }));
    const pending = await screen.findByRole("button", { name: "Regenerating…" });
    expect(pending).toBeDisabled();
    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, i]) => isPost(i))!;
      expect(JSON.parse(String(post[1]?.body))).toEqual({ force: true });
    });
  });

  it("shows the error with Retry after an automatic derive failure (no manual click)", async () => {
    const fetchMock = setup(
      async (_u, init) => (isPost(init) ? json({ error: { message: "No OpenRouter key" } }, 502) : json({ intent: null })),
      "abcdef1234567",
      true,
    );
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("No OpenRouter key")).toBeInTheDocument();
    expect(screen.queryByText("No intent derived for this pull request yet.")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([, i]) => isPost(i))).toHaveLength(1);
  });

  it("keeps the content and shows an inline error when a forced Regenerate fails; success clears it", async () => {
    let posts = 0;
    setup(async (_u, init) => {
      if (!isPost(init)) return json({ intent: record() });
      posts += 1;
      return posts === 1
        ? json({ error: { message: "Model unavailable" } }, 502)
        : json(record({ intent: "Fresh intent." }));
    });
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Model unavailable");
    expect(screen.getByText("Let users reset their password by email.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(await screen.findByText("Fresh intent.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });
});
