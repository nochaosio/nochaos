/**
 * Fixed coordinates of a popover panel under its trigger (8 px gap), aligned
 * to the trigger's right edge ("end") or left edge ("start"), never leaving
 * the viewport: a right-aligned panel wider than the space left of the
 * trigger's right edge (a phone, a trigger on the left) is pinned to the left
 * margin instead, and no panel is wider than the viewport. It scrolls rather
 * than running off the bottom: maxHeight is what fits below.
 */
export function menuPosition(rect, viewport, align = 'end', panelWidth = 210) {
  const gap = 8;
  const margin = 12;
  const top = Math.round(rect.bottom + gap);
  const maxHeight = Math.max(120, Math.min(560, Math.round(viewport.height * 0.7), viewport.height - top - margin));
  const maxWidth = Math.max(160, viewport.width - 2 * margin);
  const w = Math.min(panelWidth, maxWidth);
  if (align === 'start') {
    const left = Math.max(margin, Math.min(Math.round(rect.left), viewport.width - margin - w));
    return { top, left, right: 'auto', maxHeight, maxWidth };
  }
  const right = Math.max(margin, Math.round(viewport.width - rect.right));
  if (viewport.width - right - w < margin) return { top, left: margin, right: 'auto', maxHeight, maxWidth };
  return { top, left: 'auto', right, maxHeight, maxWidth };
}
