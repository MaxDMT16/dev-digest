import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { PrFile } from "@/lib/types";
import type { DiffAnnotationApi } from "../annotations";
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
