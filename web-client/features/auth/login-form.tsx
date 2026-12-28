"use client";

import { useState, type FormEvent } from "react";
import { DIALOG_FIELD, FOCUS_RING, INPUT } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { CONNECTION_LOST, errorMessage } from "@/lib/result";
import { HOME } from "@/lib/routes";

const FIELD = cn(DIALOG_FIELD, INPUT, "h-7");

export function LoginForm() {
  const [error, setError] = useState("");
  const [isBusy, setBusy] = useState(false);

  async function logIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: form.get("name"), password: form.get("password") }),
      });
      if (response.ok) {
        location.assign(HOME); // Loads everything again, so that nothing of an earlier user is left.
        return;
      }
      setError(errorMessage(await response.json().catch(() => null)) ?? CONNECTION_LOST.error);
    } catch {
      setError(CONNECTION_LOST.error);
    }
    setBusy(false);
  }

  return (
    <form method="post" onSubmit={logIn} className="flex w-64 flex-col gap-2">
      <input name="name" aria-label="Name" placeholder="Name" autoComplete="username" required autoFocus className={FIELD} />
      <input
        name="password"
        type="password"
        aria-label="Password"
        placeholder="Password"
        autoComplete="current-password"
        required
        className={FIELD}
      />
      <button
        type="submit"
        disabled={isBusy}
        className={cn(
          FOCUS_RING,
          "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] bg-accent px-3 text-[13px] font-medium whitespace-nowrap text-white enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60",
        )}
      >
        Log in
      </button>
      {/* Always has its height, so that nothing moves. */}
      <p role="alert" className="h-5 text-center text-[13px] text-danger">
        {error}
      </p>
    </form>
  );
}
