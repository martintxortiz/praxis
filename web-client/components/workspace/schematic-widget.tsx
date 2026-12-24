"use client";

import type Konva from "konva";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { Group, Rect as KonvaRect, Text } from "react-konva";
import {
  RESIZE_HANDLES,
  SCHEMATIC_STYLE,
  computeHandleRect,
  layoutWidgetCard,
  resizeRectFromDrag,
  startWindowDrag,
  type Point,
  type Rect,
  type ResizeHandleId,
  type ResizeHandleSpec,
  type SchematicWidget,
} from "@/lib/schematic";
import { formatTelemetryValue, telemetry } from "@/lib/telemetry";

const MONO_TEXT_PROPS = {
  fontFamily: SCHEMATIC_STYLE.fontFamily,
  lineHeight: 1,
  wrap: "none",
  ellipsis: true,
  listening: false,
} as const;

const getServerValue = () => undefined;

function setStageCursor(event: Konva.KonvaEventObject<MouseEvent | DragEvent>, cursor: string) {
  const container = event.target.getStage()?.container();
  if (container) container.style.cursor = cursor;
}

export interface WidgetHandlers {
  registerGroup: (id: string, node: Konva.Group | null) => void;
  select: (id: string, additive: boolean) => boolean;
  clickSelect: (id: string, additive: boolean) => void;
  dragStart: (id: string) => void;
  dragMove: (id: string, pos: Point, altKey: boolean) => Point;
  dragEnd: (id: string, pos: Point) => void;
  resize: (id: string, rect: Rect, meta: { handle: ResizeHandleId; altKey: boolean }) => void;
  resizeEnd: () => void;
}

/** Live telemetry schematic card; subscribes per-channel so updates stay isolated. */
export function SchematicWidgetCard({
  widget,
  stageScale,
  editable,
  selected,
  resizable,
  handlers,
}: {
  widget: SchematicWidget;
  stageScale: number;
  editable: boolean;
  selected: boolean;
  resizable: boolean;
  handlers: WidgetHandlers;
}) {
  const cleanupInteractionRef = useRef<(() => void) | null>(null);
  const didDragRef = useRef(false);

  const subscribe = useCallback((cb: () => void) => telemetry.subscribe(widget.channel, cb), [widget.channel]);
  const getSnapshot = useCallback(() => telemetry.getLatest(widget.channel), [widget.channel]);
  const value = useSyncExternalStore(subscribe, getSnapshot, getServerValue);

  useEffect(() => {
    if (!editable) {
      cleanupInteractionRef.current?.();
      cleanupInteractionRef.current = null;
    }
  }, [editable]);
  useEffect(() => () => cleanupInteractionRef.current?.(), []);

  const s = SCHEMATIC_STYLE;
  const valueText = formatTelemetryValue(value, { precision: widget.precision });
  const layout = layoutWidgetCard(widget, valueText);

  const startResize = (handle: ResizeHandleSpec, e: Konva.KonvaEventObject<MouseEvent>) => {
    if (!editable || e.evt.button !== 0) return;
    e.cancelBubble = true;
    e.evt.preventDefault();
    const stage = e.target.getStage();
    if (!stage) return;

    cleanupInteractionRef.current?.();
    handlers.select(widget.id, false);

    const scale = stage.scaleX();
    const [startX, startY] = [e.evt.clientX, e.evt.clientY];
    const origin: Rect = { x: widget.x, y: widget.y, width: layout.width, height: layout.height };

    cleanupInteractionRef.current = startWindowDrag(
      stage.container(),
      handle.cursor,
      (ev) => {
        const next = resizeRectFromDrag(origin, handle, (ev.clientX - startX) / scale, (ev.clientY - startY) / scale);
        handlers.resize(widget.id, next, { handle: handle.id, altKey: ev.altKey });
      },
      () => {
        cleanupInteractionRef.current = null;
        handlers.resizeEnd();
      },
    );
  };

  return (
    <Group
      ref={(node) => handlers.registerGroup(widget.id, node)}
      x={widget.x}
      y={widget.y}
      draggable={editable}
      onMouseDown={(e) => {
        if (!editable || e.evt.button !== 0) return;
        didDragRef.current = false;
        if (handlers.select(widget.id, e.evt.shiftKey || e.evt.ctrlKey || e.evt.metaKey)) {
          cleanupInteractionRef.current?.();
          cleanupInteractionRef.current = startWindowDrag(
            e.target.getStage()?.container() ?? null,
            "grabbing",
            undefined,
            () => {
              cleanupInteractionRef.current = null;
            },
          );
        }
      }}
      onClick={(e) => {
        if (!editable || e.evt.button !== 0 || didDragRef.current) return;
        handlers.clickSelect(widget.id, e.evt.shiftKey || e.evt.ctrlKey || e.evt.metaKey);
      }}
      onTouchStart={() => editable && handlers.select(widget.id, false)}
      onDragStart={() => {
        didDragRef.current = true;
        handlers.dragStart(widget.id);
      }}
      onDragMove={(e) => {
        e.target.position(
          handlers.dragMove(widget.id, { x: e.target.x(), y: e.target.y() }, Boolean(e.evt?.altKey)),
        );
      }}
      onDragEnd={(e) => {
        const snapped = handlers.dragMove(widget.id, { x: e.target.x(), y: e.target.y() }, Boolean(e.evt?.altKey));
        const nextPos = { x: Math.round(snapped.x), y: Math.round(snapped.y) };
        e.target.position(nextPos);
        cleanupInteractionRef.current?.();
        cleanupInteractionRef.current = null;
        handlers.dragEnd(widget.id, nextPos);
      }}
    >
      <KonvaRect width={layout.width} height={layout.height} fill={s.background} cornerRadius={s.cornerRadius} />
      <Text {...MONO_TEXT_PROPS} x={s.paddingX} y={s.paddingY} width={layout.innerW} height={s.titleHeight} text={layout.title} fontSize={s.titleFontSize} fill={s.titleFill} />
      <Text {...MONO_TEXT_PROPS} x={s.paddingX} y={layout.contentY} width={layout.maxTextW} height={s.textHeight} text={valueText} fontSize={s.textFontSize} fill={s.textFill} />
      {layout.unitText && (
        <Text {...MONO_TEXT_PROPS} x={layout.unitX} y={layout.unitY} width={layout.unitW} height={s.unitHeight} text={layout.unitText} fontSize={s.unitFontSize} fill={s.unitFill} />
      )}

      {editable && selected && (
        <>
          <KonvaRect width={layout.width} height={layout.height} stroke={s.accent} strokeWidth={1} strokeScaleEnabled={false} listening={false} />
          {resizable &&
            RESIZE_HANDLES.map((handle) => {
              const box = computeHandleRect(handle, layout.width, layout.height, stageScale);
              return (
                <KonvaRect
                  key={handle.id}
                  x={box.x}
                  y={box.y}
                  width={box.width}
                  height={box.height}
                  offsetX={box.offset}
                  offsetY={box.offset}
                  fill={box.isCorner ? s.accent : "transparent"}
                  hitStrokeWidth={box.hitStrokeWidth}
                  onMouseDown={(e) => startResize(handle, e)}
                  onMouseEnter={(e) => {
                    e.cancelBubble = true;
                    if (!cleanupInteractionRef.current) setStageCursor(e, handle.cursor);
                  }}
                  onMouseLeave={(e) => {
                    e.cancelBubble = true;
                    if (!cleanupInteractionRef.current) setStageCursor(e, "");
                  }}
                />
              );
            })}
        </>
      )}
    </Group>
  );
}
