import type { FieldSet, ValuesOf } from "../model/fields.ts";
import type { Rect, Side, Size } from "../model/geometry.ts";
import type { CommandRequest } from "./command.ts";
import type { Badge, Painter } from "./painter.ts";

export type WidgetBase = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
};

type WidgetFrom<K extends string, F extends FieldSet> = WidgetBase & { readonly kind: K } & ValuesOf<F>;
type FieldPatch<F extends FieldSet> = Partial<ValuesOf<F>>;

type WidgetControl<Patch> = {
  readonly label: string;
  readonly isOn: boolean | undefined;
  readonly rect: Rect;
} & ({ readonly change: Patch } | { readonly send: CommandRequest });

export interface WidgetDefinition<K extends string, F extends FieldSet> {
  readonly kind: K;
  readonly name: string;
  readonly folder: string;
  readonly fields: F;
  readonly initial?: FieldPatch<F>;
  contentSize(widget: WidgetFrom<K, F>): Size;
  minSize(widget: WidgetFrom<K, F>): Size;
  draw(painter: Painter, widget: WidgetFrom<K, F>, rect: Rect): void;
  outsideLabel?(widget: WidgetFrom<K, F>, rect: Rect): Badge | null;
  controls?(widget: WidgetFrom<K, F>, rect: Rect): readonly WidgetControl<FieldPatch<F>>[];
  afterEdit?(before: WidgetFrom<K, F>, after: WidgetFrom<K, F>, patch: Readonly<Record<string, unknown>>): Partial<WidgetFrom<K, F>>;
  // The closest size on the grid, for a widget whose shape is its own.
  fitToSteps?(widget: WidgetFrom<K, F>, size: Size): Partial<WidgetFrom<K, F>> & Size;
  isUsable?(widget: WidgetFrom<K, F>): boolean;
  readonly locksAspect?: boolean;
  portRadius?(widget: WidgetFrom<K, F>): number;
  portPosition?(widget: WidgetFrom<K, F>, side: Side): number;
  // How far a pipe goes on inside the frame.
  portInset?(widget: WidgetFrom<K, F>, side: Side): number;
  // The sides that pipes lead to when the user points at the widget itself. The default is every side.
  pipeSides?(widget: WidgetFrom<K, F>): readonly Side[];
}

export type WidgetOf<D> = D extends WidgetDefinition<infer K, infer F> ? WidgetFrom<K, F> : never;

export const defineWidget = <const K extends string, const F extends FieldSet>(definition: WidgetDefinition<K, F>) => definition;
