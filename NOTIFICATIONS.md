# Client messages: timing, retries and the staff log

This note covers how confirmations, reminders and login codes are queued and sent, what changed in 1.4.0 (story BR-04), and what to check on a real database.

## How time is stored and compared

| Item | Verified value |
| --- | --- |
| Column type of `nextAttemptAt`, `createdAt`, `updatedAt`, `lastAttemptAt`, `sentAt` | `timestamp(3) without time zone` |
| What the columns hold | UTC wall-clock time. Prisma writes every `DateTime` this way. |
| Database default of `nextAttemptAt` and `createdAt` | `CURRENT_TIMESTAMP`. This default depends on the session time zone, so the app no longer relies on it for `nextAttemptAt`: every new message sets it explicitly from the app clock (UTC). |
| Parameter type when raw SQL compares with a JS `Date` | `timestamptz`. Postgres then converts the column using the session time zone. |

### The bug, and the fix

Before 1.3.1 the worker compared `"nextAttemptAt" <= <Date>` in raw SQL. On a session set to `America/Mexico_City`, Postgres read the stored UTC value as Mexico City time. Every due message looked six hours in the future, and the email dispatch test failed.

Raw SQL now converts the instant with `utcTimestamp()` in `lib/sql-time.ts`. Queued time, retry time and the worker's comparison all use the same basis: UTC instants. Appointment times are still shown, and reminders still chosen, in the salon's time zone. That logic is unchanged.

### Existing rows: no migration or backfill needed

The stored values were always correct UTC. Only the comparison was wrong, so a message could be late but was never lost. If a database default ever filled `nextAttemptAt` in a non-UTC session, the value is earlier than intended, which makes the message due sooner, not later.

To check a real database before and after deploying, run:

```sql
SHOW timezone;  -- write down the result
SELECT status, count(*), min("nextAttemptAt"), max("nextAttemptAt")
FROM "NotificationOutbox" WHERE status IN ('PENDING', 'FAILED') GROUP BY status;
-- Messages that are due by the UTC clock right now (the new worker sends these on its next run):
SELECT count(*) FROM "NotificationOutbox"
WHERE status IN ('PENDING', 'FAILED') AND "nextAttemptAt" <= (now() AT TIME ZONE 'UTC');
```

### Database settings verified for this release

| Environment | Session time zone | Result |
| --- | --- | --- |
| Local PostgreSQL 16.15, server default | `America/Mexico_City` | Browser journeys and the production build ran here |
| Local test runs | Forced to `UTC`, then to `America/Mexico_City` | Full suite passes in both |
| CI | `UTC`, then `America/Mexico_City` (second run) | Configured in `.github/workflows/ci.yml` |
| Railway production | Not verified: run the query above | Part of the staging checklist (BR-07) |

## Retries and failures

| What happened | Category | What the worker does |
| --- | --- | --- |
| Provider error 5xx or a network error before sending | `TEMPORARY` | Retries after 2, 4, 8 … minutes, capped at 6 hours |
| Provider says "too many requests" (429) | `RATE_LIMITED` | Retries with the same backoff |
| Email provider timeout | `TIMEOUT` | Retries. Resend gets the same `Idempotency-Key`, so no duplicate is sent. |
| WhatsApp timeout, or a WhatsApp send cut off mid-way | `UNCERTAIN` | Stops. WhatsApp has no idempotency key, so the message may already have been delivered. Staff confirm with the client before re-sending. |
| Provider rejects the message (other 4xx) | `PERMANENT` | Stops. Staff fix the data and retry. |
| Channel missing configuration | `UNCONFIGURED` | Retries with backoff, so messages go out once the channel is configured |
| Login code older than its validity | `EXPIRED` | Never sent late. The client asks for a new code. |
| 8 automatic attempts used | exhausted | Stops |

Other behaviour:

- A claim is atomic (`FOR UPDATE SKIP LOCKED`, then `PROCESSING`), so overlapping cron runs never send a message twice.
- A claim older than 15 minutes counts as abandoned. Email and console messages are retried; WhatsApp messages are marked `UNCERTAIN`.
- Rows keep only a safe reason and the HTTP status. The server log records the message id, type, channel, category, HTTP status and error code. Message text, login codes, phone numbers, email addresses and credentials never go into the row or the log.

## Staff log ("Mensajes" in the panel)

The owner, managers and front desk can open it. Technicians cannot.

For each message the log shows:

- type and channel
- masked destination (`+52 ••• ••• 5678`, `a•••@dominio.com`)
- booking reference
- status: in queue, sending, sent, retry scheduled, or needs attention
- attempts, last attempt and next attempt
- the safe reason

**Retry rules**

- Only failed operational messages can be retried.
- Login codes are never re-sent. The log tells staff to have the client ask for a new one.
- A reminder for a visit that has already happened cannot be retried.
- An `UNCERTAIN` message needs a second, explicit confirmation.
- A retry only works on a message that is not already queued or sending, so a message never has two active attempts.
- Each retry writes an audit entry (`notification.retry`).

When the provider is `none` or `console`, the log says that messages are not reaching clients.
