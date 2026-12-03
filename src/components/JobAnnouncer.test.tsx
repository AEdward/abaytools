import { expect, it } from "vitest";
import { render } from "@testing-library/react";
import { JobAnnouncer } from "./ToolWorkspace";
import { ProgressBar } from "./JobRow";

const job = (state: string) => ({ status: { state } });

it("announces finished jobs politely, and stays quiet while nothing has finished", () => {
  const { container, rerender } = render(<JobAnnouncer jobs={[job("running"), job("queued")]} />);
  const live = container.querySelector("[aria-live=polite]")!;
  expect(live.textContent).toBe("");
  rerender(<JobAnnouncer jobs={[job("done"), job("failed"), job("running")]} />);
  expect(live.textContent).toBe("1 of 3 done, 1 failed");
});

it("names each progress bar after its file", () => {
  const { getByRole } = render(<ProgressBar value={0.5} label="a.mp4" />);
  expect(getByRole("progressbar", { name: "a.mp4" })).toHaveAttribute("aria-valuenow", "50");
});
