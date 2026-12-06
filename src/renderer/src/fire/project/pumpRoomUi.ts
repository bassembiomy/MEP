/** Pump room workspace helpers shared by the canvas, the properties panel and the project tree. */
import type { DesignCheck, FireDesignResult } from '../../engine/fireProtection/fpTypes'
import type { FireProject } from '../../engine/fireProtection/project/fireProjectTypes'

export interface PrViolation {
  /** 1-based number shown on the canvas marker and in the list. */
  n: number
  check: DesignCheck
}

/** Failed pump room checks (PR-* and the sizing checks), numbered in the order of the result. */
export function pumpRoomViolations(result: FireDesignResult | null): PrViolation[] {
  if (!result || !result.room.outline) return []
  return result.room.checks
    .filter((c) => c.status === 'fail')
    .map((check, i) => ({ n: i + 1, check }))
}

export interface PrStatus {
  customized: number
  violations: number
  /** A room polygon is drawn and the design has run on it. */
  designed: boolean
}

export function pumpRoomStatus(project: FireProject, result: FireDesignResult | null): PrStatus {
  const customized = Object.values(project.pumpRoom.overrides).filter(
    (o) => o.dxMm !== 0 || o.dyMm !== 0 || o.rotDeg !== 0
  ).length
  const designed = !!project.pumpRoom.roomPolygon && !!result?.room.outline
  return { customized, violations: pumpRoomViolations(result).length, designed }
}

export const modeText = (s: PrStatus): string =>
  s.customized > 0 ? `customized (${s.customized})` : 'auto'
export const nfpaText = (s: PrStatus): string =>
  !s.designed
    ? 'no room drawn'
    : s.violations === 0
      ? 'NFPA OK'
      : `${s.violations} violation${s.violations === 1 ? '' : 's'}`
