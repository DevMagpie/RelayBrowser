import type { InterventionFlag } from '../src/types';

type WaiterCallback = (flag: InterventionFlag) => void;

const waiters = new Map<string, Set<WaiterCallback>>();

export function waitForFlagResolution(
  flagId: string,
  timeoutMs: number,
  getCurrent: () => InterventionFlag | null
): Promise<{ status: 'resolved' | 'dismissed' | 'timeout' | 'not_found'; flag: InterventionFlag | null }> {
  const current = getCurrent();
  if (!current) {
    return Promise.resolve({ status: 'not_found', flag: null });
  }
  if (current.status === 'resolved' || current.status === 'dismissed') {
    return Promise.resolve({ status: current.status, flag: current });
  }

  return new Promise((resolve) => {
    const boundedMs = Math.max(1000, Math.min(timeoutMs, 180_000));
    let settled = false;

    const cleanup = () => {
      const set = waiters.get(flagId);
      if (set) {
        set.delete(onResolved);
        if (set.size === 0) waiters.delete(flagId);
      }
      clearTimeout(timer);
    };

    const onResolved: WaiterCallback = (flag) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        status: flag.status === 'dismissed' ? 'dismissed' : 'resolved',
        flag,
      });
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ status: 'timeout', flag: getCurrent() });
    }, boundedMs);

    if (!waiters.has(flagId)) {
      waiters.set(flagId, new Set());
    }
    waiters.get(flagId)!.add(onResolved);
  });
}

export function notifyFlagWaiters(flag: InterventionFlag): void {
  const set = waiters.get(flag.id);
  if (!set) return;
  for (const cb of [...set]) {
    cb(flag);
  }
}
