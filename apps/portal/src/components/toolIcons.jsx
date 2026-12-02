// Monochrome marks of the third-party UIs the portal embeds, drawn in the
// style of components/icons.jsx (Phosphor duotone: 256 grid, a 0.2 fill
// under 16-unit strokes in currentColor). Not generated: Phosphor has no
// marks for these tools.

const base = {
  viewBox: '0 0 256 256', fill: 'none', stroke: 'currentColor', strokeWidth: 16,
  strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false',
};

/** Grafana: a ring open towards its rays, with the spiral inside. */
export function GrafanaMark({ size, ...rest }) {
  return (
    <svg {...base} width={size} height={size} {...rest}>
      <circle cx="120" cy="140" r="76" fill="currentColor" opacity="0.2" stroke="none" />
      <path d="M196 140a76 76 0 1 1-76-76" />
      <path d="M120 140h36a36 36 0 1 0-36 36" />
      <path d="M120 64V32M174 86l22-22M196 140h32" />
    </svg>
  );
}

/**
 * Jaeger: its mascot, the grumpy gopher in a hunter's hat with a feather,
 * as a silhouette (the Jaeger UI's own logo is a full-color illustration
 * that does not read at icon size).
 */
export function JaegerMark({ size, ...rest }) {
  return (
    <svg {...base} width={size} height={size} {...rest}>
      <path d="M64 128v104h128V128" fill="currentColor" fillOpacity="0.2" stroke="none" />
      <path d="M64 232V128M192 232V128" />
      <path d="M24 124c52-18 156-18 208 0" />
      <path d="M76 112c0-46 24-76 52-76s52 30 52 76" fill="currentColor" fillOpacity="0.2" />
      <path d="M78 96h100M166 52l30-30" />
      <path d="M84 146l32 10M172 146l-32 10" />
      <circle cx="102" cy="176" r="10" fill="currentColor" />
      <circle cx="154" cy="176" r="10" fill="currentColor" />
      <path d="M116 204h24M120 212v14M136 212v14" />
    </svg>
  );
}
