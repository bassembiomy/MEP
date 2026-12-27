/** The long work of the building model: solids, clash test, coordination, drawings and files. Runs in a worker, or on the page where workers are not allowed. */
import type { BimSettings, BimSources } from '../engine/bim/bimLevels'
import type { BimModel } from '../engine/bim/bimTypes'
import { buildBimModel } from '../engine/bim/buildModel'
import { type Clash, type ClashGroup, findClashes, groupClashes } from '../engine/bim/clash'
import { type ResolveResult, coordinate } from '../engine/bim/resolve'
import { bimPackage } from '../engine/bim/bimPackage'
import { generateBimDrawings } from '../engine/bim/bimSheets'
import { writeDxf3d } from '../engine/bim/dxf3d'
import { writeBimIfc } from '../engine/bim/ifc'
import { type ModelGeometry, modelGeometry } from '../engine/bim/modelGeometry'
import { clashBcf, clashCsv, clashReportHtml, openingsCsv } from '../engine/bim/report'
import type { Drawing } from '../engine/fireProtection/drawing/drawingTypes'
import { writeDxf } from '../engine/fireProtection/drawing/dxfWriter'
import { makeZip } from '../engine/fireProtection/export/zipWriter'

export type BimFile = 'ifc' | 'dxf3d' | 'report' | 'bcf' | 'csv' | 'openings' | 'sheets' | 'package'
export interface Built { model: BimModel; raw: Clash[] }
export interface JobMap {
  build: { ask: { settings: BimSettings; clashes: boolean }; answer: Built }
  coordinate: { ask: { settings: BimSettings }; answer: ResolveResult }
  geometry: { ask: { settings: BimSettings }; answer: ModelGeometry }
  drawings: { ask: { settings: BimSettings }; answer: Drawing }
  file: { ask: { settings: BimSettings; file: BimFile }; answer: string | Uint8Array }
}
export type JobKind = keyof JobMap
/** Only the projects that changed since the last job are sent. */
export type SourceParts = Partial<BimSources>
export interface JobRunner { run: <K extends JobKind>(kind: K, ask: JobMap[K]['ask'], parts: SourceParts, progress?: (done: number) => void) => JobMap[K]['answer'] }

/** Reviews and notes do not change the solids. */
const solidsKey = (s: BimSettings): string => JSON.stringify({ ...s, review: null })

export function makeJobRunner(): JobRunner {
  const src: SourceParts = {}
  /** Latest first: the model with supports and the one for quantities. */
  let kept: { key: string; built: Built; tested: boolean }[] = []
  let sheets: { of: Built; review: string; drawing: Drawing } | null = null

  const build = (settings: BimSettings, clashes: boolean): Built => {
    const key = solidsKey(settings)
    let b = kept.find((q) => q.key === key) ?? { key, built: { model: buildBimModel(src as BimSources, settings), raw: [] }, tested: false }
    if (clashes && !b.tested) b = { key, built: { model: b.built.model, raw: findClashes(b.built.model, settings) }, tested: true }
    kept = [b, ...kept.filter((q) => q.key !== key)].slice(0, 2)
    return b.built
  }
  const groups = (b: Built, s: BimSettings): ClashGroup[] => groupClashes(b.model, b.raw, s.review, s.clearance)
  const drawing = (s: BimSettings): Drawing => {
    const b = build(s, true)
    const review = JSON.stringify(s.review)
    if (sheets?.of !== b || sheets.review !== review) sheets = { of: b, review, drawing: generateBimDrawings(b.model, groups(b, s)) }
    return sheets.drawing
  }
  const file = (s: BimSettings, kind: BimFile): string | Uint8Array => {
    const b = build(s, true)
    switch (kind) {
      case 'ifc': return writeBimIfc(b.model)
      case 'dxf3d': return writeDxf3d(b.model)
      case 'report': return clashReportHtml(b.model, groups(b, s), s)
      case 'bcf': return makeZip(clashBcf(b.model, groups(b, s)))
      case 'csv': return clashCsv(b.model, groups(b, s))
      case 'openings': return openingsCsv(b.model)
      case 'sheets': return writeDxf(drawing(s))
      case 'package': return makeZip(bimPackage(drawing(s), b.model, groups(b, s), s))
    }
  }
  return {
    run: (kind, ask, parts, progress) => {
      if (Object.keys(parts).length) { Object.assign(src, parts); kept = []; sheets = null }
      const a = ask as JobMap['build']['ask'] & JobMap['file']['ask']
      const work = {
        build: () => build(a.settings, a.clashes),
        coordinate: () => coordinate(src as BimSources, a.settings, progress),
        geometry: () => modelGeometry(build(a.settings, false).model),
        drawings: () => drawing(a.settings),
        file: () => file(a.settings, a.file)
      }
      return work[kind]() as JobMap[typeof kind]['answer']
    }
  }
}
