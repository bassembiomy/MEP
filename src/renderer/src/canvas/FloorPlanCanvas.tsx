import { CanvasLabels } from './CanvasLabels';
import { closedOutline, gridStep, snapCorners, snapPointer } from './drawSnap';
import { PartSymbol, ZoneDucts } from './HvacParts';
import { symbolScale } from './zoneLabels';
import { CONDENSER, refrigerantRoute, mmPerPixel, terminalWidthMm, unitPart, unitShape, unitTurn, wallTurn } from '../engine/hvacDrawing/components';
import { isReturn, outdoorUnitsOf, unitTerminals, unitsOf } from '../engine/hvacDrawing/tags';
import { pixelsPerFoot } from '../engine/units';
import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { Stage, Layer, Line, Circle, Text, Group, Shape } from 'react-konva';
import { useProjectStore } from '../store/projectStore';
import { snapToGrid } from '../engine/geometry';
import { refitZone } from '../engine/hvacEdit/moveParts';
import { useHvacMove } from './useHvacMove';
import { CoverageLayer } from './CoverageLayer';
import { CondensateLayer } from './CondensateLayer';
import { MoveOverlay } from './MoveOverlay';
import { CadLayerManagerModal } from '../components/CadLayerManagerModal';
import Konva from 'konva';
import { Undo2, Redo2, ZoomIn, ZoomOut, Maximize2, RotateCcw, Target, Layers } from 'lucide-react';

export const FloorPlanCanvas: React.FC = () => {
  const {
    zones,
    selectedZoneId,
    drawMode,
    tempPoints,
    addTempPoint,
    addZone,
    clearTempPoints,
    selectZone,
    updateZone,
    project,
    dxfEntities,
    dxfBoundingBox,
    dxfLayers,
    annotationVisibility,
    activePreview,
    activeLevelId,
    undo,
    redo,
    undoStack,
    redoStack,
    recordUndo
  } = useProjectStore();

  const stageRef = useRef<Konva.Stage>(null);
  // The Konva stage is sized to its container (was a fixed 900 × 500 px that overflowed smaller panels).
  const containerRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 900, height: 500 });
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const width = Math.max(200, Math.floor(el.clientWidth));
      const height = Math.max(200, Math.floor(el.clientHeight));
      setStageSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stageScale, setStageScale] = useState<number>(1);
  const [stagePos, setStagePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [isSpacePressed, setIsSpacePressed] = useState<boolean>(false);
  const [isLayerManagerOpen, setIsLayerManagerOpen] = useState<boolean>(false);
  const lastPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Determine Level of Detail (LOD) tier from scale
  const getLodTier = (scale: number): 1 | 2 | 3 | 4 => {
    if (scale < 0.35) return 1; // Far / Overview
    if (scale < 1.25) return 2; // Medium / Layout
    if (scale < 3.50) return 3; // Near / Engineering details
    return 4;                   // Editing / Micro precision
  };

  const lodTier = getLodTier(stageScale);

  const move = useHvacMove(stageScale, lodTier >= 2 && drawMode === 'select' && !isSpacePressed);
  const outlineBefore = useRef<typeof zones | null>(null);

  // The proposed design, drawn with the same parts as a real one
  const previewZone = useMemo(() => {
    const m = activePreview?.manifest;
    const zone = m && zones.find((z) => z.id === m.zoneId);
    if (!m || !zone) return null;
    const unit = m.equipment.indoorUnit;
    return { ...zone, systemType: m.systemType as typeof zone.systemType, catalogModel: unit?.model, ducts: m.ducts, diffusers: m.terminals, unitPos: unit?.position, unitPositions: activePreview?.unitPositions };
  }, [activePreview, zones]);

  // Minimum screen-space stroke width helper
  const getStrokeWidth = useCallback((physicalWidth: number, minPixels: number = 1.2) => {
    return Math.max(physicalWidth, minPixels / stageScale);
  }, [stageScale]);

  // Fit view to entire design
  const handleFitDesign = useCallback(() => {
    const stageWidth = stageSize.width;
    const stageHeight = stageSize.height;

    if (dxfBoundingBox) {
      const dxfWidth = dxfBoundingBox.maxX - dxfBoundingBox.minX;
      const dxfHeight = dxfBoundingBox.maxY - dxfBoundingBox.minY;

      if (dxfWidth > 0 && dxfHeight > 0) {
        const scaleX = stageWidth / dxfWidth;
        const scaleY = stageHeight / dxfHeight;
        const newScale = Math.min(scaleX, scaleY) * 0.85;

        const centerX = dxfBoundingBox.minX + dxfWidth / 2;
        const centerY = dxfBoundingBox.minY + dxfHeight / 2;

        setStageScale(newScale);
        setStagePos({
          x: stageWidth / 2 - centerX * newScale,
          y: stageHeight / 2 - centerY * newScale
        });
        return;
      }
    }

    if (zones.length > 0) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      zones.forEach((z) => {
        const numPoints = z.points.length / 2;
        for (let i = 0; i < numPoints; i++) {
          const x = z.points[i * 2];
          const y = z.points[i * 2 + 1];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        if (z.outdoorUnitPos) {
          if (z.outdoorUnitPos.x < minX) minX = z.outdoorUnitPos.x;
          if (z.outdoorUnitPos.x > maxX) maxX = z.outdoorUnitPos.x;
          if (z.outdoorUnitPos.y < minY) minY = z.outdoorUnitPos.y;
          if (z.outdoorUnitPos.y > maxY) maxY = z.outdoorUnitPos.y;
        }
      });

      const zonesWidth = Math.max(100, maxX - minX);
      const zonesHeight = Math.max(100, maxY - minY);

      const scaleX = stageWidth / zonesWidth;
      const scaleY = stageHeight / zonesHeight;
      const newScale = Math.min(scaleX, scaleY) * 0.70;

      const centerX = minX + zonesWidth / 2;
      const centerY = minY + zonesHeight / 2;

      setStageScale(newScale);
      setStagePos({
        x: stageWidth / 2 - centerX * newScale,
        y: stageHeight / 2 - centerY * newScale
      });
    }
  }, [dxfBoundingBox, zones, stageSize]);

  // Fit view to selected zone
  const handleFitSelection = useCallback(() => {
    const selectedZone = zones.find(z => z.id === selectedZoneId);
    if (!selectedZone || selectedZone.points.length < 6) {
      handleFitDesign();
      return;
    }

    const stageWidth = stageSize.width;
    const stageHeight = stageSize.height;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const numPoints = selectedZone.points.length / 2;
    for (let i = 0; i < numPoints; i++) {
      const x = selectedZone.points[i * 2];
      const y = selectedZone.points[i * 2 + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const zWidth = Math.max(50, maxX - minX);
    const zHeight = Math.max(50, maxY - minY);

    const scaleX = stageWidth / zWidth;
    const scaleY = stageHeight / zHeight;
    const newScale = Math.min(scaleX, scaleY) * 0.65;

    const centerX = minX + zWidth / 2;
    const centerY = minY + zHeight / 2;

    setStageScale(newScale);
    setStagePos({
      x: stageWidth / 2 - centerX * newScale,
      y: stageHeight / 2 - centerY * newScale
    });
  }, [selectedZoneId, zones, handleFitDesign, stageSize]);

  // Auto-fit once per level and floor plan, as soon as there is something to show
  const fittedRef = useRef<{ level: string; bbox: unknown } | null>(null);
  useEffect(() => {
    const f = fittedRef.current;
    if ((zones.length > 0 || dxfBoundingBox) && (f?.level !== activeLevelId || f.bbox !== dxfBoundingBox)) {
      handleFitDesign();
      fittedRef.current = { level: activeLevelId, bbox: dxfBoundingBox };
    }
  }, [activeLevelId, dxfBoundingBox, handleFitDesign, zones.length]);

  // Global keyboard listener for Spacebar panning
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) {
        e.preventDefault();
        setIsSpacePressed(true);
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  // Global mouseup listener for middle click & spacebar panning
  useEffect(() => {
    const handleGlobalMouseUp = (e: MouseEvent) => {
      if (e.button === 1 || e.button === 0) {
        if (isPanning) {
          const st = stageRef.current;
          if (st) setStagePos({ x: st.x(), y: st.y() });
          setIsPanning(false);
          const container = stageRef.current?.container();
          if (container) {
            container.style.cursor = drawMode === 'pan' || isSpacePressed ? 'grab' : drawMode === 'polyline' ? 'crosshair' : 'default';
          }
        }
      }
    };
    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => {
      window.removeEventListener('mouseup', handleGlobalMouseUp);
    };
  }, [drawMode, isPanning, isSpacePressed]);

  const gridSpacing = 10;
  const corners = useMemo(() => (drawMode === 'polyline' ? snapCorners(dxfEntities, dxfLayers, zones) : []), [drawMode, dxfEntities, dxfLayers, zones]);
  const lastClickRef = useRef<{ x: number; y: number } | null>(null);
  const SNAP_PX = 10;
  const finishRoom = (points: number[]): void => {
    const outline = closedOutline(points, 2 / stageScale);
    if (outline) addZone(outline);
    clearTempPoints();
  };

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;

    // Panning moves the Konva stage directly (no React re-render per mouse move); committed on mouse-up.
    if (isPanning) {
      const dx = e.evt.clientX - lastPosRef.current.x;
      const dy = e.evt.clientY - lastPosRef.current.y;
      stage.position({ x: stage.x() + dx, y: stage.y() + dy });
      stage.batchDraw();
      lastPosRef.current = { x: e.evt.clientX, y: e.evt.clientY };
      return;
    }

    // The cursor position is only needed for the polyline rubber-band preview.
    if (drawMode !== 'polyline') return;
    const transform = stage.getAbsoluteTransform().copy().invert();
    const pos = stage.getPointerPosition();
    if (pos) {
      const localPos = transform.point(pos);
      const { x: nx, y: ny } = snapPointer(localPos, [...tempPoints.slice(0, 2), ...corners], SNAP_PX / stage.scaleX(), gridStep(project));
      setMousePos((prev) => (prev.x === nx && prev.y === ny ? prev : { x: nx, y: ny }));
    }
  };

  const handleMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    handlePointerDownPosition();
    // Middle click pan OR Left click when Spacebar is held OR Left click in 'pan' mode
    if (e.evt.button === 1 || (e.evt.button === 0 && (isSpacePressed || drawMode === 'pan'))) {
      e.evt.preventDefault();
      setIsPanning(true);
      lastPosRef.current = { x: e.evt.clientX, y: e.evt.clientY };
      const container = stageRef.current?.container();
      if (container) {
        container.style.cursor = 'grabbing';
      }
    }
  };

  const handleContentClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0 || isSpacePressed || drawMode === 'pan') return;

    if (drawMode === 'polyline') {
      const stage = stageRef.current;
      const pointer = stage?.getPointerPosition();
      if (!stage || !pointer) return;
      lastClickRef.current = pointer;
      const at = stage.getAbsoluteTransform().copy().invert().point(pointer);
      const p = snapPointer(at, [...tempPoints.slice(0, 2), ...corners], SNAP_PX / stage.scaleX(), gridStep(project));
      // a click on the first corner closes the room
      if (tempPoints.length >= 6 && Math.hypot(p.x - tempPoints[0], p.y - tempPoints[1]) < 0.5) finishRoom(tempPoints);
      else addTempPoint(p.x, p.y);
    }
  };

  // Two quick clicks on different corners also arrive as a double click: only one on the same spot ends the room.
  const firstClickRef = useRef<{ x: number; y: number } | null>(null);
  const handlePointerDownPosition = (): void => {
    firstClickRef.current = lastClickRef.current;
  };
  const handleDoubleClick = () => {
    const a = firstClickRef.current;
    const b = lastClickRef.current;
    if (drawMode === 'polyline' && tempPoints.length >= 6 && a && b && Math.hypot(a.x - b.x, a.y - b.y) < 8) finishRoom(tempPoints);
  };

  // Continuous smooth exponential cursor-anchored zooming
  const wheelCommitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;

    // Read the live stage transform (may be ahead of React state while zooming).
    const oldScale = stage.scaleX();
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    const mousePointTo = {
      x: (pointer.x - stage.x()) / oldScale,
      y: (pointer.y - stage.y()) / oldScale,
    };

    // Sub-pixel continuous zoom response for wheels and trackpads
    const delta = e.evt.deltaY;
    const zoomFactor = Math.exp(-delta * 0.0018);
    let newScale = oldScale * zoomFactor;
    newScale = Math.min(Math.max(newScale, 0.01), 50.0);
    const newPos = { x: pointer.x - mousePointTo.x * newScale, y: pointer.y - mousePointTo.y * newScale };

    // Apply immediately on the canvas; commit to React (LOD, stroke widths) once the wheel settles.
    stage.scale({ x: newScale, y: newScale });
    stage.position(newPos);
    stage.batchDraw();
    if (wheelCommitRef.current) clearTimeout(wheelCommitRef.current);
    wheelCommitRef.current = setTimeout(() => {
      wheelCommitRef.current = null;
      setStageScale(newScale);
      setStagePos(newPos);
    }, 120);
  };

  const handleZoomBtn = (factor: number) => {
    const stageWidth = stageSize.width;
    const stageHeight = stageSize.height;
    const centerPoint = {
      x: (stageWidth / 2 - stagePos.x) / stageScale,
      y: (stageHeight / 2 - stagePos.y) / stageScale
    };

    let newScale = stageScale * factor;
    newScale = Math.min(Math.max(newScale, 0.04), 25.0);

    setStageScale(newScale);
    setStagePos({
      x: stageWidth / 2 - centerPoint.x * newScale,
      y: stageHeight / 2 - centerPoint.y * newScale
    });
  };

  const handleResetZoom = () => {
    setStageScale(1.0);
    setStagePos({ x: 50, y: 50 });
  };

  const handleVertexDrag = (zoneId: string, pointIdx: number, newX: number, newY: number) => {
    const zone = zones.find(z => z.id === zoneId);
    if (!zone) return;

    const updatedPoints = [...zone.points];
    updatedPoints[pointIdx * 2] = snapToGrid(newX, gridSpacing);
    updatedPoints[pointIdx * 2 + 1] = snapToGrid(newY, gridSpacing);
    
    updateZone(zoneId, { points: updatedPoints });
  };

  // Draw background grid lines with scale adjustment
  const drawGridLines = () => {
    if (!annotationVisibility.grid || lodTier === 1) return null; // Declutter grid at far zoom or if hidden
    const lines: React.ReactNode[] = [];
    const size = 3000;
    const step = gridSpacing * 5;
    for (let i = -size; i < size; i += step) {
      const isMajor = i % (gridSpacing * 25) === 0;
      const strokeColor = isMajor ? '#2c2c2c' : '#1a1a1a';
      const strokeWidth = getStrokeWidth(isMajor ? 0.8 : 0.4, 0.5);

      lines.push(
        <Line key={`h-${i}`} points={[-size, i, size, i]} stroke={strokeColor} strokeWidth={strokeWidth} />,
        <Line key={`v-${i}`} points={[i, -size, i, size]} stroke={strokeColor} strokeWidth={strokeWidth} />
      );
    }
    return lines;
  };

  const isPanActive = drawMode === 'pan' || isSpacePressed;

  return (
    <div ref={containerRef} className="relative w-full h-[65vh] bg-[#0c0c0c] border border-neutral-800 rounded-3xl overflow-hidden shadow-inner flex flex-col">
      <div className="absolute inset-0">
      <Stage
        ref={stageRef}
        width={stageSize.width}
        height={stageSize.height}
        scaleX={stageScale}
        scaleY={stageScale}
        x={stagePos.x}
        y={stagePos.y}
        draggable={isPanActive}
        onWheel={handleWheel}
        onMouseMove={handleMouseMove}
        onMouseDown={handleMouseDown}
        onDragEnd={(e) => {
          if (e.target === e.currentTarget) {
            setStagePos({ x: e.target.x(), y: e.target.y() });
          }
        }}
        onClick={handleContentClick}
        onDblClick={handleDoubleClick}
        style={{ cursor: isPanActive ? (isPanning ? 'grabbing' : 'grab') : drawMode === 'polyline' ? 'crosshair' : 'default' }}
      >
        <Layer>
          {drawGridLines()}

          {/* DXF CAD Underlay Geometry (Layer-by-Layer with Visibility & Native CAD Colors) */}
          {Object.entries(dxfLayers).length > 0 ? (
            Object.entries(dxfLayers).map(([layerName, layerInfo]) => {
              if (!layerInfo.visible) return null;
              const layerEntities = dxfEntities.filter((e) => (e.layer || '0') === layerName);
              if (layerEntities.length === 0) return null;

              return (
                <Shape
                  key={`dxf-layer-${layerName}`}
                  stroke={layerInfo.color || '#94a3b8'}
                  strokeWidth={getStrokeWidth(0.8, 1.0)}
                  sceneFunc={(context, shape) => {
                    context.save();
                    context.beginPath();

                    for (const ent of layerEntities) {
                      if (ent.type === 'LINE') {
                        context.moveTo(ent.x || 0, ent.y || 0);
                        context.lineTo(ent.points?.[0] || 0, ent.points?.[1] || 0);
                      } else if ((ent.type === 'LWPOLYLINE' || ent.type === 'POLYLINE') && ent.points) {
                        const pts = ent.points;
                        if (pts.length >= 4) {
                          context.moveTo(pts[0], pts[1]);
                          for (let i = 2; i < pts.length; i += 2) {
                            context.lineTo(pts[i], pts[i + 1]);
                          }
                        }
                      } else if ((ent.type === 'CIRCLE' || ent.type === 'ARC') && typeof ent.radius === 'number') {
                        context.moveTo((ent.x || 0) + ent.radius, ent.y || 0);
                        context.arc(ent.x || 0, ent.y || 0, ent.radius, 0, Math.PI * 2);
                      }
                    }
                    context.fillStrokeShape(shape);
                    context.restore();
                  }}
                  hitFunc={() => {}}
                  opacity={0.65}
                />
              );
            })
          ) : dxfEntities.length > 0 ? (
            <Shape
              stroke="#525252"
              strokeWidth={getStrokeWidth(0.8, 1.0)}
              sceneFunc={(context, shape) => {
                context.save();
                context.beginPath();

                for (const ent of dxfEntities) {
                  if (ent.type === 'LINE') {
                    context.moveTo(ent.x || 0, ent.y || 0);
                    context.lineTo(ent.points?.[0] || 0, ent.points?.[1] || 0);
                  } else if ((ent.type === 'LWPOLYLINE' || ent.type === 'POLYLINE') && ent.points) {
                    const pts = ent.points;
                    if (pts.length >= 4) {
                      context.moveTo(pts[0], pts[1]);
                      for (let i = 2; i < pts.length; i += 2) {
                        context.lineTo(pts[i], pts[i + 1]);
                      }
                    }
                  } else if ((ent.type === 'CIRCLE' || ent.type === 'ARC') && typeof ent.radius === 'number') {
                    context.moveTo((ent.x || 0) + ent.radius, ent.y || 0);
                    context.arc(ent.x || 0, ent.y || 0, ent.radius, 0, Math.PI * 2);
                  }
                }
                context.fillStrokeShape(shape);
                context.restore();
              }}
              hitFunc={() => {}}
              opacity={0.45}
            />
          ) : null}

          {/* DXF CAD Text elements (LOD Tier 2+ and visibility controlled) */}
          {annotationVisibility.dxfText && dxfEntities.length > 0 && lodTier >= 2 && (
            <Shape
              sceneFunc={(context) => {
                context.save();
                context.fillStyle = '#94a3b8';
                const fontSize = Math.max(7, 9 / stageScale);
                context.font = `${fontSize}px sans-serif`;

                for (const ent of dxfEntities) {
                  const isLayerVis = !ent.layer || dxfLayers[ent.layer]?.visible !== false;
                  if (isLayerVis && (ent.type === 'TEXT' || ent.type === 'MTEXT') && ent.text) {
                    context.fillText(ent.text, ent.x || 0, ent.y || 0);
                  }
                }
                context.restore();
              }}
              hitFunc={() => {}}
              opacity={0.65}
            />
          )}

          {/* Zones Rendering */}
          {zones.map((zone) => {
            const isSelected = zone.id === selectedZoneId;
            const symScale = symbolScale(project, stageScale);

            return (
              <Group key={zone.id}>
                {/* Zone Area Polygon */}
                <Line
                  points={zone.points}
                  closed
                  fill={isSelected ? 'rgba(59, 130, 246, 0.18)' : 'rgba(255, 255, 255, 0.03)'}
                  stroke={isSelected ? '#3b82f6' : '#525252'}
                  strokeWidth={getStrokeWidth(isSelected ? 2.5 : 1.2, isSelected ? 2.5 : 1.5)}
                  onClick={() => {
                    selectZone(zone.id);
                    move.clear();
                  }}
                  onTap={() => selectZone(zone.id)}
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

                {/* Diffusers / Terminals Placement */}
                {zone.diffusers.map((dif) => (
                  <Group
                    key={dif.id}
                    x={dif.x}
                    y={dif.y}
                    {...move.handlers(zone.id, { kind: 'terminal', id: dif.id })}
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
                      {...move.handlers(zone.id, { kind: 'unit', index: uIdx })}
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
                      {...move.handlers(zone.id, { kind: 'outdoor', index: oIdx })}
                    >
                      <PartSymbol block={CONDENSER.block} widthMm={CONDENSER.w} ratio={CONDENSER.ratio} turn={wallTurn(zone, oPos)} project={project} stageScale={stageScale} color="#fbbf24" />
                    </Group>
                  ));
                })()}

                {/* Interactive Editable Vertices (Selected Zone only) */}
                {isSelected &&
                  Array.from({ length: zone.points.length / 2 }).map((_, idx) => (
                    <Circle
                      key={`v-${zone.id}-${idx}`}
                      x={zone.points[idx * 2]}
                      y={zone.points[idx * 2 + 1]}
                      radius={Math.max(4 / stageScale, 5)}
                      fill="#3b82f6"
                      stroke="#ffffff"
                      strokeWidth={getStrokeWidth(1.0, 1.2)}
                      draggable
                      onDragStart={(e) => {
                        e.cancelBubble = true;
                        outlineBefore.current = zones;
                      }}
                      onDragEnd={(e) => {
                        e.cancelBubble = true;
                        if (!outlineBefore.current) return;
                        recordUndo(outlineBefore.current, 'Changed the outline of a room');
                        outlineBefore.current = null;
                        // parts left outside go back in and the ducts follow
                        const now = useProjectStore.getState().zones.find((z) => z.id === zone.id);
                        if (now) updateZone(zone.id, refitZone(now, project));
                      }}
                      onDragMove={(e) => {
                        handleVertexDrag(zone.id, idx, e.target.x(), e.target.y());
                      }}
                    />
                  ))}
              </Group>
            );
          })}

          <CanvasLabels zones={zones} project={project} stageScale={stageScale} visibility={annotationVisibility} selectedZoneId={selectedZoneId} />
          <MoveOverlay move={move.moving} selected={move.selected} zones={zones} project={project} stageScale={stageScale} />
          {annotationVisibility.refrigerantPiping && <CondensateLayer stageScale={stageScale} canMove={lodTier >= 2 && drawMode === 'select' && !isSpacePressed} />}

          {!activePreview && zones.filter((z) => z.id === selectedZoneId).map((z) => <CoverageLayer key={z.id} zone={z} project={project} />)}

          {/* Non-Destructive Deployment Ghost Preview Layer */}
          {activePreview && (
            <Group opacity={0.65}>
              {/* Ghost Ducts */}
              {previewZone && <ZoneDucts zone={previewZone} project={project} stageScale={stageScale} showDucts showCentres={false} detailed={lodTier >= 2} />}
              {activePreview.manifest.ducts.map((d) => (
                <Group key={`prev-${d.id}`}>
                  <Text
                    x={(d.points[0] + d.points[2]) / 2}
                    y={(d.points[1] + d.points[3]) / 2 - 10 / stageScale}
                    text={`(Preview) ${d.sizeLabel}`}
                    fontSize={Math.min(9, Math.max(5, 6 / stageScale))}
                    fill="#60a5fa"
                    fontStyle="bold"
                    align="center"
                  />
                </Group>
              ))}

              {/* Ghost Diffusers with Throw Coverage Rings */}
              {activePreview.manifest.terminals.map((dif) => {

                return (
                  <Group key={`prev-${dif.id}`} x={dif.x} y={dif.y}>
                    <Circle
                      x={0}
                      y={0}
                      radius={Math.max(terminalWidthMm(dif.size || '24') / mmPerPixel(project) / 2, 5 / stageScale)}
                      fill="rgba(59, 130, 246, 0.4)"
                      stroke="#3b82f6"
                      strokeWidth={getStrokeWidth(1.8, 1.8)}
                      dash={[3 / stageScale, 2 / stageScale]}
                    />
                    <Circle
                      x={0}
                      y={0}
                      radius={(dif.throwT50Ft || 12) * pixelsPerFoot(project)}
                      stroke="rgba(59, 130, 246, 0.35)"
                      strokeWidth={getStrokeWidth(1.0, 1.0)}
                      dash={[6 / stageScale, 4 / stageScale]}
                    />
                    <Text
                      x={14 / stageScale}
                      y={-8 / stageScale}
                      text={`(Preview) ${dif.size || 'Diffuser'}\n${dif.cfm} CFM`}
                      fontSize={10 / stageScale}
                      fill="#93c5fd"
                      fontStyle="bold"
                    />
                  </Group>
                );
              })}

              {/* Ghost units */}
              {([['indoorUnit', '#34d399'], ['outdoorUnit', '#fb7185']] as const).map(([key, color]) => {
                const unit = activePreview.manifest.equipment[key];
                if (!unit || !previewZone) return null;
                const partAt = (at: { x: number; y: number }) => key === 'indoorUnit' ? unitPart(previewZone, at) : { block: CONDENSER.block, widthMm: CONDENSER.w, ratio: CONDENSER.ratio, turn: wallTurn(previewZone, at) };
                const spots = key === 'indoorUnit' && previewZone.unitPositions?.length ? previewZone.unitPositions : [unit.position];
                return spots.map((at, i) => { const part = partAt(at); return (
                  <Group key={`${key}-${i}`} x={at.x} y={at.y}>
                    <PartSymbol {...part} project={project} stageScale={stageScale} color={color} dash />
                    <Text y={-26 / stageScale - (part.widthMm / mmPerPixel(project)) / 2} text={key === 'indoorUnit' ? `(Preview) ${unit.model}` : '(Preview) outdoor unit'} fontSize={11 / stageScale} fill={color} fontStyle="bold" />
                  </Group>
                ); });
              })}
            </Group>
          )}

          {/* Polyline Draw in Progress */}
          {tempPoints.length > 0 && (
            <Group>
              <Line
                points={[...tempPoints, mousePos.x, mousePos.y]}
                stroke="#60a5fa"
                strokeWidth={getStrokeWidth(1.5, 1.5)}
                dash={[4 / stageScale, 4 / stageScale]}
              />
              <Line points={tempPoints} stroke="#3b82f6" strokeWidth={getStrokeWidth(2.0, 2.0)} />
              {Array.from({ length: tempPoints.length / 2 }).map((_, idx) => (
                <Circle
                  key={`t-v-${idx}`}
                  x={tempPoints[idx * 2]}
                  y={tempPoints[idx * 2 + 1]}
                  radius={Math.max(3.5 / stageScale, 4)}
                  fill="#3b82f6"
                />
              ))}
            </Group>
          )}
        </Layer>
      </Stage>
      </div>

      {/* Top HUD Info Overlay */}
      <div className="absolute top-4 left-4 flex items-center gap-2">
        <div className="bg-neutral-900/90 border border-neutral-800 px-3.5 py-1.5 rounded-xl text-[10px] text-neutral-400 font-medium backdrop-blur shadow flex items-center gap-2">
          <span>Zoom: <strong className="text-blue-400 font-mono">{Math.round(stageScale * 100)}%</strong></span>
          <span className="text-neutral-700">|</span>
          <span>LOD: <strong className="text-emerald-400 font-mono">T{lodTier}</strong></span>
          <span className="text-neutral-700">|</span>
          <span>Mode: <strong className="text-blue-500 capitalize">{drawMode}</strong></span>
        </div>

        {/* CAD Layers & Annotations Visibility Toggle Button */}
        <button
          onClick={() => setIsLayerManagerOpen(!isLayerManagerOpen)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all shadow-lg backdrop-blur cursor-pointer ${
            isLayerManagerOpen
              ? 'bg-blue-600 text-white shadow-blue-500/25 border border-blue-400'
              : 'bg-neutral-900/90 hover:bg-neutral-800 text-neutral-200 hover:text-white border border-neutral-750'
          }`}
          title="Toggle DXF Layers and MEP Drawing Annotations"
        >
          <Layers size={13} className={isLayerManagerOpen ? 'text-white' : 'text-blue-400'} />
          <span>Layers & Annotations</span>
          {Object.values(dxfLayers).length > 0 && (
            <span className="bg-blue-500/20 text-blue-300 text-[9px] px-1.5 py-0.2 rounded-full font-mono border border-blue-400/30">
              {Object.values(dxfLayers).filter((l) => l.visible).length}/{Object.values(dxfLayers).length}
            </span>
          )}
        </button>
      </div>

      {(move.moving?.problem || move.notice || move.selected) && (
        <div data-testid="move-hint" className={`absolute bottom-4 left-4 max-w-[45%] px-3 py-1.5 rounded-xl text-[11px] font-medium backdrop-blur border ${move.moving?.problem || move.notice ? 'bg-amber-500/15 border-amber-500/40 text-amber-200' : 'bg-neutral-900/90 border-neutral-800 text-neutral-300'}`}>
          {move.moving?.problem ?? move.notice ?? 'Drag to move. Arrow keys: 50 mm, with Shift 500 mm. Esc cancels. Ctrl+Z undoes.'}
        </div>
      )}

      {/* Floating CAD Layer & Annotation Manager Popover Modal */}
      <CadLayerManagerModal
        isOpen={isLayerManagerOpen}
        onClose={() => setIsLayerManagerOpen(false)}
      />

      {/* Viewport Floating Zoom Navigation Controls */}
      <div className="absolute bottom-4 right-4 flex items-center gap-1.5 bg-neutral-900/90 border border-neutral-800 p-1.5 rounded-2xl backdrop-blur-md shadow-2xl">
        {([['Undo', 'Undo (Ctrl+Z)', undo, undoStack.length, Undo2], ['Redo', 'Redo (Ctrl+Y)', redo, redoStack.length, Redo2]] as const).map(([name, title, run, count, Icon]) => (
          <button key={name} onClick={run} disabled={!count} title={title} aria-label={name} className="p-1.5 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 disabled:cursor-default text-neutral-200 hover:text-white rounded-lg transition-colors cursor-pointer">
            <Icon size={14} />
          </button>
        ))}
        <div className="w-[1px] h-4 bg-neutral-700 mx-0.5" />
        <button
          onClick={() => handleZoomBtn(1.25)}
          title="Zoom In (+)"
          className="p-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white rounded-lg transition-colors cursor-pointer"
        >
          <ZoomIn size={14} />
        </button>
        <button
          onClick={() => handleZoomBtn(0.80)}
          title="Zoom Out (-)"
          className="p-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white rounded-lg transition-colors cursor-pointer"
        >
          <ZoomOut size={14} />
        </button>
        <div className="w-[1px] h-4 bg-neutral-700 mx-0.5" />
        <button
          onClick={handleFitDesign}
          title="Fit Complete Design (All Zones)"
          className="flex items-center gap-1 px-2 py-1 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white rounded-lg text-[10px] font-semibold transition-colors cursor-pointer"
        >
          <Maximize2 size={12} />
          Fit All
        </button>
        <button
          onClick={handleFitSelection}
          title="Fit Selected Zone"
          className="flex items-center gap-1 px-2 py-1 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white rounded-lg text-[10px] font-semibold transition-colors cursor-pointer"
        >
          <Target size={12} />
          Fit Zone
        </button>
        <button
          onClick={handleResetZoom}
          title="Reset Zoom to 100%"
          className="p-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 hover:text-white rounded-lg transition-colors cursor-pointer"
        >
          <RotateCcw size={14} />
        </button>
      </div>
    </div>
  );
};
