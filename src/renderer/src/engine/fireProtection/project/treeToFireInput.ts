import type { DesignCheck, FireDesignInput, FloorLevel, ExtinguisherZoneInput, StandpipeLocation } from '../fpTypes';
import { DEFAULT_FIRE_INPUT } from '../defaults';
import type { FloorDemandCase } from '../fpTypes';
import type { FireProject, FireSystem } from './fireProjectTypes';
import { resolveLevel } from './fireProjectModel';
import { extinguisherCoverage, levelExtinguishers, roomZoneInput } from '../floor/extinguisherLayout';
import { polygonArea, polygonAreaM2, polygonBounds } from './levelGeometry';
import { givenPumpRoomDims, resolveTankPlacement, roomPolygonUnits, suctionRoute, tankPolygonUnits } from './pumpRoomPlacement';
import { findRoomType, mostDemandingHazard } from './roomTypes';


function stairLabel(tag: string): string {
  const m = /(\d+)\s*$/.exec(tag);
  return 'Stair ' + (m ? m[1] : tag);
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Derives the NFPA engine input from the project tree. */
export function treeToFireInput(p: FireProject): FireDesignInput {
  if (p.levels.length === 0) return p.settings;

  const input: FireDesignInput = {
    ...structuredClone(p.settings),
    projectName: p.info.name,
    projectNumber: p.info.number,
    designer: p.info.designer,
    buildingSprinklered: p.building.sprinklered
  };

  const resolved = p.levels.map((l) => ({ L: l, R: resolveLevel(p, l.id) }));
  const hasStandpipe = resolved.some(({ R }) => R.systems.some((s) => s.kind === 'standpipe'));
  const hasSprinklerSystem = resolved.some(({ R }) => R.systems.some((s) => s.kind === 'sprinkler'));

  const floors: FloorLevel[] = resolved.map(({ L, R }) => {
    const mpu = R.drawing?.metresPerUnit ?? 0.001;
    const areaM2 = R.rooms.reduce((a, r) => a + polygonAreaM2(r.polygon, mpu), 0);
    const counts = new Map<string, { n: number; label: string }>();
    for (const r of R.rooms) {
      const label = findRoomType(r.roomTypeId)?.label ?? r.name;
      const key = r.roomTypeId;
      const e = counts.get(key);
      if (e) e.n++;
      else counts.set(key, { n: 1, label });
    }
    let usage = 'Unoccupied';
    let best = 0;
    for (const e of counts.values()) {
      if (e.n > best) {
        best = e.n;
        usage = e.label;
      }
    }
    return {
      id: L.id,
      name: L.name,
      elevationM: L.elevationM,
      floorToFloorM: L.floorToFloorM,
      isRoof: L.isRoof,
      areaM2,
      usage,
      sprinklered: R.rooms.some((r) => r.protection === 'sprinkler'),
      hoseConnection: hasStandpipe && R.stairAreas.length > 0
    };
  });

  const prLevel = p.pumpRoom.levelId ? p.levels.find((l) => l.id === p.pumpRoom.levelId) : undefined;
  const givenRoom = givenPumpRoomDims(p);
  input.building = {
    floors,
    pumpRoomFloorElevationM:
      p.building.pumpRoomFloorElevationM ?? (givenRoom && prLevel ? prLevel.elevationM : Math.min(...p.levels.map((l) => l.elevationM))),
    roofSlopeLessThan4in12: p.building.roofSlopeLessThan4in12,
    fireDeptAccessElevationM: p.building.fireDeptAccessElevationM
  };

  const sprinklerHazards = resolved.flatMap(({ R }) => R.rooms.filter((r) => r.protection === 'sprinkler').map((r) => r.hazard));
  input.hazard = mostDemandingHazard(sprinklerHazards) ?? p.settings.hazard;

  // Standpipes
  const standpipes: Extract<FireSystem, { kind: 'standpipe' }>[] = [];
  for (const { R } of resolved) for (const s of R.systems) if (s.kind === 'standpipe') standpipes.push(s);
  if (standpipes.length === 0) {
    input.standpipeClass = 'none';
    input.standpipeCount = 0;
    delete input.standpipeDesign;
  } else {
    const first = standpipes[0];
    const baseDesign = p.settings.standpipeDesign ?? DEFAULT_FIRE_INPUT.standpipeDesign!;
    const runs = new Map(baseDesign.locations.map((l) => [l.tag, l.horizontalRunToPumpM]));
    const byTag = new Map<string, StandpipeLocation>();
    for (const { R } of resolved) {
      for (const st of R.stairAreas) {
        const e = byTag.get(st.tag);
        if (e) e.servesRoof = e.servesRoof || st.servesRoof;
        else
          byTag.set(st.tag, {
            tag: st.tag,
            location: stairLabel(st.tag),
            horizontalRunToPumpM: runs.get(st.tag) ?? 30,
            servesRoof: st.servesRoof
          });
      }
    }
    const locations = [...byTag.values()];
    input.standpipeClass = first.standpipeClass;
    input.standpipeDesign = {
      ...baseDesign,
      systemType: first.systemType,
      combinedWithSprinklers: hasSprinklerSystem,
      locations
    };
    input.standpipeCount = locations.length;
  }

  // Extinguishers: one zone per room; the level layout (walking-distance placement on the real polygons) supplies the units
  const zones: ExtinguisherZoneInput[] = [];
  const layoutChecks: DesignCheck[] = [];
  const checkedOwners = new Set<string>();
  for (const { L, R } of resolved) {
    if (!R.systems.some((s) => s.kind === 'extinguishers')) continue;
    const mpu = R.drawing?.metresPerUnit ?? 0.001;
    const units = levelExtinguishers(p, L.id);
    const cov = extinguisherCoverage(p, L.id);
    if (!checkedOwners.has(R.ownerId)) {
      // the level checks of an owner level are reported once (covered levels repeat its layout)
      checkedOwners.add(R.ownerId);
      for (const c of cov.checks) layoutChecks.push({ ...c, id: `${c.id}:${R.ownerId}` });
    }
    const gaps = cov.gaps;
    for (const room of R.rooms) {
      const z = roomZoneInput(room, mpu, L.id, 'Z' + (zones.length + 1));
      if (room.polygon.length >= 6) {
        const b = polygonBounds(room.polygon);
        const pm: number[] = [];
        for (let i = 0; i + 1 < room.polygon.length; i += 2) pm.push(round3((room.polygon[i] - b.minX) * mpu), round3((room.polygon[i + 1] - b.minY) * mpu));
        z.polygonM = pm;
        z.originM = { x: round3(b.minX * mpu), y: round3(b.minY * mpu) };
        z.placed = units
          .filter((u) => u.roomId === room.id)
          .map((u) => ({ tag: u.tag, unitId: u.unitId, xM: round3((u.x - b.minX) * mpu), yM: round3((u.y - b.minY) * mpu) }));
        const rg = gaps.filter((q) => q.roomId === room.id);
        if (rg.length > 0) z.gapsM = rg.map((q) => ({ xM: round3((q.x - b.minX) * mpu), yM: round3((q.y - b.minY) * mpu), wM: round3(q.w * mpu), hM: round3(q.h * mpu) }));
      }
      zones.push(z);
    }
  }
  if (zones.length === 0 && !resolved.some(({ R }) => R.systems.some((s) => s.kind === 'extinguishers'))) {
    delete input.extinguishers;
  } else {
    input.extinguishers = { ...(input.extinguishers ?? {}), zones, ...(layoutChecks.length > 0 ? { layoutChecks } : {}) };
  }

  // Pump room and tank drawn on the levels (NFPA 20 / NFPA 22 fit into the drawn areas)
  if (givenRoom) input.givenPumpRoom = givenRoom;
  if (givenRoom && p.pumpRoom.levelId) {
    // the drawn outline (level millimetres, aligned) is kept by the engine; the fit chooses the tank wall edge and the pose
    const mpu = (prLevel ? resolveLevel(p, prLevel.id).drawing?.metresPerUnit : undefined) ?? 0.001;
    const toMm = (pts: [number, number][]): [number, number][] => pts.map(([x, y]) => [x * mpu * 1000, y * mpu * 1000]);
    const poly = roomPolygonUnits(p);
    const tankPoly = tankPolygonUnits(p);
    if (poly) {
      input.pumpRoomOutline = {
        polygonMm: toMm(poly),
        tankWallEdge: p.pumpRoom.tankWallEdge,
        ...(tankPoly ? { tankPolygonMm: toMm(tankPoly) } : {}),
        ...(p.pumpRoom.layoutPose ? { pose: p.pumpRoom.layoutPose } : {}),
        mirror: p.pumpRoom.mirror,
        overrides: p.pumpRoom.overrides
      };
    }
  }
  const tank = p.tank;
  const tankLevel = tank ? p.levels.find((l) => l.id === tank.levelId) : undefined;
  if (tank && tankLevel) {
    const tankMpu = resolveLevel(p, tankLevel.id).drawing?.metresPerUnit ?? 0.001;
    input.givenTank = {
      footprintLengthM: tank.rect.lengthM,
      footprintWidthM: tank.rect.widthM,
      availableHeightM: Math.round((tank.availableHeightM ?? tankLevel.floorToFloorM - 0.3) * 1000) / 1000,
      material: tank.materialOverride ?? 'auto',
      ...(tank.polygon && tank.polygon.length >= 6
        ? { footprintAreaM2: Math.round(Math.abs(polygonArea(tankPolygonUnits(p)!.flatMap(([x, y]) => [x, y]))) * (tankMpu * tankMpu) * 1e6) / 1e6 }
        : {})
    };
    input.tankPlacement = resolveTankPlacement(p);
    input.twoCompartments = tank.compartments === 2;
    if (prLevel && givenRoom) {
      input.tankFloorAbovePumpRoomFloorM = Math.round((tankLevel.elevationM + tank.floorOffsetM - prLevel.elevationM) * 1000) / 1000;
      const route = suctionRoute(p);
      if (route && !route.adjacent) input.suctionExtra = { lengthFt: route.lengthM * 3.28084, elbows90: route.elbows90 };
    }
  }

  // Real floor demands from generated floor piping (sub-project 3)
  const cases: FloorDemandCase[] = [];
  let partial = false;
  for (const { L, R } of resolved) {
    const owner = p.levels.find((o) => o.id === R.ownerId) ?? L;
    const fp = owner.generated.floorPiping;
    const fresh = !!fp && !owner.generated.stale && owner.status === 'finished';
    if (!fresh) {
      if (R.rooms.some((r) => r.protection === 'sprinkler')) partial = true;
      continue;
    }
    for (const s of fp!.systems) {
      const fv = s.nodes.find((n) => n.kind === 'fcva');
      const sys = owner.systems.find((x) => x.id === s.systemId);
      cases.push({
        levelName: L.name,
        systemName: sys?.name ?? s.systemId,
        fvElevationM: L.elevationM + (fv?.elevM ?? 0),
        flowGpm: s.calc.flowAtFvGpm,
        pressureAtFvPsi: s.calc.pressureAtFvPsi,
        densityGpmFt2: s.calc.densityGpmFt2,
        designAreaFt2: s.calc.designAreaFt2,
        coverageFt2: s.remoteArea.coverageFt2,
        flowingHeads: s.calc.flowingHeads,
        minHeadFlowGpm: s.calc.minHeadFlowGpm,
        remoteHeadPressurePsi: s.calc.remoteHeadPressurePsi,
        rows: s.calc.rows
      });
    }
  }
  if (cases.length > 0) input.floorDemand = { cases, partial };

  // Series booster sets of the pressure zones above the first (fresh system riser of a finished project only)
  const sr = p.generated.riser;
  if (sr && !p.generated.stale && p.status === 'finished' && sr.zones.length > 1) {
    input.mainZoneDemandPsi = sr.zones[0].demandPsiAtPump;
    input.boosterZones = sr.zones.slice(1).map((z, k) => {
      const below = sr.zones.slice(0, k + 1);
      return {
        zoneIndex: z.index,
        zoneName: z.name,
        ratedFlowGpm: z.pump.ratedFlowGpm,
        ratedNetPressurePsi: z.pump.ratedNetPressurePsi,
        netBelowPsi: below.reduce((a, q) => a + q.pump.ratedNetPressurePsi, 0),
        churnBelowPsi: below.reduce((a, q) => a + q.pump.churnPressurePsi, 0),
        levelNames: z.levelIds.map((id) => p.levels.find((l) => l.id === id)?.name ?? id)
      };
    });
  }

  return input;
}
