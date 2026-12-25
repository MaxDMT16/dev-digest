import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { FindingRecord } from "@devdigest/shared";
import messages from "../../../messages/en/prReview.json";
import evalMessages from "../../../messages/en/eval.json";
import { FindingCard } from "./FindingCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  rationale: "A **live** Stripe key is committed in source.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.95,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("FindingCard (smoke, both themes)", () => {
  (["dark", "light"] as const).forEach((theme) => {
    it(`renders severity + file:line + rationale in ${theme}`, () => {
      renderWithIntl(
        <div data-theme={theme}>
          <FindingCard f={FINDING} defaultExpanded onAction={() => {}} />
        </div>,
      );
      expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
      expect(screen.getByText("src/config.ts:11")).toBeInTheDocument();
      // category label is shown alongside the severity badge
      expect(screen.getByText("security")).toBeInTheDocument();
    });
  });

  it("fires accept/dismiss actions", () => {
    const onAction = vi.fn();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={onAction} />);
    fireEvent.click(screen.getByText("Accept"));
    expect(onAction).toHaveBeenCalledWith("accept");
    fireEvent.click(screen.getByText("Dismiss"));
    expect(onAction).toHaveBeenCalledWith("dismiss");
  });
});

describe("FindingCard compact", () => {
  it("collapsed is one line without the file:line meta row", () => {
    renderWithIntl(<FindingCard f={FINDING} compact onAction={() => {}} />);
    expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
    expect(screen.getByText("security")).toBeInTheDocument();
    expect(screen.queryByText("src/config.ts:11")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /accept/i })).not.toBeInTheDocument();
  });

  it("expands to rationale, suggestion and working Accept/Dismiss", () => {
    const onAction = vi.fn();
    renderWithIntl(<FindingCard f={FINDING} compact onAction={onAction} />);
    fireEvent.click(screen.getByText("Hardcoded Stripe secret key"));
    expect(screen.getByText(/committed in source/)).toBeInTheDocument();
    expect(screen.getByText(/environment variable/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /accept/i }));
    expect(onAction).toHaveBeenCalledWith("accept");
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(onAction).toHaveBeenCalledWith("dismiss");
  });
});

describe("FindingCard: Turn into eval case", () => {
  it("is disabled with the hint until the finding is accepted or dismissed, and mounts nothing", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={() => {}} />);
    const btn = screen.getByRole("button", { name: "Turn into eval case" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAccessibleDescription("Accept or dismiss first");
    expect(screen.getByText("Accept or dismiss first")).toBeInTheDocument();
    fireEvent.click(btn);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens the editor only on click (accepted or dismissed), keeps keys inside it and returns focus on close", async () => {
    const fetchSpy = vi.fn(async (_url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({
        agent: { id: "a1", name: "Security Reviewer" },
        existing_case: null,
        draft: {
          name: "hardcoded-stripe-key",
          draft: false,
          source_finding_id: "f1",
          inputs: { diff: "+x", files: [], pr_title: "", pr_description: "" },
          expectations: [],
        },
        missing_patch: false,
      }),
    }));
    vi.stubGlobal("fetch", fetchSpy);
    const shortcut = vi.fn();
    document.addEventListener("keydown", shortcut);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const accepted: FindingRecord = { ...FINDING, accepted_at: "2026-12-12T10:00:00Z" };
    render(
      <QueryClientProvider client={qc}>
        <NextIntlClientProvider locale="en" messages={{ prReview: messages, eval: evalMessages }}>
          <FindingCard f={accepted} defaultExpanded onAction={() => {}} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const btn = screen.getByRole("button", { name: "Turn into eval case" });
    expect(btn).toBeEnabled();
    expect(screen.queryByText("Accept or dismiss first")).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(btn);
    const name = await screen.findByLabelText(/^Name/);
    await waitFor(() => expect(name).toHaveValue("hardcoded-stripe-key"));
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("/findings/f1/eval-case-draft");

    // AC-83: a key typed in the dialog does not reach page shortcuts.
    fireEvent.keyDown(name, { key: "a" });
    expect(shortcut).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Turn into eval case" })).toHaveFocus());
    document.removeEventListener("keydown", shortcut);

    // Dismissed findings are also eligible.
    cleanup();
    renderWithIntl(<FindingCard f={{ ...FINDING, dismissed_at: "2026-12-12T10:00:00Z" }} defaultExpanded />);
    expect(screen.getByRole("button", { name: "Turn into eval case" })).toBeEnabled();
  });
});

describe("FindingCard extraActions", () => {
  it("renders the slot after Turn into eval case in the expanded row only", () => {
    renderWithIntl(
      <FindingCard f={FINDING} defaultExpanded extraActions={<button type="button">Learn</button>} />,
    );
    const evalBtn = screen.getByRole("button", { name: "Turn into eval case" });
    const learn = screen.getByRole("button", { name: "Learn" });
    expect(evalBtn.compareDocumentPosition(learn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    cleanup();
    renderWithIntl(<FindingCard f={FINDING} extraActions={<button type="button">Learn</button>} />);
    expect(screen.queryByRole("button", { name: "Learn" })).not.toBeInTheDocument();
  });
});
