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
