import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useFireProtectionStore } from '../store/fireProtectionStore'
import { useFireProjectStore, projectDrawingExtras } from '../store/fireProjectStore'
import { buildExportPackage, cleanFileName } from '../engine/fireProtection/export/exportPackage'
import { makeZip } from '../engine/fireProtection/export/zipWriter'
import { SheetViewer } from './SheetViewer'

export const DrawingPreview: React.FC = () => {
  const view = useFireProtectionStore(
    useShallow((s) => ({
      drawing: s.drawing,
      activeSheet: s.activeSheet,
      setActiveSheet: s.setActiveSheet,
      projectName: s.input.projectName
    }))
  )
  return (
    <SheetViewer
      {...view}
      prefix="FP"
      packageTitle="Sheet set DXF, one DXF per level with background, IFC model and README in one zip"
      buildPackage={() => {
        const project = useFireProjectStore.getState().project
        const result = useFireProtectionStore.getState().result
        const name = cleanFileName(project.info.number || project.info.name || 'PROJECT')
        return {
          name: `FP_${name}_package.zip`,
          data: makeZip(buildExportPackage(project, result, projectDrawingExtras(project)))
        }
      }}
    />
  )
}
