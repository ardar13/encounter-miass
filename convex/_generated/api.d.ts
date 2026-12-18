/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as admission from "../admission.js";
import type * as archiveHints from "../archiveHints.js";
import type * as ardarTrial from "../ardarTrial.js";
import type * as crons from "../crons.js";
import type * as cutover343 from "../cutover343.js";
import type * as dossier from "../dossier.js";
import type * as economy from "../economy.js";
import type * as expedition from "../expedition.js";
import type * as finish from "../finish.js";
import type * as finishGeometry from "../finishGeometry.js";
import type * as finishPenalty from "../finishPenalty.js";
import type * as finishProtocol from "../finishProtocol.js";
import type * as game from "../game.js";
import type * as moscow from "../moscow.js";
import type * as players from "../players.js";
import type * as roster from "../roster.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  admission: typeof admission;
  archiveHints: typeof archiveHints;
  ardarTrial: typeof ardarTrial;
  crons: typeof crons;
  cutover343: typeof cutover343;
  dossier: typeof dossier;
  economy: typeof economy;
  expedition: typeof expedition;
  finish: typeof finish;
  finishGeometry: typeof finishGeometry;
  finishPenalty: typeof finishPenalty;
  finishProtocol: typeof finishProtocol;
  game: typeof game;
  moscow: typeof moscow;
  players: typeof players;
  roster: typeof roster;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
