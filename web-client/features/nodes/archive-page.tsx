import { createMemo, createSignal, onCleanup, Show, untrack } from "solid-js";
import { PageButton, PageFrame, PageSection } from "@/components/page-frame";
import { buildTree, ROOT, type TreeItem, type TreeNode } from "@/components/tree/tree";
import { NO_PREFS } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { createDialog, type DialogProps } from "@/components/ui/dialog";
import { CheckboxControl } from "@/components/ui/form-controls";
import { ResetIcon, TrashCanIcon } from "@/components/ui/icons";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { DIALOG_FIELD } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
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

export function ArchivePage() {
  const [archive, setArchive] = createSignal<Result<readonly ArchivedNode[]>>();
  const [prefs, setPrefs] = createSignal(NO_PREFS);
  const [selected, setSelected] = createSignal<readonly TreeNode[]>([]);
  const [dialog, open] = createDialog<{ readonly nodes: readonly ArchivedNode[]; readonly ids: readonly string[] }>();
  let isLeft = false;
  const load = async () => {
    const loaded = await loadArchive();
    if (isLeft) return;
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
        notes: isInside ? undefined : [place, formatDay(updatedAt)],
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
        await refreshNodes();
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
        <PageSection
          title="Archive"
          actions={
            <>
              <PageButton icon={ResetIcon} label="Restore" disabled={selected().length === 0} onClick={() => void restore(selected())} />
              <PageButton icon={TrashCanIcon} label="Delete" disabled={selected().length === 0} onClick={() => askToDelete(selected())} />
            </>
          }
        >
          <TreeView
            label="Archived items"
            tree={tree()}
            prefs={prefs()}
            setPrefs={setPrefs}
            isPending={isPending}
            actions={{ onRestore: (targets) => void restore(targets), onDelete: askToDelete }}
            onSelectionChange={setSelected}
          />
        </PageSection>
      </Show>
      <Show when={dialog()} keyed>
        {(dialog) => <DeleteArchivedDialog isOpen={dialog.isOpen()} onClose={dialog.close} {...dialog.content} />}
      </Show>
    </PageFrame>
  );
}

function DeleteArchivedDialog(props: DialogProps & { nodes: readonly ArchivedNode[]; ids: readonly string[] }) {
  const { deleted, used } = untrack(() => planDelete(props.nodes, props.ids));
  const ids = deleted.map(({ id }) => id);
  const [withData, setWithData] = createSignal(false);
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
