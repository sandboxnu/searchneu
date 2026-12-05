import { useState, useEffect, useCallback } from "react";
import { toast } from "sonner";

/** Shared localStorage key for a guest's in-progress Scheduler plan. */
export const SCHEDULER_GUEST_PLAN_KEY = "sneu-scheduler-guest-plan";

function readStorage<T>(key: string, defaultValue: T): T {
  try {
    const item = window.localStorage.getItem(key);
    return item !== null ? (JSON.parse(item) as T) : defaultValue;
  } catch {
    return defaultValue;
  }
}

/**
 * SSR-safe localStorage hook with cross-component sync. Setting the value to
 * `null` removes the key, so every component using it sees it's gone.
 *
 * Copied from lib/graduate/useLocalStorage.ts (same behavior, kept as a
 * separate file per this codebase's "hooks live in their feature's own
 * folder" convention) rather than cross-imported, so Scheduler and Graduate
 * stay independent of each other.
 */
export function useLocalStorage<T>(
  key: string,
  defaultValue: T,
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => readStorage(key, defaultValue));

  useEffect(() => {
    const handler = (e: Event) => {
      if ((e as CustomEvent).detail?.key === key) {
        setValue(readStorage(key, defaultValue));
      }
    };
    window.addEventListener("local-storage-sync", handler);
    return () => window.removeEventListener("local-storage-sync", handler);
  }, [key, defaultValue]);

  const set = useCallback(
    (newValue: T) => {
      try {
        setValue(newValue);
        if (newValue === null) {
          window.localStorage.removeItem(key);
        } else {
          window.localStorage.setItem(key, JSON.stringify(newValue));
        }
        window.dispatchEvent(
          new CustomEvent("local-storage-sync", { detail: { key } }),
        );
      } catch (error) {
        toast(`${error}`);
      }
    },
    [key],
  );

  return [value, set];
}
