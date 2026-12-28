import { Logo } from "@/components/ui/logo";
import { LoginForm } from "@/features/auth/login-form";

export default function LoginPage() {
  return (
    <main className="flex h-screen flex-col items-center justify-center gap-8">
      <Logo className="size-6 text-white" />
      <LoginForm />
    </main>
  );
}
