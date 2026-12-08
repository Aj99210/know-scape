# Architecture

## Request pipeline
`requestId -> accessLog/metrics -> helmet -> CORS -> global rate limit -> JSON parser -> route pipeline -> notFound/405 -> errorHandler`

Each route is declared with `createRouter(...)` and passes through, in order:
route rate limit -> authentication/role -> raw body parser (uploads only) -> content-type guard -> params/query/body validation -> idempotency replay -> handler -> ETag/304.
Handlers return plain objects; the router serialises them, so handlers contain only domain logic.

## Key decisions
- **Declarative routes + registry.** Every route registers metadata (auth, schema, rate limit). OpenAPI, the HTML docs and 405 responses are derived from it. A test fails if any route is undocumented.
- **Pure domain layer.** `domain/*` has no HTTP or storage knowledge, so physics, chemistry, BKT and NLP are unit-tested against known analytic values (e.g. pendulum ratio 1.18034 at 90 degrees, pH 8.72 at the acetic acid equivalence point).
- **Stuck sets, not counters.** The heatmap counts the set of students currently stuck per cell. Repeated events do not inflate numbers, and success removes the student. Event history can be trimmed without corrupting analytics.
- **Single-threaded atomicity.** Handlers mutate state synchronously, so each request is atomic without locks. Persistence is debounced and written atomically (tmp file + rename, previous file kept as `.bak`).
- **SSE over WebSockets.** One-way updates fit SSE, which works through proxies and supports `Last-Event-ID`. Because `EventSource` cannot send headers, the teacher requests a 60-second single-use ticket instead of putting a JWT in a URL.
- **Simulated cohort is explicit.** The seeded class includes a simulated cohort of 42 so a fresh dashboard is not empty. It is flagged `simulated`/`simulatedCohort` in responses and real events layer on top.
- **No external AI.** Explanation matching uses TF-IDF cosine similarity. Figure analysis fuses three evidence sources (caption lexicon, vocabulary learned from teacher corrections, classical pixel features) into ranked candidates. Everything exposes confidence, the evidence used and review flags rather than pretending to certainty; pixel-only evidence is capped at 0.5.
- **Human-in-the-loop learning.** Overriding a figure's type persists the caption vocabulary (`learned`, schema v3), so the system improves from use without retraining.

## Learning-science layer
- **Mastery:** BKT updates P(mastered) per student per concept from every success/stuck signal.
- **Foundations first:** the concept graph is a validated DAG; the recommender walks prerequisites and sends a student to the deepest weak one.
- **Retention:** SM-2 schedules retests; lapses are due immediately.
- **Cohort view:** k-means++ (8 restarts, fixed seed) with silhouette selection groups students; below 4 students or silhouette < 0.25 it returns one group instead of inventing structure.
- **Early warning:** a streaming EWMA z-score detector watches stuck events per class/concept/step and raises a live `alert`.

## Data model (JSON store, schema v4)
teachers, learned (type -> token -> count), reviews (SM-2 cards), alerts, classes (owner, joinCode, optional simulated cohort), students, events (seq-ordered log), stuck (class -> cell -> student set), mastery (class -> student -> concept -> P), predictions, assignments, figures, revoked token IDs.

## Scaling path
Swap `store/db.js` for Postgres, `lib/hub.js` for Redis pub/sub, and the in-memory limiter/idempotency map for Redis. Domain code and routes stay unchanged.
