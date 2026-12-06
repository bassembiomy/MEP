import { LibreDwg, Dwg_File_Type, createModule } from '@mlightcad/libredwg-web';
import { ParsedDxf } from './dxfParser';
import { dwgDatabaseToParsed } from './cad/dwgDatabase';
import wasmUrl from '../../../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm?url';

let libredwgInstance: any = null;

async function getLibreDwgInstance() {
  if (!libredwgInstance) {
    // Let Vite manage the WASM binary URL dynamically in both dev and production
    const wasmInstance = await createModule({
      locateFile: () => wasmUrl
    });
    libredwgInstance = LibreDwg.createByWasmInstance(wasmInstance);
  }
  return libredwgInstance;
}

/** Read a DWG file with libredwg (wasm); geometry mapping / block explosion lives in cad/dwgDatabase.ts. */
export async function parseDwgBuffer(uint8Array: Uint8Array): Promise<ParsedDxf> {
  const libredwg = await getLibreDwgInstance();

  const dwgData = libredwg.dwg_read_data(uint8Array, Dwg_File_Type.DWG);
  if (!dwgData) {
    throw new Error('Failed to parse DWG binary data.');
  }

  try {
    return dwgDatabaseToParsed(libredwg.convert(dwgData));
  } finally {
    libredwg.dwg_free(dwgData);
  }
}
