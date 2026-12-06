import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ProjectDoc } from "@devdigest/shared";
import context from "../../../../messages/en/context.json";
import { buildAttachmentRows } from "../../../lib/project-context";
import { DocAttachmentList, type DocAttachmentListProps } from "./DocAttachmentList";

afterEach(cleanup);

const d = (path: string, type: ProjectDoc["type"]): ProjectDoc => ({
  path, name: path.split("/").pop() ?? path, dir: path.split("/")[0] ?? "", type, size_bytes: 40, tokens: 10, used_by: 0,
});
const docs = [d("specs/a.md", "specs"), d("specs/b.md", "specs"), d("docs/c.md", "docs")];

function setup(props: Partial<DocAttachmentListProps> = {}, attached = ["specs/a.md", "specs/b.md", "specs/gone.md"]) {
  const handlers = { onToggle: vi.fn(), onPreview: vi.fn(), onMove: vi.fn(), onMoveTo: vi.fn() };
  render(
    <NextIntlClientProvider locale="en" messages={{ context }}>
      <DocAttachmentList rows={buildAttachmentRows(docs, attached)} {...handlers} {...props} />
    </NextIntlClientProvider>,
  );
  return handlers;
}

describe("DocAttachmentList", () => {
  it("names controls by path, shows type as text and flags missing documents", () => {
    const h = setup({ reorderable: true });
    expect(screen.getByRole("checkbox", { name: /specs\/a\.md/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /docs\/c\.md/ })).not.toBeChecked();
    expect(screen.getByText("docs")).toBeInTheDocument();
    expect(screen.getByText("missing in this repository")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Preview: specs\/gone\.md/ })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /docs\/c\.md/ }));
    expect(h.onToggle).toHaveBeenCalledWith("docs/c.md");
    fireEvent.click(screen.getByRole("button", { name: "Preview: specs/b.md" }));
    expect(h.onPreview).toHaveBeenCalledWith("specs/b.md");
  });

  it("calls back on up/down and ignores moves past the ends", () => {
    const h = setup({ reorderable: true });
    fireEvent.click(screen.getByRole("button", { name: "Move up: specs/b.md" }));
    expect(h.onMove).toHaveBeenCalledWith("specs/b.md", -1);
    fireEvent.click(screen.getByRole("button", { name: "Move down: specs/a.md" }));
    expect(h.onMove).toHaveBeenCalledWith("specs/a.md", 1);
    h.onMove.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Move up: specs/a.md" }));
    expect(h.onMove).not.toHaveBeenCalled();
  });

  it("renders no reorder controls when not reorderable", () => {
    setup({ reorderable: false });
    expect(screen.queryByRole("button", { name: /Move (up|down)/ })).toBeNull();
  });
});
