import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  teams: defineTable({
    name: v.string(),
    sessionToken: v.string(),
    score: v.number(),
    createdAt: v.number(),
    active: v.boolean(),
  }).index("by_session_token", ["sessionToken"]),

  mapObjects: defineTable({
    code: v.string(),
    fieldCodeHash: v.optional(v.string()),
    title: v.string(),
    kind: v.union(
      v.literal("cache"),
      v.literal("complex"),
      v.literal("archive"),
      v.literal("rare")
    ),
    x: v.number(),
    y: v.number(),
    status: v.union(v.literal("available"), v.literal("locked"), v.literal("taken")),
    unique: v.boolean(),
    points: v.number(),
    createdAt: v.number(),
    claimedBy: v.optional(v.id("teams")),
    claimedAt: v.optional(v.number()),
  }).index("by_code", ["code"]),

  lootItems: defineTable({
    title: v.string(),
    category: v.union(
      v.literal("document"),
      v.literal("finance"),
      v.literal("identity"),
      v.literal("key"),
      v.literal("evidence"),
      v.literal("false_lead")
    ),
    weight: v.number(),
    description: v.string(),
  }),

  objectLoot: defineTable({
    objectId: v.id("mapObjects"),
    lootId: v.id("lootItems"),
  }).index("by_object", ["objectId"]),

  teamInventory: defineTable({
    teamId: v.id("teams"),
    lootId: v.id("lootItems"),
    objectId: v.id("mapObjects"),
    acquiredAt: v.number(),
  }).index("by_team", ["teamId"]),

  teamClaims: defineTable({
    teamId: v.id("teams"),
    objectId: v.id("mapObjects"),
    claimedAt: v.number(),
    pointsAwarded: v.number(),
  })
    .index("by_team_object", ["teamId", "objectId"])
    .index("by_object", ["objectId"]),

  teamEvidence: defineTable({
    teamId: v.id("teams"),
    claim: v.string(),
    evidenceLootIds: v.array(v.id("lootItems")),
    submittedAt: v.number(),
  }).index("by_team", ["teamId"]),

  gameConfig: defineTable({
    title: v.string(),
    status: v.union(v.literal("setup"), v.literal("live"), v.literal("finished")),
    startsAt: v.number(),
    endsAt: v.number(),
    inventoryLimit: v.number(),
  }),

  actionLog: defineTable({
    teamId: v.optional(v.id("teams")),
    objectId: v.optional(v.id("mapObjects")),
    action: v.string(),
    detail: v.string(),
    createdAt: v.number(),
  }).index("by_created", ["createdAt"]),
});
