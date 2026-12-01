# Independent operator review

## Verdicts

| Use | Verdict | Evidence and conditions |
| --- | --- | --- |
| Internal rehearsal | **Go** | **Verified from evidence.** All seven local workflow tests passed on Windows after the scheduling guard and backup-host changes. Use the supplied packs and simulated providers. Designate a backup before opening the first question. |
| Private pilot | **No-go pending staging rehearsal** | **Verified from evidence.** Local regression tests now block the previously observed ranked question exposure and exercise an authorised backup taking control. **Unknown.** Hosted invitations, isolation, Realtime, a real host disconnect, handset operation and venue projection still need a staging rehearsal. |
| Paid season | **No-go** | **Verified from evidence.** Local tests cover amount validation, a pending order, a signed capture, replay, refund and a score changed by an appeal. **Unknown.** No real checkout, delayed provider webhook, refund reconciliation, backup restore or expected-load test was available. Run these before inviting paying players. |

## Evidence reviewed

**Verified from evidence.** I ran `npm test` before and after the fixes and read seven passing results on each run. On the original local build I independently exercised overlapping ranked and practice inventory, late arrival and host permissions, and play while AI was disabled. On the revised build I used another disposable database to verify the embargo with ranked and practice scheduled in either order, including a separate pack with matching questions. I also verified that a stale backup takeover was rejected and a current takeover preserved the confirmed receipt. I reread the changed SQL, controls and tests for inventory scheduling, backup hosting and payment reservation release. I read the capability note, deployment runbook and Chrome test source and inspected the four saved screenshots. [Workflow tests](../tests/workflows.test.mjs) · [Local database harness](../scripts/local-db.mjs) · [Chrome test source](../tests/e2e/quiz.spec.mjs)

**Reported by the builder.** The Chrome walkthrough used two player sessions, a host and a projector, with phone network throttling. I read the test but did not run it. **Unknown.** I did not access a hosted site or provider dashboards, use physical mobile or venue hardware, or run an external load test. [Builder's capability note](capability-note.md)

## Scenario 1. Publish a genuinely tough 20-question pack

**Verified from evidence.** An admin can ask Studio for up to 20 drafts and supply evidence. A valid result enters the bank as drafts. The editor sees review flags and exact-prompt duplicate warnings, can compare edits against a saved version, and must submit the saved version for review. The reviewer explicitly confirms the evidence before approval. Pack assembly pins versions. The duplicate signal compares normalised prompt text, so reworded clues about the same fact need a human cross-check. [Studio](../src/Studio.tsx) · [Editorial](../src/Editorial.tsx) · [Versioning and review rules](../supabase/migrations/20261201000100_editorial_and_play.sql)

The managing editor supplies a short source dossier, assigns editors to check facts and answer variants, and keeps a list of covered facts while selecting the pack. If all 20 drafts fail validation or time out, use smaller batches and carry ready drafts through review. If a draft lacks evidence, add an authoritative source and save a new revision. A thin source dossier or repeated facts could leave the operator short of 20 publishable questions. **Unknown.** The smallest end-to-end check is one authorised 20-question attempt against an editor-supplied dossier, then a blind solve by two reviewers and a count of questions approved unmodified, rewritten or rejected. Time the run and retain the job result and published pack ID. [Studio adapter](../supabase/functions/_shared/studio.mjs)

**Verified from evidence.** The initial local build allowed the same ranked questions in immediate-reveal practice. A practice submission exposed the pinned answer before the ranked reveal. The revised scheduling function checks the normalised prompt fingerprint across packs and refuses conflicting publication into practice or live rooms. The local regression suite confirms both refusals for an existing ranked pack. Use different topic coverage or fully distinct questions if the guard flags a scheduled pack. [Scheduling guard](../supabase/migrations/20261201000100_editorial_and_play.sql) · [Workflow tests](../tests/workflows.test.mjs)

## Scenario 2. Run a live event with a late joiner and a disputed part mark

**Verified from evidence.** In the local drill a solo player joining after question one opened could see the ongoing question. The workflow tests confirm a stable receipt after repeated submission, rejection after lock, isolation of another room, completion after host transfer, and explicit live grading. The host interface shows room code, participant count, phase, timer, lock and transfer controls. After locking, the host can correct an individual mark and record a reason before revealing or showing standings. A team participant still needs a lobby assignment and designated submitter to answer. [Live screen and controls](../src/Live.tsx) · [Live workflow tests](../tests/workflows.test.mjs)

**Verified from evidence.** In the original local drill, an admin attempting to lock a room controlled by another account was refused, with no recovery action for a delegate. The revised workflow exposes **Designate backup** to the host and **Take over hosting** to the named participant. The new local test rejects a participant's undesignated takeover, accepts the designated participant's takeover, removes the original host's control and completes the room with the submitted score intact. Designate a backup in advance and have them take over once the incident is confirmed. **Unknown.** In staging, cut the host's connection mid-question, take over from the backup's independent session and restore the original host's session. Check that the new host controls the room and the player receipts and deadline persist. [Host authority and transitions](../supabase/migrations/20261201000400_live.sql) · [Workflow tests](../tests/workflows.test.mjs)

## Scenario 3. Run a paid season with delayed confirmation and an appeal

**Verified from evidence.** The checkout flow presents the stored price, opens a pending order, and displays that verified capture is still awaited after browser checkout returns. The workflow suite showed that a mismatched amount and a failed payment leave the player without paid access, a signed captured event enables access, replay is deduplicated, and refund withdraws the paid entitlement. A timely part-mark appeal can receive a reasoned human decision that changes standings. [League UI](../src/League.tsx) · [Workflow tests](../tests/workflows.test.mjs)

The operator matches the provider receipt to the local order, keeps the order pending while uncertain, and replays a valid event after a mapping or delivery correction. If the provider confirms that no order exists, an admin can release the stalled reservation with a recorded reason and ask the player to retry. **Verified from evidence.** The local tests now reject release by a player and confirm that an admin's documented release permits a new order. Mapping an existing provider order remains a database-operator step. Keep results provisional while the reviewer resolves appeals. **Unknown.** In staging, exercise the release workflow and delay one successful test webhook to just before the join deadline. Fail a second payment, replay the first event twice, refund one capture and check entitlements. Give the reviewer a disputed submission and confirm the amended leaderboard. [Reconciliation procedure](deployment.md#4-razorpay-test-checkout) · [Workflow tests](../tests/workflows.test.mjs)

## Scenario 4. Keep playing through an AI outage or spending cap

**Verified from evidence.** The local drill disabled AI, then observed a refused new Studio job alongside a readable five-question round and open live room. Workflow tests cover malformed output, timeout, an application job-limit refusal and cancellation. Studio records status and shows an issue for a failed job. Operators can pause AI and continue using the approved bank and manual editorial workflow. If a session depends on unapproved drafts arriving on event day, losing the provider can leave the pack incomplete. [Studio interface](../src/Studio.tsx) · [Budget enforcement](../supabase/migrations/20261201000200_studio.sql)

**Unknown.** For a hosted check, create a mock or capped generation failure just before a scheduled round opens. Verify that an admin sees the reason, no draft is approved, and players can still submit. When the owner authorises real Studio checks, repeat with a misconfigured staging provider and confirm recovery after restoring the provider and retrying one draft.

## Visual and interaction review

**Verified from evidence.** The cream paper, terracotta captions and navy reveal make the app read like a contemporary quiz publication. The Indian specificity also comes through in the subjects, currency and local film detail. The desktop editorial desk puts clue text beside source notes and the reveal, which supports checking evidence. At 390 pixels the Daily Five clue is readable and the timer and saved state are visible. The sticky footer in the first reviewed capture overlapped the lower answer area. A physical handset must show that both fields can scroll clear of the footer and keyboard. The host console makes phase and transfer visible, with the timer on the opposite end of the row. The first reviewed projector capture had a long answer that wrapped and an explanation that continued past the fold. Recheck at 1,280 × 720 on the actual projector. [Mobile](screenshots/mobile-play.png) · [Editorial](screenshots/editorial-review.png) · [Host](screenshots/host-console.png) · [Projector](screenshots/projector-reveal.png)

**Reported by the builder.** The player walkthrough recovered the same receipt after reconnect. **Unknown.** Screenshots do not establish perceived speed or input focus during native keyboard use. In a two-player handset drill, measure how long it takes for an opened question and a confirmed receipt to appear, and check that a slow or rejected submission is distinguishable from success. [Chrome walkthrough](../tests/e2e/quiz.spec.mjs)

## Prioritised work

| Priority and issue | Evidence | Operator or player impact | Fix | Effort estimate | Owner | Acceptance test |
| --- | --- | --- | --- | --- | --- | --- |
| P0. Hosted pilot path untested | **Unknown.** No owner staging URL or credentials available. | Players may fail to sign in or miss a question even though local play succeeds. | Rehearse staging with invite delivery, two independent sessions, a room observer and a restore drill. | 1–2 operator-days after provisioning | Platform owner | Have two invited users on different networks join a timed event. Confirm an uninvited user cannot open it, one session reconnects with its receipt, and a restore preserves results. |
| P1. Backup recovery needs a hosted drill | **Verified from evidence.** The original room needed the active host. The revised local test passes with a named backup and an audited takeover. **Unknown on venue hardware.** | A failed device interrupts play until an authorised person resumes. | Designate a backup in the lobby and practise takeover from an independent session on a different network. | Half an operator-day | Live engineering and quizmaster | Close the host session mid-question and continue from the backup without losing receipts or giving ordinary participants control. |
| P1. Paid reconciliation and support unproven | **Verified from evidence.** Local signed-event and no-order release tests passed. Existing unmapped provider orders require a manual mapping step. **Unknown on provider.** | A payer may remain pending as the round starts, with intervention needed to locate the order. | Run the owner-authorised Razorpay test drill and give support a repeatable order lookup and event-replay procedure. | 1–2 operator-days after setup | Payments owner | Delay, replay, fail and refund test flows. Release one confirmed no-order reservation and reconcile order, receipt, entitlement and timestamp without duplicating a provider order. |
| P1. Ranked embargo needs a staging check | **Verified from evidence.** The original disposable drill exposed a pinned answer through practice. The revised local suite prevents reuse of the ranked pack in practice or live. | A paraphrased duplicate may still expose a fact, and staging has yet to exercise deployed permissions. | Exercise the scheduling guard in staging and retain manual fact-level duplicate review. | Half an operator-day | Data and editorial engineering | Attempt both scheduling orders with separate packs containing matching questions. Confirm conflicts are blocked and unrelated packs publish normally. |
| P2. Pack QA needs more than exact duplicates | **Verified from evidence.** Warnings compare normalised prompt text. **Unknown.** Real 20-question quality and throughput. | The managing editor can miss a repeated fact or reach event day with too few sourced questions. | Run a real editorial batch with a duplicate and variant review sheet. Use the observed failure modes to design further checks. | Half a day editorial time, then scope engineering | Managing editor | Seed one exact duplicate, one paraphrased duplicate and one ambiguous alias. Record how each is caught and approve 20 unique, sourced questions after blind solve. |
| P2. Venue and native handset readability | **Verified from evidence.** Reviewed captures show a long mobile clue and a projector explanation close to or past the fold. **Unknown on hardware.** | Players may have to scroll around the keyboard and the back row may miss the reveal. | Use the longest clue and reveal for a handset and venue dress rehearsal. Adjust spacing or scene presentation after observing the hardware. | Half an engineer-day plus venue time | Product design and quizmaster | Open the keyboard with a long clue on iOS and Android and submit each part. Check the entire answer and explanation from the last row at 720p and 900p. |

## Implementation order

1. Bring up private staging and verify invitation delivery, player isolation, the ranked publication embargo and restore from an encrypted backup.
2. Run the event rehearsal with a designated backup host and separate invited devices. Drill a mid-question takeover, confirm receipts and check the venue projection.
3. Run Razorpay test reconciliation and one owner-authorised 20-question Studio exercise. Fix any gaps that would block entitlement, scoring or editorial sign-off.

Defer production checkout, scheduled billable AI, automated semantic duplicate detection and additional game formats until these paths are stable.

## First-season metrics

Measured local baselines consist of seven passing workflow tests and the targeted drills above. The builder reported two concurrent playing sessions in Chrome. There is no observed first-season baseline for the metrics below.

| Metric | Definition | Initial target, proposed | Decision it informs |
| --- | --- | --- | --- |
| Confirmed-answer rate | Unique eligible submission attempts acknowledged with a durable receipt divided by attempts received before lock. | At least 99.5% in rehearsal. | Open or delay a ranked session. |
| Receipt latency | 95th percentile from player submit action to visible confirmation, by connection type. | At most 2 seconds on the venue test network. | Tune the network or extend answer windows. |
| Recovery time | Time from a simulated host loss to an authorised controller resuming from the current room state. | At most 90 seconds with no lost receipts. | Staff a backup and set the interruption rule. |
| Editorial effort | Median editor and reviewer minutes per approved question, including rejected drafts in total time. | At most 15 minutes per approved question after two packs. | Decide batch size and whether AI materially helps. |
| Payment confirmation delay | 95th percentile from provider capture to active season entitlement, with unresolved captures counted alongside it. | At most 2 minutes and zero unresolved captures at round open. | Open registration earlier or hold the first paid round. |

## Round-day quizmaster checklist

- Confirm the room mode, correct pinned pack and planned reveal times. Keep known practice items out of ranked rounds.
- Sign in as host and validate the backup path with a separate device. Record who can pause or restart.
- Check the room code, solo or team rosters and all designated team submitters.
- Place the projector on its own view and check the longest clue and reveal from the back row.
- Open a practice question, have two people submit, and verify both receipts and a reconnect.
- Announce the late-join and lock policy, adjudicate by part and record reasons before displaying standings.
- Export the final results. Keep the event log and route unresolved grades or payment cases to the assigned reviewer or operator.

## Editor's pre-publication checklist

- Confirm each claim against the source and record which clue it supports.
- Blind-solve every clue. Check two ways into the answer, difficulty for the audience, alternate valid answers and giveaway wording.
- Compare primary facts with other questions and with already revealed packs.
- Check marking by part, accepted variants, alternate scripts and wrong answers that need review.
- Check the longest clue and reveal on the smallest target screen.
- Save the exact revision, obtain human approval, then confirm pack ordering and the ranked reveal date.
- Keep enough approved spare items for event day and record the reasons for post-publication decisions.
