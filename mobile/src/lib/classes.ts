import { useSyncExternalStore } from 'react';

import { loadSchedule, saveSchedule, type ClassEntry } from '@/lib/schedule';
import { subscribeTerms } from '@/lib/semesters';

// Classes stay on this phone only, like the web app keeps them in the browser.
let classes: ClassEntry[] | null = null;
const listeners = new Set<() => void>();

function current() {
  classes ??= loadSchedule();
  return classes;
}

export function setClasses(next: ClassEntry[]) {
  classes = next;
  const saved = saveSchedule(next);
  for (const listener of listeners) listener();
  return saved;
}

export const getClasses = current;

// New semester dates change which days the same classes meet, so everything built from them is worked out again.
subscribeTerms(() => {
  classes = loadSchedule();
  for (const listener of listeners) listener();
});

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useClasses() {
  return useSyncExternalStore(subscribe, current, current);
}
