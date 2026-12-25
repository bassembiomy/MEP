/**
 * Project file I/O (.mepfire, .mephvac, .mepplumb, .mepbim). Uses the Electron IPC bridge when available and falls back to a
 * browser download / <input type=file> when the app runs in a plain browser (dev).
 */
export type ProjectKind = 'fire' | 'hvac' | 'plumbing' | 'bim'
const EXTENSION: Record<ProjectKind, string> = { fire: 'mepfire', hvac: 'mephvac', plumbing: 'mepplumb', bim: 'mepbim' }

export interface SaveResult {
  ok: boolean
  path?: string
  error?: string
}
export interface OpenResult {
  ok: boolean
  path?: string
  json?: string
  error?: string
}

function bridge(): Window['api'] | undefined {
  return (window as unknown as { api?: Window['api'] }).api
}

export async function saveProjectFile(
  json: string,
  suggestedName: string,
  path?: string | null,
  kind: ProjectKind = 'fire'
): Promise<SaveResult> {
  const api = bridge()
  const ext = EXTENSION[kind]
  const save = kind === 'bim' ? api?.saveBimProject : kind === 'plumbing' ? api?.savePlumbingProject : kind === 'hvac' ? api?.saveHvacProject : api?.saveFireProject
  if (typeof save === 'function') {
    return save({ json, suggestedName, path: path ?? undefined })
  }
  try {
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${suggestedName.replace(/\.mep(fire|hvac|plumb|bim)$/i, '')}.${ext}`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return { ok: true, path: a.download }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export function openProjectFile(kind: ProjectKind = 'fire'): Promise<OpenResult> {
  const api = bridge()
  const open = kind === 'bim' ? api?.openBimProject : kind === 'plumbing' ? api?.openPlumbingProject : kind === 'hvac' ? api?.openHvacProject : api?.openFireProject
  if (typeof open === 'function') return open()
  return new Promise<OpenResult>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = `.${EXTENSION[kind]},application/json`
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) {
        resolve({ ok: false, error: 'cancelled' })
        return
      }
      const reader = new FileReader()
      reader.onload = () =>
        resolve({ ok: true, path: file.name, json: String(reader.result ?? '') })
      reader.onerror = () => resolve({ ok: false, error: 'Could not read the file' })
      reader.readAsText(file)
    }
    input.oncancel = () => resolve({ ok: false, error: 'cancelled' })
    input.click()
  })
}
