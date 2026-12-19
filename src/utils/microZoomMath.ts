export interface CropBoundsNorm {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

/**
 * Maps a local 0..1000 coordinate inside a 4x micro-zoom crop back to exact global 0..1000 screen coordinates.
 */
export function mapCropLocalToGlobal(
  bounds: CropBoundsNorm,
  localX: number,
  localY: number
): { x: number; y: number } {
  const lx = Math.max(0, Math.min(1000, Number(localX || 0)));
  const ly = Math.max(0, Math.min(1000, Number(localY || 0)));
  const xmin = Math.max(0, Math.min(1000, Number(bounds.xmin || 0)));
  const xmax = Math.max(xmin, Math.min(1000, Number(bounds.xmax || 1000)));
  const ymin = Math.max(0, Math.min(1000, Number(bounds.ymin || 0)));
  const ymax = Math.max(ymin, Math.min(1000, Number(bounds.ymax || 1000)));

  const gx = xmin + (lx / 1000) * (xmax - xmin);
  const gy = ymin + (ly / 1000) * (ymax - ymin);

  return {
    x: Math.max(0, Math.min(1000, Math.round(gx))),
    y: Math.max(0, Math.min(1000, Math.round(gy))),
  };
}
