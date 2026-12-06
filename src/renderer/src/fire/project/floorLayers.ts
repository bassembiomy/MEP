import type { OverlayLayer } from '../../engine/fireProtection/project/fireProjectTypes'

/** Sprinkler layout / floor piping overlay layers: colour on the level canvas and the label in the Layers menu. */
export const FLOOR_OVERLAY_LAYERS: { id: OverlayLayer; label: string; color: string }[] = [
  { id: 'FP-SPKR', label: 'Sprinkler heads', color: '#fb923c' },
  { id: 'FP-PIPE-MAIN', label: 'Feed and cross main', color: '#ef4444' },
  { id: 'FP-PIPE-BRANCH', label: 'Branch lines and arms', color: '#f97316' },
  { id: 'FP-SIZE', label: 'Pipe size tags', color: '#fde68a' },
  { id: 'FP-REMOTE', label: 'Remote area', color: '#f43f5e' },
  { id: 'FP-CHECK', label: 'Head violations', color: '#ff2d2d' },
  { id: 'FP-STANDPIPE', label: 'Standpipes', color: '#ef4444' },
  { id: 'FP-AGENT', label: 'Gas agents', color: '#a3e635' },
  { id: 'FP-EXT', label: 'Extinguishers', color: '#f87171' },
  { id: 'FP-EXT-GAP', label: 'Extinguisher gaps', color: '#ef4444' },
  { id: 'FP-FEED', label: 'Feed main and FDC', color: '#ef4444' },
  { id: 'FP-OBST', label: 'Routing obstacles', color: '#6b7280' }
]

export const FLOOR_OVERLAY_COLOR: Partial<Record<OverlayLayer, string>> = Object.fromEntries(
  FLOOR_OVERLAY_LAYERS.map((l) => [l.id, l.color])
)
