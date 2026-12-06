import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import context from "../../../../messages/en/context.json";
import { DocPreviewModal } from "./DocPreviewModal";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Host() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open doc</button>
      {open && <DocPreviewModal repoId="r1" path="specs/a.md" onClose={() => setOpen(false)} />}
    </>
  );
}

function setup() {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (_url: string) =>
        ({ ok: true, status: 200, json: async () => ({ status: "ok", path: "specs/a.md", content: "# Title", size_bytes: 7 }) }) as Response,
    ),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ context }}>
        <Host />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return screen.getByRole("button", { name: "Open doc" });
}

describe("DocPreviewModal", () => {
  it("returns focus to the opener when closed with Escape or the close button (AC-34, NFR-5)", async () => {
    const opener = setup();

    opener.focus();
    fireEvent.click(opener);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();

    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
