// Plays the editor's clip with Web Audio, from a sample position, and reports where it is.
import { useEffect, useRef, useState } from "react";
import { length, type Clip } from "./edit";

export function usePlayer(clip: Clip | null) {
  const ctx = useRef<AudioContext | null>(null);
  const src = useRef<AudioBufferSourceNode | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);

  const stop = () => {
    if (src.current) {
      src.current.onended = null;
      src.current.stop();
      src.current = null;
    }
    setPlayhead(null);
  };

  // A new clip (an edit) stops what is playing.
  useEffect(() => stop, [clip]);
  useEffect(() => () => void ctx.current?.close(), []);

  /** Plays from `from` to `to` (samples). */
  const play = (from: number, to?: number) => {
    if (!clip || !length(clip)) return;
    stop();
    const ac = (ctx.current ??= new AudioContext());
    const buf = ac.createBuffer(clip.channels.length, length(clip), clip.rate);
    // Clips never use shared memory.
    clip.channels.forEach((ch, i) => buf.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
    const node = ac.createBufferSource();
    node.buffer = buf;
    node.connect(ac.destination);
    const end = Math.min(to ?? length(clip), length(clip));
    const startAt = ac.currentTime;
    node.start(0, from / clip.rate, Math.max(0, end - from) / clip.rate);
    src.current = node;
    node.onended = () => {
      src.current = null;
      setPlayhead(null);
    };
    const tick = () => {
      if (src.current !== node) return;
      setPlayhead(Math.min(end, from + (ac.currentTime - startAt) * clip.rate));
      requestAnimationFrame(tick);
    };
    tick();
  };

  return { play, stop, playing: playhead !== null, playhead };
}
