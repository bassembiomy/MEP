/** Square supply duct route: a main duct parallel to a sheet axis, branches at 90 degrees, one duct per side of the main. */
export interface RouteTerminal {
  x: number;
  y: number;
  cfm: number;
}
export interface RouteSection {
  type: 'trunk' | 'branch';
  points: [number, number, number, number];
  cfm: number;
  /** Distance of the terminal at its end from the main duct. */
  offAxis: number;
}

/** `axis`: direction of the main duct, else the longer reach. `minBranch`: a terminal closer than this to the main duct sits on it. All in drawing units. */
export function routeOrthogonalSupply(unit: { x: number; y: number }, terminals: readonly RouteTerminal[], minBranch = 4, axis?: 'x' | 'y'): RouteSection[] {
  const u = { x: Math.round(unit.x), y: Math.round(unit.y) };
  const reach = (k: 'x' | 'y'): number => Math.max(0, ...terminals.map((d) => Math.abs(d[k] - u[k])));
  const main: 'x' | 'y' = axis ?? (reach('x') >= reach('y') ? 'x' : 'y');
  const cross = main === 'x' ? 'y' : 'x';
  const at = (along: number, off: number): [number, number] => (main === 'x' ? [u.x + along, u.y + off] : [u.x + off, u.y + along]);
  const flow = (list: readonly RouteTerminal[]): number => list.reduce((sum, t) => sum + t.cfm, 0);

  const stations = new Map<number, RouteTerminal[]>();
  for (const t of terminals) {
    const s = t[main] - u[main];
    const key = Math.abs(s) < 1 ? 0 : s;
    stations.set(key, [...(stations.get(key) ?? []), t]);
  }
  const trunks: RouteSection[] = [];
  const branches: RouteSection[] = [];
  const branch = (along: number): void => {
    for (const side of [1, -1]) {
      const row = stations.get(along)!.filter((t) => (t[cross] - u[cross]) * side > minBranch).sort((a, b) => (a[cross] - b[cross]) * side);
      let from = 0;
      row.forEach((t, i) => {
        const to = t[cross] - u[cross];
        if (Math.abs(to - from) >= 1) branches.push({ type: 'branch', points: [...at(along, from), ...at(along, to)], cfm: flow(row.slice(i)), offAxis: Math.abs(to) });
        from = to;
      });
    }
  };
  for (const side of [1, -1]) {
    const run = [...stations.keys()].filter((s) => (side === 1 ? s >= 0 : s < 0)).sort((a, b) => Math.abs(a) - Math.abs(b));
    let from = 0;
    run.forEach((s, i) => {
      if (Math.abs(s - from) >= 1) trunks.push({ type: 'trunk', points: [...at(from, 0), ...at(s, 0)], cfm: run.slice(i).reduce((sum, k) => sum + flow(stations.get(k)!), 0), offAxis: 0 });
      from = s;
      branch(s);
    });
  }
  return [...trunks, ...branches];
}
