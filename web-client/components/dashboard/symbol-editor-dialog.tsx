"use client";

import { useState, type FormEvent } from "react";
import { DialogError, DialogFooter, ModalDialog } from "@/components/ui/dialog";
import { CheckboxControl, SelectControl } from "@/components/ui/form-controls";
import { cn } from "@/lib/cn";
import {
  SCHEMATIC_STYLE,
  SYMBOL_ALIGNMENT_MODES,
  compileSymbolDefinition,
  createSymbolFromSvg,
  formatSvgMatrix,
  getAllSymbols,
  parseSymbolDefinition,
  slugifySymbolId,
  upsertCustomSymbols,
  type CompiledSchematicSymbol,
  type SymbolAlignmentMode,
} from "@/lib/schematic";
import { FOCUS_RING } from "@/lib/ui";

const INPUT_CLASS = cn(
  "h-7 w-full min-w-0 rounded-[2px] bg-surface-hover px-2 text-[13px] text-neutral-100 placeholder:text-neutral-500 hover:bg-surface-active",
  FOCUS_RING,
);

export function SymbolSvgPreview({
  symbol,
  className = "h-7 w-7 shrink-0",
}: {
  symbol: Pick<CompiledSchematicSymbol, "parsed" | "previewViewBox">;
  className?: string;
}) {
  return (
    <svg viewBox={symbol.previewViewBox} aria-hidden="true" className={className}>
      {symbol.parsed.shapes.map((shape, index) => (
        <path
          key={index}
          d={shape.d}
          transform={formatSvgMatrix(shape.matrix)}
          fill={
            shape.fill === "none"
              ? "none"
              : shape.fill === "currentColor"
                ? SCHEMATIC_STYLE.boxStroke
                : shape.fill
          }
          stroke={
            shape.stroke === "none"
              ? "none"
              : shape.stroke === "currentColor"
                ? SCHEMATIC_STYLE.boxStroke
                : shape.stroke
          }
          strokeWidth={shape.stroke === "none" ? undefined : (shape.strokeWidth ?? symbol.parsed.defaultStrokeWidth)}
          strokeDasharray={shape.strokeDasharray?.join(" ")}
          strokeLinecap={shape.strokeLinecap ?? "round"}
          strokeLinejoin={shape.strokeLinejoin ?? "round"}
        />
      ))}
    </svg>
  );
}

function SymbolEditorForm({
  initial,
  onDone,
}: {
  initial: CompiledSchematicSymbol | null;
  onDone: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [folder, setFolder] = useState(initial?.folder ?? "Custom");
  const [alignment, setAlignment] = useState<SymbolAlignmentMode>(initial?.alignment ?? "axis");
  const [originX, setOriginX] = useState(initial?.flowOrigin ? String(initial.flowOrigin.x) : "");
  const [originY, setOriginY] = useState(initial?.flowOrigin ? String(initial.flowOrigin.y) : "");
  const [circularPorts, setCircularPorts] = useState(initial?.circularPorts ?? false);
  const [interactiveValve, setInteractiveValve] = useState(initial?.interactiveState === "valve");
  const [svg, setSvg] = useState(initial?.svg ?? "");
  const [error, setError] = useState<string | null>(null);

  const flowOrigin = (() => {
    const x = originX.trim() ? Number(originX.trim()) : Number.NaN;
    const y = originY.trim() ? Number(originY.trim()) : Number.NaN;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
  })();

  const previewDef = parseSymbolDefinition({
    id: initial?.id ?? slugifySymbolId(name || "preview"),
    name: name.trim() || "Preview",
    folder: folder.trim() || "Custom",
    svg,
    alignment,
    flowOrigin,
    circularPorts,
    interactiveState: interactiveValve ? "valve" : undefined,
  });
  const preview = previewDef ? compileSymbolDefinition(previewDef) : null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const existingIds = new Set(getAllSymbols().map((s) => s.id));
    const def = initial
      ? parseSymbolDefinition({
          id: initial.id,
          name: name.trim(),
          folder: folder.trim(),
          svg,
          alignment,
          flowOrigin,
          circularPorts,
          interactiveState: interactiveValve ? "valve" : undefined,
        })
      : createSymbolFromSvg(svg, {
          name,
          folder,
          alignment,
          flowOrigin,
          circularPorts,
          interactiveState: interactiveValve ? "valve" : undefined,
          existingIds,
        });

    if (!def) {
      setError("Provide a name, folder, and valid SVG containing drawable shapes.");
      return;
    }
    upsertCustomSymbols([def]);
    onDone();
  };

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-3 px-2 pt-2">
      <div className="flex items-center gap-3">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[2px] border border-line bg-surface">
          {preview ? (
            <SymbolSvgPreview symbol={preview} className="h-12 w-12" />
          ) : (
            <span className="text-[11px] text-neutral-500">No SVG</span>
          )}
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-neutral-400">Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => { setName(e.target.value); setError(null); }}
              placeholder="e.g. Relief Valve"
              className={INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-neutral-400">Folder</span>
            <input
              type="text"
              value={folder}
              onChange={(e) => { setFolder(e.target.value); setError(null); }}
              placeholder="Valves"
              className={INPUT_CLASS}
            />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-2">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-neutral-400">Alignment</span>
          <SelectControl
            ariaLabel="Alignment"
            items={SYMBOL_ALIGNMENT_MODES}
            value={alignment}
            triggerClassName="rounded-[2px] bg-surface-hover hover:bg-surface-active"
            onChange={setAlignment}
          />
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-400">Origin X</span>
          <input
            type="text"
            inputMode="decimal"
            value={originX}
            onChange={(e) => setOriginX(e.target.value)}
            placeholder="Auto"
            className={cn(INPUT_CLASS, "font-mono")}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-400">Origin Y</span>
          <input
            type="text"
            inputMode="decimal"
            value={originY}
            onChange={(e) => setOriginY(e.target.value)}
            placeholder="Auto"
            className={cn(INPUT_CLASS, "font-mono")}
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-2 text-neutral-300">
        <label className="flex items-center gap-2">
          <CheckboxControl checked={circularPorts} onCheckedChange={setCircularPorts} />
          <span>Circular port perimeter</span>
        </label>
        <label className="flex items-center gap-2">
          <CheckboxControl checked={interactiveValve} onCheckedChange={setInteractiveValve} />
          <span>Clickable open/closed state (view mode)</span>
        </label>
      </div>

      <label className="flex min-h-0 flex-1 flex-col gap-1">
        <span className="text-xs text-neutral-400">SVG Markup</span>
        <textarea
          value={svg}
          onChange={(e) => { setSvg(e.target.value); setError(null); }}
          placeholder="<svg viewBox=&quot;0 0 64 64&quot;>...</svg>"
          spellCheck={false}
          className={cn(
            "min-h-32 flex-1 resize-none rounded-[2px] bg-surface-hover p-2 font-mono text-xs text-neutral-100 placeholder:text-neutral-500 hover:bg-surface-active",
            FOCUS_RING,
          )}
        />
      </label>

      <DialogError message={error} />
      <DialogFooter submitLabel={initial ? "Save changes" : "Add symbol"} disabled={!preview} />
    </form>
  );
}

export function SymbolEditorDialog({
  open,
  symbol,
  onOpenChange,
}: {
  open: boolean;
  symbol: CompiledSchematicSymbol | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      title={symbol ? `Edit ${symbol.name}` : "Add Symbol"}
      size="md"
    >
      {open && (
        <SymbolEditorForm
          key={symbol?.id ?? "new"}
          initial={symbol}
          onDone={() => onOpenChange(false)}
        />
      )}
    </ModalDialog>
  );
}
