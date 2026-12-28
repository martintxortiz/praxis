import type { ComponentProps, JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { PageButton, PageFrame, PageSection } from "@/components/page-frame";
import { COPY_BLOCKED } from "@/components/tree/tree-view";
import { createDialog, DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import { ErrorMessage } from "@/components/ui/error-message";
import { FieldRow } from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { Icon, type IconShape } from "@/components/ui/icon";
import { AddAltIcon, CopyIcon, EditIcon, PasswordIcon, TrashCanIcon, UserIcon } from "@/components/ui/icons";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { OverflowText } from "@/components/ui/overflow-text";
import { ScrollArea } from "@/components/ui/scroll-area";
import { DIALOG_FIELD, INPUT, LIST_ROW } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import { request, unlessLoggedOut } from "@/features/nodes/api";
import { cn } from "@/lib/cn";
import { failure, success, type Result } from "@/lib/result";
import { isRecord, isText } from "@/lib/values";

const FIELD = cn(DIALOG_FIELD, INPUT, "h-7");
const UNEXPECTED = failure("Unexpected response from the Praxis API.");

function readNames(list: unknown): readonly string[] | null {
  if (!Array.isArray(list)) return null;
  const names: unknown[] = list.map((item) => (isRecord(item) ? item.name : null));
  return names.every(isText) ? names : null;
}

interface Task {
  readonly title: string;
  readonly submitLabel: string;
  readonly method: "POST" | "PUT" | "DELETE";
  readonly name?: string;
  readonly content: () => JSX.Element;
}

export const UsersPage = () => (
  <AccessPage
    title="Users"
    path="/users"
    icon={UserIcon}
    add={{
      title: "Add user",
      submitLabel: "Add",
      method: "POST",
      content: () => (
        <>
          <NameField />
          <PasswordField />
        </>
      ),
    }}
    edit={(name) => ({
      title: `Change the password of ${name}`,
      submitLabel: "Save",
      method: "PUT",
      name,
      content: () => <PasswordField data-autofocus="" />,
    })}
    remove={(name) => ({
      title: `Remove the user ${name}`,
      submitLabel: "Remove",
      method: "DELETE",
      name,
      content: () => <Text>This logs the user out immediately.</Text>,
    })}
  />
);

export const ApiKeysPage = () => (
  <AccessPage
    title="API keys"
    path="/api-keys"
    icon={PasswordIcon}
    add={{ title: "Create API key", submitLabel: "Create", method: "POST", content: () => <NameField placeholder="Such as Stand PC" /> }}
    remove={(name) => ({
      title: `Remove the key ${name}`,
      submitLabel: "Remove",
      method: "DELETE",
      name,
      content: () => <Text>This disconnects every device that uses the key, and their safe states run. Do not do this during a test.</Text>,
    })}
  />
);

function AccessPage(props: {
  title: string;
  path: string;
  icon: IconShape;
  add: Task;
  edit?: (name: string) => Task;
  remove: (name: string) => Task;
}) {
  const path = untrack(() => props.path);
  const [list, setList] = createSignal<Result<readonly string[]>>();
  const [dialog, open] = createDialog<Task>();
  const load = async () => {
    const result = await unlessLoggedOut(await request(path));
    if (!result.ok) return void setList(result);
    const names = readNames(result.value);
    setList(names ? success(names) : UNEXPECTED);
  };
  void load();

  const run = async ({ method, name }: Task, form: FormData): Promise<Result<string | null>> => {
    const password = form.get("password");
    const itemPath = `${path}/${encodeURIComponent(name ?? String(form.get("name")))}`;
    const result = await request(itemPath, method, password === null ? undefined : { password });
    await load();
    if (!result.ok) return result;
    if (result.value === null) return success(null);
    return isRecord(result.value) && isText(result.value.key) ? success(result.value.key) : UNEXPECTED;
  };

  const names = createMemo(() => {
    const loaded = list();
    return loaded?.ok ? loaded.value : null;
  });
  const problem = createMemo(() => {
    const loaded = list();
    return loaded && !loaded.ok ? loaded : null;
  });
  return (
    <PageFrame>
      <Show
        when={names()}
        fallback={
          <Show when={problem()} fallback={<Loading label={`Loading ${props.title}`} />}>
            {(problem) => (
              <Show when={problem().status === 403} fallback={<LoadError what={props.title} text={problem().error} onRetry={load} />}>
                <ErrorMessage text={problem().error} />
              </Show>
            )}
          </Show>
        }
      >
        {(names) => (
          <PageSection title={props.title} actions={<PageButton icon={AddAltIcon} label={props.add.title} onClick={() => open(props.add)} />}>
            <ScrollArea class="-mx-px p-px">
              <ul class="flex flex-col gap-px">
                <For each={names()} fallback={<li class="px-2 text-[13px] text-neutral-400">No {props.title} yet</li>}>
                  {(name) => (
                    <li class={LIST_ROW}>
                      <Icon icon={props.icon} class="text-neutral-400" />
                      <OverflowText class="flex-1">{name}</OverflowText>
                      <div class="flex shrink-0">
                        <Show when={props.edit?.(name)}>
                          {(task) => <IconButton icon={EditIcon} label={task().title} onClick={() => open(task())} />}
                        </Show>
                        <IconButton
                          icon={TrashCanIcon}
                          label={props.remove(name).title}
                          disabled={path === "/users" && name === "admin"}
                          onClick={() => open(props.remove(name))}
                        />
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </ScrollArea>
          </PageSection>
        )}
      </Show>
      <Show when={dialog()} keyed>
        {(dialog) => <TaskDialog isOpen={dialog.isOpen()} onClose={dialog.close} task={dialog.content} run={run} />}
      </Show>
    </PageFrame>
  );
}

function TaskDialog(props: DialogProps & { task: Task; run: (task: Task, form: FormData) => Promise<Result<string | null>> }) {
  const [error, setError] = createSignal<string | null>(null);
  const [isPending, setPending] = createSignal(false);
  const [newKey, setNewKey] = createSignal<string | null>(null);
  const close = () => {
    if (!isPending()) props.onClose();
  };

  const submit = async (e: SubmitEvent & { readonly currentTarget: HTMLFormElement }) => {
    e.preventDefault();
    if (isPending()) return;
    const form = new FormData(e.currentTarget);
    setError(null);
    setPending(true);
    const result = await props.run(props.task, form);
    setPending(false);
    if (!result.ok) setError(result.error);
    else if (result.value === null) props.onClose();
    else setNewKey(result.value);
  };

  return (
    <ModalDialog isOpen={props.isOpen} onClose={close} title={props.task.title} size="sm">
      <Show
        when={newKey()}
        fallback={
          <form onSubmit={(e) => void submit(e)}>
            <div class="flex flex-col gap-2 pt-2">{props.task.content()}</div>
            <DialogFooter submitLabel={props.task.submitLabel} onClose={close} message={error()} pending={isPending()} />
          </form>
        }
      >
        {(key) => <NewKey value={key()} />}
      </Show>
    </ModalDialog>
  );
}

function NewKey(props: { value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.value);
      showToast({ type: "success", text: "Key copied." });
    } catch {
      showToast(COPY_BLOCKED);
    }
  };
  return (
    <div class="flex flex-col gap-2 pt-2">
      <Text>
        Set it as <span class="font-mono">PRAXIS_API_KEY</span> on the computer that connects the devices. Praxis does not show it again.
      </Text>
      <div class="flex gap-1 pl-2">
        <input readonly aria-label="Key" value={props.value} onFocus={(e) => e.currentTarget.select()} class={cn(FIELD, "font-mono")} />
        <IconButton icon={CopyIcon} label="Copy" onClick={() => void copy()} class="hover:bg-surface-control" />
      </div>
    </div>
  );
}

const Text = (props: { children: JSX.Element }) => <p class="px-2 leading-5 text-neutral-300">{props.children}</p>;

function Field(props: Omit<ComponentProps<"input">, "class" | "id"> & { label: string }) {
  const id = createUniqueId();
  return (
    <FieldRow label={props.label} id={id} isRequired>
      <input {...props} id={id} required spellcheck="false" class={FIELD} />
    </FieldRow>
  );
}

const NameField = (props: { placeholder?: string }) => (
  <Field label="Name" name="name" autocomplete="off" data-autofocus="" placeholder={props.placeholder} />
);

const PasswordField = (props: { "data-autofocus"?: string }) => (
  <Field label="Password" name="password" type="password" autocomplete="new-password" placeholder="At least 15 characters" {...props} />
);
