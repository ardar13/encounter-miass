async function fingerprintDigest(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type PendingOperation = { fingerprintHash: string; key: string; createdAt: number };
type PendingOperationStore = { version: 2; operations: Record<string, PendingOperation> };

async function getPendingOperation(scope: string, fingerprint: string): Promise<PendingOperation> {
  const storageKey = `encounter_pending_operation_${scope}`;
  const fingerprintHash = await fingerprintDigest(fingerprint);
  let store: PendingOperationStore = { version: 2, operations: {} };
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      const parsed = JSON.parse(saved) as any;
      if (parsed?.version === 2 && parsed.operations && typeof parsed.operations === "object") {
        store = parsed as PendingOperationStore;
      } else if (typeof parsed?.fingerprint === "string" && typeof parsed?.key === "string") {
        // Migrate the former single-operation format without retaining its raw fingerprint.
        const legacyHash = await fingerprintDigest(parsed.fingerprint);
        if (parsed.key.length >= 8 && Number.isFinite(parsed.createdAt)) {
          store.operations[legacyHash] = { fingerprintHash: legacyHash, key: parsed.key, createdAt: parsed.createdAt };
        }
      }
    }
  } catch {
    // Malformed local state is discarded; a new idempotency key is created.
    store = { version: 2, operations: {} };
  }
  const existing = store.operations[fingerprintHash];
  if (existing && typeof existing.key === "string" && existing.key.length >= 8) {
    localStorage.setItem(storageKey, JSON.stringify(store));
    return existing;
  }
  const operation = { fingerprintHash, key: crypto.randomUUID(), createdAt: Date.now() };
  store.operations[fingerprintHash] = operation;
  localStorage.setItem(storageKey, JSON.stringify(store));
  return operation;
}

function clearPendingOperation(scope: string, key: string) {
  const storageKey = `encounter_pending_operation_${scope}`;
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return;
    const parsed = JSON.parse(saved) as PendingOperationStore;
    if (parsed.version !== 2 || !parsed.operations || typeof parsed.operations !== "object") return;
    for (const [fingerprintHash, operation] of Object.entries(parsed.operations)) {
      if (operation.key === key) delete parsed.operations[fingerprintHash];
    }
    if (Object.keys(parsed.operations).length === 0) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, JSON.stringify(parsed));
  } catch {
    // Do not erase unrelated pending operations because one entry was malformed.
  }
}

export { getPendingOperation, clearPendingOperation };
