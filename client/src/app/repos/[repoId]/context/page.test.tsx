import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import context from "../../../../../messages/en/context.json";
import common from "../../../../../messages/en/common.json";
import ProjectContextPage from "./page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ repoId: "unknown-repo" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: null, repos: [{ id: "r1" }], reposLoaded: true }),
  useRepoNotFound: (id: string) => id !== "r1",
}));

afterEach(cleanup);

describe("ProjectContextPage", () => {
  it("shows the add/select repository empty state for an unknown repoId (AC-17)", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <NextIntlClientProvider locale="en" messages={{ context, common }}>
        <ProjectContextPage />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("No repo selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add repository" })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
