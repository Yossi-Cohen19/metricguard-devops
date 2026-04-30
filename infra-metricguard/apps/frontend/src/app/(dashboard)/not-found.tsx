import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export default function DashboardNotFound() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-md text-center">
        <ShieldAlert className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
        <h1 className="text-xl font-bold text-foreground">
          Page not found
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you requested does not exist. Use the sidebar to navigate.
        </p>
        <Link
          href="/overview"
          className="mt-6 inline-block rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-muted transition-colors"
        >
          Return to Overview
        </Link>
      </div>
    </div>
  );
}
