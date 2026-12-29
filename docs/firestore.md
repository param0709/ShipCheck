# Firestore layout, indexes and retention

Every query this service makes, the index it needs, and how long each kind of
record is kept. `firestore.indexes.json` at the repository root is the
deployable form of the first two sections; nothing here is aspirational.

## Layout

```
runs/{runId}                     one run: state, dispatch, claim, progress, result
runs/{runId}/events/{sequence}   durable progress, one document per sequence
idempotency/{ownerId}:{key}      which run a submission already created
control/capacity                 the reservations that make admission atomic
sessions/{sid}                   one revoked session, until the session expires
```

The capacity document is deliberately a single document: admission has to be
one atomic decision across every service instance, and a transaction on one
document is what gives that. It holds one small entry per running run, so with
the trial's concurrency limits it stays far inside the document limit.

## Queries and their indexes

| Where | Query | Index |
| --- | --- | --- |
| `listByOwner` — a person's history | `ownerId ==`, `createdAt desc` | composite (`ownerId` ASC, `createdAt` DESC) |
| `active` — the reconciliation sweep | `terminalAt == null`, `createdAt asc` | composite (`terminalAt` ASC, `createdAt` ASC) |
| `stale` — runs past their deadline | `terminalAt == null`, `deadlineAt <=`, `deadlineAt asc` | composite (`terminalAt` ASC, `deadlineAt` ASC) |
| `readEvents` — the page's cursor | `sequence >`, `sequence asc` | single field, automatic |
| `admit` — the idempotency pointer | document get by id | none |

Deploy them before the first run, not after a query fails:

```bash
gcloud firestore indexes composite create \
  --database='(default)' \
  --collection-group=runs \
  --field-config=field-path=ownerId,order=ascending \
  --field-config=field-path=createdAt,order=descending
```

…or, with the Firebase CLI and this repository checked out:

```bash
firebase deploy --only firestore:indexes --project "$PROJECT_ID"
```

`gcloud firestore indexes composite list --database='(default)'` shows them and
their state; a `CREATING` index answers queries only once it is `READY`.

## Size limits

Firestore counts UTF-8 bytes and caps a document at 1 MiB and a transaction at
500 writes. `apps/agent/src/cloud/limits.ts` holds the numbers this service
honours, all measured in bytes:

- a run document is kept small — the approved plan above 400 KB is written to
  the bucket and the document keeps `requestRef`, and a report above 200 KB is
  written to the bucket and the document keeps `snapshotRef`;
- an event is bounded to 16 KB, its explanation cut with an ellipsis rather
  than the write failing;
- an append writes at most 399 events per transaction, and a longer window is
  written in several.

## Retention

| Record | Kept | How it goes |
| --- | --- | --- |
| `sessions/*` | until the revoked session would have expired anyway | `expiresAt` TTL; a record past that point proves nothing, because the cookie it names is refused on its own expiry |
| `idempotency/*` | 24 hours | `expiresAt` TTL, and a pointer past it is ignored on read, because TTL deletion can lag by a day |
| `runs/*` and their events | 30 days after the run ends | `purgeAt` TTL on the run; `scripts/firestore-retention.mjs` removes the events and the objects |
| Evidence objects | 30 days | the bucket's own lifecycle rule, set when the bucket is created |

TTL fields are declared in `firestore.indexes.json` under `fieldOverrides`, and
TTL deletion removes only the document it is on — a subcollection is not
removed with its parent, which is why the retention script exists.

```bash
# Turn the TTL policies on (idempotent):
gcloud firestore fields ttls update expiresAt \
  --collection-group=idempotency --enable-ttl --database='(default)'
gcloud firestore fields ttls update purgeAt \
  --collection-group=runs --enable-ttl --database='(default)'
gcloud firestore fields ttls update expiresAt \
  --collection-group=sessions --enable-ttl --database='(default)'
```

## Revoked sessions

`sessions/{sid}` is the one collection that is written on the authentication
path. A session cookie carries a random `sid`; signing out writes a document
named by that `sid`, and every authenticated request asks whether such a
document exists. That is what makes a sign-out real rather than cosmetic:
the record is in the database, so it outlives a restart and is seen by every
instance, and only the one session named is affected.

The document holds `userId`, `revokedAt` and `expiresAt`, and **no credential
of any kind** — a `sid` names a session without being able to authenticate as
it, so the record is safe at rest and safe in a log.

`expiresAt` is written as a Firestore **timestamp, not an ISO string**. TTL acts
only on a timestamp field: *"Using any other data type or not setting the TTL
field value will disable the TTL for the individual document."* A string there
would keep every revocation for ever.

An unsigned or expired cookie is refused before this collection is consulted,
so an unauthenticated caller cannot make the service read the database.
