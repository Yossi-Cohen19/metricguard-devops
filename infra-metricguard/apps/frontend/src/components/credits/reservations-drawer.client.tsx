"use client";

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { createAnonymizer } from '@/lib/demo-mode/anonymize';
import type { LedgerReservation } from '@/lib/credits/ledger';

const STALE_MIN = 15;

export interface ReservationsDrawerProps {
  initialRows: LedgerReservation[];
  demoMode: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function ageMinutes(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
}

export function ReservationsDrawer({
  initialRows,
  demoMode,
  open,
  onOpenChange,
}: ReservationsDrawerProps) {
  const [rows, setRows] = useState(initialRows);
  const [releasing, setReleasing] = useState<Set<string>>(new Set());
  const anon = useMemo(() => (demoMode ? createAnonymizer() : null), [demoMode]);

  useEffect(() => {
    setRows(initialRows);
  }, [initialRows]);

  async function release(id: string) {
    setReleasing((s) => new Set(s).add(id));
    setRows((rs) => rs.filter((r) => r.id !== id)); // optimistic
    try {
      const res = await fetch(
        `/api/credits/reservations/${encodeURIComponent(id)}/release`,
        { method: 'POST' },
      );
      if (!res.ok) throw new Error('release_failed');
      toast.success('Reservation released — 1 credit returned to wallet');
    } catch {
      toast.error('Could not release reservation — try again in a moment');
      setRows(initialRows); // rollback
    } finally {
      setReleasing((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent id="reservations-drawer" side="right">
        <SheetHeader>
          <SheetTitle>Active reservations</SheetTitle>
          <SheetDescription>
            Credits held by in-flight scans. A reservation is auto-released after 15 minutes;
            use Release if a scan crashed before that.
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-2">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active reservations.</p>
          ) : (
            rows.map((r) => {
              const repo = anon ? anon.scrubRepo(r.repo) : r.repo;
              const branch = anon ? anon.scrubBranch(r.branch) : r.branch;
              const age = ageMinutes(r.created_at);
              const stale = age >= STALE_MIN;
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 py-2 border-b border-border"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      <span>{repo}</span>{' '}
                      <span className="text-muted-foreground">/</span>{' '}
                      <span className="font-mono text-xs">{branch}</span>
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {r.credits} credit{r.credits === 1 ? '' : 's'} · {age} min ago
                    </p>
                  </div>
                  <Button
                    variant={stale ? 'destructive' : 'secondary'}
                    size="sm"
                    disabled={!stale || releasing.has(r.id)}
                    onClick={() => release(r.id)}
                    title={
                      stale
                        ? 'Release this stuck reservation'
                        : `Release available in ${STALE_MIN - age} min`
                    }
                  >
                    {stale ? 'Release' : `Release in ${STALE_MIN - age}m`}
                  </Button>
                </div>
              );
            })
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
