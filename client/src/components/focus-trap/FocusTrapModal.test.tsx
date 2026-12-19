import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { FocusTrapModal } from "./FocusTrapModal";

afterEach(cleanup);

function Host({ onEscape }: { onEscape?: () => void }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div onKeyDown={() => hostKey()} onClick={() => hostClick()}>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && (
        <FocusTrapModal title="Trap" onClose={() => setOpen(false)} onEscape={onEscape}>
          <button>First</button>
          <button>Last</button>
        </FocusTrapModal>
      )}
    </div>
  );
}
const hostKey = vi.fn();
const hostClick = vi.fn();

describe("FocusTrapModal", () => {
  it("wraps Tab and Shift+Tab, Escape closes and focus returns to the trigger", () => {
    render(<Host />);
    const trigger = screen.getByRole("button", { name: "Open" });
    trigger.focus();
    fireEvent.click(trigger);
    // The header Close button is the first focusable.
    const close = screen.getByRole("button", { name: "Close" });
    const last = screen.getByRole("button", { name: "Last" });
    expect(close).toHaveFocus();

    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();

    fireEvent.keyDown(last, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("calls onEscape instead of onClose when given", () => {
    const onEscape = vi.fn();
    render(<Host onEscape={onEscape} />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Last" }), { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("does not let keydown or click reach a parent handler or a window listener", () => {
    hostKey.mockClear();
    hostClick.mockClear();
    const windowKey = vi.fn();
    window.addEventListener("keydown", windowKey);
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    hostClick.mockClear();
    const first = screen.getByRole("button", { name: "First" });
    fireEvent.keyDown(first, { key: "a" });
    fireEvent.click(first);
    expect(hostKey).not.toHaveBeenCalled();
    expect(hostClick).not.toHaveBeenCalled();
    expect(windowKey).not.toHaveBeenCalled();
    window.removeEventListener("keydown", windowKey);
  });

  it("only the innermost of nested traps reacts", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    function Nested() {
      const [open, setOpen] = React.useState(false);
      return (
        <FocusTrapModal title="Outer" onClose={outer}>
          <button onClick={() => setOpen(true)}>open-inner</button>
          {open && (
            <FocusTrapModal title="Inner" onClose={inner}>
              <button>inner-btn</button>
            </FocusTrapModal>
          )}
        </FocusTrapModal>
      );
    }
    render(<Nested />);
    fireEvent.click(screen.getByRole("button", { name: "open-inner" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "inner-btn" }), { key: "Escape" });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });
});
