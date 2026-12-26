import type { FieldSet, ValuesOf } from "../model/fields.ts";
import type { Rect, Side, Size } from "../model/geometry.ts";
import type { CommandRequest } from "./command.ts";
import type { Badge, Painter } from "./painter.ts";

export type WidgetBase = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** Omitted means "as big as the content needs". */
  readonly width?: number;
  readonly height?: number;
};

type WidgetFrom<K extends string, F extends FieldSet> = WidgetBase & { readonly kind: K } & ValuesOf<F>;
type FieldPatch<F extends FieldSet> = Partial<ValuesOf<F>>;

/** A part of a widget that can be pressed while the workspace is not being edited, with the mouse or the keyboard. */
export type WidgetControl<Patch> = {
  readonly label: string;
  /** Undefined when it is not known. */
  readonly isOn: boolean | undefined;
  readonly rect: Rect;
} & (
  | { /** What pressing it changes in the widget. */ readonly change: Patch }
  | { /** The command that pressing it sends. This never changes the widget. */ readonly send: CommandRequest }
);

/**
 * Everything the schematic needs to know about one kind of widget.
 * To add a kind: write its definition file, add it to `widgets/registry.ts`, and give it a preview in `panels/asset-preview.tsx`.
 */
export interface WidgetDefinition<K extends string, F extends FieldSet> {
  readonly kind: K;
  /** Name and folder shown in the assets panel. */
  readonly name: string;
  readonly folder: string;
  /** The editable properties. Loading, saving, editing and the properties panel all follow from these. */
  readonly fields: F;
  /** Property values a freshly dropped widget starts with, where they differ from the field fallbacks. */
  readonly initial?: FieldPatch<F>;
  /** Size that fits the content, used while the widget has no explicit size. */
  contentSize(widget: WidgetFrom<K, F>): Size;
  /** Smallest size the user can resize to. */
  minSize(widget: WidgetFrom<K, F>): Size;
  /** Only called when `rect` is on screen. */
  draw(painter: Painter, widget: WidgetFrom<K, F>, rect: Rect): void;
  /** Label next to the widget. It can be on screen while the widget itself is not. */
  outsideLabel?(widget: WidgetFrom<K, F>, rect: Rect): Badge | null;
  controls?(widget: WidgetFrom<K, F>, rect: Rect): readonly WidgetControl<FieldPatch<F>>[];
  /** Adjusts position and size after a property edit, for kinds whose size depends on their properties. */
  afterEdit?(before: WidgetFrom<K, F>, after: WidgetFrom<K, F>, patch: Readonly<Record<string, unknown>>): Partial<WidgetBase>;
  /** False when the saved widget cannot be shown, for example because its symbol is unknown. */
  isUsable?(widget: WidgetFrom<K, F>): boolean;
  /** Keeps proportions while resizing. */
  readonly locksAspect?: boolean;
  /** Corner rounding of the outline that connections attach to. */
  portRadius?(widget: WidgetFrom<K, F>): number;
  /** Where along a side (0..1) the default connection port sits. The middle unless given. */
  portPosition?(widget: WidgetFrom<K, F>, side: Side): number;
}

export type WidgetOf<D> = D extends WidgetDefinition<infer K, infer F> ? WidgetFrom<K, F> : never;

/** Only exists so TypeScript can work out the field types of a definition. */
export const defineWidget = <const K extends string, const F extends FieldSet>(definition: WidgetDefinition<K, F>) => definition;
