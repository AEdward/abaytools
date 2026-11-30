import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "./App";

it("shows the sidebar with all six tools in the suite flavor", () => {
  render(<App />);
  const nav = screen.getByRole("navigation");
  for (const name of ["Video Converter", "Image Converter", "Document Converter", "PDF Toolkit", "Video Compressor", "Screen Recorder"]) {
    expect(nav).toHaveTextContent(name);
  }
});
