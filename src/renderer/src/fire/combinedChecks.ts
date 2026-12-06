/**
 * The checks list shown to the user: the engine checks, with the single-zone standpipe checks replaced by the system
 * riser's checks while a fresh riser exists (sub-project 4), plus the checks of every fresh gaseous agent design
 * (sub-project 5).
 */
import type { DesignCheck } from '../engine/fireProtection/fpTypes'
import type { FireProject } from '../engine/fireProtection/project/fireProjectTypes'
import { REPLACED_ENGINE_CHECK_IDS } from '../engine/fireProtection/riser/riserTypes'
import { projectAgentDesigns } from '../engine/fireProtection/agent/agentDesign'
import type { SystemRiser } from '../engine/fireProtection/riser/riserTypes'

/** The riser while fresh (non-null and not stale), else null. */
export function freshRiser(p: FireProject): SystemRiser | null {
  return p.generated.riser && !p.generated.stale ? p.generated.riser : null
}

export function combinedChecks(engine: DesignCheck[], p: FireProject): DesignCheck[] {
  const riser = freshRiser(p)
  const replaced: readonly string[] = REPLACED_ENGINE_CHECK_IDS
  const out = riser ? engine.filter((c) => !replaced.includes(c.id)) : [...engine]
  if (riser) out.push(...riser.checks)
  try {
    for (const d of projectAgentDesigns(p)) {
      for (const c of d.checks) {
        out.push({
          ...c,
          id: `${d.levelId}-${d.roomId}-${c.id}`,
          title: `${d.levelName} / ${d.roomName}: ${c.title}`
        })
      }
    }
  } catch {
    // agent designs unavailable: engine checks only
  }
  return out
}
