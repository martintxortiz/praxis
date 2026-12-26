"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { DialogFooter, ModalDialog } from "@/components/ui/dialog";
import { CheckboxControl, SelectControl, type Option } from "@/components/ui/form-controls";
import { DIALOG_FIELD, INPUT } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { symbolLibrary } from "../symbols/library";
import { createSymbol, readSymbol, type SYMBOL_ALIGNMENTS, type SchematicSymbol } from "../symbols/symbol";
import { SymbolPreview } from "./asset-preview";

type Alignment = (typeof SYMBOL_ALIGNMENTS)[number];

const ALIGNMENTS: readonly Option<Alignment>[] = [
  { value: "axis", label: "Horizontal / Vertical" },
  { value: "cardinal", label: "4-Way (Up / Right / Down / Left)" },
  { value: "corner", label: "4-Way Corner" },
  { value: "none", label: "Fixed" },
];

const TEXT_FIELD = cn(DIALOG_FIELD, INPUT);

export const SYMBOLS_NOT_STORED: ToastOptions = {
  type: "warning",
  text: "The browser could not store your symbols. Export them, or they are gone after a reload.",
  stays: true,
};

/** Adds symbols to the library, and warns when the browser could not store them. */
export function saveSymbols(symbols: readonly SchematicSymbol[]) {
  if (!symbolLibrary.save(symbols)) showToast(SYMBOLS_NOT_STORED);
}

export const SYMBOL_NOT_REMOVED: ToastOptions = {
  type: "warning",
  text: "The browser could not store this change. After a reload, the symbol is as it was before.",
  stays: true,
};

/** Deletes a symbol or restores the built-in one, and warns when the browser could not store that. */
export function removeSymbol(id: string) {
  if (!symbolLibrary.remove(id)) showToast(SYMBOL_NOT_REMOVED);
}

/** Adds a symbol to the library, or edits one. */
export function SymbolDialog({
  symbol,
  isOpen,
  onOpenChange,
}: {
  symbol?: SchematicSymbol;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  return (
    <ModalDialog
      open={isOpen}
      onOpenChange={onOpenChange}
      title={
        symbol ? (
          <>
            Edit <span className="font-bold">{symbol.name}</span>
          </>
        ) : (
          "Create new symbol"
        )
      }
    >
      {isOpen && <SymbolForm edited={symbol} onDone={() => onOpenChange(false)} />}
    </ModalDialog>
  );
}

function SymbolForm({ edited, onDone }: { edited?: SchematicSymbol; onDone: () => void }) {
  const alignmentId = useId();
  const [form, setForm] = useState({
    name: edited?.name ?? "",
    folder: edited?.folder ?? "Custom",
    alignment: edited?.alignment ?? "axis",
    originX: edited?.flowOrigin?.x.toString() ?? "",
    originY: edited?.flowOrigin?.y.toString() ?? "",
    circularPorts: edited?.circularPorts ?? false,
    isValve: edited?.interactiveState === "valve",
    svg: edited?.svg ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const change = (changes: Partial<typeof form>) => setForm((current) => ({ ...current, ...changes }));

  const { originX, originY, isValve, ...rest } = form;
  const values = {
    ...rest,
    interactiveState: isValve ? ("valve" as const) : null,
    // Reading the symbol ignores this when either number is not valid.
    flowOrigin: originX.trim() && originY.trim() ? { x: Number(originX), y: Number(originY) } : null,
  };
  const preview = readSymbol({ ...values, id: "preview", name: form.name.trim() || "Preview", folder: "Preview" });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const takenIds = new Set(symbolLibrary.list().map(({ id }) => id));
    const symbol = edited ? readSymbol({ ...values, id: edited.id }) : createSymbol(values, takenIds);
    if (!symbol) return setError("Provide a name, folder, and valid SVG containing drawable shapes.");
    saveSymbols([symbol]);
    onDone();
  };

  return (
    <form onSubmit={submit} onChange={() => setError(null)} className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-2 pt-2">
        <div className="flex items-center gap-3">
          <div className="flex size-16 shrink-0 items-center justify-center rounded-[2px] border border-line bg-surface">
            {preview ? <SymbolPreview symbol={preview} className="size-12" /> : <span className="text-[11px] text-neutral-400">No SVG</span>}
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
            <Labelled label="Name">
              <input
                type="text"
                required
                data-autofocus
                autoComplete="off"
                value={form.name}
                onChange={(e) => change({ name: e.target.value })}
                placeholder="Relief Valve"
                className={cn(TEXT_FIELD, "h-7")}
              />
            </Labelled>
            <Labelled label="Folder">
              <input
                type="text"
                required
                autoComplete="off"
                value={form.folder}
                onChange={(e) => change({ folder: e.target.value })}
                placeholder="Valves"
                className={cn(TEXT_FIELD, "h-7")}
              />
            </Labelled>
          </div>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-2">
          <Labelled label="Alignment" id={alignmentId}>
            <SelectControl
              id={alignmentId}
              label="Alignment"
              options={ALIGNMENTS}
              value={form.alignment}
              surface={DIALOG_FIELD}
              onChange={(alignment) => change({ alignment })}
            />
          </Labelled>
          {(["originX", "originY"] as const).map((key) => (
            <Labelled key={key} label={key === "originX" ? "Origin X" : "Origin Y"}>
              <input
                type="text"
                inputMode="decimal"
                value={form[key]}
                onChange={(e) => change({ [key]: e.target.value })}
                placeholder="Auto"
                className={cn(TEXT_FIELD, "h-7 font-mono")}
              />
            </Labelled>
          ))}
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-2 text-neutral-300">
          <label className="flex cursor-pointer items-center gap-2 select-none">
            <CheckboxControl value={form.circularPorts} surface={DIALOG_FIELD} onChange={(circularPorts) => change({ circularPorts })} />
            Circular port perimeter
          </label>
          <label className="flex cursor-pointer items-center gap-2 select-none">
            <CheckboxControl value={isValve} surface={DIALOG_FIELD} onChange={(isValve) => change({ isValve })} />
            Clickable open/closed state (view mode)
          </label>
        </div>

        <Labelled label="SVG markup" className="min-h-0 flex-1">
          <textarea
            value={form.svg}
            required
            onChange={(e) => change({ svg: e.target.value })}
            placeholder='<svg viewBox="0 0 64 64">...</svg>'
            spellCheck={false}
            className={cn(TEXT_FIELD, "min-h-32 flex-1 resize-none py-2 font-mono text-xs")}
          />
        </Labelled>
      </div>
      <DialogFooter submitLabel={edited ? "Save" : "Create"} message={error} disabled={!preview} />
    </form>
  );
}

/** A control under its label. Give the `id` of a control that is not a plain input. */
function Labelled({ label, id, className, children }: { label: string; id?: string; className?: string; children: ReactNode }) {
  const Tag = id ? "div" : "label";
  const Label = id ? "label" : "span";
  return (
    <Tag className={cn("flex flex-col gap-1", className)}>
      <Label htmlFor={id} className="text-xs text-neutral-400">
        {label}
      </Label>
      {children}
    </Tag>
  );
}
