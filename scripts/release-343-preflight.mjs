import { pathToFileURL } from "node:url";

const DEMO_BACKEND = "trustworthy-oyster-725.eu-west-1.convex.cloud";
const needsCheck = (env) => env.ENCOUNTER_RELEASE === "343" ||
  env.VERCEL_ENV === "production" || env.VERCEL_GIT_COMMIT_REF === "release/encounter-343-staged";

export function validateRelease343(env) {
  const fail = (message) => { throw new Error(message); };
  if (!needsCheck(env)) return;
  const actual = env.VITE_CONVEX_URL;
  const expected = env.ENCOUNTER_343_BACKEND_HOST;
  if (!actual || !expected) fail("Release 343 requires an explicitly paired Convex endpoint and expected host.");
  let target;
  try { target = new URL(actual); } catch { fail("Release 343 needs an HTTPS Convex origin."); }
  if (target.protocol !== "https:" || target.port || target.username || target.password ||
      target.pathname !== "/" || target.search || target.hash || !target.hostname.endsWith(".convex.cloud")) {
    fail("Release 343 needs a bare HTTPS Convex origin.");
  }
  if (actual !== target.origin && actual !== target.origin + "/") fail("Unexpected Convex origin syntax.");
  if (target.hostname.split(".")[0] === DEMO_BACKEND.split(".")[0] || target.hostname !== expected ||
      (env.EN343_DEPLOYMENT && target.hostname.split(".")[0] !== env.EN343_DEPLOYMENT)) {
    fail("Release 343 backend is the demo endpoint or differs from the verified release host.");
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    validateRelease343(process.env);
    if (needsCheck(process.env)) console.log("Release 343 explicit backend pair verified.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
