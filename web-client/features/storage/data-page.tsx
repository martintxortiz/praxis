import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";
import { PageButton, PageFrame, PageSection } from "@/components/page-frame";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { createDialog, type DialogProps } from "@/components/ui/dialog";
import { ErrorMessage } from "@/components/ui/error-message";
import { IconButton } from "@/components/ui/icon-button";
import { TrashCanIcon } from "@/components/ui/icons";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { OverflowText } from "@/components/ui/overflow-text";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { DIALOG_FIELD, INPUT, LIST_ROW } from "@/components/ui/styles";
import { request, unlessLoggedOut } from "@/features/nodes/api";
import { cn } from "@/lib/cn";
import { failure, success, type Result } from "@/lib/result";
import { formatBytes } from "@/lib/values";
import { describe, OTHER_COLOR, readStoredData, segmentsOf, totalBytes, withColors, type Source, type StoredData } from "./data";

const REFRESH_MS = 1000;
const NO_COLORS: ReadonlyMap<string, string> = new Map();

async function loadStoredData(): Promise<Result<StoredData>> {
  const result = await unlessLoggedOut(await request("/data"));
  if (!result.ok) return result;
  const data = readStoredData(result.value);
  return data ? success(data) : failure("Unexpected response from the Praxis API.");
}

export function DataPage() {
  const [data, setData] = createSignal<Result<StoredData>>();
  const [colors, setColors] = createSignal(NO_COLORS);
  const [dialog, open] = createDialog<Source | null>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isLeft = false;
  const load = async () => {
    clearTimeout(timer);
    const result = await loadStoredData();
    if (isLeft) return;
    clearTimeout(timer);
    setData(result);
    if (!result.ok) return;
    const { sources, isBusy } = result.value;
    if (sources) setColors((current) => withColors(current, sources));
    if (isBusy) timer = setTimeout(() => void load(), REFRESH_MS);
  };
  void load();
  onCleanup(() => {
    isLeft = true;
    clearTimeout(timer);
  });

  const remove = async (source: Source | null): Promise<Result<unknown>> => {
    const result = await request(source ? `/data/${encodeURIComponent(source.device)}` : "/data", "DELETE");
    await load();
    return result;
  };

  const sources = createMemo(() => {
    const loaded = data();
    return loaded?.ok ? loaded.value.sources : null;
  });
  const problem = createMemo(() => {
    const loaded = data();
    return loaded && !loaded.ok ? loaded : null;
  });
  return (
    <PageFrame>
      <Show
        when={sources()}
        fallback={
          <Show when={problem()} fallback={<Loading label="Measuring the recorded data" />}>
            {(problem) => (
              <Show when={problem().status === 403} fallback={<LoadError what="the recorded data" text={problem().error} onRetry={load} />}>
                <ErrorMessage text={problem().error} />
              </Show>
            )}
          </Show>
        }
      >
        {(sources) => (
          <PageSection
            title="Data"
            detail={sources().length > 0 ? formatBytes(totalBytes(sources())) : undefined}
            actions={<PageButton icon={TrashCanIcon} label="Delete all" disabled={sources().length === 0} onClick={() => open(null)} />}
          >
            <Show when={sources().length > 0} fallback={<p class="px-2 text-[13px] text-neutral-400">No recorded data yet</p>}>
              <div aria-hidden="true" class="mx-2 mb-4 flex h-3 shrink-0 gap-0.5 overflow-hidden rounded-[2px]">
                <For each={segmentsOf(sources(), colors())}>
                  {({ color, bytes, label }) => (
                    <span title={label} class="min-w-0.5 basis-0" style={{ "background-color": color, "flex-grow": bytes }} />
                  )}
                </For>
              </div>
              <ScrollArea class="-mx-px p-px">
                <ul class="flex flex-col gap-px">
                  <For each={sources()} keyed={({ device }) => device}>
                    {(source) => (
                      <li class={LIST_ROW}>
                        <span
                          aria-hidden="true"
                          class="size-2 shrink-0 rounded-full"
                          style={{ "background-color": colors().get(source().device) ?? OTHER_COLOR }}
                        />
                        <OverflowText class="flex-1">{source().name}</OverflowText>
                        <OverflowText class="flex-1 font-mono text-neutral-400 @max-md:hidden">
                          {source().name.includes(source().device) ? "" : source().device}
                        </OverflowText>
                        <OverflowText class="flex-1 text-neutral-400 tabular-nums @max-2xl:hidden">
                          {[...new Set(source().days)].join(" to ")}
                        </OverflowText>
                        <span class="w-20 shrink-0 text-right tabular-nums">{formatBytes(source().bytes)}</span>
                        <Show
                          when={!source().isDeleting}
                          fallback={
                            <span role="status" aria-label={`Deleting the data of ${source().name}`} class="flex size-7 items-center justify-center">
                              <Spinner class="text-neutral-400" />
                            </span>
                          }
                        >
                          <IconButton icon={TrashCanIcon} label={`Delete the data of ${source().name}`} onClick={() => open(source())} />
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </ScrollArea>
            </Show>
          </PageSection>
        )}
      </Show>
      <Show when={dialog()} keyed>
        {(dialog) => (
          <DeleteDataDialog
            isOpen={dialog.isOpen()}
            onClose={dialog.close}
            source={dialog.content}
            sources={sources() ?? []}
            onConfirm={() => remove(dialog.content)}
          />
        )}
      </Show>
    </PageFrame>
  );
}

const CONFIRMATION = "delete all data";

export function DeleteDataDialog(
  props: DialogProps & { source: Source | null; sources: readonly Source[]; onConfirm: () => Promise<Result<unknown>> },
) {
  const id = createUniqueId();
  const [typed, setTyped] = createSignal("");
  const deleted = () => (props.source ? [props.source] : props.sources);
  const period = () => {
    const days = props.source?.days;
    if (!days) return "";
    return days[0] === days[1] ? ` of ${days[0]}` : ` from ${days[0]} to ${days[1]}`;
  };
  const isConnected = () => deleted().some((source) => source.isConnected);
  return (
    <DeleteDialog
      isOpen={props.isOpen}
      onClose={props.onClose}
      title={props.source ? `Delete the data of ${props.source.name}` : "Delete all recorded data"}
      disabled={!props.source && typed().trim().toLowerCase() !== CONFIRMATION}
      onConfirm={() => props.onConfirm()}
    >
      <p>
        This deletes <span class="font-medium text-neutral-100">{describe(deleted()) || "what is left"}</span>
        {period()} ({formatBytes(totalBytes(deleted()))}). You cannot undo it.
      </p>
      <p>
        Workspaces, channels and devices stay. {isConnected() && "Connected devices continue to record. "}
        Backups may still have the data.
      </p>
      <Show when={!props.source}>
        <div class="flex flex-col gap-1">
          <label for={id}>Type “{CONFIRMATION}” to continue</label>
          <input
            id={id}
            autocomplete="off"
            spellcheck="false"
            data-autofocus=""
            value={typed()}
            onInput={(e) => setTyped(e.currentTarget.value)}
            class={cn(DIALOG_FIELD, INPUT, "h-7")}
          />
        </div>
      </Show>
    </DeleteDialog>
  );
}
