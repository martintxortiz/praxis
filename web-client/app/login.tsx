import { Logo } from "@/components/ui/logo";
import { LoginForm } from "@/features/auth/login-form";

export const Login = () => (
  <main class="flex h-screen flex-col items-center justify-center gap-8">
    <Logo class="size-6 text-white" />
    <LoginForm />
  </main>
);
