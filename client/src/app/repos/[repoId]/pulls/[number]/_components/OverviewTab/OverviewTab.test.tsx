import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import blast from "../../../../../../../../messages/en/blast.json";
import brief from "../../../../../../../../messages/en/brief.json";
import { OverviewTab } from "./OverviewTab";
import { s } from "./styles";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

function setup() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).includes("/blast-radius")) {
        return json({
          changed_symbols: [{ name: "listUsers", file: "src/users.ts", kind: "function" }],
          downstream: [
            {
              symbol: "listUsers",
              kind: "function",
              callers: [{ name: "a", file: "src/server.ts", line: 14 }],
              endpoints_affected: [],
              crons_affected: [],
            },
          ],
          summary: "",
          ref_sha: "abc",
        });
      }
      if (String(url).includes("/brief")) return json({ brief: null, stale: false });
      return json({ message: "none" }, 404);
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ blast, brief }}>
        <OverviewTab
          prId="pr-1"
          repoId="repo-1"
          repoFullName="acme/payments-api"
          prBody="PR body text"
          prHeadSha="headsha"
          detailReady
          files={[]}
          reviews={[]}
          onNavigateToFile={() => {}}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("OverviewTab", () => {
  it("renders Intent and Blast radius sections inside one shared flex-wrap container", async () => {
    setup();
    const blastHeading = await screen.findByText("Blast radius");
    const intentHeading = screen.getByText(brief.block.intent);
    const container = blastHeading.closest("section")!.parentElement as HTMLElement;
    expect(container.contains(intentHeading)).toBe(true);
    expect(container.style.display).toBe("flex");
    expect(container.style.flexWrap).toBe(s.columns.flexWrap);
    expect(await screen.findByText("listUsers()")).toBeTruthy();
  });

  it("renders Intent and Blast radius inside the PR Brief section", async () => {
    setup();
    const card = await screen.findByRole("region", { name: brief.card.title });
    expect(await within(card).findByText("Blast radius")).toBeTruthy();
    expect(within(card).getByText(brief.block.intent)).toBeTruthy();
    expect(await within(card).findByRole("button", { name: brief.card.generate })).toBeTruthy();
  });

  it("renders the description below the columns when the PR has a body", async () => {
    setup();
    expect(await screen.findByText("PR body text")).toBeTruthy();
  });
});
