import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-fixtures";
import { ModeSwitch } from "./ModeSwitch";

afterEach(cleanup);

describe("ModeSwitch", () => {
  it("is a radiogroup with one checked radio; click and arrow keys change the mode", () => {
    const onChange = vi.fn();
    renderWithProviders(<ModeSwitch mode="columns" onChange={onChange} />);
    const group = screen.getByRole("radiogroup", { name: "View mode" });
    expect(group).toBeInTheDocument();
    const columns = screen.getByRole("radio", { name: "Columns" });
    const tabs = screen.getByRole("radio", { name: "Tabs" });
    expect(columns).toHaveAttribute("aria-checked", "true");
    expect(tabs).toHaveAttribute("aria-checked", "false");
    // roving tabindex: only the checked radio is in the tab order
    expect(columns).toHaveAttribute("tabindex", "0");
    expect(tabs).toHaveAttribute("tabindex", "-1");

    fireEvent.click(tabs);
    expect(onChange).toHaveBeenLastCalledWith("tabs");

    fireEvent.keyDown(columns, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("tabs");
    expect(tabs).toHaveFocus();
    fireEvent.keyDown(columns, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("tabs"); // wraps around from the first radio
  });
});
