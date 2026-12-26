/** What the coordinator hands over: clash report (page to print, table, BCF for Revit/Navisworks/Solibri) and the openings schedule. */
import { ifcGlobalId } from '../fireProtection/export/ifcWriter';
import { type BimModel, type V3, SYSTEMS } from './bimTypes';
import { type ClashGroup, clashView } from './clash';
import { up25 } from './bimSheets';
import { bimIfcId } from './ifc';
import { type BimSettings } from './bimLevels';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cell = (v: string | number): string => { const s = String(v); const t = /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s) ? `'${s}` : s; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const csv = (rows: (string | number)[][]): string => `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
const part = (c: ClashGroup, k: 'a' | 'b'): string => `${SYSTEMS[c[k].system].name}: ${c[k].family} ${c[k].type}`;
const levelName = (m: BimModel, id: string): string => m.levels.find((l) => l.id === id)?.name ?? '';

export const clashCsv = (m: BimModel, list: readonly ClashGroup[]): string => csv([
  ['No.', 'Kind', 'Level', 'Room', 'X m', 'Y m', 'Z m', 'Part 1', 'Part 1 IFC GUID', 'Part 2', 'Part 2 IFC GUID', 'Overlap or missing gap mm', 'Places', 'Status', 'What to do', 'Note'],
  ...list.map((c) => [c.tag, c.kind, levelName(m, c.levelId), c.room, ...c.at.map((v) => v.toFixed(3)), part(c, 'a'), bimIfcId(m, c.a.id), part(c, 'b'), bimIfcId(m, c.b.id), Math.round(c.depth * 1000), c.count, c.status, c.advice, c.note])
]);
export const openingsCsv = (m: BimModel): string => csv([
  ['No.', 'Level', 'In', 'X m', 'Y m', 'Centre above FFL m', 'Width mm', 'Height mm', 'Service', 'Size'],
  ...m.openings.map((o) => [o.tag, levelName(m, o.levelId), o.kind, o.x.toFixed(3), o.y.toFixed(3), o.z.toFixed(3), up25(o.w), up25(o.h), SYSTEMS[o.system].name, o.size])
]);

export function clashSvg(m: BimModel, c: ClashGroup, w = 320): string {
  const v = clashView(m, c);
  const f = w / (v.box[2] - v.box[0]);
  const h = (v.box[3] - v.box[1]) * f;
  const lines = v.lines.map((l) => { const own = l.e === c.a || l.e === c.b; return `<path d="M${l.pts.map((p) => `${((p[0] - v.box[0]) * f).toFixed(1)} ${(h - (p[1] - v.box[1]) * f).toFixed(1)}`).join('L')}" stroke="${own ? SYSTEMS[l.e.system].color : '#b8bcc4'}" stroke-width="${own ? 1.4 : 0.7}"/>`; });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h.toFixed(0)}" width="${w}" height="${h.toFixed(0)}" fill="none">${lines.join('')}<circle cx="${w / 2}" cy="${(h / 2).toFixed(1)}" r="16" stroke="#dc2626" stroke-width="2"/></svg>`;
}

/** One page that prints to PDF: summary, table by systems, then each clash with its picture. */
export function clashReportHtml(m: BimModel, list: readonly ClashGroup[], set: Pick<BimSettings, 'clearance'>, date = new Date().toISOString().slice(0, 10)): string {
  const count = (f: (c: ClashGroup) => boolean): number => list.filter(f).length;
  const pairs = new Map<string, number>();
  for (const c of list) { const k = [SYSTEMS[c.a.system].name, SYSTEMS[c.b.system].name].sort().join(' / '); pairs.set(k, (pairs.get(k) ?? 0) + 1); }
  const pictures = 150;
  const item = (c: ClashGroup, i: number): string => `<section><div>${i < pictures ? clashSvg(m, c) : ''}</div><div><h3>${c.tag} <span class="${c.kind}">${c.kind}</span> <small>${c.status}</small></h3>
<p><b>${esc(part(c, 'a'))}</b> and <b>${esc(part(c, 'b'))}</b></p>
<p>${esc(levelName(m, c.levelId))}${c.room ? `, ${esc(c.room)}` : ''}, X ${c.at[0].toFixed(2)}, Y ${c.at[1].toFixed(2)}, Z ${c.at[2].toFixed(3)} m. ${c.kind === 'hard' ? 'They overlap by' : 'The free space is short by'} ${Math.round(c.depth * 1000)} mm${c.count > 1 ? `, ${c.count} parts at this place` : ''}.</p>
<p>${esc(c.advice)}</p>${c.note ? `<p><i>${esc(c.note)}</i></p>` : ''}</div></section>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clash report - ${esc(m.name)}</title><style>
body{font:13px/1.5 Arial,sans-serif;color:#1c2430;max-width:1000px;margin:24px auto;padding:0 16px}h1{font-size:22px;margin:0}h2{font-size:16px;margin:24px 0 8px}h3{font-size:14px;margin:0 0 4px}
table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #cfd5de;padding:4px 10px;text-align:left}th{background:#f1f4f8}section{display:flex;gap:16px;border-top:1px solid #cfd5de;padding:12px 0;break-inside:avoid}section p{margin:4px 0}
svg{border:1px solid #cfd5de}span{font-size:11px;padding:1px 6px;border-radius:4px;background:#e5e7eb}.hard{background:#fecaca}.access{background:#fde68a}@media(max-width:700px){section{flex-direction:column}}</style></head><body>
<h1>Clash report</h1><p>${esc(m.name)}, ${date}</p>
<table><tr><th>Checked parts</th><th>Free gap</th><th>Overlaps</th><th>Too close</th><th>Service access</th><th>Still open</th></tr><tr><td>${m.elements.length}</td><td>${Math.round(set.clearance * 1000)} mm</td><td>${count((c) => c.kind === 'hard')}</td><td>${count((c) => c.kind === 'clearance')}</td><td>${count((c) => c.kind === 'access')}</td><td>${count((c) => c.status !== 'approved' && c.status !== 'resolved')}</td></tr></table>
${pairs.size ? `<h2>By systems</h2><table><tr><th>Systems</th><th>Clashes</th></tr>${[...pairs].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<tr><td>${esc(k)}</td><td>${n}</td></tr>`).join('')}</table>` : '<p>No clashes were found.</p>'}
<h2>How it was checked</h2><p>Every solid of every service, with its insulation, was tested against the others and against the columns and slabs. Overlaps under 2 mm are tolerance. Walls and slabs crossed by services are in the openings schedule. The plans hold no beam positions, so beams are tested as a zone at the depth given for each level.</p>
${list.length ? `<h2>Clashes</h2>${list.map(item).join('\n')}` : ''}${list.length > pictures ? `<p>Pictures are shown for the first ${pictures} clashes.</p>` : ''}
<p>A coordinator has to review each item. The report does not replace the check of a licensed engineer.</p></body></html>`;
}

/** Issues in BIM Collaboration Format 2.1; the parts are named by their GUIDs in the IFC file of the same model. */
export function clashBcf(m: BimModel, list: readonly ClashGroup[], date = new Date().toISOString().slice(0, 19)): { name: string; data: string }[] {
  const uuid = (key: string): string => {
    const hex = [0, 1, 2, 3].map((i) => { let h = 0x811c9dc5 ^ i; for (const ch of `${i}|${m.name}|${key}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193); return (h >>> 0).toString(16).padStart(8, '0'); }).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };
  const head = '<?xml version="1.0" encoding="UTF-8"?>\n';
  const stat = { new: 'Open', active: 'Active', reviewed: 'Active', approved: 'Closed', resolved: 'Resolved' };
  const xyz = (p: V3): string => `<X>${p[0].toFixed(4)}</X><Y>${p[1].toFixed(4)}</Y><Z>${p[2].toFixed(4)}</Z>`;
  const S = Math.SQRT1_2;
  return [
    { name: 'bcf.version', data: `${head}<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>` },
    { name: 'project.bcfp', data: `${head}<ProjectExtension><Project ProjectId="${uuid('project')}"><Name>${esc(m.name)}</Name></Project><ExtensionSchema/></ProjectExtension>` },
    ...list.flatMap((c, i) => {
      const t = uuid(c.key);
      const v = uuid(`view ${c.key}`);
      const title = `${c.tag} ${part(c, 'a')} / ${part(c, 'b')}`;
      // looking down at 35 degrees from the south east, 3 m away
      const back: V3 = [0.8192 * S, -0.8192 * S, 0.5736];
      return [
        { name: `${t}/markup.bcf`, data: `${head}<Markup><Header><File IfcProject="${ifcGlobalId(`bim|${m.name}|project`)}" isExternal="true"><Filename>model.ifc</Filename><Date>${date}Z</Date></File></Header><Topic Guid="${t}" TopicType="Clash" TopicStatus="${stat[c.status]}"><Title>${esc(title)}</Title><Index>${i + 1}</Index><CreationDate>${date}Z</CreationDate><CreationAuthor>MEP</CreationAuthor><Description>${esc(`${levelName(m, c.levelId)} ${c.room}. ${c.advice}`)}</Description></Topic>${c.note ? `<Comment Guid="${uuid(`note ${c.key}`)}"><Date>${date}Z</Date><Author>MEP</Author><Comment>${esc(c.note)}</Comment></Comment>` : ''}<Viewpoints Guid="${v}"><Viewpoint>viewpoint.bcfv</Viewpoint></Viewpoints></Markup>` },
        { name: `${t}/viewpoint.bcfv`, data: `${head}<VisualizationInfo Guid="${v}"><Components><Selection>${[c.a, c.b].map((e) => `<Component IfcGuid="${bimIfcId(m, e.id)}"/>`).join('')}</Selection><Visibility DefaultVisibility="true"/></Components><PerspectiveCamera><CameraViewPoint>${xyz(c.at.map((q, k) => q + 3 * back[k]) as V3)}</CameraViewPoint><CameraDirection>${xyz(back.map((q) => -q) as V3)}</CameraDirection><CameraUpVector>${xyz([-0.5736 * S, 0.5736 * S, 0.8192])}</CameraUpVector><FieldOfView>60</FieldOfView></PerspectiveCamera></VisualizationInfo>` }
      ];
    })
  ];
}
