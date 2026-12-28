import { createSignal, onSettled } from "solid-js";
import { DIALOG_FIELD, FOCUS_RING, INPUT } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { CONNECTION_LOST, errorMessage } from "@/lib/result";
import { HOME } from "@/lib/routes";

const FIELD = cn(DIALOG_FIELD, INPUT, "h-7");

/** Returns what went wrong, or null. */
async function logIn(form: FormData): Promise<string | null> {
  try {
    const response = await fetch("/api/v1/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: form.get("name"), password: form.get("password") }),
    });
    return response.ok ? null : (errorMessage(await response.json()) ?? CONNECTION_LOST.error);
  } catch {
    return CONNECTION_LOST.error;
  }
}

export function LoginForm() {
  let name: HTMLInputElement | undefined;
  const [error, setError] = createSignal("");
  const [isBusy, setBusy] = createSignal(false);
  onSettled(() => name?.focus());

  const submit = async (e: SubmitEvent & { readonly currentTarget: HTMLFormElement }) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const problem = await logIn(new FormData(e.currentTarget));
    if (problem === null) return location.assign(HOME); // Loads everything again, so that nothing of an earlier user is left.
    setError(problem);
    setBusy(false);
  };

  return (
    <form method="post" onSubmit={(e) => void submit(e)} class="flex w-64 flex-col gap-2">
      <input ref={(element) => (name = element)} name="name" aria-label="Name" placeholder="Name" autocomplete="username" required class={FIELD} />
      <input name="password" type="password" aria-label="Password" placeholder="Password" autocomplete="current-password" required class={FIELD} />
      <button
        type="submit"
        disabled={isBusy()}
        class={cn(
          FOCUS_RING,
          "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] bg-accent px-3 text-[13px] font-medium whitespace-nowrap text-white enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60",
        )}
      >
        Log in
      </button>
      {/* Always has its height, so that nothing moves. */}
      <p role="alert" class="h-5 text-center text-[13px] text-danger">
        {error()}
      </p>
    </form>
  );
}
