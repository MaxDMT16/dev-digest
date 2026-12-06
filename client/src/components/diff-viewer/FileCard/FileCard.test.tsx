import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile } from "@/lib/types";
import type { DiffAnnotationApi } from "../annotations";
import type { DiffFocus } from "../focus";
import { FileCard } from "./FileCard";

const messages = { shell: { diffViewer: { noDiffText: "No diff text available." } } };
const file = {
  path: "src/a.ts",
  additions: 2,
  deletions: 0,
  patch: "@@ -0,0 +1,2 @@\n+one\n+two",
} as unknown as PrFile;

function api(over: Partial<DiffAnnotationApi> = {}): DiffAnnotationApi {
  return {
    byPath: new Map([["src/a.ts", [{ id: "f1", severity: "CRITICAL", startLine: 1, endLine: 1 }]]]),
    flaggedPaths: new Set(["src/a.ts"]),
    show: true,
    render: (id) => <div data-testid={`card-${id}`}>card {id}</div>,
    outsideDiffLabel: (n) => `Outside the diff (${n})`,
    flaggedLabel: "Has findings",
    ...over,
  };
}

function ui(f: PrFile, a?: DiffAnnotationApi) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <FileCard file={f} annotations={a} />
    </NextIntlClientProvider>
  );
}

describe("FileCard annotations", () => {
  it("shows a dot with an accessible name", () => {
    ui(file, api());
    expect(screen.getByRole("img", { name: "Has findings" })).toBeInTheDocument();
  });
  it("renders stripe, badge and the card under the anchor line", () => {
    const { container } = ui(file, api());
    expect(screen.getByTestId("card-f1")).toBeInTheDocument();
    expect(screen.getByText(/critical/i)).toBeInTheDocument();
    expect(container.querySelector('[style*="3px solid"]')).not.toBeNull();
  });
  it("renders an outside block", () => {
    ui(file, api({ byPath: new Map([["src/a.ts", [{ id: "o", severity: "WARNING", startLine: 99, endLine: 99 }]]]) }));
    expect(screen.getByText("Outside the diff (1)")).toBeInTheDocument();
    expect(screen.getByTestId("card-o")).toBeInTheDocument();
  });
  it("renders the outside block when there is no patch", () => {
    ui({ ...file, patch: null } as unknown as PrFile, api());
    expect(screen.getByText("Outside the diff (1)")).toBeInTheDocument();
    expect(screen.getByTestId("card-f1")).toBeInTheDocument();
  });
  it("renders nothing finding-related when show=false", () => {
    const { container } = ui(file, api({ show: false }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByTestId("card-f1")).toBeNull();
    expect(container.querySelector('[style*="3px solid"]')).toBeNull();
  });
});

describe("FileCard focus", () => {
  const big = {
    path: "src/big.ts",
    additions: 300,
    deletions: 0,
    patch: "@@ -0,0 +10,5 @@\n+a\n+b\n+c\n+d\n+e",
  } as unknown as PrFile;
  const focus = (over: Partial<DiffFocus> = {}): DiffFocus => ({
    path: "src/big.ts",
    line: 12,
    seq: 1,
    missingLineNotice: "Line 12 is not shown",
    ...over,
  });
  function withFocus(f: PrFile, fc: DiffFocus) {
    const el = (x: DiffFocus) => (
      <NextIntlClientProvider locale="en" messages={messages}>
        <FileCard file={f} focus={x} />
      </NextIntlClientProvider>
    );
    const r = render(el(fc));
    return { ...r, again: (x: DiffFocus) => r.rerender(el(x)) };
  }

  it("opens a large file, focuses the header, highlights and scrolls to the line", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { container } = withFocus(big, focus());
    const header = screen.getByText("src/big.ts").parentElement!;
    expect(header).toHaveFocus();
    const row = container.querySelector('[data-new-line="12"]');
    expect(row).toHaveAttribute("data-focused", "true");
    expect(container.querySelectorAll('[data-focused="true"]')).toHaveLength(1);
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows a notice and scrolls the card when the line is missing, there is no patch or no line", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const a = withFocus(big, focus({ line: 99 }));
    expect(screen.getByRole("status")).toHaveTextContent("Line 12 is not shown");
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    a.unmount();

    scroll.mockClear();
    const b = withFocus({ ...big, patch: null } as unknown as PrFile, focus());
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    b.unmount();

    scroll.mockClear();
    withFocus(big, focus({ line: null }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
  });

  it("re-applies on a new seq after a manual collapse", () => {
    Element.prototype.scrollIntoView = vi.fn();
    const { again } = withFocus(big, focus());
    fireEvent.click(screen.getByText("src/big.ts"));
    expect(screen.queryByText("a")).toBeNull();
    again(focus({ seq: 2 }));
    expect(screen.getByText("a")).toBeInTheDocument();
  });
});
