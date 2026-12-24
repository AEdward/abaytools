// Clicks through the audio editor with the app's commands replaced by fakes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toWav } from "./edit";

const calls: { cmd: string; args: unknown }[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => `asset://${p}`,
  invoke: vi.fn(async (cmd: string, args: unknown) => {
    calls.push({ cmd, args });
    if (cmd === "audio_open") return { wav: "C:/tmp/e.wav", duration: 1 };
    if (cmd === "audio_store") return "C:/tmp/kept.wav";
    if (cmd === "audio_save") return "C:/out/song (edited).mp3";
    if (cmd === "default_output_dir") return "C:/out";
    return null;
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => "C:/music/song.mp3") }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn(), openUrl: vi.fn() }));
vi.mock("@/lib/tauri", async (orig) => ({ ...(await orig<object>()), inTauri: () => true }));

const { Editor } = await import("./Editor");

// One second of a tone at 100 samples a second, so every edit is easy to check.
const wav = toWav({ rate: 100, channels: [Float32Array.from({ length: 100 }, (_, i) => Math.sin(i / 3) * 0.5)] });
globalThis.fetch = vi.fn(async () => new Response(wav.slice().buffer as ArrayBuffer)) as typeof fetch;

afterEach(() => {
  cleanup();
  calls.length = 0;
});

describe("audio editor", () => {
  it("opens a file, edits it, undoes and saves with the original's details", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Open a file" }));
    await screen.findByText("song.mp3");
    expect(calls.find((c) => c.cmd === "audio_open")?.args).toEqual({ path: "C:/music/song.mp3" });
    expect(screen.getByText("0:00.00 of 0:01.00")).toBeTruthy();

    const editor = screen.getByLabelText("Audio editor");
    fireEvent.keyDown(editor, { key: "a", ctrlKey: true });
    expect(screen.getByText("Selected 0:00.00 to 0:01.00 (0:01.00)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep selection" }));
    expect(screen.getByRole("button", { name: "Undo (Ctrl+Z)" })).toBeEnabled();

    // Fade out the whole sound, then undo it.
    fireEvent.keyDown(editor, { key: "a", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Fade out" }));
    fireEvent.keyDown(editor, { key: "z", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Redo (Ctrl+Y)" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/Saved as song \(edited\)\.mp3/);
    const stored = calls.find((c) => c.cmd === "audio_store")!.args as Uint8Array;
    expect(new TextDecoder().decode(stored.slice(0, 4))).toBe("RIFF");
    expect(calls.find((c) => c.cmd === "audio_save")!.args).toMatchObject({ wav: "C:/tmp/kept.wav", original: "C:/music/song.mp3", outputDir: "C:/out", options: { format: "mp3", kbps: 192 } });
  });

  it("asks for a selection before cutting", async () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Open a file" }));
    await screen.findByText("song.mp3");
    expect(screen.getByRole("button", { name: "Cut" })).toBeDisabled();
    expect(screen.getByText("Nothing selected: edits apply to the whole sound.")).toBeTruthy();
  });
});
