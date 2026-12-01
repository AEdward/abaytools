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

  it("move buttons report index changes and stop at the ends", () => {
    const onMove = vi.fn();
    render(<FileList files={["/a.pdf", "/b.pdf"]} onRemove={() => {}} onClear={() => {}} onMove={onMove} />);
    expect(screen.getByLabelText("Move up a.pdf")).toBeDisabled();
    expect(screen.getByLabelText("Move down b.pdf")).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Move down a.pdf"));
    expect(onMove).toHaveBeenCalledWith(0, 1);
  });

  it("baseName handles both separators", () => {
    expect(baseName("C:\\a\\b.png")).toBe("b.png");
    expect(baseName("/x/y.mp4")).toBe("y.mp4");
  });
});
