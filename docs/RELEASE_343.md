# Encounter №343 — separate release candidate

Do not replace an existing website, change an Encounter task, or merge to main
during qualification. Timestamps use Miass (UTC+05:00): game 19 December 2026
22:00 to 20 December 02:00; Encounter's platform closure is independent at
20 December 22:00.

1. Provision a separate empty Convex deployment under the approved account.
   Do not reuse the development database or the command that deploys it.
   Configure its own administrator credential through the provider's secure
   interface. Do not copy tokens or inherited data from preview.
2. Build the isolated frontend with ENCOUNTER_RELEASE=343, VITE_CONVEX_URL
   set to the HTTPS client origin of the verified deployment, and
   ENCOUNTER_343_BACKEND_HOST set to that verified host without scheme or path.
   The preflight rejects absent or mismatched values and the known demo host.
3. In the organizer panel use «Подготовить №343 без запуска». This creates
   only a setup configuration. It does not import point data, activate
   accounts, or permit a start. Stage the reviewed roster separately and
   activate only the entries explicitly cleared by the organizer.
4. The maximum ticket lifetime is 168 hours, and release tickets end exactly
   at the game finish. With the new organizer button, issuance is first
   permitted 13 December 02:00 Miass. Never share raw tickets in chat, logs,
   commits, or artifacts. Insert each only in its own team's authorized task
   after the ordinary-player sign-in and embedding flow have passed.
5. Import the verified 60-point route when it is available. The release
   candidate refuses start while checked points are missing. Complete balance,
   auction settlement, real-phone GPS, final accounting and contingency tests
   before enabling the start. See issue #9 for the full release gate.

## One-time provisioning

The standalone `npm run provision:343 -- --release-343` job is for an empty Production
deployment only. It never runs in normal builds. Keep the deployment key
and the reviewed private roster out of Git and out of any VITE variable.
Scope both Sensitive settings (EN343_DEPLOY_KEY, EN343_ROSTER) to the
specific release branch on Vercel Preview. Restrict changes to that branch.
The explicit release option selects a Production Convex target from the isolated
Preview job. It replaces the generic hosting-environment check for this
command with checks on repository, branch, reviewed SHA, production key,
empty database and the CLI-resolved client origin before the push.
Pin EN343_DEPLOYMENT to the verified Production name and EN343_PROVISION_SHA
to the exact reviewed commit. Do not select the Production website target.

The job checks for existing rows before deployment. It gets the client
origin from the authenticated Convex CLI, checks the deployment identity
before the push, builds the site without passing the private settings to
Vite, and stages the approved roster through an internal mutation. The
readback requires setup, GPS, the six exact entries, two empty reserves
and no other game data. If absent, a new ADMIN_SECRET is generated in the
build environment and stored only in Convex. Retrieve it in the Convex
dashboard. Never print it in build logs. If a partial operation has written
data, inspect it in Convex before proceeding. Never delete existing data to
make the empty-database check pass.

After verification save the returned client origin and host for ordinary
guarded builds, revoke the temporary deployment key in Convex, and clear the
one-time settings in Vercel. No participant should receive this deployment
until the remaining admission, route and launch checks have passed.
