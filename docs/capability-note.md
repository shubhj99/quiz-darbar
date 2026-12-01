# Quiz Darbar capability note

## Operator summary

Quiz Darbar runs as a local written-answer rehearsal with 12 original, sourced questions spanning Indian and global general knowledge. Anika and Rohan are demo players, Dev is a host, Meera is an administrator and Isha is a reviewer. Daily Five, practice, editorial, season play and live rooms use the same versioned Postgres migrations as the hosted configuration.

**Internal rehearsal** can start with `npm ci` and `npm run rehearse`. Open the printed loopback URL in independent browser sessions. Use the Daily Register, rehearsal season and Matinee pack. The data resets when the process stops. The fixture bank includes a Devanagari answer alias.

**Private pilot** requires a provisioned staging Supabase project, Cloudflare Pages, invite-only Auth with custom SMTP and a real handset and projector rehearsal. Keep sponsored AI work and test checkout disabled until an owner configures the provider and approves the relevant checks. The local browser tests use polling. Test actual Realtime delivery and fallback in staging.

**Paid operation** requires the private-pilot checks, Razorpay test checkout, signed webhook replay and refund drills, an encrypted restore drill, and a rehearsal at the expected concurrent load. An owner controls enabling live mode. Usage and model prices are estimates until a live job returns usage.

The fastest rehearsal is to open three browser sessions and run the short live walkthrough below. It exercises a real two-player question transition with separate receipts and a projector.

## Capability matrix

Verified means exercised on the local Postgres and Chrome harness. Requires configuration means staging credentials or platform setup are necessary for that evidence. The evidence is linked in each row.

| Capability | Operator and entry point | Evidence | Status |
| --- | --- | --- | --- |
| Daily Five | Player → Daily Five → The Daily Register | Draft restoration, dual submission, deadline rejection, partial credit, durable receipt and delayed reveal [SQL and browser tests](../tests/workflows.test.mjs) · [Phone screenshot](screenshots/mobile-play.png) | Verified |
| Practice | Player → Practice → Optical impressions | Immediate reveal and independent attempts [Workflow suite](../tests/workflows.test.mjs) | Verified |
| Season League | Organiser → League, reviewer → Appeal queue | Enrolment, shared provisional rank, timed appeal, human adjudication and corrected standings [Workflow suite](../tests/workflows.test.mjs) | Verified |
| Live Quizmaster | Host and players → Live, projector link in Room controls | Room isolation, stale action, team submitter, reconnection, transfer, reveal and CSV data [Workflow suite](../tests/workflows.test.mjs) · [Chrome walkthrough](../tests/e2e/quiz.spec.mjs) · [Host](screenshots/host-console.png) · [Projector](screenshots/projector-reveal.png) | Verified |
| Question bank | Editor and reviewer → Editorial | Version pinning, human approval and source gate [Workflow suite](../tests/workflows.test.mjs) · [Editorial screenshot](screenshots/editorial-review.png) | Verified |
| AI Question Studio | Admin → AI Studio and Appeal queue | Mock job, schema rejection, timeout, quota, cancellation and human approval tested locally. Configured OpenAI Responses call and Cron delivery need an owner smoke test [Workflow suite](../tests/workflows.test.mjs) · [Configuration](deployment.md#3-studio-and-scheduled-generation) | Requires configuration |
| Payments | Player → League → Open test checkout. Admin → Operations | Recorded price, simulated signature, delayed and duplicate capture, failed event, complimentary pass and refund tested locally. Provider checkout and hosted webhook need credentials [Workflow suite](../tests/workflows.test.mjs) · [Configuration](deployment.md#4-razorpay-test-checkout) | Requires configuration |
| Operations | Admin → Operations | Account and pack permissions tested. SMTP delivery, metrics at event scale, provider dashboard and hosted account closure need rehearsal [Workflow suite](../tests/workflows.test.mjs) | Implemented but unverified |

## Publish a pack

1. Open Editorial, create or import drafts, and inspect the source notes, complete prompt and marking rubric. Replace mock placeholders. Compare proposed edits with the saved version before saving.
2. Solve each draft from the clue, confirm both independent clues, check that a second answer would fail at least one clue, and verify the provenance of every cited fact. Check variant spellings and potential giveaway wording.
3. Select **Send saved version for review**. The reviewer opens the same saved revision, checks the evidence and approves. Saving edits makes a new draft revision.
4. In **Build a pack**, select approved questions in play order and give it a theme. Schedule five for Daily Five or select a pack when creating a live room or season round. The chosen versions are pinned. To correct a question after play, preserve the original and document the ruling through the grades and appeals process.
5. The scheduler rejects matching normalised prompts exposed in practice or reserved for a conflicting ranked or live use. The editor still checks for rewritten duplicates that test the same fact. If a leak is found, pause play and prepare a fresh pack.

## Host a room and demonstrate reconnect

1. In Dev's session choose **Live → Create a room**, name it and select **The matinee round** in solo mode. Share the room code with Anika and Rohan, signed in independently. For a team rehearsal create teams in the lobby, assign players and choose one submitter each.
2. Open the projector from the host console. In local rehearsal a new tab may ask you to choose Dev again. Open question 1 with a 60-second window. In Anika's session send **DDLJ** and **Maratha Mandir**. Confirm the receipt, go offline, reconnect, reload and check that the same receipt and inputs return.
3. Select **Lock answers**. A late answer is rejected by the server. Open Adjudication to review unusual part marks and record the reason for any change. Select **Reveal answer** and check that the projector shows the answer and explanation with no submitted text or roster. Optionally display standings.
4. Designate Rohan as backup from Room controls before play. If the active host disconnects, the designated backup can regain control through **Take over hosting**. Alternatively the current host can transfer directly. Reload the new host session and verify that it alone can open, lock and reveal. Finish the remaining questions, end the session and export results. If a control reports a stale action, refresh and check whether the prior move already succeeded.

## Open a season and resolve a dispute

1. In **League → Create season** set dates, rules, registration mode, appeal hours and, for a pass season, price and payment environment. The default season duration is four weeks. Schedule a qualifier and league rounds inside the window. Invite or register participants and assign intermediate or open divisions with the qualifier result. Division assignment is operator-driven. Promotion and relegation are displayed as standings outcomes and require operator input for the next season.
2. Open the season and freeze scoring rules. Check registration from an invited player. For a paid test season give one account a complimentary pass and put the other through Razorpay Test Mode in the configured environment.
3. After the round's configured reveal, open its result and select **Appeal a part mark**. A reviewer opens the appeal queue, checks the approved answer, variant and submitted text, and submits a reasoned decision. Studio can offer an advisory mark to the admin. The published ruling and updated standings come from the human decision.
4. Keep results provisional until the season and its appeal windows close and reviewers resolve open disputes. Finalise and archive from organiser controls. If payment is in an uncertain state, preserve the pending order and use the [reconciliation procedure](deployment.md#4-razorpay-test-checkout).

## AI operation

Studio displays mock, real or unavailable provider mode. Set `OPENAI_MODEL` and `OPENAI_API_KEY` on the server. The suggested model is `gpt-4.1-mini-2025-04-14`. Provider calls submit the brief and editor-provided evidence, or the minimal single-part appeal rubric and answer. The draft generator accepts only cited URLs supplied by the editor. An operator must verify facts and approve every question. Generated questions never take effect directly. Built-in web research is unavailable.

Jobs reserve budget in integer USD millionths, record status and token counts, and deduplicate by job ID. Failures retain the reservation when usage is unknown. A timeout is visible and an admin can start a deliberate retry. The scheduled job requires the disabled-by-default application toggle, Edge secret and a provisioned timer. During an outage, pause job creation and publish from approved inventory or edit by hand. An AI suggestion does not alter league points.

Local mock cost observed **USD 0**. Using listed rates, a generated pack with 12,000 tokens in and 12,000 out would cost **USD 0.024**. If half of generated packs were approved and usage remained equal, cost per approved pack would be about **USD 0.048**, excluding editorial time. Measure actual usage and approval rate before making a budget commitment. [Published rates and hosting assumptions](deployment.md#6-operating-costs)

## Evidence and limits

Chrome on one Windows computer exercised a 390 × 844 touch viewport with 150 ms simulated network latency and throughput limits of 200,000 bytes/s down and 90,000 bytes/s up, a 1,440 × 1,000 editorial viewport, a 1,420 × 1,024 host viewport and a 1,600 × 900 projector viewport. The live run had two independent player sessions plus a host and projector. The local SQL tests also simulated multiple room and player identities and signed payment events. The walk-through source makes the run reproducible. [Chrome suite](../tests/e2e/quiz.spec.mjs)

Unverified on hardware or hosting include the native phone keyboard, Safari and other browser engines, Supabase hosted Auth and Realtime, SMTP, real OpenAI, Razorpay checkout and staging load. Reading long clues on a handset still requires scrolling. Use the physical projector to choose text size and confirm the back row can read the longest prompt. A new live event needs a host or a planned host transfer. The account request workflow scrubs app data and leaves Auth and backup retention to the owner.

## Event checklist

- Confirm staging and production project refs, private access and Auth callbacks.
- Invite the reviewer, the host and two players. Test the invitation on an external address.
- Review question evidence and keep fresh ranked packs distinct from revealed practice packs.
- Rehearse projector, keyboard focus, reconnection, late submission, host transfer and an appeal.
- Take and restore a staging backup. Assign a support lead for email, live rooms and payment reconciliation.
- Keep checkout disabled until successful Razorpay test checkout and refund. Keep live mode and scheduled AI disabled until explicitly authorised.
- Treat any failure in receipts, reveal embargo or room isolation as an event blocker.
