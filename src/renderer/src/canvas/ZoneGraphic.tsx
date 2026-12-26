/** One room on the HVAC canvas with its line sets, ducts, air devices and units. It is drawn again only when something of this room changes. */
import React, { memo } from 'react';
import { Circle, Group, Line, Text } from 'react-konva';
import { CONDENSER, freeReturnFace, mmPerPixel, refrigerantRoute, terminalWidthMm, unitPart, unitShape, unitTurn, wallTurn } from '../engine/hvacDrawing/components';
import { isReturn, outdoorUnitsOf, unitTerminals, unitsOf } from '../engine/hvacDrawing/tags';
import { pixelsPerFoot } from '../engine/units';
import type { AnnotationVisibility, ProjectMetadata, Zone } from '../store/projectStore';
import { PartSymbol, ZoneDucts } from './HvacParts';
import type { useHvacMove } from './useHvacMove';
import { symbolScale } from './zoneLabels';

type Move = ReturnType<typeof useHvacMove>;
interface Props {
  zone: Zone;
  isSelected: boolean;
  project: ProjectMetadata;
  stageScale: number;
  lodTier: 1 | 2 | 3 | 4;
  annotationVisibility: AnnotationVisibility;
  handlers: Move['handlers'];
  onSelect: (id: string) => void;
}

export const ZoneGraphic = memo(function ZoneGraphic({ zone, isSelected, project, stageScale, lodTier, annotationVisibility, handlers, onSelect }: Props): React.JSX.Element {
  const symScale = symbolScale(project, stageScale);
  const getStrokeWidth = (physicalWidth: number, minPixels = 1.2): number => Math.max(physicalWidth, minPixels / stageScale);
  return (
    <Group>
      {/* Zone Area Polygon */}
      <Line
        points={zone.points}
        closed
        fill={isSelected ? 'rgba(59, 130, 246, 0.18)' : 'rgba(255, 255, 255, 0.03)'}
        stroke={isSelected ? '#3b82f6' : '#525252'}
        strokeWidth={getStrokeWidth(isSelected ? 2.5 : 1.2, isSelected ? 2.5 : 1.5)}
        onClick={() => onSelect(zone.id)}
        onTap={() => onSelect(zone.id)}
      />

      {/* Refrigerant line sets */}
      {(() => {
        const unitList = unitsOf(zone);

        const outdoorList = zone.systemType === 'packaged' ? [] : outdoorUnitsOf(zone);

        if (unitList.length === 0 && outdoorList.length === 0) return null;

        return (
          <Group>
            {/* Copper Line Set for each pair of indoor unit and outdoor ACU */}
            {annotationVisibility.refrigerantPiping && outdoorList.length > 0 && unitList.map((uPos, uIdx) => {
              const oPos = outdoorList[uIdx] || outdoorList[0];
              const piping = refrigerantRoute(zone, oPos, [uPos], project);

              return (
                <Group key={`piping-set-${zone.id}-${uIdx}`}>
                  {piping.segments.map((seg, sIdx) => (
                    <Line
                      key={`ref-seg-${zone.id}-${uIdx}-${sIdx}`}
                      points={seg}
                      stroke="#f97316"
                      strokeWidth={1.8 / stageScale}
                      lineCap="round"
                      lineJoin="round"
                    />
                  ))}

                  {/* Yellow Circular Isolator Tag (R) along pipe */}
                  {piping.isolatorPos && (
                    <Group x={piping.isolatorPos.x} y={piping.isolatorPos.y}>
                      <Circle
                        x={0}
                        y={0}
                        radius={5.5 * Math.min(1.8, symScale)}
                        fill="#facc15"
                        stroke="#000000"
                        strokeWidth={getStrokeWidth(0.8, 0.8)}
                      />
                      <Text
                        x={-3 * Math.min(1.8, symScale)}
                        y={-4 * Math.min(1.8, symScale)}
                        text="R"
                        fontSize={6 * Math.min(1.8, symScale)}
                        fill="#000000"
                        fontStyle="bold"
                      />
                    </Group>
                  )}
                </Group>
              );
            })}

          </Group>
        );
      })()}

      <ZoneDucts zone={zone} project={project} stageScale={stageScale} showDucts={annotationVisibility.ducts} showCentres={annotationVisibility.ductCenterlines} detailed={lodTier >= 2} />

      {/* Return grille in the casing of floor standing units without a return duct */}
      {annotationVisibility.diffusers && unitsOf(zone).map((u, i) => (zone.freeReturn?.includes(i) ? (
        <Line
          key={`free-return-${i}`}
          points={freeReturnFace(zone, u).flatMap(([x, y]) => [u.x + x / mmPerPixel(project), u.y - y / mmPerPixel(project)])}
          closed
          stroke="#e879f9"
          fill="rgba(232, 121, 249, 0.35)"
          strokeWidth={getStrokeWidth(1, 1.5)}
          listening={false}
        />
      ) : null))}

      {/* Supply grille of units that blow straight into a small room */}
      {annotationVisibility.diffusers && unitsOf(zone).map((u, i) => (zone.freeSupply ? (
        <Line
          key={`free-supply-${i}`}
          points={freeReturnFace(zone, u, true).flatMap(([x, y]) => [u.x + x / mmPerPixel(project), u.y - y / mmPerPixel(project)])}
          closed
          stroke="#4ade80"
          fill="rgba(74, 222, 128, 0.35)"
          strokeWidth={getStrokeWidth(1, 1.5)}
          listening={false}
        />
      ) : null))}

      {/* Diffusers / Terminals Placement */}
      {zone.diffusers.map((dif) => (
        <Group
          key={dif.id}
          x={dif.x}
          y={dif.y}
          {...handlers(zone.id, { kind: 'terminal', id: dif.id })}
        >
          {annotationVisibility.diffusers && (
            <PartSymbol
              block={zone.systemType === 'high-wall' ? 'M-EQ-WALL' : zone.systemType === 'cassette' && dif.type !== 'return' ? 'M-EQ-CASS' : isReturn(dif) ? 'M-GRIL-RETN' : 'M-DIFF-SUPL'}
              widthMm={zone.systemType === 'high-wall' || (zone.systemType === 'cassette' && dif.type !== 'return') ? unitShape(zone).w : terminalWidthMm(dif.size)}
              ratio={zone.systemType === 'high-wall' ? unitShape(zone).ratio : 1}
              turn={zone.systemType === 'high-wall' ? unitTurn(zone, dif) : 0}
              project={project}
              stageScale={stageScale}
              color={isReturn(dif) ? '#e879f9' : zone.systemType === 'high-wall' || zone.systemType === 'cassette' ? '#f87171' : '#4ade80'}
            />
          )}
          {annotationVisibility.throwRings && lodTier >= 3 && !isReturn(dif) && zone.systemType !== 'high-wall' && (
            <Circle radius={(dif.throwT50Ft || 12) * pixelsPerFoot(project)} stroke="rgba(16, 185, 129, 0.25)" strokeWidth={getStrokeWidth(0.6, 0.8)} dash={[4, 3]} listening={false} />
          )}
        </Group>
      ))}

      {/* Multiple Indoor Units (FCU / Concealed Split / AHU / RTU) */}
      {annotationVisibility.indoorUnits && (() => {
        // cassettes and wall units kept as terminals are drawn above
        const unitList = unitTerminals(zone).length ? [] : unitsOf(zone);

        return unitList.map((pos, uIdx) => (
          <Group
            key={`unit-${zone.id}-${uIdx}`}
            x={pos.x}
            y={pos.y}
            {...handlers(zone.id, { kind: 'unit', index: uIdx })}
          >
            <PartSymbol {...unitPart(zone, pos)} project={project} stageScale={stageScale} color="#f87171" />
          </Group>
        ));
      })()}

      {/* Multiple Outdoor Units (ACU) along bottom wall */}
      {annotationVisibility.outdoorUnits && (() => {
        const outdoorList = zone.systemType === 'packaged' ? [] : outdoorUnitsOf(zone);

        return outdoorList.map((oPos, oIdx) => (
          <Group
            key={`odu-${zone.id}-${oIdx}`}
            x={oPos.x}
            y={oPos.y}
            {...handlers(zone.id, { kind: 'outdoor', index: oIdx })}
          >
            <PartSymbol block={CONDENSER.block} widthMm={CONDENSER.w} ratio={CONDENSER.ratio} turn={wallTurn(zone, oPos)} project={project} stageScale={stageScale} color="#fbbf24" />
          </Group>
        ));
      })()}
    </Group>
  );
});
