import { cn } from "@/lib/cn";

/** The drawing of an icon, in the format of Carbon. */
export interface IconShape {
  readonly attrs: { readonly viewBox: string };
  readonly content: readonly IconPart[];
}
export interface IconPart {
  readonly elem: string;
  readonly attrs: Readonly<Record<string, string | number>>;
}

const markup = ({ elem, attrs }: IconPart) =>
  `<${elem} ${Object.entries(attrs)
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ")}/>`;

/** Never read by a screen reader, so what it means has to be said in another way. */
export const Icon = (props: { icon: IconShape; size?: number; class?: string }) => (
  <svg
    width={props.size ?? 16}
    height={props.size ?? 16}
    viewBox={props.icon.attrs.viewBox}
    fill="currentColor"
    aria-hidden="true"
    class={cn("shrink-0", props.class)}
    // eslint-disable-next-line solid/no-innerhtml -- Drawings are part of the code, and never come from a user.
    innerHTML={props.icon.content.map(markup).join("")}
  />
);
