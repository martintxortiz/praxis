import { createSignal, onSettled } from "solid-js";
import { Logo } from "@/components/ui/logo";
import { INPUT, PANEL_FIELD, PRIMARY_BUTTON } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { CONNECTION_LOST, errorMessage } from "@/lib/result";
import { HOME } from "@/lib/routes";

const FIELD = cn(PANEL_FIELD, INPUT, "h-7");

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

export function Login() {
  let name: HTMLInputElement | undefined;
  const [error, setError] = createSignal("");
  const [isBusy, setBusy] = createSignal(false);
  onSettled(() => name?.focus());

  const submit = async (e: SubmitEvent & { readonly currentTarget: HTMLFormElement }) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const problem = await logIn(new FormData(e.currentTarget));
    if (problem === null) return location.assign(HOME);
    setError(problem);
    setBusy(false);
  };

  return (
    <main class="flex h-screen flex-col items-center justify-center gap-8">
      <h1 class="sr-only">Log in to Praxis</h1>
      <Logo class="size-6 text-neutral-50" />
      <form method="post" onSubmit={(e) => void submit(e)} class="flex w-64 flex-col gap-2">
        <input ref={(element) => (name = element)} name="name" aria-label="Name" placeholder="Name" autocomplete="username" required class={FIELD} />
        <input name="password" type="password" aria-label="Password" placeholder="Password" autocomplete="current-password" required class={FIELD} />
        <button type="submit" disabled={isBusy()} class={cn(PRIMARY_BUTTON, "disabled:opacity-65")}>
          Log in
        </button>
        <p role="alert" class="h-5 text-center text-[13px] text-danger">
          {error()}
        </p>
      </form>
    </main>
  );
}
