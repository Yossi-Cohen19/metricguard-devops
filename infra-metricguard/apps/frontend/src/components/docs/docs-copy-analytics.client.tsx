"use client";

import { useEffect } from "react";
import { emitMarketingEvent } from "@/lib/marketing/analytics";

type CopyDetail = { target?: string };

function normalizeTarget(raw: string | undefined): "flag" | "yaml" | "command" {
  if (!raw) return "command";
  if (raw === "flag") return "flag";
  if (/\.(ya?ml|yml)$/i.test(raw)) return "yaml";
  return "command";
}

export function DocsCopyAnalytics() {
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<CopyDetail>).detail;
      const target = normalizeTarget(detail?.target);
      emitMarketingEvent("docs_copy_button_click", { target });
    };
    window.addEventListener("mg:docs_copy", handler);
    return () => window.removeEventListener("mg:docs_copy", handler);
  }, []);
  return null;
}
