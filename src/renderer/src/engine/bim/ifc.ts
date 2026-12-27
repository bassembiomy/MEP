/** IFC4 file of the model for Revit, Navisworks, ArchiCAD and BIM viewers: storeys, types, systems, property sets, real solids. */
import { ifcGlobalId, stepReal, stepString } from '../fireProtection/export/ifcWriter';
import { jointsOf } from './continuity';
import { type BimElement, type BimModel, type Category, type Part, type SystemId, type V3, SYSTEMS, boundsOf, dist3 } from './bimTypes';
import { partMesh } from './mesh';
import { cleanLoop } from './geom2';

const ENTITY: Record<Category, [string, string]> = {
  duct: ['IFCDUCTSEGMENT', '.RIGIDSEGMENT.'], 'flex-duct': ['IFCDUCTSEGMENT', '.FLEXIBLESEGMENT.'], 'duct-fitting': ['IFCDUCTFITTING', '.USERDEFINED.'], damper: ['IFCDAMPER', '.BALANCINGDAMPER.'],
  'air-terminal': ['IFCAIRTERMINAL', '.DIFFUSER.'], unit: ['IFCUNITARYEQUIPMENT', '.USERDEFINED.'], 'outdoor-unit': ['IFCUNITARYEQUIPMENT', '.USERDEFINED.'],
  pipe: ['IFCPIPESEGMENT', '.RIGIDSEGMENT.'], 'pipe-fitting': ['IFCPIPEFITTING', '.USERDEFINED.'], valve: ['IFCVALVE', '.USERDEFINED.'], sprinkler: ['IFCFIRESUPPRESSIONTERMINAL', '.SPRINKLER.'],
  nozzle: ['IFCFIRESUPPRESSIONTERMINAL', '.USERDEFINED.'], extinguisher: ['IFCFIRESUPPRESSIONTERMINAL', '.USERDEFINED.'], pump: ['IFCPUMP', '.USERDEFINED.'], tank: ['IFCTANK', '.STORAGE.'],
  equipment: ['IFCUNITARYEQUIPMENT', '.USERDEFINED.'], fixture: ['IFCSANITARYTERMINAL', '.USERDEFINED.'], drain: ['IFCWASTETERMINAL', '.FLOORWASTE.'], chamber: ['IFCDISTRIBUTIONCHAMBERELEMENT', '.INSPECTIONCHAMBER.'],
  support: ['IFCDISCRETEACCESSORY', '.USERDEFINED.'], wall: ['IFCBUILDINGELEMENTPROXY', '.NOTDEFINED.'], column: ['IFCCOLUMN', '.COLUMN.'], slab: ['IFCSLAB', '.FLOOR.']
};
const SYSTEM_TYPE: Partial<Record<SystemId, string>> = {
  SUPPLY: '.AIRCONDITIONING.', RETURN: '.VENTILATION.', REFRIGERANT: '.REFRIGERATION.', SPRINKLER: '.FIREPROTECTION.', STANDPIPE: '.FIREPROTECTION.', AGENT: '.FIREPROTECTION.', 'FIRE-PUMP': '.FIREPROTECTION.',
  'COLD-WATER': '.DOMESTICCOLDWATER.', 'HOT-WATER': '.DOMESTICHOTWATER.', DRAINAGE: '.DRAINAGE.', 'GARAGE-DRAIN': '.DRAINAGE.', STORM: '.STORMWATER.', CONDENSATE: '.CONDENSATEWATER.', 'CHILLED-WATER': '.CHILLEDWATER.', SANITARY: '.SEWAGE.'
};

/** GUID of a part in the IFC file; the clash report and BCF use the same. */
export const bimIfcId = (m: Pick<BimModel, 'name'>, id: string): string => ifcGlobalId(`bim|${m.name}|${id}`);

export function writeBimIfc(m: BimModel, timestamp = new Date().toISOString().slice(0, 19)): string {
  const rows: string[] = [];
  const add = (type: string, ...args: (string | number)[]): string => `#${rows.push(`#${rows.length + 1}=${type}(${args.join(',')});`)}`;
  const text = stepString;
  const n = (v: number): string => stepReal(v);
  const id = (key: string): string => `'${bimIfcId(m, key)}'`;
  const pt = (p: V3): string => add('IFCCARTESIANPOINT', `(${p.map(n).join(',')})`);
  const pt2 = (p: readonly number[]): string => add('IFCCARTESIANPOINT', `(${n(p[0])},${n(p[1])})`);
  const dir = (p: V3): string => add('IFCDIRECTION', `(${p.map(n).join(',')})`);

  const person = add('IFCPERSON', '$', '$', text('MEP designer'), '$', '$', '$', '$', '$');
  const org = add('IFCORGANIZATION', '$', text('MEP designer'), '$', '$', '$');
  const po = add('IFCPERSONANDORGANIZATION', person, org, '$');
  const app = add('IFCAPPLICATION', org, text('1.0'), text('MEP design application'), text('MEP'));
  const owner = add('IFCOWNERHISTORY', po, app, '$', '.ADDED.', '$', '$', '$', Math.floor(Date.parse(`${timestamp}Z`) / 1000) || 0);
  const units = add('IFCUNITASSIGNMENT', `(${[add('IFCSIUNIT', '*', '.LENGTHUNIT.', '$', '.METRE.'), add('IFCSIUNIT', '*', '.AREAUNIT.', '$', '.SQUARE_METRE.'), add('IFCSIUNIT', '*', '.VOLUMEUNIT.', '$', '.CUBIC_METRE.'), add('IFCSIUNIT', '*', '.PLANEANGLEUNIT.', '$', '.RADIAN.')].join(',')})`);
  const O = pt([0, 0, 0]);
  const Z = dir([0, 0, 1]);
  const X = dir([1, 0, 0]);
  const world = add('IFCAXIS2PLACEMENT3D', O, Z, X);
  const ctx = add('IFCGEOMETRICREPRESENTATIONCONTEXT', '$', text('Model'), 3, '1.E-05', world, '$');
  const body = add('IFCGEOMETRICREPRESENTATIONSUBCONTEXT', text('Body'), text('Model'), '*', '*', '*', '*', ctx, '$', '.MODEL_VIEW.', '$');
  const project = add('IFCPROJECT', id('project'), owner, text(m.name), '$', '$', '$', '$', `(${ctx})`, units);
  const P0 = add('IFCLOCALPLACEMENT', '$', world);
  const site = add('IFCSITE', id('site'), owner, text('Site'), '$', '$', P0, '$', '$', '.ELEMENT.', '$', '$', '$', '$', '$');
  const building = add('IFCBUILDING', id('building'), owner, text(m.name), '$', '$', P0, '$', '$', '.ELEMENT.', '$', '$', '$');
  add('IFCRELAGGREGATES', id('r1'), owner, '$', '$', project, `(${site})`);
  add('IFCRELAGGREGATES', id('r2'), owner, '$', '$', site, `(${building})`);
  const storeys = new Map(m.levels.map((l) => {
    const place = add('IFCLOCALPLACEMENT', P0, add('IFCAXIS2PLACEMENT3D', pt([0, 0, l.elev]), Z, X));
    return [l.id, { ref: add('IFCBUILDINGSTOREY', id(`storey ${l.id}`), owner, text(l.name), '$', '$', place, '$', '$', '.ELEMENT.', n(l.elev)), place, elev: l.elev, items: [] as string[] }];
  }));
  add('IFCRELAGGREGATES', id('r3'), owner, '$', '$', building, `(${[...storeys.values()].map((q) => q.ref).join(',')})`);

  const styles = new Map(Object.entries(SYSTEMS).map(([k, v]) => {
    const c = [1, 3, 5].map((i) => n(parseInt(v.color.slice(i, i + 2), 16) / 255));
    const color = add('IFCCOLOURRGB', '$', ...c);
    const shade = add('IFCSURFACESTYLERENDERING', color, k === 'WALL' || k === 'SLAB' ? '0.6' : '0.', '$', '$', '$', '$', '$', '$', '.NOTDEFINED.');
    return [k, add('IFCSURFACESTYLE', text(v.name), '.BOTH.', `(${shade})`)];
  }));
  const circles = new Map<number, string>();
  const solid = (p: Part, dz: number): string | null => {
    if (p.k === 'prism' && !p.zb && !p.zt) {
      const pts = cleanLoop(p.pts);
      if (pts.length < 3 || p.z1 - p.z0 < 1e-4) return null;
      const refs = pts.map(pt2);
      const profile = add('IFCARBITRARYCLOSEDPROFILEDEF', '.AREA.', '$', add('IFCPOLYLINE', `(${[...refs, refs[0]].join(',')})`));
      return add('IFCEXTRUDEDAREASOLID', profile, add('IFCAXIS2PLACEMENT3D', pt([0, 0, p.z0 - dz]), '$', '$'), Z, n(p.z1 - p.z0));
    }
    if (p.k === 'rod' && (p.r2 === undefined || Math.abs(p.r2 - p.r) < 1e-6)) {
      const l = dist3(p.a, p.b);
      if (l < 1e-4) return null;
      const r = Math.round(p.r * 1e5) / 1e5;
      if (!circles.has(r)) circles.set(r, add('IFCCIRCLEPROFILEDEF', '.AREA.', '$', '$', n(r)));
      const w: V3 = [(p.b[0] - p.a[0]) / l, (p.b[1] - p.a[1]) / l, (p.b[2] - p.a[2]) / l];
      const h: V3 = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      return add('IFCEXTRUDEDAREASOLID', circles.get(r)!, add('IFCAXIS2PLACEMENT3D', pt([p.a[0], p.a[1], p.a[2] - dz]), dir(w), dir(h)), Z, n(l));
    }
    const q = partMesh(p, 16);
    if (!q.faces.length) return null;
    const list = add('IFCCARTESIANPOINTLIST3D', `(${q.v.map((v) => `(${n(v[0])},${n(v[1])},${n(v[2] - dz)})`).join(',')})`);
    return add('IFCPOLYGONALFACESET', list, '.T.', `(${q.faces.map((f) => add('IFCINDEXEDPOLYGONALFACE', `(${f.map((i) => i + 1).join(',')})`)).join(',')})`, '$');
  };

  const bySystem = new Map<string, string[]>();
  const made = new Map<string, { ref: string; st: NonNullable<ReturnType<typeof storeys.get>> }>();
  const byType = new Map<string, { e: BimElement; list: string[] }>();
  for (const e of m.elements) {
    const st = storeys.get(e.levelId)!;
    const parts = e.parts.map((p) => solid(p, st.elev)).filter((q): q is string => q !== null);
    if (!parts.length) continue;
    // a representation holds one kind of solid
    const kind = parts.map((r) => (rows[Number(r.slice(1)) - 1].includes('IFCPOLYGONALFACESET') ? 'Tessellation' : 'SweptSolid'));
    const reps = (['SweptSolid', 'Tessellation'] as const).flatMap((k) => { const list = parts.filter((_, i) => kind[i] === k); return list.length ? [add('IFCSHAPEREPRESENTATION', body, text('Body'), text(k), `(${list.join(',')})`)] : []; });
    for (const p of parts) add('IFCSTYLEDITEM', p, `(${styles.get(e.system)!})`, '$');
    const shape = add('IFCPRODUCTDEFINITIONSHAPE', '$', '$', `(${reps.join(',')})`);
    const [entity, predefined] = ENTITY[e.cat];
    const tag = String(e.props?.Tag || e.props?.Mark || e.id);
    const extra = entity === 'IFCBUILDINGELEMENTPROXY' ? '$' : predefined;
    const ref = add(entity, id(e.id), owner, text(`${e.family} ${e.type}`), '$', text(e.family), st.place, shape, text(tag), extra);
    st.items.push(ref);
    made.set(e.id, { ref, st });
    if (e.disc !== 'BUILDING' && e.cat !== 'support') bySystem.set(e.system, [...(bySystem.get(e.system) ?? []), ref]);
    const key = `${entity}|${e.family}|${e.type}`;
    (byType.get(key) ?? byType.set(key, { e, list: [] }).get(key)!).list.push(ref);
    const b = boundsOf(e.parts);
    const props: [string, string | number][] = [['System', SYSTEMS[e.system].name], ['Size', e.type], ['Bottom elevation m', b[2]], ['Top elevation m', b[5]], ...(e.ins ? [['Insulation mm', e.ins * 1000] as [string, number]] : []), ['Reference', e.ref], ...Object.entries(e.props ?? {}).filter(([k, v]) => v !== '' && !k.startsWith('Cut '))];
    const refs = props.map(([k, v]) => add('IFCPROPERTYSINGLEVALUE', text(k), '$', typeof v === 'number' ? `IFCREAL(${n(v)})` : `IFCLABEL(${text(String(v).slice(0, 250))})`, '$'));
    add('IFCRELDEFINESBYPROPERTIES', id(`pr ${e.id}`), owner, '$', '$', `(${ref})`, add('IFCPROPERTYSET', id(`ps ${e.id}`), owner, text('MEP_Coordination'), '$', `(${refs.join(',')})`));
  }
  for (const [key, { e, list }] of byType) {
    const [entity, predefined] = ENTITY[e.cat];
    const t = add(`${entity}TYPE`, id(`type ${key}`), owner, text(`${e.family}: ${e.type}`), text(e.ref.slice(0, 250)), '$', '$', '$', '$', text(e.family), predefined);
    add('IFCRELDEFINESBYTYPE', id(`rt ${key}`), owner, '$', '$', `(${list.join(',')})`, t);
  }
  // ports where the parts meet: another program can follow a system from the source to the fixture
  const ports = new Map<string, string[]>();
  jointsOf(m).forEach(({ a, b, at }, i) => {
    const [p, q] = [a, b].map((e, k) => {
      const own = made.get(e.id);
      if (!own) return null;
      const place = add('IFCLOCALPLACEMENT', own.st.place, add('IFCAXIS2PLACEMENT3D', pt([at[0], at[1], at[2] - own.st.elev]), '$', '$'));
      const type = /^(SUPPLY|RETURN)$/.test(e.system) || a.cat.includes('duct') || b.cat.includes('duct') ? '.DUCT.' : '.PIPE.';
      const port = add('IFCDISTRIBUTIONPORT', id(`port ${i} ${k}`), owner, text(`Port ${i + 1}${k ? 'b' : 'a'}`), '$', '$', place, '$', '.SOURCEANDSINK.', type, SYSTEM_TYPE[e.system] ?? '.NOTDEFINED.');
      (ports.get(own.ref) ?? ports.set(own.ref, []).get(own.ref)!).push(port);
      return port;
    });
    if (p && q) add('IFCRELCONNECTSPORTS', id(`joint ${i}`), owner, '$', '$', p, q, '$');
  });
  for (const [ref, list] of ports) add('IFCRELNESTS', id(`nest ${ref}`), owner, '$', '$', ref, `(${list.join(',')})`);
  for (const [k, list] of bySystem) {
    const sys = add('IFCDISTRIBUTIONSYSTEM', id(`sys ${k}`), owner, text(SYSTEMS[k as SystemId].name), '$', '$', '$', SYSTEM_TYPE[k as SystemId] ?? '.NOTDEFINED.');
    add('IFCRELASSIGNSTOGROUP', id(`rg ${k}`), owner, '$', '$', `(${list.join(',')})`, '$', sys);
    add('IFCRELSERVICESBUILDINGS', id(`rb ${k}`), owner, '$', '$', sys, `(${building})`);
  }
  for (const [k, q] of storeys) if (q.items.length) add('IFCRELCONTAINEDINSPATIALSTRUCTURE', id(`rc ${k}`), owner, '$', '$', `(${q.items.join(',')})`, q.ref);
  return ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('ViewDefinition [DesignTransferView]'),'2;1');", `FILE_NAME('model.ifc','${timestamp}',(''),(''),'MEP','MEP','');`, "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;', ...rows, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\r\n');
}
