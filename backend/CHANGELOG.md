# Changelog

## 3.0.0
- Knowledge graph with cycle validation and prerequisite root-cause recommendations
- SM-2 spaced-repetition review queue per student
- Student grouping via k-means + silhouette (deterministic) with suggested fix lab per group
- Streaming spike detector (EWMA z-score) with live `alert` SSE events and `/alerts` history
- Timeline, plain-language teaching report, formula-injection-safe CSV export
- gzip compression (never on SSE), demo bot (`npm run demo`), load-test script (`npm run loadtest`)
- Seeded fuzz test across every route, property-based tests for parser/balancer/validators, 99% line coverage
- Deployment configs: Render, Railway, Fly.io, Docker, Procfile

## 2.1.0
- Classical computer-vision figure analysis (colour regions, Sobel edges, orientation, symmetry)
- Ranked candidates, evidence tracking, teacher override with persisted vocabulary learning

## 2.0.0
- Full rewrite: offline engines (physics, chemistry), BKT mastery, TF-IDF misconception matcher, SSE live pulse, JWT auth, OpenAPI generated from routes
