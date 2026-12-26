/** Sends the long work of the building model to a worker, one job at a time, so that the window never stops answering. */
import type { BimSources } from '../engine/bim/bimLevels'
import type { WorkerAnswer, WorkerAsk } from './bim.worker'
import { type JobKind, type JobMap, type JobRunner, type SourceParts, makeJobRunner } from './bimJobs'

/** The job was stopped by the user, or a newer one took its place. */
export class JobStopped extends Error { constructor() { super('Stopped') } }

interface Job { id: number; kind: JobKind; ask: JobMap[JobKind]['ask']; src: BimSources; key: string; progress?: (done: number) => void; done: (v: unknown) => void; fail: (e: Error) => void }

let worker: Worker | null = null
let onPage: JobRunner | null = null
let answered = false
let lastId = 0
let running: Job | null = null
let queue: Job[] = []
/** What the runner has already, by reference. */
let sent: SourceParts = {}

const partsFor = (src: BimSources): SourceParts => {
  const parts: SourceParts = {}
  if (sent.hvac?.project !== src.hvac.project || !sameList(sent.hvac.levels, src.hvac.levels)) parts.hvac = src.hvac
  if (sent.fire !== src.fire) parts.fire = src.fire
  if (sent.plumbing?.project !== src.plumbing.project || sent.plumbing.design !== src.plumbing.design) parts.plumbing = src.plumbing
  sent = { ...src }
  return parts
}
/** Lists of levels are made anew on every read; the zones and drawings in them are not. */
const sameList = (a: BimSources['hvac']['levels'], b: BimSources['hvac']['levels']): boolean =>
  a.length === b.length && a.every((l, i) => l === b[i] || Object.keys({ ...l, ...b[i] }).every((k) => l[k as keyof typeof l] === b[i][k as keyof typeof l]))

function reset(): void { worker?.terminate(); worker = null; sent = {} }
function finish(f: (j: Job) => void): void {
  const j = running
  running = null
  if (j) f(j)
  next()
}
function start(): Worker | null {
  if (worker || onPage) return worker
  try {
    const w = new Worker(new URL('./bim.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<WorkerAnswer>) => {
      const m = e.data
      answered = true
      if (!running || m.id !== running.id) return
      if ('progress' in m) running.progress?.(m.progress)
      else if ('answer' in m) finish((j) => j.done(m.answer))
      else if ('error' in m) finish((j) => j.fail(new Error(m.error)))
    }
    w.onerror = (e) => {
      e.preventDefault()
      reset()
      // a worker that never started is not allowed here: the same work runs on the page
      if (!answered && running) { onPage = makeJobRunner(); queue.unshift(running); running = null; next() }
      else finish((j) => j.fail(new Error(e.message || 'The work stopped')))
    }
    worker = w
  } catch {
    onPage = makeJobRunner()
  }
  return worker
}
function next(): void {
  if (running || !queue.length) return
  const j = queue.shift()!
  running = j
  const w = start()
  if (w) {
    try {
      w.postMessage({ id: j.id, kind: j.kind, ask: j.ask, parts: partsFor(j.src) } satisfies WorkerAsk)
    } catch (e) {
      reset()
      finish(() => j.fail(e instanceof Error ? e : new Error(String(e))))
    }
    return
  }
  // on the page: the state of the button is drawn first
  setTimeout(() => {
    try {
      const v = onPage!.run(j.kind, j.ask as never, partsFor(j.src))
      finish(() => j.done(v))
    } catch (e) {
      finish(() => j.fail(e instanceof Error ? e : new Error(String(e))))
    }
  }, 30)
}

/** `key`: a waiting or running job with the same key is dropped for the new one. */
export function bimJob<K extends JobKind>(kind: K, ask: JobMap[K]['ask'], src: BimSources, o: { key?: string; progress?: (done: number) => void } = {}): Promise<JobMap[K]['answer']> {
  return new Promise((done, fail) => {
    const key = o.key ?? `${kind}-${lastId + 1}`
    stopBimJob(key)
    queue.push({ id: ++lastId, kind, ask, src, key, progress: o.progress, done: done as (v: unknown) => void, fail })
    next()
  })
}
export function stopBimJob(key: string): void {
  const old = queue.filter((j) => j.key === key)
  queue = queue.filter((j) => j.key !== key)
  old.forEach((j) => j.fail(new JobStopped()))
  if (running?.key === key && worker) { reset(); finish((j) => j.fail(new JobStopped())) }
}
