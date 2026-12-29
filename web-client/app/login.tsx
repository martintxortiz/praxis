import { Logo } from "@/components/ui/logo";
import { LoginForm } from "@/features/auth/login-form";

export const Login = () => (
  <main class="flex h-screen flex-col items-center justify-center gap-8">
    <h1 class="sr-only">Log in to Praxis</h1>
    <Logo class="size-6 text-white" />
    <LoginForm />
  </main>
);
