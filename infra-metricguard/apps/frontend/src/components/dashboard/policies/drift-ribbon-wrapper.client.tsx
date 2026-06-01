// Plan 2 Inc 4 Task 4.8 — DriftRibbonWrapper.
//
// Client island that owns the open/close state for the policy drift drawer.
// The `/policies` page stays a React Server Component; this wrapper is the
// minimal client surface that joins the sticky `PolicyDriftRibbon` chip with
// the imperative `PolicyDriftDrawer` so the page itself does not need a
// "use client" directive (Spec 2 §6.2(a)).
//
// `DriftEvent` is re-exported from `policy-drift-ribbon.client.tsx` (Task 4.4)
// as `PolicyDriftEntry & { evaluations_ago?: number }`. We accept it here so
// the data shaper on the page can attach the display-only `evaluations_ago`
// without touching the canonical `deriveDrift` return shape.

"use client";

import { useState } from "react";
import {
  PolicyDriftRibbon,
  type DriftEvent,
} from "@/components/dashboard/policies/policy-drift-ribbon.client";
import { PolicyDriftDrawer } from "@/components/dashboard/policies/policy-drift-drawer.client";

interface Props {
  events: DriftEvent[];
}

export function DriftRibbonWrapper({ events }: Props) {
  const [openEvent, setOpenEvent] = useState<DriftEvent | null>(null);

  return (
    <>
      <PolicyDriftRibbon events={events} onOpen={setOpenEvent} />
      {openEvent && (
        <PolicyDriftDrawer
          event={openEvent}
          open={openEvent !== null}
          onClose={() => setOpenEvent(null)}
        />
      )}
    </>
  );
}
