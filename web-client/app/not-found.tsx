import { ErrorMessage } from "@/components/ui/error-message";

/** Any address without a page. */
export default function NotFound() {
  return (
    <main className="flex h-screen">
      <ErrorMessage text="Page not found" />
    </main>
  );
}
