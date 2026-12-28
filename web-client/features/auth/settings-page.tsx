import type { ComponentProps, JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { PageFrame } from "@/components/page-frame";
import { COPY_BLOCKED } from "@/components/tree/tree-view";
import { createDialog, DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import { ErrorMessage } from "@/components/ui/error-message";
import { FieldRow } from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { AddAltIcon, CopyIcon, EditIcon, TrashCanIcon } from "@/components/ui/icons";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { OverflowText } from "@/components/ui/overflow-text";
import { DIALOG_FIELD, INPUT, SECTION_HEADER } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import { request, unlessLoggedOut } from "@/features/nodes/api";
import { cn } from "@/lib/cn";
import { failure, success, type Result } from "@/lib/result";
import { isRecord, isText } from "@/lib/values";

const FIELD = cn(DIALOG_FIELD, INPUT, "h-7");
const UNEXPECTED = failure("Unexpected response from the Praxis API.");

/** The name of each item in a list. Null when anything is not as expected. */
function readNames(list: unknown): readonly string[] | null {
  if (!Array.isArray(list)) return null;
  const names: unknown[] = list.map((item) => (isRecord(item) ? item.name : null));
  return names.every(isText) ? names : null;
}

/** One change of a user or a key, and the dialog that asks for it. */
interface Task {
  readonly title: string;
  readonly submitLabel: string;
  readonly method: "POST" | "PUT" | "DELETE";
  /** What changes. The user types the name of a new one. */
  readonly name?: string;
  readonly content: () => JSX.Element;
}

export const UsersPage = () => (
  <AccessPage
    title="Users"
    path="/users"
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

/** The keys of programs that connect devices. */
export const ApiKeysPage = () => (
  <AccessPage
    title="API keys"
    path="/api-keys"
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

/** A list of users or keys. The API only lets `admin` see and change them. */
function AccessPage(props: { title: string; path: string; add: Task; edit?: (name: string) => Task; remove: (name: string) => Task }) {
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

  /** Returns the key when it made one. */
  const run = async ({ method, name }: Task, form: FormData): Promise<Result<string | null>> => {
    const password = form.get("password");
    const itemPath = `${path}/${encodeURIComponent(name ?? String(form.get("name")))}`;
    const result = await request(itemPath, method, password === null ? undefined : { password });
    await load(); // Also after an error, because someone else may have changed the same.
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
          <section class="mx-auto w-full max-w-120 p-4">
            <div class={cn(SECTION_HEADER, "justify-between bg-surface-section pr-0")}>
              <h2>{props.title}</h2>
              <IconButton icon={AddAltIcon} label={props.add.title} onClick={() => open(props.add)} />
            </div>
            <ul>
              <For each={names()}>
                {(name) => (
                  <Row>
                    <OverflowText class="flex-1">{name}</OverflowText>
                    <Show when={props.edit?.(name)}>
                      {(task) => <IconButton icon={EditIcon} label={task().title} onClick={() => open(task())} />}
                    </Show>
                    <IconButton
                      icon={TrashCanIcon}
                      label={props.remove(name).title}
                      disabled={path === "/users" && name === "admin"}
                      onClick={() => open(props.remove(name))}
                    />
                  </Row>
                )}
              </For>
            </ul>
          </section>
        )}
      </Show>
      <Show when={dialog()} keyed>
        {(dialog) => <TaskDialog isOpen={dialog.isOpen()} onClose={dialog.close} task={dialog.content} run={run} />}
      </Show>
    </PageFrame>
  );
}

const Row = (props: { children: JSX.Element }) => (
  <li class="flex h-7 items-center pl-2 text-[13px] text-neutral-200 hover:bg-surface-hover">{props.children}</li>
);

/** It cannot be closed while it waits for the API, because a new key is only shown once. */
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
      await navigator.clipboard.writeText(props.value); // Without HTTPS there is no clipboard, which also ends up below.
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
