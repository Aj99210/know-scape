# KNOWSCAPE Backend

![node](https://img.shields.io/badge/node-%E2%89%A518.17-3c873a) ![tests](https://img.shields.io/badge/tests-69%20passing-2ea44f) ![coverage](https://img.shields.io/badge/line%20coverage-99%25-2ea44f) ![audit](https://img.shields.io/badge/npm%20audit-0%20vulnerabilities-2ea44f) ![external APIs](https://img.shields.io/badge/external%20APIs-none-orange)

The API behind KNOWSCAPE: interactive learning labs, adaptive mastery tracking and a live teacher dashboard.
**Fully offline**: no third-party APIs, no model downloads, no database server. Six runtime dependencies (`express`, `helmet`, `cors`, `compression`, and the pure-JS image decoders `pngjs`, `jpeg-js`).

```bash
cd backend && cp .env.example .env && npm install
npm run dev          # http://localhost:4000      API reference: /api/docs
npm run demo         # simulated classroom so the live dashboard moves
npm test             # 69 tests incl. fuzzing and property-based tests
```
Dev teacher login: `teacher@knowscape.dev` with a random one-time password printed at first startup (or set `TEACHER_PASSWORD`). Demo class `PHY-11B`, join code `KNW6X2P`. Deploying: see [DEPLOY.md](DEPLOY.md).

## System overview
```mermaid
flowchart LR
  S[Student app] -->|events, predictions, explanations| API
  T[Teacher dashboard] -->|REST + SSE| API
  subgraph API[Express API]
    direction TB
    R[Declarative router<br/>auth, rate limit, validation, idempotency, ETag]
    R --> D[Pure domain layer]
    D --> P[physics / chemistry engines]
    D --> L[BKT, knowledge graph, SM-2, k-means]
    D --> N[TF-IDF NLP, classical CV]
    D --> A[spike detector, insights]
    R --> H[SSE hub]
    R --> DB[(Atomic JSON store<br/>backup + migrations)]
  end
```

## What it does
| Area | Details |
|---|---|
| **Physics engine** | Orbit lab: analytic orbital elements (eccentricity, apsides, period, escape speed) plus an adaptive-step **RK4** simulator that detects crashes/escape and reports energy drift. Projectile optimal-angle analysis, exact pendulum period via the arithmetic-geometric mean, closed-form fall time with air drag, binary-search traces up to n = 10^12. |
| **Chemistry engine** | Formula parser (nested groups, hydrates), **exact equation balancer** (rational Gaussian elimination over BigInt, with a self-checking conservation invariant), **charge-balance pH solver** for strong/weak acids and bases, titration curves. |
| **Knowledge graph** | Concept prerequisite DAG validated for cycles at load time. Recommendations do **root-cause analysis**: stuck on *Orbital speed* with a weak *Gravity* foundation means the student is sent to the foundation first. |
| **Mastery model** | **Bayesian Knowledge Tracing** per student per concept, plus **SM-2 spaced repetition** (`/students/me/review-queue`). |
| **Misconception detection** | Local NLP (TF-IDF + cosine, unigrams/bigrams, stemming, synonyms) labels free-text explanations *correct / misconception / unclear* and aggregates common misconceptions. |
| **Live Class Pulse** | Heatmap of the % of the class stuck per concept x step (O(1) "currently stuck" sets, no double counting). **SSE** stream with single-use tickets, heartbeat, `Last-Event-ID` replay and per-class caps. |
| **Anomaly detection** | Streaming **EWMA z-score spike detector**: when several students get stuck on the same cell within a minute, a live `alert` event is pushed and stored (`/alerts`). |
| **Student grouping** | Deterministic **k-means++ with silhouette-selected k**; refuses to invent groups when there is no structure. Each group gets a weakest concept and a suggested fix lab. |
| **Teaching report** | `/report` writes a plain-language brief (top blockers, wrong predictions, misconceptions, groups, spikes) with recommended actions. `/export.csv` is formula-injection safe. |
| **Figure Forge** | Decodes real PNG/JPEG pixels and runs **classical computer vision** (background and ink coverage, dominant colours, connected colour regions, Sobel edge density and orientation, symmetry), fuses it with a caption lexicon into **ranked candidates**, validates the real file type from magic bytes, extracts reagents and balances any equation in the caption. Pixel-only guesses are capped at 0.5 confidence. |
| **Unknown diagrams** | Flagged `needs_review`; a teacher corrects the type (`POST /api/figures/:id/override`) and the caption vocabulary is **learned and persisted**. |

> **Honesty note.** Figure Forge uses hand-written classical computer vision, **not a trained neural network**. Its hints are weak priors, so accuracy on arbitrary diagrams is limited; every result states its evidence (`text`, `text+visual`, `visual-only`), confidence and review flags. The analyser sits behind one function (`domain/figureAnalyzer.analyse`), so a trained model could be added later without touching the routes. Pixel analysis supports PNG/JPEG and is skipped above 6 megapixels.

## Proof, not claims
- **69 tests, 99% line / 91.5% branch / 95.5% function coverage** (`npm run test:coverage`).
- **Seeded fuzzer** attacks every registered route with hostile bodies, queries, headers and tokens: 1,400 requests, **zero 5xx**, every error in the structured format.
- **Property-based tests**: 300 random reactions built by construction are balanced and independently re-verified; parsers, JWT verification, image sniffing and the validator are hammered with junk and may only fail in their documented way.
- Numerics are checked against known values (pendulum ratio 1.18034 at 90 degrees, acetic acid equivalence pH 8.72, Kepler's third law, energy conservation in RK4).
- **Drift-proof docs**: OpenAPI is generated from the live route registry; a test fails if any route is undocumented.
- `npm audit`: 0 vulnerabilities. CI runs tests on Node 18/20/22, coverage, audit, CodeQL, Dependabot.

Load test (`npm run loadtest`, server in a separate process, 32 connections, **1-CPU sandbox shared with the load generator**, so a real host will be faster):

| Endpoint | req/s | p50 | p95 |
|---|---|---|---|
| `GET /api/health` | ~1,700 | 16 ms | 38 ms |
| `GET /api/worlds` | ~1,270 | 21 ms | 52 ms |
| `POST /api/labs/chemistry/balance` | ~900 | 32 ms | 65 ms |
| `POST /api/labs/orbit` (RK4 simulation) | ~440 | 70 ms | 107 ms |

## Security and robustness
- **Auth:** hand-rolled HS256 JWT (rejects `alg=none`, constant-time compare), scrypt hashes, revocation on logout, tokens die when an account is deleted, login lockout after 5 failures with constant-time unknown-user handling.
- **Tenancy:** every class route checks teacher ownership or student membership (non-owners get 404); student identity comes from the token, never the body.
- **Validation:** strict schemas (unknown fields rejected, `__proto__` keys blocked, control characters stripped, size/depth caps), `simple` query parser against nested-object bombs.
- **Abuse controls:** token-bucket rate limits with `RateLimit-*`/`Retry-After`, body limits, SSE caps, class capacity, quotas, request timeouts.
- **Correctness:** `Idempotency-Key` replay (422 on body mismatch), 409 on duplicates, cursor pagination, ETag/304, 405 with `Allow`, gzip (never on SSE), request IDs, graceful shutdown with flush.
- **Persistence:** debounced atomic writes, `.bak` rotation, corrupt-file quarantine and recovery, versioned migrations (v1 to v4).
- **Ops:** structured JSON logs, `/api/health`, `/api/ready`, Prometheus `/api/metrics`, non-root Dockerfile with healthcheck, production guard that refuses to start without strong secrets.

## API at a glance
Full reference: `GET /api/docs` and `/api/openapi.json` (56 endpoints).
```
Auth       POST /api/auth/register | login | logout      GET /api/auth/me
Atlas      GET  /api/worlds  /subjects  /graph  /:id
Labs       POST /api/labs/orbit | projectile | pendulum | gravity-drop | binary-search
           POST /api/labs/chemistry/balance | neutralisation | titration
Figures    POST /api/figures/analyze   GET /api/figures[/:id]   POST /:id/approve | override   DELETE /:id
Classes    POST /api/classes  GET /api/classes  DELETE /:id  POST /:id/join-code
Students   POST /api/classes/join   POST /:id/events | predictions | explanations
           GET  /:id/students/me/mastery | me/next | me/review-queue
Teacher    GET  /:id/pulse | pulse/cell | feed | timeline | alerts | groups | report | export.csv
           GET  /:id/misconceptions | predictions/summary | students     POST /:id/assignments
           POST /:id/stream-ticket   GET /:id/stream  (SSE: activity, alert, assignment, roster)
```

## Connecting the frontend
```js
const API = 'https://your-api.example.com';
const json = (body, token) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });

const { token } = await (await fetch(`${API}/api/classes/join`, json({ code: 'KNW6X2P', name: 'Aarav' }))).json();
await fetch(`${API}/api/classes/PHY-11B/events`, json({ type: 'gravity_change', payload: { value: 1.6 } }, token));

// Teacher live dashboard: single-use ticket -> EventSource
const { url } = await (await fetch(`${API}/api/classes/PHY-11B/stream-ticket`, { method: 'POST', headers: { authorization: `Bearer ${teacherToken}` } })).json();
const es = new EventSource(API + url);
es.addEventListener('activity', e => console.log(JSON.parse(e.data)));
es.addEventListener('alert', e => console.log('spike!', JSON.parse(e.data)));
```

## Layout
```
src/  server.js app.js config.js
  lib/         router (declarative), schema, jwt, password, rateLimit, hub (SSE), metrics, imageSniff
  middleware/  auth, errorHandler, requestId, accessLog
  domain/      physics chem graph bkt srs cluster anomaly textmatch vision figureAnalyzer pulse insights
  routes/      auth worlds labs figures classes meta
  store/       db (atomic persistence, migrations), seed
scripts/       demo-bot.js  loadtest.js
tests/         engines vision advanced api persistence properties fuzz
docs/          ARCHITECTURE.md  SECURITY.md      DEPLOY.md  CHANGELOG.md  CONTRIBUTING.md
```

## Limits (by design)
JSON-file storage suits a single instance and demos; SSE hub, limiter and idempotency cache are per-process. For horizontal scale use Postgres plus Redis pub/sub (see `docs/ARCHITECTURE.md`). The simulated cohort in the demo class is flagged `simulated` in API responses.
