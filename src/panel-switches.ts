// The switches of the panels at the sides, without the page itself: overlay-panels.ts builds the dock and fills them in.
export const panels = new Map<string, (open: boolean) => void>();
/** The parts library gives way to a tool that has no use for it; the returned call brings it back. */
export function libraryAside(): () => void {
  // (A phone's tray is part of its layout.)
  if (document.body.classList.contains('touch') || document.body.classList.contains('library-closed'))
    return () => {};
  const set = panels.get('library');
  set?.(false);
  return () => set?.(true);
}
