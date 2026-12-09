import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import context from "../../../../messages/en/context.json";
import { DocPreview } from "./DocPreview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderPreview(body: unknown) {
  const fetchSpy = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => body }) as Response);
  vi.stubGlobal("fetch", fetchSpy);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ context }}>
        <div data-testid="root">
          <DocPreview repoId="r1" path="specs/a.md" />
        </div>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchSpy;
}

describe("DocPreview", () => {
  it("renders Markdown and requests the encoded path", async () => {
    const spy = renderPreview({ status: "ok", path: "specs/a.md", content: "# Title\n\nHello **world**", size_bytes: 20 });
    expect(await screen.findByText("Title")).toBeInTheDocument();
    expect(screen.getByText("world").tagName).toBe("STRONG");
    expect(String(spy.mock.calls[0]?.[0])).toContain("/repos/r1/context-docs/content?path=specs%2Fa.md");
  });

  it("never renders raw HTML elements and keeps images inert", async () => {
    renderPreview({
      status: "ok",
      path: "specs/a.md",
      content: "ok\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n![x](https://evil/x.png)",
      size_bytes: 80,
    });
    expect(await screen.findByTestId("md-image-placeholder")).toBeInTheDocument();
    const root = screen.getByTestId("root");
    expect(root.querySelector("script")).toBeNull();
    expect(root.querySelector("img")).toBeNull();
  });

  it("explains a too-large document", async () => {
    renderPreview({ status: "too_large", path: "specs/a.md", size_bytes: 2 * 1024 * 1024 });
    expect(await screen.findByText(/too large to preview \(2\.0 MB\)/)).toBeInTheDocument();
  });

  it("shows a missing document with a Refresh that refetches", async () => {
    const spy = renderPreview({ status: "missing", path: "specs/a.md" });
    const btn = await screen.findByRole("button", { name: "Refresh" });
    expect(spy).toHaveBeenCalledTimes(1);
    fireEvent.click(btn);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
  });
});
