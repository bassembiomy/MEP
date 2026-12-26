import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

const api = {
  loadDefaultCatalogs: () => ipcRenderer.invoke('hvac:load-catalogs-default'),
  selectCustomCatalog: (type: 'decorative' | 'ducted') => ipcRenderer.invoke('hvac:load-catalogs-custom', type),
  /** Installed DWG converter (ODA File Converter / AutoCAD / LibreDWG) or null. */
  dwgConverter: () => ipcRenderer.invoke('cad:dwg-converter'),
  /** Convert DXF text to a DWG chosen in a Save dialog. */
  exportDwg: (dxf: string, suggestedName: string) => ipcRenderer.invoke('cad:export-dwg', { dxf, suggestedName }),
  /** Save a fire project (.mepfire); shows a Save dialog when no path is given. */
  saveFireProject: (payload: { json: string; suggestedName: string; path?: string }) =>
    ipcRenderer.invoke('fire:save-project', payload),
  /** Pick and read a fire project file (.mepfire). */
  openFireProject: () => ipcRenderer.invoke('fire:open-project'),
  /** The same for an HVAC project (.mephvac). */
  saveHvacProject: (payload: { json: string; suggestedName: string; path?: string }) =>
    ipcRenderer.invoke('hvac:save-project', payload),
  openHvacProject: () => ipcRenderer.invoke('hvac:open-project'),
  savePlumbingProject: (payload: { json: string; suggestedName: string; path?: string }) =>
    ipcRenderer.invoke('plumbing:save-project', payload),
  openPlumbingProject: () => ipcRenderer.invoke('plumbing:open-project'),
  /** The whole building: the three projects and the coordination settings (.mepbim). */
  saveBimProject: (payload: { json: string; suggestedName: string; path?: string }) =>
    ipcRenderer.invoke('bim:save-project', payload),
  openBimProject: () => ipcRenderer.invoke('bim:open-project')
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
