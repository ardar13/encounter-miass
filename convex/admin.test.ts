import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const secret = "test-admin-secret-that-is-long-enough";

async function hash(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("organizer sessions", () => {
  it("rejects an incorrect secret and issues only a hashed session token on login", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      await expect(t.mutation(api.admin.login, { adminSecret: "wrong-secret" }))
        .rejects.toThrow("Неверный административный ключ");
      const result = await t.mutation(api.admin.login, { adminSecret: secret });
      expect(result.ok).toBe(true);
      expect(result.token).toMatch(/^[a-f0-9]{64}$/);
      const stored = await t.run((ctx) => ctx.db.query("adminSessions").collect());
      expect(stored).toHaveLength(1);
      expect(stored[0].tokenHash).toBe(await hash(result.token));
      expect(stored[0].tokenHash).not.toBe(result.token);
      expect(stored[0].expiresAt - stored[0].createdAt).toBe(8 * 60 * 60_000);
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("removes expired session records when a new organizer logs in", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      await t.run(async (ctx) => {
        const now = Date.now();
        await ctx.db.insert("adminSessions", {
          tokenHash: "expired-session-hash", createdAt: now - 20_000, expiresAt: now - 1, lastUsedAt: now - 20_000,
        });
        await ctx.db.insert("adminSessions", {
          tokenHash: "active-session-hash", createdAt: now, expiresAt: now + 60_000, lastUsedAt: now,
        });
      });
      await t.mutation(api.admin.login, { adminSecret: secret });
      const sessions = await t.run((ctx) => ctx.db.query("adminSessions").collect());
      expect(sessions.map((session) => session.tokenHash)).toContain("active-session-hash");
      expect(sessions.map((session) => session.tokenHash)).not.toContain("expired-session-hash");
      expect(sessions).toHaveLength(2);
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });

  it("rejects expired sessions and revokes a session on logout", async () => {
    const previous = process.env.ADMIN_SECRET;
    process.env.ADMIN_SECRET = secret;
    try {
      const t = convexTest(schema, modules);
      const login = await t.mutation(api.admin.login, { adminSecret: secret });
      await t.run(async (ctx) => {
        const session = await ctx.db.query("adminSessions").first();
        if (!session) throw new Error("session missing");
        await ctx.db.patch(session._id, { expiresAt: Date.now() - 1 });
      });
      await expect(t.query(api.admin.overview, { adminToken: login.token }))
        .rejects.toThrow("Административная сессия истекла или отозвана");

      const second = await t.mutation(api.admin.login, { adminSecret: secret });
      await t.mutation(api.admin.logout, { adminToken: second.token });
      await expect(t.query(api.admin.overview, { adminToken: second.token }))
        .rejects.toThrow("Административная сессия истекла или отозвана");
    } finally {
      if (previous === undefined) delete process.env.ADMIN_SECRET;
      else process.env.ADMIN_SECRET = previous;
    }
  });
});
