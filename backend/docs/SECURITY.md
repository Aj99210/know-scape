# Security notes

| Threat | Mitigation |
|---|---|
| Credential stuffing / brute force | scrypt hashes, per-IP+email lockout (5 fails -> 15 min), login rate limit, constant-time unknown-user path |
| JWT forgery | HS256 only, `alg=none` rejected, constant-time signature check, expiry enforced, revocation list, tokens invalid once the account is deleted |
| IDOR / cross-tenant access | class access checks on every route; non-owners get 404; student identity taken from token |
| Injection / pollution | strict schemas, unknown keys rejected, `__proto__`/`constructor` blocked, control chars stripped, names sanitised |
| Upload abuse | raw body size cap (8 MB), magic-byte sniffing, MIME mismatch rejected, SVG/HTML rejected, dimension caps, no file is stored or executed |
| DoS | rate limits, body/JSON depth caps, SSE per-class caps, class and figure quotas, request timeouts, simple query parser |
| Token leakage in URLs | SSE uses 60 s single-use tickets, never the JWT |
| Misconfiguration | production refuses to boot without `JWT_SECRET` (>=32 chars) and a strong `TEACHER_PASSWORD` |
| Spreadsheet formula injection | CSV export prefixes `'` to cells starting with `= + - @` and quotes properly; names are also sanitised on join |
| Supply chain | 0 known vulnerabilities (`npm audit`), Dependabot, CodeQL, lockfile + `npm ci` |
| Unknown unknowns | seeded fuzzer hits every route with hostile input on every CI run; property tests on parsers |
| Info leaks | errors never expose stack traces; prediction answers are not returned by world endpoints |

Known limits: in-memory limiter/idempotency are per-process; set `TRUST_PROXY=1` behind a proxy so client IPs are correct. Report issues privately to the maintainers.
