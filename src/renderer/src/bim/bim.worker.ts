import type { ModelGeometry } from '../engine/bim/modelGeometry'
import { type JobKind, type JobMap, type SourceParts, makeJobRunner } from './bimJobs'

export interface WorkerAsk { id: number; kind: JobKind; ask: JobMap[JobKind]['ask']; parts: SourceParts }
export type WorkerAnswer = { id: number } & ({ ready: true } | { progress: number } | { answer: unknown } | { error: string })

const runner = makeJobRunner()
const send = (m: WorkerAnswer, move: ArrayBufferLike[] = []): void => (self as unknown as { postMessage: (m: WorkerAnswer, move: ArrayBufferLike[]) => void }).postMessage(m, move)
send({ id: 0, ready: true })
self.onmessage = (e: MessageEvent<WorkerAsk>): void => {
  const { id, kind, ask, parts } = e.data
  try {
    const answer = runner.run(kind, ask as never, parts, (progress) => send({ id, progress }))
    // the arrays of the 3D view are moved, not copied
    send({ id, answer }, kind === 'geometry' ? (answer as ModelGeometry).groups.flatMap((g) => [g.pos.buffer, g.normal.buffer, g.edge.buffer, g.from.buffer, g.owner.buffer]) : [])
  } catch (err) {
    send({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
