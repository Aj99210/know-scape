# Deploying

The API is a single Node process. Set these environment variables everywhere:

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV=production` | yes | enables the safety guard |
| `JWT_SECRET` | yes | at least 32 random characters (`openssl rand -hex 32`) |
| `TEACHER_PASSWORD` | yes | at least 10 characters; seeds the demo teacher `teacher@knowscape.dev` |
| `CORS_ORIGINS` | yes | your frontend origin(s), comma separated |
| `TRUST_PROXY=1` | behind a proxy | correct client IPs for rate limiting (Render, Railway, Fly all need this) |
| `DB_FILE` | recommended | path on a **persistent disk/volume** |

The server refuses to start in production without `JWT_SECRET` and `TEACHER_PASSWORD`.

## Render (blueprint)
`render.yaml` at the repo root is ready: New > Blueprint > pick the repo, fill in `TEACHER_PASSWORD` and `CORS_ORIGINS`. Free instances have no persistent disk and sleep when idle, so data resets on restart. That is fine for a demo (the demo class is re-seeded); attach a disk and set `DB_FILE=/var/data/db.json` to keep data.

## Railway
New project > Deploy from repo > set Root Directory to `backend` > add the variables above. `railway.json` configures the start command and the `/api/ready` health check. Add a volume and set `DB_FILE` to keep data.

## Fly.io
```bash
cd backend && fly launch --no-deploy
fly volumes create knowscape_data --size 1
fly secrets set JWT_SECRET=$(openssl rand -hex 32) TEACHER_PASSWORD='choose-a-strong-one' CORS_ORIGINS=https://your-frontend
fly deploy
```

## Docker
```bash
docker build -t knowscape-api backend
docker run -p 4000:4000 -v knowscape:/app/data -e JWT_SECRET=$(openssl rand -hex 32) -e TEACHER_PASSWORD='choose-a-strong-one' -e NODE_ENV=production knowscape-api
```
or `docker compose up` (reads `JWT_SECRET`/`TEACHER_PASSWORD` from your shell).

## After deploying
1. `GET /api/ready` returns `ready`.
2. `GET /api/docs` shows the API reference.
3. Point the frontend at the deployed URL, then run the live demo: `BASE=https://your-api npm run demo`.

Single instance only: state is a JSON file and the SSE hub, rate limiter and idempotency cache are in-process. To scale horizontally, swap `src/store/db.js` for Postgres and the hub for Redis pub/sub (see `docs/ARCHITECTURE.md`).
