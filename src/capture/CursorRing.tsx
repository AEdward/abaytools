/** The ring drawn in the cursor-ring window: the window itself follows the pointer (Rust). */
export function CursorRing() {
  return (
    <div className="flex h-screen w-screen items-center justify-center" aria-hidden="true">
      <div className="size-11 rounded-full border-4 border-gold bg-gold/20" />
    </div>
  );
}
