export type Box = { left: number; top: number; width: number; height: number };

export function sameBox(previous: Box | null | undefined, next: Box | null) {
  return (
    previous === next ||
    Boolean(
      previous &&
      next &&
      previous.left === next.left &&
      previous.top === next.top &&
      previous.width === next.width &&
      previous.height === next.height,
    )
  );
}

export function observeTourTarget(
  measure: () => void,
  isForeground: () => boolean,
) {
  // Native stack transitions and asynchronous content can move an ancestor
  // without dispatching a layout event on the highlighted control.
  const read = () => {
    if (isForeground()) measure();
  };
  const frame = requestAnimationFrame(read);
  const timer = setInterval(read, 250);
  return () => {
    cancelAnimationFrame(frame);
    clearInterval(timer);
  };
}

export function visibleTourTarget(target: Box, overlay: Box): Box | null {
  const x = target.left - overlay.left;
  const y = target.top - overlay.top;
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const width = Math.min(overlay.width, x + target.width) - left;
  const height = Math.min(overlay.height, y + target.height) - top;
  if (width <= 0 || height <= 0) return null;
  return { left, top, width, height };
}
