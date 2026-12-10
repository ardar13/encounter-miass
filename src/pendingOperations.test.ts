import { afterEach, describe, expect, it, vi } from "vitest";
import { clearPendingOperation, getPendingOperation } from "./pendingOperations";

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

describe("pending operation persistence", () => {
  it("reuses the same key for the same fingerprint", async () => {
    vi.stubGlobal("localStorage", createStorage());
    const first = await getPendingOperation("trade", "same operation");
    const retry = await getPendingOperation("trade", "same operation");
    expect(retry.key).toBe(first.key);
    expect(retry.createdAt).toBe(first.createdAt);
  });

  it("keeps independent unresolved operations in one scope", async () => {
    vi.stubGlobal("localStorage", createStorage());
    const first = await getPendingOperation("store_purchase", "catalog item A");
    const second = await getPendingOperation("store_purchase", "catalog item B");
    expect(second.key).not.toBe(first.key);

    clearPendingOperation("store_purchase", first.key);
    const secondRetry = await getPendingOperation("store_purchase", "catalog item B");
    expect(secondRetry.key).toBe(second.key);

    const firstAfterClear = await getPendingOperation("store_purchase", "catalog item A");
    expect(firstAfterClear.key).not.toBe(first.key);
  });

  it("does not persist raw fingerprints such as investigation text", async () => {
    const storage = createStorage();
    vi.stubGlobal("localStorage", storage);
    const privateText = "confidential player investigation text";
    await getPendingOperation("evidence_submit", privateText);
    const saved = storage.getItem("encounter_pending_operation_evidence_submit") ?? "";
    expect(saved).not.toContain(privateText);
    expect(saved).toContain("fingerprintHash");
  });

  it("migrates the former single-operation storage format", async () => {
    const storage = createStorage();
    vi.stubGlobal("localStorage", storage);
    const legacyFingerprint = "legacy retry";
    const legacy = { fingerprint: legacyFingerprint, key: "legacy-idempotency-key-123", createdAt: 12345 };
    storage.setItem("encounter_pending_operation_trade", JSON.stringify(legacy));

    const migrated = await getPendingOperation("trade", legacyFingerprint);
    expect(migrated.key).toBe(legacy.key);
    const saved = storage.getItem("encounter_pending_operation_trade") ?? "";
    expect(saved).toContain('"version":2');
    expect(saved).not.toContain(legacyFingerprint);
  });
});
