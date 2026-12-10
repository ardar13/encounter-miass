import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isPersistentStorageAvailable,
  readStoredValue,
  removeStoredValue,
  writeStoredValue,
} from "./storage";

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  } as Storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("safe browser storage", () => {
  it("round-trips values and removes only the requested key", () => {
    vi.stubGlobal("window", { localStorage: createStorage() });
    expect(writeStoredValue("team", "secret-token")).toBe(true);
    expect(readStoredValue("team")).toBe("secret-token");
    expect(writeStoredValue("player", "player-token")).toBe(true);
    expect(removeStoredValue("team")).toBe(true);
    expect(readStoredValue("team")).toBeNull();
    expect(readStoredValue("player")).toBe("player-token");
  });

  it("returns an empty read result when storage access is blocked", () => {
    vi.stubGlobal("window", {
      get localStorage(): never { throw new Error("SecurityError"); },
    });
    expect(readStoredValue("team")).toBeNull();
    expect(removeStoredValue("team")).toBe(false);
    expect(writeStoredValue("team", "secret-token")).toBe(false);
    expect(isPersistentStorageAvailable()).toBe(false);
  });

  it("reports quota failures instead of pretending a session was saved", () => {
    const storage = createStorage();
    storage.setItem = () => { throw new Error("QuotaExceededError"); };
    vi.stubGlobal("window", { localStorage: storage });
    expect(writeStoredValue("team", "secret-token")).toBe(false);
    expect(isPersistentStorageAvailable()).toBe(false);
  });

  it("checks persistence without leaving the probe key behind", () => {
    const storage = createStorage();
    vi.stubGlobal("window", { localStorage: storage });
    expect(isPersistentStorageAvailable()).toBe(true);
    expect(storage.getItem("__encounter_storage_probe__")).toBeNull();
  });
});
