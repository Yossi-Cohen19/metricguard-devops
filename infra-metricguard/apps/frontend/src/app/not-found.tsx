import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[hsl(var(--background))] p-6">
      <div className="max-w-md text-center">
        <ShieldAlert className="mx-auto mb-4 h-12 w-12 text-[hsl(var(--muted-foreground))]" />
        <h1 className="text-4xl font-bold text-[hsl(var(--foreground))]">
          404
        </h1>
        <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
          The page you are looking for does not exist.
        </p>
        <Link
          href="/overview"
          className="mt-6 inline-block rounded-lg bg-[hsl(var(--primary))] px-4 py-2 text-sm font-medium text-[hsl(var(--primary-foreground))] hover:opacity-90 transition-opacity"
        >
          Go to Overview
        </Link>
      </div>
    </div>
  );
}
