import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile, SmartDiffGroup } from "@devdigest/shared";
import prReview from "../../../../../../../../messages/en/prReview.json";
import shell from "../../../../../../../../messages/en/shell.json";
import { SmartDiff } from "./SmartDiff";

afterEach(cleanup);

const f = (path: string) =>
  ({ path, additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+x" }) as unknown as PrFile;
const sf = (path: string) => ({ path, additions: 1, deletions: 0, finding_lines: [] });
const groups: SmartDiffGroup[] = [
  { role: "core", files: [sf("src/a.ts"), sf("src/b.ts")] },
  { role: "tests", files: [sf("src/a.test.ts")] },
  { role: "wiring", files: [] },
  { role: "docs", files: [sf("README.md")] },
  { role: "boilerplate", files: [sf("pnpm-lock.yaml")] },
];
const files = ["src/a.ts", "src/b.ts", "src/a.test.ts", "README.md", "pnpm-lock.yaml"].map(f);

function ui(reviewed: boolean, focus?: { path: string; line: number | null; seq: number; missingLineNotice: string }) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview, shell }}>
      <SmartDiff groups={groups} files={files} reviewed={reviewed} flagged={new Set(["src/a.ts"])} focus={focus} />
    </NextIntlClientProvider>,
  );
}

describe("SmartDiff", () => {
  it("renders five headers in order with labels and plural counts", () => {
    ui(true);
    const heads = screen.getAllByRole("button", { expanded: undefined });
    expect(heads.map((h) => h.textContent)).toEqual([
      expect.stringContaining("Core2 files"),
      expect.stringContaining("Tests1 file"),
      expect.stringContaining("Wiring0 files"),
      expect.stringContaining("Docs1 file"),
      expect.stringContaining("Boilerplate1 file"),
    ]);
  });

  it("collapses docs/boilerplate and empty groups until expanded", () => {
    ui(true);
    expect(screen.getByText("src/a.ts")).toBeInTheDocument();
    expect(screen.queryByText("README.md")).toBeNull();
    const docs = screen.getByRole("button", { name: /Docs/ });
    expect(docs).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(docs);
    expect(docs).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("README.md")).toBeInTheDocument();
    const wiring = screen.getByRole("button", { name: /Wiring/ });
    expect(wiring).toBeDisabled();
    expect(wiring).toHaveAttribute("aria-expanded", "false");
  });

  it("shows findings counters after a review, otherwise 'Review not run yet'", () => {
    const { unmount } = ui(true);
    expect(screen.getByRole("button", { name: /Core/ })).toHaveTextContent("1 file with findings");
    unmount();
    ui(false);
    expect(screen.getAllByText("Review not run yet")).toHaveLength(5);
    expect(screen.queryByText(/with findings/)).toBeNull();
  });

  it("makes headers sticky below the PR header", () => {
    ui(true);
    const style = screen.getByRole("button", { name: /Core/ }).getAttribute("style") ?? "";
    expect(style).toContain("position: sticky");
    expect(style).toContain("var(--pr-detail-header-h, 0px)");
  });

  it("focus on a file of the collapsed Docs group expands it and mounts its FileCard", () => {
    Element.prototype.scrollIntoView = () => {};
    ui(true, { path: "README.md", line: 1, seq: 1, missingLineNotice: "n" });
    expect(screen.getByRole("button", { name: /Docs/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("README.md")).toBeInTheDocument();
  });
});
