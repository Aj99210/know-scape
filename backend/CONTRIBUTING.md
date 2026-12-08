# Contributing

```bash
npm install
npm test                 # 69 tests (unit, property-based, fuzz, integration)
npm run test:coverage    # coverage report
npm run dev              # watch mode
npm run demo             # simulated classroom against a running API
```

Guidelines
- Domain logic (`src/domain`) stays pure: no HTTP, no storage. Add a unit test with a known analytic value or a property.
- New routes go through `createRouter` so they get auth, validation, rate limits and OpenAPI docs automatically. A test fails if a route is undocumented.
- Never trust client input: add the field to the route's schema (unknown fields are rejected on purpose).
- Anything that mutates analytics must go through `pulse.applyProgress` so mastery and heatmap stay consistent.
- The fuzz test (`tests/fuzz.test.js`) must stay green: no input may ever cause a 5xx.
