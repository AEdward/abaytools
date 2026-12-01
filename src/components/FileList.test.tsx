import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FileList, baseName } from "./FileList";

describe("FileList", () => {
  it("renders nothing when empty", () => {
    const { container } = render(<FileList files={[]} onRemove={() => {}} onClear={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows file names and supports remove + clear", () => {
    const onRemove = vi.fn();
    const onClear = vi.fn();
    render(<FileList files={["C:\\in\\a.png", "/home/u/b.jpg"]} onRemove={onRemove} onClear={onClear} />);
    expect(screen.getByText("2 files")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Remove b.jpg"));
    expect(onRemove).toHaveBeenCalledWith("/home/u/b.jpg");
    fireEvent.click(screen.getByText("Clear all"));
    expect(onClear).toHaveBeenCalled();
  });

  it("baseName handles both separators", () => {
    expect(baseName("C:\\a\\b.png")).toBe("b.png");
    expect(baseName("/x/y.mp4")).toBe("y.mp4");
  });
});
