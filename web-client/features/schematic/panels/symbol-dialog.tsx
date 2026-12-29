import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, Show, untrack } from "solid-js";
import { DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import { CheckboxControl, type Option } from "@/components/ui/form-controls";
import { SelectControl } from "@/components/ui/select-control";
import { DIALOG_FIELD, INPUT } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { parseNumber } from "@/lib/values";
import { symbolLibrary } from "../symbols/library";
import { createSymbol, readSymbol, type SYMBOL_ALIGNMENTS, type SchematicSymbol } from "../symbols/symbol";
import { SymbolPreview } from "./asset-preview";

const isBlank = (text: string) => text.trim() === "";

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

export function saveSymbols(symbols: readonly SchematicSymbol[]) {
  if (!symbolLibrary.save(symbols)) showToast(SYMBOLS_NOT_STORED);
}

export const SYMBOL_NOT_REMOVED: ToastOptions = {
  type: "warning",
  text: "The browser could not store this change. After a reload, the symbol is as it was before.",
  stays: true,
};

export function removeSymbol(id: string) {
  if (!symbolLibrary.remove(id)) showToast(SYMBOL_NOT_REMOVED);
}

export function SymbolDialog(props: DialogProps & { symbol: SchematicSymbol | undefined }) {
  const edited = untrack(() => props.symbol);
  const id = createUniqueId();
  const [form, setForm] = createSignal({
    name: edited?.name ?? "",
    folder: edited?.folder ?? "Custom",
    alignment: edited?.alignment ?? "axis",
    originX: edited?.flowOrigin?.x.toString() ?? "",
    originY: edited?.flowOrigin?.y.toString() ?? "",
    circularPorts: edited?.circularPorts ?? false,
    isValve: edited?.interactiveState === "valve",
    svg: edited?.svg ?? "",
  });
  const [error, setError] = createSignal<string | null>(null);
  const change = (changes: Partial<ReturnType<typeof form>>) => {
    setError(null);
    setForm((current) => ({ ...current, ...changes }));
  };

  const values = () => {
    const { originX, originY, isValve, ...rest } = form();
    const [x, y] = [parseNumber(originX), parseNumber(originY)];
    return {
      ...rest,
      interactiveState: isValve ? ("valve" as const) : null,
      flowOrigin: x === null || y === null ? null : { x, y },
    };
  };
  const isOriginUsable = () => {
    const { originX, originY } = form();
    return [originX, originY].every(isBlank) || ![originX, originY].some((text) => parseNumber(text) === null);
  };
  const preview = createMemo(() => readSymbol({ id: "preview", name: "Preview", folder: "Preview", svg: form().svg }));

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    if (!props.isOpen) return;
    const takenIds = new Set(symbolLibrary.list().map((symbol) => symbol.id));
    const symbol = edited ? readSymbol({ ...values(), id: edited.id }) : createSymbol(values(), takenIds);
    if (!symbol) return void setError("Provide a name, folder, and valid SVG containing drawable shapes.");
    saveSymbols([symbol]);
    props.onClose();
  };

  return (
    <ModalDialog
      isOpen={props.isOpen}
      onClose={props.onClose}
      title={
        edited ? (
          <>
            Edit <span class="font-bold">{edited.name}</span>
          </>
        ) : (
          "Create new symbol"
        )
      }
    >
      <form onSubmit={submit} class="flex min-h-0 flex-1 flex-col">
        <div class="flex min-h-0 flex-1 flex-col gap-3 px-2 pt-2">
          <div class="flex items-center gap-3">
            <div class="flex size-16 shrink-0 items-center justify-center rounded-[2px] border border-line bg-surface">
              <Show when={preview()} keyed fallback={<span class="text-[11px] text-neutral-400">No SVG</span>}>
                {(symbol) => <SymbolPreview symbol={symbol} class="size-12" />}
              </Show>
            </div>
            <div class="grid min-w-0 flex-1 grid-cols-2 gap-2">
              <Labelled label="Name" id={`${id}-name`}>
                <input
                  id={`${id}-name`}
                  type="text"
                  required
                  data-autofocus=""
                  autocomplete="off"
                  value={form().name}
                  onInput={(e) => change({ name: e.currentTarget.value })}
                  placeholder="Relief Valve"
                  class={cn(TEXT_FIELD, "h-7")}
                />
              </Labelled>
              <Labelled label="Folder" id={`${id}-folder`}>
                <input
                  id={`${id}-folder`}
                  type="text"
                  required
                  autocomplete="off"
                  value={form().folder}
                  onInput={(e) => change({ folder: e.currentTarget.value })}
                  placeholder="Valves"
                  class={cn(TEXT_FIELD, "h-7")}
                />
              </Labelled>
            </div>
          </div>

          <div class="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-2">
            <Labelled label="Alignment" id={`${id}-alignment`}>
              <SelectControl
                id={`${id}-alignment`}
                label="Alignment"
                options={ALIGNMENTS}
                value={form().alignment}
                surface={DIALOG_FIELD}
                onChange={(alignment) => change({ alignment })}
              />
            </Labelled>
            <OriginField id={`${id}-x`} label="Origin X" value={form().originX} onChange={(originX) => change({ originX })} />
            <OriginField id={`${id}-y`} label="Origin Y" value={form().originY} onChange={(originY) => change({ originY })} />
          </div>

          <div class="flex flex-wrap gap-x-4 gap-y-2 text-neutral-300">
            <label class="flex cursor-pointer items-center gap-2 select-none">
              <CheckboxControl value={form().circularPorts} surface={DIALOG_FIELD} onChange={(circularPorts) => change({ circularPorts })} />
              Circular port perimeter
            </label>
            <label class="flex cursor-pointer items-center gap-2 select-none">
              <CheckboxControl value={form().isValve} surface={DIALOG_FIELD} onChange={(isValve) => change({ isValve })} />
              Clickable open/closed state (view mode)
            </label>
          </div>

          <Labelled label="SVG markup" id={`${id}-svg`} class="min-h-0 flex-1">
            <textarea
              id={`${id}-svg`}
              value={form().svg}
              required
              onInput={(e) => change({ svg: e.currentTarget.value })}
              placeholder='<svg viewBox="0 0 64 64">...</svg>'
              spellcheck="false"
              class={cn(TEXT_FIELD, "min-h-32 flex-1 resize-none py-2 font-mono text-xs")}
            />
          </Labelled>
        </div>
        <DialogFooter submitLabel={edited ? "Save" : "Create"} onClose={props.onClose} message={error()} disabled={!preview() || !isOriginUsable()} />
      </form>
    </ModalDialog>
  );
}

const Labelled = (props: { label: string; id: string; class?: string; children: JSX.Element }) => (
  <div class={cn("flex flex-col gap-1", props.class)}>
    <label for={props.id} class="text-xs text-neutral-400">
      {props.label}
    </label>
    {props.children}
  </div>
);

const OriginField = (props: { id: string; label: string; value: string; onChange: (value: string) => void }) => (
  <Labelled label={props.label} id={props.id}>
    <input
      id={props.id}
      type="text"
      inputmode="decimal"
      value={props.value}
      onInput={(e) => props.onChange(e.currentTarget.value)}
      placeholder="Auto"
      aria-invalid={!isBlank(props.value) && parseNumber(props.value) === null ? "true" : undefined}
      class={cn(TEXT_FIELD, "h-7 font-mono placeholder:font-sans aria-invalid:text-danger")}
    />
  </Labelled>
);
