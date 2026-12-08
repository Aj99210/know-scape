'use strict';
// OpenAPI 3.0 spec generated from the live route registry, so docs can never drift from the implementation.
const registry = require('../lib/registry');

const toTemplate = (p) => p.replace(/:([A-Za-z]+)/g, '{$1}');

function build() {
  const paths = {};
  for (const r of registry.routes) {
    const path = toTemplate(r.path);
    const pathParams = [...r.path.matchAll(/:([A-Za-z]+)/g)].map(m => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const queryParams = r.query ? Object.entries(r.query.json().properties).map(([name, schema]) => ({ name, in: 'query', required: r.query.json().required.includes(name), schema })) : [];
    const secured = r.auth && r.auth !== 'none';
    const op = {
      tags: [r.tag], summary: r.summary, parameters: [...pathParams, ...queryParams],
      'x-auth': r.auth || 'none', 'x-rateLimit': r.rate ? `${r.rate.perMinute}/min${r.rate.perUser ? ' per user' : ' per IP'}` : undefined,
      responses: {
        [r.status || 200]: { description: 'Success' },
        400: { $ref: '#/components/responses/Error' },
        ...(secured ? { 401: { $ref: '#/components/responses/Error' }, 403: { $ref: '#/components/responses/Error' } } : {}),
        ...(r.rate ? { 429: { $ref: '#/components/responses/Error' } } : {}),
      },
    };
    if (secured) op.security = [{ bearer: [] }];
    if (r.body) op.requestBody = { required: true, content: { 'application/json': { schema: r.body.json() } } };
    if (r.raw) op.requestBody = { content: Object.fromEntries(r.raw.types.map(t => [t, { schema: { type: 'string', format: 'binary' } }])) };
    if (r.idempotent) op.parameters.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' } });
    (paths[path] = paths[path] || {})[r.method] = op;
  }
  return {
    openapi: '3.0.3',
    info: { title: 'KNOWSCAPE API', version: require('../../package.json').version, description: 'Offline, dependency-light API for interactive learning labs, adaptive mastery tracking and live class analytics.' },
    servers: [{ url: '/' }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      responses: { Error: { description: 'Error', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } } } } } } },
    },
    paths,
  };
}

const esc = (x) => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function html() {
  const spec = build();
  const groups = {};
  for (const r of registry.routes) (groups[r.tag] = groups[r.tag] || []).push(r);
  const body = Object.entries(groups).map(([tag, rs]) => `<h2>${esc(tag)}</h2>${rs.map(r => `<div class="r"><span class="m ${r.method}">${r.method.toUpperCase()}</span><code>${esc(toTemplate(r.path))}</code><span class="a">${esc(r.auth || 'none')}</span><p>${esc(r.summary)}</p></div>`).join('')}`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KNOWSCAPE API</title><style>
:root{--bg:#fff;--fg:#1a1410;--mut:#6b5b4b;--card:#faf5ee;--em:#d62d12}@media(prefers-color-scheme:dark){:root{--bg:#0a0605;--fg:#f0e0c4;--mut:#a8957c;--card:#150d09}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif;padding:32px max(16px,6vw);max-width:980px}h1{margin:0}h2{margin-top:32px;color:var(--em)}
.r{background:var(--card);border-radius:10px;padding:10px 14px;margin:8px 0}.r p{margin:4px 0 0;color:var(--mut);font-size:14px}code{font-weight:600}
.m{display:inline-block;min-width:56px;font:700 12px monospace;margin-right:8px}.a{float:right;font-size:12px;color:var(--mut)}.get{color:#2a8a3a}.post{color:#2060c0}.delete{color:#c02020}</style></head>
<body><h1>KNOWSCAPE API</h1><p>v${esc(spec.info.version)} &middot; <a href="/api/openapi.json">openapi.json</a> &middot; ${registry.routes.length} endpoints &middot; auth: <code>Authorization: Bearer &lt;token&gt;</code></p>${body}</body></html>`;
}

module.exports = { build, html };
