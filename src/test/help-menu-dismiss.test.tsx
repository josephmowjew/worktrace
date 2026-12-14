import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useRef, useState } from "react";
import { useDismissOnOutsideClick } from "../hooks/useDismissOnOutsideClick";

function Popover() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismissOnOutsideClick(root, open, () => setOpen(false));

  return (
    <div>
      <div ref={root}>
        <button type="button" onClick={() => setOpen((value) => !value)}>
          Toggle
        </button>
        {open ? <div role="menu">Menu body</div> : null}
      </div>
      <button type="button">Outside</button>
    </div>
  );
}

describe("useDismissOnOutsideClick", () => {
  it("closes when the press lands outside", () => {
    render(<Popover />);
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("stays open when the press lands inside, including on the trigger", () => {
    render(<Popover />);
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));

    fireEvent.pointerDown(screen.getByRole("menu"));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    // The trigger owns its own toggle; dismissing on it would fight the click.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Toggle" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("does not listen while closed", () => {
    const outside = vi.fn();
    function Closed() {
      const root = useRef<HTMLDivElement>(null);
      useDismissOnOutsideClick(root, false, outside);
      return <div ref={root}>closed</div>;
    }
    render(<Closed />);

    fireEvent.pointerDown(document.body);

    expect(outside).not.toHaveBeenCalled();
  });
});
