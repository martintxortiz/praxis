import { createMemo, createSignal, onCleanup, Show, untrack } from "solid-js";
import { PageFrame } from "@/components/page-frame";
import { buildTree, ROOT, type TreeItem, type TreeNode } from "@/components/tree/tree";
import { NO_PREFS } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { createDialog, type DialogProps } from "@/components/ui/dialog";
import { CheckboxControl } from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { ResetIcon, TrashCanIcon } from "@/components/ui/icons";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { DIALOG_FIELD, SECTION_HEADER } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { CONNECTION_LOST, failure, success, type Result } from "@/lib/result";
import { formatCount, formatDay, isFiniteNumber, isRecord } from "@/lib/values";
import { patchNodes, request, unlessLoggedOut } from "./api";
import { describe, describeUsed, hasData, planDelete, planRestore, readArchive, type ArchivedNode } from "./archive";
import type { TreeName } from "./node";
import { NODE_TREES, NODE_TYPES } from "./node-trees";
import { isPending, onNodesRefresh, refreshNodes, whilePending } from "./nodes";

const TREES = Object.keys(NODE_TREES) as TreeName[];

export const notRestoredToast = (what: string, error: string): ToastOptions => ({ type: "error", title: `Couldn’t restore ${what}`, text: error });

async function loadArchive(): Promise<Result<readonly ArchivedNode[]>> {
  const result = await unlessLoggedOut(await request("/archive"));
  if (!result.ok) return result;
  const nodes = readArchive(result.value);
  return nodes ? success(nodes) : failure("Unexpected response from the Praxis API.");
}

/** Everything that the trees hide, to bring it back or to delete it for good. The API only lets `admin` delete. */
export function ArchivePage() {
  const [archive, setArchive] = createSignal<Result<readonly ArchivedNode[]>>();
  const [prefs, setPrefs] = createSignal(NO_PREFS);
  const [selected, setSelected] = createSignal<readonly TreeNode[]>([]);
  const [dialog, open] = createDialog<{ readonly nodes: readonly ArchivedNode[]; readonly ids: readonly string[] }>();
  let isLeft = false;
  const load = async () => {
    const loaded = await loadArchive();
    if (isLeft) return;
    // Folders start closed, so that a big one does not hide the rest.
    if (loaded.ok && !untrack(archive)) setPrefs({ ...NO_PREFS, collapsed: loaded.value.filter(({ type }) => type === "GROUP").map(({ id }) => id) });
    setArchive(loaded);
  };
  void load();
  const stop = onNodesRefresh(load);
  onCleanup(() => {
    isLeft = true;
    stop();
  });

  const nodes = createMemo(() => {
    const loaded = archive();
    return loaded?.ok ? loaded.value : null;
  });
  const problem = createMemo(() => {
    const loaded = archive();
    return loaded && !loaded.ok ? loaded.error : null;
  });

  /** One folder for each tree. What was archived inside a visible folder is at the top, with the name of that folder. */
  const tree = createMemo(() => {
    const all = nodes() ?? [];
    const ids = new Set(all.map(({ id }) => id));
    const sections = TREES.map((name): TreeItem => ({ id: name, name, parentId: ROOT, isGroup: true }));
    const items = all.map(({ id, parentId, tree, folders, type, name, key, updatedAt }): TreeItem => {
      const isInside = ids.has(parentId);
      const place = type === "DEVICE" ? key : folders.join("/");
      return {
        ...{ id, name, key, parentId: isInside ? parentId : tree },
        isGroup: type === "GROUP",
        isMono: type !== "GROUP" && NODE_TREES[tree].isMono,
        icon: NODE_TYPES[type].icon,
        note: isInside ? undefined : [place, formatDay(updatedAt)].filter(Boolean).join(", "),
      };
    });
    return buildTree([...sections.filter(({ id }) => all.some((node) => node.tree === id)), ...items]);
  });

  const restore = async (targets: readonly TreeNode[]) => {
    const changes = planRestore(
      nodes() ?? [],
      targets.map(({ id }) => id),
    );
    if (changes.length === 0) return;
    const what = targets.length === 1 ? targets[0].name : `${targets.length} items`;
    const result = await whilePending(
      changes.map(({ id }) => id),
      async () => {
        const result = await patchNodes(changes).catch(() => CONNECTION_LOST);
        await refreshNodes(); // Also after an error, because someone else may have changed the same.
        return result;
      },
    );
    if (!result.ok) showToast(notRestoredToast(what, result.error));
  };
  const askToDelete = (targets: readonly TreeNode[]) => {
    if (targets.length > 0) open({ nodes: nodes() ?? [], ids: targets.map(({ id }) => id) });
  };

  return (
    <PageFrame>
      <Show
        when={nodes()}
        fallback={
          <Show when={problem()} fallback={<Loading label="Loading the archive" />}>
            {(problem) => <LoadError what="the archive" text={problem()} onRetry={load} />}
          </Show>
        }
      >
        <section class="group/panel mx-auto flex min-h-0 w-full max-w-160 flex-1 flex-col p-4">
          <div class={cn(SECTION_HEADER, "bg-surface-section pr-0")}>
            <h2 class="flex-1">Archive</h2>
            <IconButton icon={ResetIcon} label="Restore" disabled={selected().length === 0} onClick={() => void restore(selected())} />
            <IconButton icon={TrashCanIcon} label="Delete" disabled={selected().length === 0} onClick={() => askToDelete(selected())} />
          </div>
          <TreeView
            label="Archived items"
            tree={tree()}
            prefs={prefs()}
            setPrefs={setPrefs}
            isPending={isPending}
            actions={{ onRestore: (targets) => void restore(targets), onDelete: askToDelete }}
            onSelectionChange={setSelected}
          />
        </section>
      </Show>
      <Show when={dialog()} keyed>
        {(dialog) => <DeleteArchivedDialog isOpen={dialog.isOpen()} onClose={dialog.close} {...dialog.content} />}
      </Show>
    </PageFrame>
  );
}

/** Asks before archived items are deleted with everything inside them. */
function DeleteArchivedDialog(props: DialogProps & { nodes: readonly ArchivedNode[]; ids: readonly string[] }) {
  const { deleted, used } = untrack(() => planDelete(props.nodes, props.ids));
  const ids = deleted.map(({ id }) => id);
  const [withData, setWithData] = createSignal(false);
  /** Undefined until the API has counted them. */
  const [samples, setSamples] = createSignal<number>();
  if (deleted.some(hasData)) {
    void request("/archive/recorded", "POST", { ids }).then((result) => {
      if (result.ok && isRecord(result.value) && isFiniteNumber(result.value.samples)) setSamples(result.value.samples);
    });
  }
  const confirm = async () => {
    const result = await request("/archive/delete", "POST", { ids, with_data: withData() });
    await refreshNodes();
    return result;
  };

  return (
    <DeleteDialog
      isOpen={props.isOpen}
      onClose={props.onClose}
      title={deleted.length === 1 ? `Delete ${deleted[0].name}` : "Delete archived items"}
      disabled={deleted.length === 0}
      onConfirm={confirm}
    >
      <Show when={deleted.length > 0}>
        <p>
          This deletes <span class="font-medium text-neutral-100">{describe(deleted)}</span>. You cannot undo it.
        </p>
      </Show>
      <Show when={used.length > 0}>
        <p>{describeUsed(used)}</p>
      </Show>
      <Show when={deleted.some(hasData)}>
        <p>A device that sends one of these channels later adds it again.</p>
        <label class="flex w-fit cursor-pointer items-center gap-2 select-none">
          <CheckboxControl value={withData()} surface={DIALOG_FIELD} onChange={setWithData} />
          <span class="text-neutral-100">
            Also delete the recorded data
            <Show when={samples() !== undefined}> ({formatCount(samples() ?? 0, "sample")})</Show>
          </span>
        </label>
      </Show>
    </DeleteDialog>
  );
}
