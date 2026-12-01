# Private pilot deployment

Quiz Darbar uses a static React build on Cloudflare Pages and a Supabase backend for each environment. Use separate staging and production projects. Keep rehearsal accounts, answer keys, provider keys and transactional data in the matching environment.

## 1. Supabase in Mumbai

In Supabase choose **New project → Specific region → South Asia (Mumbai)**, region code `ap-south-1`. Store the database password in the owner's credential manager. Copy each environment's URL and publishable key from **Connect** or **Settings → API Keys**. [Regions](https://supabase.com/docs/guides/platform/regions)

From the checkout, with Supabase CLI v3 installed and authenticated to the intended account:

```sh
supabase login
supabase link <PROJECT_REF>
supabase db push --dry-run --remote
supabase db push --remote
supabase secrets set --remote=<PROJECT_REF> --env-file <UNTRACKED_SERVER_ENV_FILE>
supabase functions deploy studio pilot-invite checkout razorpay-webhook --remote=<PROJECT_REF>
```

Inspect the printed target, using staging first. If using CLI v2 check each command's help for the older `--linked` and `--project-ref` flags. Migrations do not load demo data into hosted projects. On a disposable Docker-based Supabase stack use `supabase start` and `supabase db reset --local`. Use `npm run rehearse` for the faster isolated rehearsal. [Local and hosted projects](https://supabase.com/docs/guides/local-development/local-and-hosted-projects) · [Edge secrets](https://supabase.com/docs/guides/functions/secrets)

In **Authentication → Providers → Email**, enable email sign-in. Disable public signup in Auth configuration. In **Authentication → URL Configuration**, set **Site URL** to the exact frontend URL with a trailing slash and add it to allowed redirects. Use a stable preview branch URL for staging and allowlist its exact origin. [Auth redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls)

In **Authentication → SMTP Settings**, configure a sender name, verified From address, SMTP host, port, user and password. Verify sender DNS and set the email confirmation callback. Supabase's built-in mailer serves only project team members. In **Authentication → Rate Limits**, check the custom SMTP sending rate before inviting a group. [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

### First admin

Invite the owner in **Authentication → Users → Add user → Send invitation**. Replace the example email and name and run this one-time statement in that project's SQL editor.

```sql
insert into darbar.profiles (id,name,role)
select id,'Pilot Owner','admin' from auth.users
where lower(email)=lower('owner@example.invalid');
```

Confirm exactly one profile was inserted, follow the invitation email and verify access to **Operations**. Invite other roles from **Invite to the pilot**. For a private staging rehearsal the editor can export the original demo questions and import them through Editorial. The hosted import creates drafts requiring approval.

```sh
node -e "import('./scripts/fixtures.mjs').then(({inventory})=>console.log(JSON.stringify(inventory,null,2)))"
```

## 2. Cloudflare Pages

In **Workers & Pages → Create application**, continue to Pages and choose **Import an existing Git repository → GitHub**. Select the intended repository.

| Setting | Value |
| --- | --- |
| Production branch | main |
| Framework preset | Vite or None |
| Build command | npm run build |
| Build output directory | dist |
| Root directory | Blank when package.json is at repo root |
| NODE_VERSION | 22.23.4 |
| VITE_SUPABASE_URL | Matching project's public URL |
| VITE_SUPABASE_PUBLISHABLE_KEY | Matching project's publishable key |

Set variables separately for **Production** and **Preview**. Keep service-role, OpenAI and Razorpay keys in Supabase Edge secrets. Use the default project `pages.dev` URL. In addition to app invitations, restrict preview access under **Settings → General → Enable access policy**. To protect the base production hostname, set an explicit Cloudflare Access application for it or follow Cloudflare's instructions to clear the wildcard on the generated Access application and separately re-enable the preview policy. Verify both hostnames challenge a signed-out browser. [Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/) · [Pages Access](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain)

To use a custom domain choose **Pages project → Custom domains → Set up a custom domain**. Complete the prescribed DNS setup and update Auth, Edge origins and the invitation callback. If using a custom Supabase hostname, update the frontend CSP connect sources in `public/_headers`.

## 3. Studio and scheduled generation

Create a dedicated OpenAI API project under **Organization settings → Projects**. Set an owner-approved spend limit and enable enforcement where available. Use a scoped service-account key. API billing is separate from ChatGPT Plus. [Project settings](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform) · [Separate API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform)

Initial non-secret Edge settings:

```dotenv
APP_ORIGINS=https://<your-pages-host>
APP_INVITE_REDIRECT=https://<your-pages-host>/
AI_MODE=mock
OPENAI_MODEL=gpt-4.1-mini-2025-04-14
AI_SCHEDULE_RUNS_ALLOWED=false
PAYMENTS_ENABLED=false
PAYMENT_MODE=test
RAZORPAY_LIVE_AUTHORISED=false
```

Put `OPENAI_API_KEY` into **Supabase → Edge Functions → Secrets**, or load the untracked secrets file from step 1. Set `AI_MODE=real` after authorisation. Set `OPENAI_INPUT_USD_PER_MTOK` and `OPENAI_OUTPUT_USD_PER_MTOK` if using a different model. In **AI Studio** check the provider and select **Test connection**. Set application limits, enable jobs and generate one question with a verified reference and URL. Check the status, usage and cost estimate, then edit and send the draft for human approval. The model lookup checks access. The generation checks billable structured output and persistence. [Model capabilities and rates](https://developers.openai.com/api/docs/models/gpt-4.1-mini) · [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)

Keep scheduled spend disabled until separately authorised. For an approved schedule, set the admin UUID as `AI_SCHEDULE_ADMIN_ID` and generate a high-entropy `AI_SCHEDULE_SECRET` for each project. Save that secret in Edge secrets and in **Integrations → Vault** as `quiz_studio_schedule_secret`. Store the Edge function URL as `quiz_studio_url`. Enable Cron and pg_net on the intended project. Example daily SQL schedule for 09:00 IST:

```sql
select cron.schedule('quiz-darbar-drafts', '30 3 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='quiz_studio_url'),
    headers := jsonb_build_object('Content-Type','application/json','x-quiz-schedule-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='quiz_studio_schedule_secret')),
    body := '{}'::jsonb
  );
$job$);
```

Set `AI_SCHEDULE_RUNS_ALLOWED=true` on the approved environment and opt in and save the brief in Studio. Verify that repeated delivery creates one job per UTC day. Pause from Studio, disable the external timer in Cron, or run `select cron.unschedule('quiz-darbar-drafts');`. Disable **Enable new AI jobs** to stop new generation across Studio and schedules.

## 4. Razorpay test checkout

In Razorpay use **Test Mode → Account & Settings → API Keys → Generate Key**, then **Account & Settings → Webhooks → Add New Webhook**. Enter `https://<PROJECT_REF>.supabase.co/functions/v1/razorpay-webhook`, a new webhook secret, an alert email, and active events `payment.captured`, `payment.failed` and `refund.processed`. Set these Edge secrets:

```dotenv
PAYMENT_MODE=test
PAYMENTS_ENABLED=true
RAZORPAY_KEY_ID=<test-key-id>
RAZORPAY_KEY_SECRET=<test-secret>
RAZORPAY_WEBHOOK_SECRET=<test-webhook-secret>
RAZORPAY_ACCOUNT_ID=<merchant-account-id>
```

Set `RAZORPAY_PREVIOUS_WEBHOOK_SECRET` temporarily during rotation for retries signed with the previous key. Open a test-mode season at 39,900 paise. Test completion, delay and capture delivery, followed by the same event replay. Exercise a failed payment and refund with test instruments. The complimentary-pass action works with checkout disabled. [Razorpay integration](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) · [Webhook validation and retries](https://razorpay.com/docs/webhooks/validate-test/)

For an order marked for attention, search the provider Orders dashboard using the local UUID as the receipt. Match season, amount, currency and provider status. Replay the verified event when its provider order is already mapped. If the mapping is missing, an authorised database operator can attach the verified provider order ID to the existing reservation and set it pending in a transaction before replay. If Razorpay confirms no order exists, use **Operations → Order reconciliation → Release a reservation after provider review**, record the reason and ask the player to retry. Wait to release the reservation while the provider outcome remains uncertain.

Use a separate live season and credentials after explicit authorisation, merchant activation and a successful signed-webhook test pilot. Set `PAYMENT_MODE=live`, `RAZORPAY_LIVE_AUTHORISED=true` and use the live-mode credentials and webhook in the selected backend.

## 5. Backup, restore and rollback

Take encrypted logical backups before changes and after league rounds. Store the dumps and Auth configuration or secret references in the owner's backup location. Restore into an isolated compatible project. [Supabase backup and restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)

```sh
supabase db dump --remote="$QUIZ_SOURCE_DB_URL" -f roles.sql --role-only
supabase db dump --remote="$QUIZ_SOURCE_DB_URL" -f schema.sql
supabase db dump --remote="$QUIZ_SOURCE_DB_URL" -f data.sql --use-copy --data-only -x storage.buckets_vectors -x storage.vector_indexes
psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command 'SET session_replication_role = replica' --file data.sql --dbname "$QUIZ_RESTORE_DB_URL"
```

When migrating projects follow the managed schema, Auth and migration history restoration instructions. Recreate Edge secrets and functions, then smoke-test login, receipts, room isolation and reveal times. Supabase Free has no automatic database backups. On Pages use **Deployments → All deployments → … → Rollback to this deployment** for the previous compatible frontend. For database changes prefer a tested forward correction, using a controlled restore if necessary. [Pages rollback](https://developers.cloudflare.com/pages/configuration/rollbacks/)

## 6. Operating costs

Published rates checked on 2 December 2026. Costs exclude tax, exchange rates and overages.

| Service | Private rehearsal or pilot | Low-cost paid season |
| --- | --- | --- |
| Static hosting | Cloudflare Pages Free, 500 builds/month, one concurrent build, free static requests | Same within limits |
| Backend | Supabase Free, 500 MB database, 5 GB egress, 50,000 monthly active users, 200 peak Realtime connections and 500,000 Edge invocations/month. Projects pause after one week of inactivity | Supabase Pro from USD 25/month for one Micro project after credits, seven days of daily backups and no inactivity pause |
| AI | Mock mode USD 0 | GPT-4.1 mini standard USD 0.40 per million input tokens and USD 1.60 per million output tokens. 12,000 of each gives USD 0.024 per generated pack before rejected drafts |
| Transactional email | Resend Free up to 3,000 messages/month and 100/day with a verified domain | Resend Pro from USD 20/month for up to 50,000 messages if volume requires |
| Domain | USD 0 with default Pages hostname | Optional registrar and TLD cost. A verified mail-sender domain may be needed |
| Payments | Razorpay Test Mode simulates payment outcomes | Standard 2% plus GST, or ₹7.98 before GST on ₹399 |

Upgrade before paid use if pausing, backup availability, bandwidth, CPU or connection limits would jeopardise service. Establish an event-day connection budget with a staging load exercise. [Cloudflare limits](https://developers.cloudflare.com/pages/platform/limits/) · [Supabase plans](https://supabase.com/pricing) · [OpenAI pricing](https://platform.openai.com/pricing/) · [Resend pricing](https://resend.com/pricing) · [Razorpay pricing](https://razorpay.com/pricing/)

## 7. Data handling

The pilot records invited email, display name, submitted quiz text, grading and appeals, order identifiers and audit metadata. Keep provider credentials and payment instrument data outside the app database. Agree retention for Auth email, order audit, backup, appeals and invitation logs before inviting external testers. Operations can disable and scrub player submissions and book­marks after a deletion request. An owner must handle Auth and backup retention and any applicable payment retention.

Before opening a timed round, confirm login and invites, mail, backups, two independent player sessions, room isolation and projector output on the intended network.
