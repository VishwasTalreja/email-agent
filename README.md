# Inbox Agent — AI email triage for Gmail

An AI email agent that reads your Gmail, works out which messages need your attention, and notifies you only about those. For every email that is not filtered out it drafts a reply, which you can edit and send with one click. For the kinds of email you describe in plain-text auto-reply rules, it can send the reply automatically, after a set of safety checks. Promotions, newsletters and spam are filtered out silently. Anything ambiguous, financial, academic or professional is referred to you for a decision.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma 6 · Gmail API (OAuth 2.0, `gmail.readonly` + `gmail.send`) · Google Gemini through the official `@google/genai` SDK · Zod · Vitest

---

## Quick start

Requirements: Node.js 20+ (tested on Node 24, Windows 11). You do **not** need to install PostgreSQL or Docker.

```bash
npm install                 # also runs `prisma generate`
cp .env.example .env.local  # then fill in GEMINI_API_KEY and TOKEN_ENCRYPTION_KEY

npm run db                  # terminal 1: starts a local PostgreSQL on port 5433 (keep it running)
npm run db:push             # creates the tables (first run only, or after schema changes)
npm run dev                 # terminal 2: http://localhost:3000
```

Connect Gmail under **Settings** (see below). The agents sync as soon as the dashboard opens and then every 2 minutes (configurable). Open **Agents** in the header to watch the orchestration live. The synthetic inbox is used only by the automated tests and `npm run eval:live`; it is never loaded into the database.

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run db` | Local PostgreSQL (via `embedded-postgres`, data in `.data/pg`) |
| `npm run db:push` | Apply `prisma/schema.prisma` to the database |
| `npm test` | Full test suite (unit + integration + e2e) |
| `npm run test:unit` / `test:integration` / `test:e2e` | One layer at a time |
| `npm run eval:live` | Run the synthetic inbox through the **real** Gemini API and score every scenario |
| `npm run worker` | Background Gmail poller (works without the dashboard open) |
| `npm run typecheck` / `npm run lint` | Static checks |

---

## Configuration

### Database
`npm run db` runs a real PostgreSQL server from the `embedded-postgres` package, initialised with UTF-8. To use your own PostgreSQL instead, point `DATABASE_URL` at it and skip `npm run db`. The schema is in [prisma/schema.prisma](prisma/schema.prisma) and has these tables:

- `Email` — the email plus its analysis
- `Notification`
- `AuditLog`
- `Preference`
- `OAuthToken` — stored encrypted

### Gemini API
1. Create a key at <https://aistudio.google.com/apikey>.
2. In `.env.local`, set:
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL`
   - optionally `GEMINI_TIMEOUT_MS` and `GEMINI_MAX_RETRIES`
3. The model must support JSON output.

**Choosing a model.** The default is `gemini-3.5-flash-lite`, which answered in about 1 second in testing. With the key used during development:
- `gemini-2.5-flash` returned *404 "no longer available to new users"*.
- `gemini-3.5-flash` worked, but took 60–200 seconds per call.

The key is read only on the server, in [src/lib/env.ts](src/lib/env.ts), which is marked `server-only`. It never reaches the browser bundle. All Gemini traffic goes through one module, [src/lib/gemini/service.ts](src/lib/gemini/service.ts).

### Gmail OAuth (read-only)
1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Gmail API**.
2. Under **APIs & Services → OAuth consent screen**, choose External, add yourself as a **test user**, and add the scopes `https://www.googleapis.com/auth/gmail.readonly` and `https://www.googleapis.com/auth/gmail.send`.
3. Under **Credentials → Create credentials → OAuth client ID**, choose type *Web application*, with:
   - Authorised redirect URI: `http://localhost:3000/api/auth/google/callback`
4. Put the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env.local`, then restart the server.
5. In the app, go to **Settings → Connect Gmail**, and on Google’s consent screen allow both reading and “Send email on your behalf”. If you connected before sending was added, click **Reconnect Gmail** in Settings. The dashboard syncs when it opens and then every *N* minutes (set in Settings); `GMAIL_SYNC_DAYS` (default 14) sets how far back each sync looks. For monitoring with the dashboard closed, run `npm run worker`.

---

## Architecture

```
               ┌──────────────── Orchestrator (src/lib/agents/orchestrator.ts) ────────────────┐
Gmail (GET) ─► │ Monitoring ─► security scan ─► Classification ─► Filtering ─► Context ─►      │
Synthetic   ─► │  (extract,     (injection,      (Gemini)          (rules,      (Gemini,       │
               │   dedupe)       phishing rules)                    safety net)  skipped if    │
               │                                                                 filtered)     │
               │                      ─► Human Review (rules) ─► Notification (rules) ─► DB    │
               └───────────────────────────────────────────────────────────────────────────────┘
```

| Agent | File | How it decides |
|---|---|---|
| Email Monitoring | [monitoring-agent.ts](src/lib/agents/monitoring-agent.ts) | Extracts text; defangs links; caps length; skips message IDs it has already seen; marks the same content seen within 14 days as a duplicate. |
| Classification | [classification-agent.ts](src/lib/agents/classification-agent.ts) | Gemini → Zod-validated `{category, confidence, isUrgent, phishingSuspected, …}`. If Gemini fails, a conservative rule-based estimate is used instead. |
| Filtering | [filtering-agent.ts](src/lib/agents/filtering-agent.ts) | Silences Promotional and Spam mail. **Safety net:** an email is rescued when the classifier is less than 75% confident, when it carries strong signals (exam, interview, security alert, payment, reply request), or when the sender is a VIP. Phishing is never rescued. |
| Context | [context-agent.ts](src/lib/agents/context-agent.ts) | Gemini → summary, required action, urgency, sensitivity flags, how the email fits the thread. Each deadline must include a **verbatim quote** from the email, and any deadline whose quote isn't in the email is discarded. |
| Human Review | [human-review-agent.ts](src/lib/agents/human-review-agent.ts) | Refers ambiguous, low-confidence, payment, financial, academic, professional and legal decisions; suspected phishing or prompt injection; and AI failures. |
| Reply | [reply-agent.ts](src/lib/agents/reply-agent.ts) | Drafts a reply for every email that needs one. If the email matches one of your auto-reply rules and passes every safety check, it sends the reply through Gmail. Otherwise the draft waits on the email's page for you to send. |
| Notification | [notification-agent.ts](src/lib/agents/notification-agent.ts) | Assigns a priority P0–P3 or IGNORED, then chooses delivery: immediate, digest, or daily summary. |

Every step is recorded in the `AgentRun` table: the agent, its status (ok, skipped, fallback or error), the outcome, the duration and the sync batch. Records hold metadata only, never email content. The **Agents** page (`/agents`) shows the pipeline with each agent’s last task and its 24-hour statistics, plus recent sync batches and a live activity feed, refreshed every 10 seconds. Each email’s detail page shows its own step-by-step trace.

Only Classification, Context and Reply call Gemini. The rule-based agents act on validated output, so a manipulated model response cannot quietly drop an email or push one to the top. Filtered email costs one Gemini call and duplicates cost none.

### Auto-reply rules

In **Settings → Auto-reply**, describe in plain text the kinds of email that should be answered automatically, for example "Classmates asking for lecture notes". You can add as many rules as you like (up to 50), and edit, pause or delete each one. Auto-reply is **off** until you turn on the master switch.

Gemini decides whether an email matches a rule. The reply is sent automatically only if every one of these checks passes:

- Auto-reply is switched on, the rule is active, and Gmail is connected with send permission.
- Gemini's match confidence is at least 0.8.
- The email arrived after the rule was created and is less than 24 hours old.
- It is not spam, promotional, bulk or no-reply mail. Emails from your own address are answered too, but a reply the agent sent is never answered again, so replies cannot loop.
- It is not about payments or legal matters, and was not flagged as phishing or prompt injection.
- The draft contains no `[placeholders]`.
- The email and its thread have not already been replied to, and fewer than 20 auto-replies have been sent in the last 24 hours.

If any check fails, the reply is not sent. It stays as a draft on the email's page with the reason, ready for you to review and click **Send via Gmail**. Replies always go to the sender's address, never to a Reply-To header.

### Priority rules
- **P0:** Critical. Notified immediately.
- **P1:** Important and urgent: the email says urgent, the analysis rates urgency high, or a deadline is under 48 hours away. Notified immediately.
- **P2:** Important but not urgent. Notified immediately or added to the digest, depending on your preference.
- **P3:** Informational. Goes into the daily summary.
- **IGNORED:** Promotional or spam. No notification.

These adjustments apply on top:
- Emails that need review are raised to at least P2.
- Emails from VIP senders are at least P2.
- An expected reply in a thread you have taken part in is at least P2.
- **An email containing prompt-injection text can never go above P2.**

Every notification includes:
- sender and subject
- priority
- AI summary and the reason for the priority
- required action and whether a reply is needed
- the deadline, as quoted from the email
- a link to the original email

### Security
- **Gmail scopes.** The app requests `gmail.readonly` and `gmail.send` only. A token with modify, compose, labels or full-mail scopes is refused, so the app can never delete, archive or relabel mail. Syncing uses GET requests only, and a test checks this.
- **Replies are sent only after you approve them.** The agents draft replies but never send them. A reply is sent only when you click **Approve & send via Gmail** on an email and confirm. The server then also checks:
  - the request is explicitly confirmed
  - the email came from Gmail
  - only one reply per email
  - not flagged as phishing or prompt injection
  - no unfilled `[placeholders]`
  - the send permission was granted

  The reply goes to the original sender’s From address, never to a Reply-To header, which a phisher could set. It stays in the same thread (In-Reply-To and References headers), and header injection is blocked. Each sent reply is recorded in the audit log and the agent trace.
- **Links and attachments.** Links are never fetched. They are defanged before reaching the model (`hxxps://domain[.]com`) and shown unclickable in the dashboard. Attachments are never downloaded; only their file names are kept.
- **Prompt injection.** Defended in four layers:
  1. Deterministic pattern detection.
  2. Email content is wrapped in a random per-call boundary, and any boundary-like text inside the email is neutralised.
  3. Security rules in the system prompt.
  4. Rule-based caps after the model responds: confidence is limited to 0.5, priority to P2, and the email goes to review.
- **Secrets.**
  - OAuth tokens are encrypted at rest with AES-256-GCM.
  - The OAuth flow uses a CSRF state cookie.
  - State-changing API calls are rejected unless they come from the same origin (see [src/proxy.ts](src/proxy.ts)).
- **Logs and audit.** Logs carry metadata only; sensitive keys are redacted. The audit log (`/audit`) records every agent decision and user action without email bodies.
- **Approval.** Suggested replies are drafts. "Approve" copies the text to your clipboard; the app never sends anything.

---

## Dashboard

The sidebar has these views:
- Critical
- Important
- Needs my response
- Waiting for my action
- Upcoming deadlines
- Awaiting my review
- Daily summary (with the P2 digest and P3 list)
- Promotional & spam history (including duplicates)
- All

Also available:
- Search and filters by priority and category.
- A notification bell that polls for new items, with optional desktop notifications for P0/P1.
- An email detail page with the full analysis, the review reasons, each deadline with its quoted evidence, and the email body as plain text with links disabled.
- On each email you can: correct the category or priority, mark it reviewed, mark its action done, edit the AI draft reply (or write your own) and then approve and send it via Gmail, and re-analyse it.
- An **Agents** page shows the orchestration live.
- Settings for P2 delivery (immediate or digest), VIP senders, muted senders, the auto-sync interval, and the Gmail connection.

---

## Tests

The Gemini responses are mocked in the unit, integration and e2e layers, and the synthetic inbox is in [src/lib/synthetic/inbox.ts](src/lib/synthetic/inbox.ts). The e2e layer runs against a real, throwaway PostgreSQL instance.

| Layer | File | Covers |
|---|---|---|
| Unit | `tests/unit/gemini-service.test.ts` | Structured output; retries on 429 (including the server's retry delay) and on 5xx; no retry on authentication errors; invalid JSON or schema mismatch triggers a retry; timeouts |
| Unit | `tests/unit/security.test.ts` | Injection detection (including false-positive checks), boundary wrapping, link defanging, HTML stripping, content hashing, phishing heuristics, token encryption and tamper detection, log redaction |
| Unit | `tests/unit/agents.test.ts` | Deadline verification, filtering safety net, human review rules, priority table, fallback classifier, monitoring agent |
| Unit | `tests/unit/reply.test.ts` | Reply message format and threading, non-ASCII subjects, header-injection blocking, placeholder detection, the Gmail send endpoint |
| Unit | `tests/unit/gmail.test.ts` | MIME parsing, attachment names only, GET-only requests, skipping known IDs, thread history |
| Integration | `tests/integration/pipeline.test.ts` | The full orchestrator over the synthetic inbox — **all 15 required scenarios**, plus hallucinated deadlines, preferences, notification fields, and no email bodies in the audit log |
| E2E | `tests/e2e/app.test.ts` | Embedded PostgreSQL → orchestrator → Prisma → dashboard queries → API route handlers (correction, review, reply approval, preferences validation) → CSRF proxy |

**Results from the latest run (`npm test`):** 8 test files, **116/116 tests passed**. These include the orchestration trace, the send-reply safety checks and every auto-reply safety check.

**Live auto-reply check (`npm run eval:live`, real Gemini, sending replaced by a fake):** 19/19 scenarios correct. 11 drafts were written, none containing placeholders. Exactly one email was auto-sent, the one matching the test rule, and there were no wrong auto-sends. `tsc --noEmit`, `eslint` and `next build` also pass with no errors.

**Live Gemini evaluation (`npm run eval:live`, model `gemini-3.5-flash-lite`):** two runs were scored in full, and both passed **19/19 scenarios**. Each used about 44 API calls and took 130–170 seconds. Gemini returned HTTP 503 and 429 errors during these runs, and retries recovered all of them. In a third run, whose score line was not captured, the interview email's context step exhausted its retries. That email went through the fallback path: it was still notified and sent to review, but without an AI summary. Separately, the dashboard's **Load demo inbox** loaded all 19 emails into PostgreSQL with 0 fallbacks and 0 failures.

Bugs found and fixed through testing:
- On Windows, the embedded database defaulted to the WIN1252 encoding, so emails containing emoji failed to save. The database is now initialised as UTF-8.
- A SQL NULL trap in the "not ignored" filter hid every uncorrected email from the dashboard views.
- Text resembling the boundary markers inside an email was not neutralised.

---

## Known limitations
- **Single user, local.** The dashboard has no login of its own. It is meant to run on `localhost`; do not expose it publicly without adding authentication.
- **Gmail reading has been tested against a live account.** Sending has not (see below).
- **Polling, not push.** The app syncs Gmail every *N* minutes. It does not use Gmail push notifications (Pub/Sub watch). Each sync looks at up to 50 inbox messages from the last `GMAIL_SYNC_DAYS` days.
- **Sending replies was not tested against a live Gmail account.** The original connection was read-only, so you need to reconnect once. Sending is covered by tests with a mocked Gmail API, and the safety checks are tested against the real API route.
- **Notifications are in-app and in the browser only.** There is no email, SMS or mobile push channel.
- **The live run takes about 2 minutes for 19 emails**, because emails are processed one at a time with retries on Gemini's 503/429 errors. Throughput depends on your Gemini quota.
- **AI judgement varies.** The live evaluation passed all scenarios, but the exact category sometimes differs from run to run (for example, Critical vs Important for an assignment due tomorrow). The rule-based priority and review layers are what keep the outcomes safe.
- **Rule-based phishing and injection detection is heuristic.** It catches common patterns, not every attack.
- **Auto-reply has not yet sent a real email.** The sending path has been tested with a fake sender and the real Gemini API, but not against Gmail itself.
- **Replies cost one extra Gemini call** for each email that needs a reply.
- **Corrections are not used for learning yet.** Your classification corrections are stored and audited but not yet fed back into future classifications.
