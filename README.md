# Quiz Darbar

Good clues. Tough company.

Quiz Darbar is an invite-only, written-answer quiz for Indian quiz clubs and their guests. It includes Daily Five, practice, Season League, live solo and team rooms, and an editorial desk with a server-side AI Question Studio.

## Run a local rehearsal

Use Node.js 22.12 or newer.

```sh
npm ci
npm run rehearse
```

Open **http://127.0.0.1:5173**. Use separate browser profiles or incognito windows for Anika and Rohan, the players, and Dev, the host. Meera is a demo admin and Isha is a reviewer. The rehearsal uses Postgres running in WebAssembly, the production SQL migrations, seeded quiz questions and a mock AI provider. Restarting the rehearsal clears its database.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Use `QUIZ_TEST_BROWSER=chrome` to run the suite with installed Chrome. Set `QUIZ_CAPTURE_SCREENSHOTS=true` to refresh the four screenshots in `docs/screenshots`.

- [Capability note and rehearsal walkthrough](docs/capability-note.md)
- [Deployment and operations runbook](docs/deployment.md)
- [Independent operator review prompt](docs/operator-review-prompt.md)
- [Independent operator review feedback](docs/operator-review-feedback.md)

Production builds read `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Keep server credentials in Supabase Edge Function secrets. For the pilot, public Auth signup stays disabled and checkout and billable AI start disabled.
