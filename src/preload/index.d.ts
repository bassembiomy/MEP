import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      loadDefaultCatalogs: () => Promise<{
        decorative: { highWall: any[]; cassette: any[] } | null
        ducted: any[] | null
        errors: string[]
      }>
      selectCustomCatalog: (type: 'decorative' | 'ducted') => Promise<any>
      dwgConverter?: () => Promise<{ kind: 'oda' | 'autocad' | 'libredwg'; path: string } | null>
      exportDwg?: (
        dxf: string,
        suggestedName: string
      ) => Promise<{ ok: boolean; converter?: string; converterPath?: string; outputPath?: string; error?: string }>
      saveFireProject?: (payload: {
        json: string
        suggestedName: string
        path?: string
      }) => Promise<{ ok: boolean; path?: string; error?: string }>
      openFireProject?: () => Promise<{ ok: boolean; path?: string; json?: string; error?: string }>
      saveHvacProject?: (payload: {
        json: string
        suggestedName: string
        path?: string
      }) => Promise<{ ok: boolean; path?: string; error?: string }>
      openHvacProject?: () => Promise<{ ok: boolean; path?: string; json?: string; error?: string }>
      savePlumbingProject?: (payload: {
        json: string
        suggestedName: string
        path?: string
      }) => Promise<{ ok: boolean; path?: string; error?: string }>
      openPlumbingProject?: () => Promise<{ ok: boolean; path?: string; json?: string; error?: string }>
      saveBimProject?: (payload: { json: string; suggestedName: string; path?: string }) => Promise<{ ok: boolean; path?: string; error?: string }>
      openBimProject?: () => Promise<{ ok: boolean; path?: string; json?: string; error?: string }>
    }
  }
}
