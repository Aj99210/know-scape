'use strict';
const db = require('../store/db');
const config = require('../config');
const { createRouter, created } = require('../lib/router');
const { s } = require('../lib/schema');
const { sniffImage } = require('../lib/imageSniff');
const { analyse, retype, learn, TYPES: FIGURE_TYPES } = require('../domain/figureAnalyzer');
const vision = require('../domain/vision');
const { unsupported, unprocessable, notFound, conflict, badRequest } = require('../lib/errors');

const api = createRouter('/api/figures', 'Figure Forge');
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const own = (req, id) => {
  const f = db.get().figures.find(x => x.id === id && x.ownerId === req.user.id);
  if (!f) throw notFound('Figure not found');
  return f;
};
const view = ({ ownerId, ...f }) => f;

api.post('/analyze', {
  summary: 'Analyse a textbook figure. Send the raw image bytes as the body (Content-Type image/png|jpeg|webp|gif) and ?caption=. Image or caption (or both) required. Identical uploads are de-duplicated.',
  auth: 'teacher', raw: { types: TYPES, limit: config.limits.imageBytes }, rate: { capacity: 20, perMinute: 20, perUser: true }, status: 201,
  query: s.object({ caption: s.string({ max: 300 }).opt() }),
}, (req) => {
  const hasBytes = Buffer.isBuffer(req.body) && req.body.length > 0;
  const declaredBody = Number(req.get('content-length') || 0) > 0;
  if (declaredBody && !hasBytes) throw unsupported(`Send the image as the raw request body with Content-Type one of: ${TYPES.join(', ')}`);
  const caption = req.valid.query.caption || '';
  if (!hasBytes && !caption) throw badRequest('Provide an image (raw body) and/or a ?caption=');

  let image = null;
  if (hasBytes) {
    image = sniffImage(req.body);
    if (!image) throw unsupported('File content is not a valid PNG, JPEG, WebP or GIF image');
    if (image.mime !== req.get('content-type').split(';')[0].trim().toLowerCase()) throw unsupported(`Content-Type says ${req.get('content-type')} but the file is actually ${image.mime}`);
    if (!image.width || !image.height || image.width < 16 || image.height < 16) throw unprocessable('Image is too small (min 16x16 px)');
    if (image.width > 12000 || image.height > 12000 || image.width * image.height > 80e6) throw unprocessable('Image dimensions are too large (max 12000px side / 80 megapixels)');
  }
  const state = db.get();
  const spec = analyse({ buffer: hasBytes ? req.body : null, image, caption, vision: image ? vision.analyse(req.body, image) : null, learned: state.learned || {} });

  if (spec.image) {
    const dup = state.figures.find(f => f.ownerId === req.user.id && f.spec.image && f.spec.image.sha256 === spec.image.sha256 && f.spec.figure === spec.figure);
    if (dup) return { __status: 200, body: { ...view(dup), deduplicated: true } };
  }
  const mine = state.figures.filter(f => f.ownerId === req.user.id);
  if (mine.length >= 200) throw conflict('Figure limit reached (200). Delete some figures first.');
  const record = { id: db.id('fig'), ownerId: req.user.id, createdAt: new Date().toISOString(), spec };
  state.figures.push(record); db.save();
  return created(view(record));
});

api.get('/', { summary: 'List my analysed figures (newest first)', auth: 'teacher',
  query: s.object({ limit: s.number({ int: true, min: 1, max: 100 }).def(20), offset: s.number({ int: true, min: 0, max: 1000 }).def(0) }) }, (req) => {
  const { limit, offset } = req.valid.query;
  const mine = db.get().figures.filter(f => f.ownerId === req.user.id).reverse();
  return { total: mine.length, figures: mine.slice(offset, offset + limit).map(view) };
});

api.get('/:id', { summary: 'Get one figure', auth: 'teacher' }, (req) => view(own(req, req.params.id)));

api.post('/:id/approve', { summary: 'Approve a figure so it can become a lab (409 if already approved)', auth: 'teacher' }, (req) => {
  const f = own(req, req.params.id);
  if (f.spec.approved_by) throw conflict('Figure is already approved');
  const t = db.get().teachers.find(x => x.id === req.user.id);
  f.spec.approved_by = t.name; f.spec.needs_review = []; f.approvedAt = new Date().toISOString(); db.save();
  return view(f);
});

api.post('/:id/override', {
  summary: 'Human-in-the-loop for unknown diagrams: set the correct type. The caption vocabulary is learned so similar figures are recognised next time.',
  auth: 'teacher', body: s.object({ type: s.enumOf(FIGURE_TYPES) }),
}, (req) => {
  const state = db.get(); const f = own(req, req.params.id);
  const before = f.spec.type;
  retype(f.spec, req.valid.body.type);
  state.learned = state.learned || {};
  const learnedTokens = learn(state.learned, f.spec.figure === 'Untitled figure' ? '' : f.spec.figure, req.valid.body.type);
  f.spec.corrected = { from: before, to: req.valid.body.type, at: new Date().toISOString() };
  db.save();
  return { ...view(f), learnedTokens };
});

api.delete('/:id', { summary: 'Delete a figure', auth: 'teacher' }, (req) => {
  const state = db.get(); const f = own(req, req.params.id);
  state.figures = state.figures.filter(x => x !== f); db.save();
  return { deleted: true };
});

module.exports = api.router;
