/**
 * Safe browser storage access.
 *
 * Safari/iOS private browsing, storage restrictions, and quota failures can make
 * localStorage throw. Reads degrade to an empty value; writes report failure so
 * callers can fail closed before starting non-idempotent registration flows.
 */
export function readStoredValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredValue(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStoredValue(key: string): boolean {
  try {
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function isPersistentStorageAvailable(): boolean {
  const key = "__encounter_storage_probe__";
  try {
    window.localStorage.setItem(key, "1");
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
