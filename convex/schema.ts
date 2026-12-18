import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  adminSessions: defineTable({
    tokenHash: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    lastUsedAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_token_hash", ["tokenHash"]).index("by_expiry", ["expiresAt"]),

  teams: defineTable({
    name: v.string(),
    sessionToken: v.string(),
    score: v.number(),
    createdAt: v.number(),
    active: v.boolean(),
  }).index("by_session_token", ["sessionToken"]),

  // Individual identities are separate from the shared team session.
  players: defineTable({
    destination:v.optional(v.object({objectId:v.id("mapObjects"),until:v.number(),mode:v.union(v.literal("walk"),v.literal("car"))})),
    teamId: v.id("teams"),
    displayName: v.string(),
    normalizedName: v.string(),
    createdAt: v.number(),
    active: v.boolean(),
  }).index("by_team", ["teamId"]).index("by_team_name", ["teamId", "normalizedName"]),

  playerSessions: defineTable({
    playerId: v.id("players"),
    tokenHash: v.string(),
    createdAt: v.number(),
    lastUsedAt: v.number(),
    consentAt: v.optional(v.number()),
    gpsRun: v.optional(v.string()),
    gpsDevice:v.optional(v.string()),
    gpsForTeam: v.optional(v.boolean()),
    gpsUntil: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  }).index("by_token_hash", ["tokenHash"]).index("by_player", ["playerId"]),

  // One latest point per player. This table is never exposed through public/team queries.
  playerLocations: defineTable({
    teamVisible:v.optional(v.boolean()),
    playerId: v.id("players"),
    teamId: v.id("teams"),
    latitude: v.number(),
    longitude: v.number(),
    accuracy: v.number(),
    measuredAt: v.number(),
    receivedAt: v.number(),
    consentAt: v.number(),
  }).index("by_player", ["playerId"]).index("by_team", ["teamId"]),

  mapObjects: defineTable({
    code: v.string(),
    reward: v.optional(v.object({ resourceCode: v.string(), amount: v.number() })),
    fieldCodeHash: v.optional(v.string()),
    field: v.optional(v.object({latitude:v.number(),longitude:v.number(),hint:v.string(),minutes:v.number(),task:v.string(),zone:v.string()})),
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
    documentContent: v.optional(v.string()),
    alternateObjectId: v.optional(v.id("mapObjects")),
    requiredBonusKeyCode: v.optional(v.string()),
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
    idempotencyKey: v.optional(v.string()),
    submittedAt: v.number(),
  }).index("by_team", ["teamId"]).index("by_idempotency", ["idempotencyKey"]),

  gpsAdmissions: defineTable({
    device:v.string(),player:v.id("players"),team:v.id("teams"),game:v.id("gameConfig")
  }).index("by_device",["device"]).index("by_player",["player"]),
  gameConfig: defineTable({
    mandatoryGps:v.optional(v.boolean()),
    title: v.string(),
    status: v.union(v.literal("setup"), v.literal("live"), v.literal("finished")),
    startsAt: v.number(),
    endsAt: v.number(),
    finishEndsAt: v.optional(v.number()),
    unifiedFinish: v.optional(v.boolean()),
    gpsFinishWaivedAt: v.optional(v.number()),
    finishTarget: v.optional(v.object({latitude:v.number(),longitude:v.number()})),
    inventoryLimit: v.number(),
  }),

  expeditionItems: defineTable({
    gameId:v.id("gameConfig"),teamId:v.id("teams"),key:v.string(),
    status:v.union(v.literal("carried"),v.literal("sold")),takenAt:v.number(),soldAt:v.optional(v.number())
  }).index("by_team",["gameId","teamId"]),
  expeditionItemSales: defineTable({
    gameId:v.id("gameConfig"),teamId:v.id("teams"),key:v.string(),title:v.string(),capital:v.number(),at:v.number()
  }).index("by_team",["gameId","teamId"]),
  expeditionRules: defineTable({
    gameId:v.id("gameConfig"), prompt:v.string(), answerHash:v.string(),
    points:v.array(v.object({id:v.id("mapObjects"),number:v.number(),type:v.union(v.literal("word"),v.literal("puzzle")),fragment:v.optional(v.string()),item:v.optional(v.object({key:v.string(),title:v.string(),setKey:v.string(),setTitle:v.string()}))})),
  }).index("by_game",["gameId"]),
  expeditionScouts: defineTable({
    gameId:v.id("gameConfig"),teamId:v.id("teams"),objectId:v.id("mapObjects"),bonusKeyId:v.id("bonusKeys"),
  }).index("by_team",["gameId","teamId"]),
  dossierRules: defineTable({
    gameId:v.id("gameConfig"), prompts:v.array(v.string()), answers:v.array(v.array(v.string())),
    archives:v.array(v.id("mapObjects")), hints:v.optional(v.array(v.string())), minimum:v.number(), finalObject:v.id("mapObjects"), capital:v.number(),
  }).index("by_game",["gameId"]),
  archiveHintUnlocks: defineTable({
    gameId:v.id("gameConfig"), teamId:v.id("teams"), objectId:v.id("mapObjects"),
    opensAt:v.number(),
  }).index("by_scope",["gameId","teamId","objectId"]),
  dossierAttempts: defineTable({
    gameId:v.id("gameConfig"), teamId:v.id("teams"), attemptedAt:v.number(), solved:v.boolean(), capital:v.number(),
  }).index("by_game_team",["gameId","teamId"]),
  finishRosters: defineTable({
    gameId: v.id("gameConfig"), teamId: v.id("teams"), players: v.array(v.id("players")),
    captainId: v.id("players"), code: v.string(), issuedAt: v.optional(v.number()),
    radius: v.optional(v.number()), finishCapital: v.optional(v.number()),
    finishMethod: v.optional(v.union(v.literal("gps"),v.literal("manual"))),
    encounterAcceptedAt:v.optional(v.number()),
  }).index("by_game_team", ["gameId", "teamId"]).index("by_code", ["code"]),
  finishScores: defineTable({
    gameId:v.id("gameConfig"), cutoff:v.number(), captAt:v.number(),
    scores:v.array(v.object({teamId:v.id("teams"),capital:v.number(),influence:v.optional(v.number()),pass:v.optional(v.number())})),
  }).index("by_game",["gameId"]),
  finishFixes: defineTable({
    rosterId: v.id("finishRosters"), playerId: v.id("players"), device: v.string(),
    latitude: v.number(), longitude: v.number(), receivedAt: v.number(), measuredAt: v.number(),
  }).index("by_roster", ["rosterId"]).index("by_time", ["receivedAt"]),

  actionLog: defineTable({
    teamId: v.optional(v.id("teams")),
    objectId: v.optional(v.id("mapObjects")),
    action: v.string(),
    detail: v.string(),
    createdAt: v.number(),
  }).index("by_created", ["createdAt"]),

  // Economy foundation: balances are changed only together with an immutable ledger entry.
  resourceTypes: defineTable({
    code: v.string(), name: v.string(), unit: v.string(),
    // Explicit economic role. Optional during migration; settlement must reject missing role.
    role: v.optional(v.union(v.literal("primary"), v.literal("special"))),
    transferable: v.boolean(), bankable: v.boolean(), convertible: v.boolean(), active: v.boolean(),
  }).index("by_code", ["code"]),

  teamBalances: defineTable({
    teamId: v.id("teams"), resourceCode: v.string(), amount: v.number(), updatedAt: v.number(),
  }).index("by_team_resource", ["teamId", "resourceCode"]).index("by_team", ["teamId"]),

  economyLedger: defineTable({
    kind: v.union(v.literal("reward"), v.literal("transfer"), v.literal("bank_deposit"),
      v.literal("bank_withdraw"), v.literal("exchange"), v.literal("purchase"),
      v.literal("sale"), v.literal("final_conversion"), v.literal("admin_adjustment"),
      v.literal("trade_reserve"), v.literal("trade_release")),
    resourceCode: v.string(), amount: v.number(),
    fromTeamId: v.optional(v.id("teams")), toTeamId: v.optional(v.id("teams")),
    actor: v.string(), reason: v.string(), idempotencyKey: v.string(),
    createdAt: v.number(), metadata: v.optional(v.string()),
  }).index("by_idempotency", ["idempotencyKey"]).index("by_from_team", ["fromTeamId"])
    .index("by_to_team", ["toTeamId"]).index("by_created", ["createdAt"]),

  bonusKeys: defineTable({
    code: v.string(), title: v.string(), description: v.string(), effectCode: v.string(),
    active: v.boolean(), maxAwards: v.optional(v.number()),
  }).index("by_code", ["code"]),

  teamBonusKeys: defineTable({
    teamId: v.id("teams"), bonusKeyId: v.id("bonusKeys"),
    sourceEventId: v.string(), acquiredAt: v.number(),
  }).index("by_team_key", ["teamId", "bonusKeyId"])
    .index("by_source_event", ["sourceEventId"]).index("by_team", ["teamId"])
    .index("by_bonus_key", ["bonusKeyId"]),

  moscowRosters: defineTable({
    gameId:v.string(),revision:v.number(),
    slots:v.array(v.object({slot:v.number(),name:v.string(),tid:v.string()}))
  }).index("by_game",["gameId"]),
  encounterTeamLinks: defineTable({
    encounterGameId: v.string(), encounterTeamId: v.string(), teamId: v.id("teams"),
    status: v.union(v.literal("pending"), v.literal("verified"), v.literal("revoked")),
    linkedAt: v.number(), verifiedAt: v.optional(v.number()),
  }).index("by_game_team", ["encounterGameId", "encounterTeamId"]).index("by_team", ["teamId"]),

  // Bearer launch tickets are stored only as SHA-256 digests. A valid ticket
  // may mint separate per-device team sessions until expiry or revocation.
  encounterLaunchTickets: defineTable({
    tokenHash: v.string(),
    encounterGameId: v.string(),
    encounterTeamId: v.string(),
    teamId: v.id("teams"),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_token_hash", ["tokenHash"]).index("by_game_team", ["encounterGameId", "encounterTeamId"]),

  teamSessions: defineTable({
    tokenHash: v.string(),
    teamId: v.id("teams"),
    encounterGameId: v.string(),
    encounterTeamId: v.string(),
    source: v.literal("encounter_launch"),
    createdAt: v.number(),
    expiresAt: v.number(),
    lastUsedAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_token_hash", ["tokenHash"]).index("by_team", ["teamId"]),

  bankRates: defineTable({
    version: v.number(), fromResource: v.string(), toResource: v.string(),
    rateNumerator: v.number(), rateDenominator: v.number(), feeBasisPoints: v.number(),
    effectiveFrom: v.number(), effectiveTo: v.optional(v.number()), active: v.boolean(),
  }).index("by_pair_active", ["fromResource", "toResource", "active"])
    .index("by_version", ["version"]),

  bankOperations: defineTable({
    teamId: v.id("teams"),
    kind: v.union(v.literal("deposit"), v.literal("withdraw"), v.literal("exchange")),
    fromResource: v.string(), toResource: v.optional(v.string()),
    amountIn: v.number(), amountOut: v.number(), rateVersion: v.optional(v.number()),
    idempotencyKey: v.string(), createdAt: v.number(),
  }).index("by_team", ["teamId"]).index("by_idempotency", ["idempotencyKey"]),

  tradeOffers: defineTable({
    fromTeamId: v.id("teams"), toTeamId: v.id("teams"),
    offeredResources: v.array(v.object({ resourceCode: v.string(), amount: v.number() })),
    requestedResources: v.array(v.object({ resourceCode: v.string(), amount: v.number() })),
    offeredLootIds: v.array(v.id("lootItems")), requestedLootIds: v.array(v.id("lootItems")),
    status: v.union(v.literal("pending"), v.literal("accepted"), v.literal("rejected"),
      v.literal("cancelled"), v.literal("expired")),
    expiresAt: v.number(), idempotencyKey: v.string(), createdAt: v.number(),
    completedAt: v.optional(v.number()),
  }).index("by_recipient_status", ["toTeamId", "status"]).index("by_status", ["status"]).index("by_sender", ["fromTeamId"])
    .index("by_idempotency", ["idempotencyKey"]),

  tradeEscrow: defineTable({
    offerId: v.id("tradeOffers"), teamId: v.id("teams"),
    assetType: v.union(v.literal("resource"), v.literal("item")),
    resourceCode: v.optional(v.string()), amount: v.optional(v.number()),
    lootId: v.optional(v.id("lootItems")), createdAt: v.number(),
  }).index("by_offer", ["offerId"]),


  storeCatalog: defineTable({
    code: v.string(), title: v.string(), description: v.string(),
    priceResourceCode: v.string(), priceAmount: v.number(),
    rewardResourceCode: v.string(), rewardAmount: v.number(),
    stockLimit: v.optional(v.number()), stockSold: v.number(),
    perTeamLimit: v.optional(v.number()), active: v.boolean(),
    createdAt: v.number(),
  }).index("by_code", ["code"]).index("by_active", ["active"]),
  storePurchases: defineTable({
    teamId: v.id("teams"), catalogItemId: v.id("storeCatalog"),
    idempotencyKey: v.string(), priceResourceCode: v.string(), priceAmount: v.number(),
    rewardResourceCode: v.string(), rewardAmount: v.number(), purchasedAt: v.number(),
  }).index("by_idempotency", ["idempotencyKey"])
    .index("by_team", ["teamId"]).index("by_team_item", ["teamId", "catalogItemId"]),


  auctions: defineTable({
    sellerTeamId: v.id("teams"), lotResourceCode: v.string(), lotAmount: v.number(),
    bidResourceCode: v.string(), startingBid: v.number(), minIncrement: v.number(),
    highestBidAmount: v.optional(v.number()), highestBidderId: v.optional(v.id("teams")),
    highestBidId: v.optional(v.id("auctionBids")),
    status: v.union(v.literal("open"), v.literal("sold"), v.literal("no_bids"), v.literal("cancelled")),
    endsAt: v.number(), extensionCount: v.optional(v.number()), idempotencyKey: v.string(), createdAt: v.number(), closedAt: v.optional(v.number()),
  }).index("by_status_end", ["status","endsAt"]).index("by_seller", ["sellerTeamId"])
    .index("by_idempotency", ["idempotencyKey"]),
  auctionBids: defineTable({
    auctionId: v.id("auctions"), bidderTeamId: v.id("teams"), amount: v.number(),
    status: v.union(v.literal("leading"), v.literal("outbid"), v.literal("won"), v.literal("refunded")),
    idempotencyKey: v.string(), createdAt: v.number(),
  }).index("by_auction", ["auctionId"]).index("by_bidder", ["bidderTeamId"])
    .index("by_idempotency", ["idempotencyKey"]),

  settlementRules: defineTable({
    version: v.number(), status: v.union(v.literal("draft"), v.literal("active"), v.literal("locked")),
    // Explicitly selects the one resource that defines the final score.
    // Optional for compatibility with any pre-existing draft rules; lock must reject missing values.
    primaryResourceCode: v.optional(v.string()),
    resourceValues: v.array(v.object({ resourceCode: v.string(), numerator: v.number(), denominator: v.number() })),
    effectiveAt: v.number(), createdAt: v.number(),
  }).index("by_version", ["version"]),

  settlementResults: defineTable({
    teamId: v.id("teams"),
    // gameConfigId scopes the immutable result to the concrete game session.
    // Optional only to keep legacy rows readable; new settlement must always populate it.
    gameConfigId: v.optional(v.id("gameConfig")),
    rulesVersion: v.number(), totalScore: v.number(),
    breakdown: v.array(v.object({ label: v.string(), quantity: v.number(), points: v.number() })),
    settledAt: v.number(),
  }).index("by_team", ["teamId"])
    .index("by_score", ["totalScore"])
    .index("by_game_version_team", ["gameConfigId", "rulesVersion", "teamId"]),

});
