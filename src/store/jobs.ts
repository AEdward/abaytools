import { create } from "zustand";
import type { Job, JobStatus } from "@/lib/tauri";

export const isFinished = (s: JobStatus) => s.state === "done" || s.state === "failed" || s.state === "cancelled";

interface JobsState {
  jobs: Record<string, Job>;
  /** Merge a backend snapshot. Never moves a job backwards (events may be newer than the snapshot). */
  sync: (snapshot: Job[]) => void;
  applyProgress: (id: string, progress: number) => void;
  applyStatus: (id: string, status: JobStatus) => void;
  clearFinished: () => void;
}

function newer(current: JobStatus | undefined, incoming: JobStatus): JobStatus {
  if (!current) return incoming;
  if (isFinished(current)) return current;
  if (current.state === "running" && incoming.state === "queued") return current;
  if (current.state === "running" && incoming.state === "running" && incoming.progress < current.progress) return current;
  return incoming;
}

export const useJobs = create<JobsState>((set) => ({
  jobs: {},
  sync: (snapshot) =>
    set((s) => {
      const jobs = { ...s.jobs };
      for (const j of snapshot) jobs[j.id] = { ...j, status: newer(s.jobs[j.id]?.status, j.status) };
      return { jobs };
    }),
  applyProgress: (id, progress) =>
    set((s) => {
      const job = s.jobs[id];
      if (!job || isFinished(job.status)) return s;
      return { jobs: { ...s.jobs, [id]: { ...job, status: { state: "running", progress } } } };
    }),
  applyStatus: (id, status) =>
    set((s) => {
      const job = s.jobs[id];
      if (!job) return s;
      return { jobs: { ...s.jobs, [id]: { ...job, status: newer(job.status, status) } } };
    }),
  clearFinished: () =>
    set((s) => ({ jobs: Object.fromEntries(Object.entries(s.jobs).filter(([, j]) => !isFinished(j.status))) })),
}));
