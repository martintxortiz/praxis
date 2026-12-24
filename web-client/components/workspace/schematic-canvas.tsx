"use client";

import type Konva from "konva";
import { Fragment, useEffect, useEffectEvent, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { Circle, Layer, Line, Rect as KonvaRect, Stage } from "react-konva";
import { useDashboard } from "@/components/dashboard/dashboard-provider";
import { hasDraggedChannels, readDraggedChannels } from "@/lib/channel-dnd";
import type { WorkspaceLeafNode } from "@/lib/nodes";
import {
  ARROW_GUIDE_HIDE_MS,
  GUIDE_ANCHOR_RADIUS_PX,
  SCHEMATIC_STYLE,
  beginDragSession,
  bringIdsToFront,
  commitDragSession,
  createInitialWidgets,
  createWidgetsFromChannels,
  measureWidgetRect,
  normalizeRect,
  nudgeDeltaFromKey,
  nudgeWidgets,
  resizeWidgetInList,
  sameGuides,
  screenToWorld,
  selectInMarquee,
  startWindowDrag,
  stepDragSession,
  wheelToViewport,
  type AlignmentGuide,
  type DragSession,
  type Rect,
  type SchematicWidget,
  type Viewport,
} from "@/lib/schematic";
import { formatTelemetryValue, telemetry } from "@/lib/telemetry";
import { SchematicWidgetCard, type WidgetHandlers } from "./schematic-widget";
import { WorkspaceLoading } from "./workspace-loading";

const EMPTY_SELECTION: ReadonlySet<string> = new Set();

function measureLiveWidget(widget: SchematicWidget): Rect {
  return measureWidgetRect(
    widget,
    formatTelemetryValue(telemetry.getLatest(widget.channel), { precision: widget.precision }),
  );
}

function isTargetIn(target: EventTarget | null, selector: string) {
  return target instanceof HTMLElement && Boolean(target.isContentEditable || target.closest(selector));
}

function blurExternalFocus(container: HTMLElement | null) {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && !container?.contains(active)) {
    active.blur();
  }
}

export function SchematicCanvas({ workspace }: { workspace: WorkspaceLeafNode }) {
  const { editingWorkspaceId } = useDashboard();
  const isEditing = editingWorkspaceId === workspace.id;

  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const layerRef = useRef<Konva.Layer>(null);
  const refs = useRef({
    groups: new Map<string, Konva.Group>(),
    cleanupDrag: null as (() => void) | null,
    dragSession: null as DragSession | null,
    origin: null as { left: number; top: number } | null,
    arrowTimer: null as ReturnType<typeof setTimeout> | null,
  });

  const [size, setSize] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [widgets, setWidgets] = useState<SchematicWidget[]>(createInitialWidgets);
  const [guides, setGuides] = useState<AlignmentGuide[]>([]);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(EMPTY_SELECTION);
  const [prevEditing, setPrevEditing] = useState(isEditing);
  const [spacePressed, setSpacePressed] = useState(false);

  if (prevEditing !== isEditing) {
    setPrevEditing(isEditing);
    if (!isEditing) {
      setSelectedIds(EMPTY_SELECTION);
      setGuides([]);
      setMarquee(null);
    }
  }

  const liveRef = useRef({ widgets, selectedIds, guides, viewport });
  useEffect(() => {
    liveRef.current = { widgets, selectedIds, guides, viewport };
  }, [widgets, selectedIds, guides, viewport]);

  const setSelection = (next: ReadonlySet<string>) => {
    liveRef.current.selectedIds = next;
    setSelectedIds(next);
  };
  const clearArrowTimer = () => {
    if (refs.current.arrowTimer !== null) {
      clearTimeout(refs.current.arrowTimer);
      refs.current.arrowTimer = null;
    }
  };
  const updateGuides = (next: AlignmentGuide[]) => {
    if (sameGuides(liveRef.current.guides, next)) return;
    liveRef.current.guides = next;
    setGuides(next);
  };
  const clearGuides = () => {
    clearArrowTimer();
    if (liveRef.current.guides.length > 0) updateGuides([]);
  };
  const commitViewport = (next: Viewport) => {
    liveRef.current.viewport = next;
    setViewport(next);
  };
  const bringToFront = (ids: ReadonlySet<string>) => {
    const next = bringIdsToFront(liveRef.current.widgets, ids);
    if (next !== liveRef.current.widgets) {
      liveRef.current.widgets = next;
      setWidgets(next);
    }
  };
  const stageViewport = (): Viewport | null => {
    const s = stageRef.current;
    return s ? { x: s.x(), y: s.y(), scale: s.scaleX() } : liveRef.current.viewport;
  };
  const clientToWorld = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    const vp = stageViewport();
    return el && vp ? screenToWorld(vp, el.getBoundingClientRect(), clientX, clientY) : null;
  };

  const canEditItems = isEditing && !spacePressed;

  // Track container dimensions and compensate origin when sidebar shifts.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;

      const rect = el.getBoundingClientRect();
      const prevOrigin = refs.current.origin;
      refs.current.origin = { left: rect.left, top: rect.top };

      const stage = stageRef.current;
      const cur = stage ? { x: stage.x(), y: stage.y(), scale: stage.scaleX() } : liveRef.current.viewport;
      if (!cur) {
        const init = { x: Math.round(width / 2), y: Math.round(height / 2), scale: 1 };
        liveRef.current.viewport = init;
        setViewport(init);
      } else if (prevOrigin && (rect.left !== prevOrigin.left || rect.top !== prevOrigin.top)) {
        const next: Viewport = {
          x: cur.x - (rect.left - prevOrigin.left),
          y: cur.y - (rect.top - prevOrigin.top),
          scale: cur.scale,
        };
        if (stage) {
          stage.width(width);
          stage.height(height);
          stage.position({ x: next.x, y: next.y });
          stage.draw();
        }
        liveRef.current.viewport = next;
        setViewport(next);
      }
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Redraw canvas text once IBM Plex Mono finishes loading.
  useEffect(() => {
    let cancelled = false;
    const fontSet = document.fonts;
    if (!fontSet) return;
    Promise.all([
      fontSet.load(`400 ${SCHEMATIC_STYLE.titleFontSize}px "IBM Plex Mono"`),
      fontSet.load(`400 ${SCHEMATIC_STYLE.textFontSize}px "IBM Plex Mono"`),
      fontSet.ready,
    ])
      .then(() => {
        if (!cancelled) layerRef.current?.batchDraw();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (e.code === "Escape") {
      setSelection(EMPTY_SELECTION);
      clearGuides();
      return;
    }

    const arrowBlocked = isTargetIn(
      e.target,
      'input, textarea, select, [contenteditable="true"], [data-tree-row], [role="dialog"]',
    );
    if (isEditing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && !arrowBlocked) {
      e.preventDefault();
      setSelection(new Set(liveRef.current.widgets.map((w) => w.id)));
      return;
    }
    if (isEditing && !arrowBlocked) {
      const delta = nudgeDeltaFromKey(e.key, e.shiftKey);
      if (delta && liveRef.current.selectedIds.size > 0) {
        e.preventDefault();
        const result = nudgeWidgets(liveRef.current.widgets, liveRef.current.selectedIds, delta, measureLiveWidget);
        liveRef.current.widgets = result.widgets;
        setWidgets(result.widgets);
        clearArrowTimer();
        updateGuides(result.guides);
        if (result.guides.length > 0) {
          refs.current.arrowTimer = setTimeout(() => {
            refs.current.arrowTimer = null;
            updateGuides([]);
          }, ARROW_GUIDE_HIDE_MS);
        }
        return;
      }
    }
    if (
      e.code === "Space" &&
      !e.repeat &&
      !isTargetIn(e.target, 'input, textarea, select, button, a, [contenteditable="true"], [role="button"]')
    ) {
      e.preventDefault();
      setSpacePressed(true);
    }
  });

  useEffect(() => {
    const onKeyUp = (e: KeyboardEvent) => e.code === "Space" && setSpacePressed(false);
    const onBlur = () => setSpacePressed(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    const container = stageRef.current?.container();
    if (container) container.style.cursor = "";
  }, [canEditItems]);

  useEffect(() => {
    const bag = refs.current;
    return () => {
      bag.cleanupDrag?.();
      if (bag.arrowTimer !== null) clearTimeout(bag.arrowTimer);
    };
  }, []);

  const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    const cur = stageViewport();
    if (!stage || !cur) return;
    const next = wheelToViewport(cur, e.evt, stage.getPointerPosition());
    if (!next) return;
    stage.scale({ x: next.scale, y: next.scale });
    stage.position({ x: next.x, y: next.y });
    clearGuides();
    commitViewport(next);
  };

  const handleStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    blurExternalFocus(containerRef.current);
    const stage = stageRef.current;
    if (!stage) return;

    if (e.evt.button === 1) {
      e.evt.preventDefault();
      refs.current.cleanupDrag?.();
      const [startX, startY, ox, oy] = [e.evt.clientX, e.evt.clientY, stage.x(), stage.y()];
      refs.current.cleanupDrag = startWindowDrag(
        stage.container(),
        "",
        (ev) => stage.position({ x: ox + (ev.clientX - startX), y: oy + (ev.clientY - startY) }),
        () => {
          refs.current.cleanupDrag = null;
          commitViewport({ x: stage.x(), y: stage.y(), scale: stage.scaleX() });
        },
      );
      return;
    }

    if (e.evt.button !== 0 || e.target !== stage) return;

    if (canEditItems && e.evt.shiftKey) {
      e.evt.preventDefault();
      stage.stopDrag();
      refs.current.cleanupDrag?.();
      const startWorld = clientToWorld(e.evt.clientX, e.evt.clientY);
      if (!startWorld) return;
      const base = new Set(liveRef.current.selectedIds);

      refs.current.cleanupDrag = startWindowDrag(
        stage.container(),
        "crosshair",
        (ev) => {
          const cur = clientToWorld(ev.clientX, ev.clientY);
          if (!cur) return;
          const box = normalizeRect(startWorld, cur);
          setMarquee(box);
          setSelection(selectInMarquee(liveRef.current.widgets, base, box, measureLiveWidget));
        },
        () => {
          refs.current.cleanupDrag = null;
          setMarquee(null);
          bringToFront(liveRef.current.selectedIds);
        },
      );
      return;
    }

    if (!e.evt.shiftKey && !e.evt.ctrlKey && !e.evt.metaKey) {
      setSelection(EMPTY_SELECTION);
      clearGuides();
    }
  };

  const widgetHandlers: WidgetHandlers = {
    registerGroup: (id, node) => {
      if (node) refs.current.groups.set(id, node);
      else refs.current.groups.delete(id);
    },
    select: (id, additive) => {
      blurExternalFocus(containerRef.current);
      const cur = liveRef.current.selectedIds;
      if (additive) {
        const next = new Set(cur);
        const deselected = next.has(id);
        if (deselected) {
          next.delete(id);
          refs.current.groups.get(id)?.stopDrag();
        } else {
          next.add(id);
          bringToFront(new Set([id]));
        }
        setSelection(next);
        return !deselected;
      }
      if (cur.has(id)) {
        bringToFront(cur);
      } else {
        const next = new Set([id]);
        setSelection(next);
        bringToFront(next);
      }
      return true;
    },
    clickSelect: (id, additive) => {
      if (!additive && liveRef.current.selectedIds.size > 1 && liveRef.current.selectedIds.has(id)) {
        const next = new Set([id]);
        setSelection(next);
        bringToFront(next);
      }
    },
    dragStart: (id) => {
      clearArrowTimer();
      const activeIds = liveRef.current.selectedIds.has(id)
        ? liveRef.current.selectedIds
        : new Set([id]);
      if (!liveRef.current.selectedIds.has(id)) setSelection(activeIds);
      refs.current.dragSession = beginDragSession(liveRef.current.widgets, activeIds, id, measureLiveWidget);
    },
    dragMove: (id, position, altKey) => {
      const session = refs.current.dragSession;
      if (!session || session.leadId !== id) return position;
      const step = stepDragSession(session, position, stageRef.current?.scaleX() ?? 1, altKey);
      if (!step) return position;
      updateGuides(step.guides);
      for (const [wid, startPos] of session.startPositions) {
        if (wid !== id) {
          refs.current.groups.get(wid)?.position({ x: startPos.x + step.dx, y: startPos.y + step.dy });
        }
      }
      return step.leadPos;
    },
    dragEnd: (id, position) => {
      const session = refs.current.dragSession;
      refs.current.dragSession = null;
      clearGuides();
      const result = commitDragSession(liveRef.current.widgets, session, id, position);
      for (const [wid, pos] of result.moved) refs.current.groups.get(wid)?.position(pos);
      liveRef.current.widgets = result.widgets;
      setWidgets(result.widgets);
    },
    resize: (id, rect, meta) => {
      const result = resizeWidgetInList(
        liveRef.current.widgets,
        id,
        rect,
        meta.handle,
        stageRef.current?.scaleX() ?? 1,
        meta.altKey,
        measureLiveWidget,
      );
      updateGuides(result.guides);
      liveRef.current.widgets = result.widgets;
      setWidgets(result.widgets);
    },
    resizeEnd: clearGuides,
  };

  const handleCanvasDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!isEditing || !hasDraggedChannels(e.dataTransfer)) return;
    const channels = readDraggedChannels(e.dataTransfer);
    const world = clientToWorld(e.clientX, e.clientY);
    if (channels.length === 0 || !world) return;

    e.preventDefault();
    blurExternalFocus(containerRef.current);
    const created = createWidgetsFromChannels(channels, world);
    setWidgets((prev) => [...prev, ...created]);
    setSelection(new Set(created.map((w) => w.id)));
  };

  const view: Viewport = viewport ?? {
    x: Math.round(size.width / 2),
    y: Math.round(size.height / 2),
    scale: 1,
  };
  const singleSelected = isEditing && selectedIds.size === 1;

  return (
    <div
      ref={containerRef}
      data-workspace-id={workspace.id}
      data-editing={isEditing || undefined}
      onDragOver={(e) => {
        if (isEditing && hasDraggedChannels(e.dataTransfer)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={handleCanvasDrop}
      className="relative flex min-h-0 flex-1 cursor-default overflow-hidden bg-surface select-none"
    >
      {size.width > 0 && size.height > 0 ? (
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          x={view.x}
          y={view.y}
          scaleX={view.scale}
          scaleY={view.scale}
          draggable
          onWheel={handleWheel}
          onMouseDown={handleStageMouseDown}
          onDragStart={(e) => {
            const stage = stageRef.current;
            if (!stage || e.target !== stage) return;
            if (canEditItems && e.evt?.shiftKey) {
              stage.stopDrag();
            }
          }}
          onDragEnd={(e) => {
            const stage = stageRef.current;
            if (!stage || e.target !== stage) return;
            commitViewport({ x: stage.x(), y: stage.y(), scale: stage.scaleX() });
          }}
        >
          <Layer ref={layerRef}>
            {widgets.map((widget) => (
              <SchematicWidgetCard
                key={widget.id}
                widget={widget}
                stageScale={view.scale}
                editable={canEditItems}
                selected={isEditing && selectedIds.has(widget.id)}
                resizable={singleSelected}
                handlers={widgetHandlers}
              />
            ))}
          </Layer>
          <Layer listening={false}>
            {isEditing &&
              guides.map((guide, index) => (
                <Fragment key={`${guide.orientation}-${guide.kind}-${index}`}>
                  <Line
                    points={
                      guide.orientation === "vertical"
                        ? [guide.position, guide.start, guide.position, guide.end]
                        : [guide.start, guide.position, guide.end, guide.position]
                    }
                    stroke={SCHEMATIC_STYLE.accent}
                    strokeWidth={1}
                    strokeScaleEnabled={false}
                    opacity={0.9}
                    listening={false}
                  />
                  {guide.anchors.map((anchor, anchorIndex) => (
                    <Circle
                      key={anchorIndex}
                      x={guide.orientation === "vertical" ? guide.position : anchor}
                      y={guide.orientation === "vertical" ? anchor : guide.position}
                      radius={GUIDE_ANCHOR_RADIUS_PX / view.scale}
                      fill={SCHEMATIC_STYLE.accent}
                      listening={false}
                    />
                  ))}
                </Fragment>
              ))}
            {isEditing && marquee && (
              <KonvaRect
                x={marquee.x}
                y={marquee.y}
                width={marquee.width}
                height={marquee.height}
                fill="rgba(50, 93, 205, 0.12)"
                stroke={SCHEMATIC_STYLE.accent}
                strokeWidth={1}
                strokeScaleEnabled={false}
                listening={false}
              />
            )}
          </Layer>
        </Stage>
      ) : (
        <WorkspaceLoading />
      )}
      {isEditing && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 ring-1 ring-inset ring-accent/70"
        />
      )}
    </div>
  );
}
