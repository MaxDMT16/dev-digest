import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { EvalStatusBadge, type EvalStatus } from "./EvalStatusBadge";
import messages from "../../../messages/en/eval.json";

afterEach(cleanup);

const LABELS: Record<EvalStatus, string> = {
  pass: "pass",
  fail: "fail",
  error: "error",
  never_run: "never run",
  draft: "draft",
  running: "running",
  pending: "pending",
};

describe("EvalStatusBadge (AC-84)", () => {
  it("shows a visible text label and an icon for every status", () => {
    for (const status of Object.keys(LABELS) as EvalStatus[]) {
      const { container, unmount } = render(
        <NextIntlClientProvider locale="en" messages={{ eval: messages }}>
          <EvalStatusBadge status={status} />
        </NextIntlClientProvider>,
      );
      expect(screen.getByText(LABELS[status])).toBeVisible();
      expect(container.querySelector("svg")).not.toBeNull();
      unmount();
    }
  });
});
