import { beforeEach, describe, expect, it } from "vitest";
import { useJobs } from "./jobs";
import type { Job } from "@/lib/tauri";

const job = (id: string, status: Job["status"]): Job => ({ id, tool: "image", inputs: [`/in/${id}`], outputDir: "/out", status });

describe("jobs store", () => {
  beforeEach(() => useJobs.setState({ jobs: {} }));

  it("applies progress and status events", () => {
    useJobs.getState().sync([job("a", { state: "queued" })]);
    useJobs.getState().applyProgress("a", 0.5);
    expect(useJobs.getState().jobs.a.status).toEqual({ state: "running", progress: 0.5 });
    useJobs.getState().applyStatus("a", { state: "done", outputs: [] });
    expect(useJobs.getState().jobs.a.status.state).toBe("done");
  });

  it("a stale snapshot never undoes a finished job", () => {
    useJobs.getState().sync([job("a", { state: "running", progress: 0.9 })]);
    useJobs.getState().applyStatus("a", { state: "cancelled" });
    useJobs.getState().sync([job("a", { state: "running", progress: 0.2 })]);
    expect(useJobs.getState().jobs.a.status.state).toBe("cancelled");
  });

  it("ignores progress after a job finished and for unknown jobs", () => {
    useJobs.getState().sync([job("a", { state: "done", outputs: [] })]);
    useJobs.getState().applyProgress("a", 0.3);
    useJobs.getState().applyProgress("zzz", 0.3);
    expect(useJobs.getState().jobs.a.status.state).toBe("done");
    expect(useJobs.getState().jobs.zzz).toBeUndefined();
  });

  it("clearFinished keeps active jobs", () => {
    useJobs.getState().sync([job("a", { state: "done", outputs: [] }), job("b", { state: "queued" })]);
    useJobs.getState().clearFinished();
    expect(Object.keys(useJobs.getState().jobs)).toEqual(["b"]);
  });
});
