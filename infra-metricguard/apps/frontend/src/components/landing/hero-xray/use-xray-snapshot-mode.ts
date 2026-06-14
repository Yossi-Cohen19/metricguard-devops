import { useSyncExternalStore } from 'react';

const NOOP_SUBSCRIBE = () => () => {};
function readSnapshotFromUrl(): boolean {
  return new URLSearchParams(window.location.search).get('snapshot') === 'true';
}

export function useXraySnapshotMode(): boolean {
  return useSyncExternalStore(
    NOOP_SUBSCRIBE,
    readSnapshotFromUrl,
    () => false,
  );
}
