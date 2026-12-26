'use strict';

/**
 * GET /api/questions
 * بيرجع المواد والأسئلة اللي اتضافت من تيليجرام. الواجهة بتدمجها مع البنك الأصلي.
 */

const store = require('../lib/store.js');
const custom = require('../lib/custom.js');
const subjects = require('../lib/subjects.js');
const builtin = require('../lib/builtin.js');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=60');

  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  if (!store.configured()) {
    res.status(200).json({
      ok: false, error: 'no_store', count: 0, questions: [], overrides: {}, subjects: subjects.BUILTIN
    });
    return;
  }

  try {
    const [list, subs, updated, over] = await Promise.all([
      custom.list(),
      subjects.list(),
      store.get(store.KEY.updated),
      builtin.payload().catch(() => ({}))
    ]);
    res.status(200).json({
      ok: true,
      count: list.length,
      updated: updated ? Number(updated) : null,
      subjects: subs,
      // تعديلات وإخفاءات أسئلة البنك الأصلي: { "12": { hidden:true }, "34": { q:"..." } }
      overrides: over || {},
      questions: list.filter(q => !q.hid).map(q => ({
        i: q.i, s: q.s, l: q.l, q: q.q,
        o: q.o, a: q.a, m: q.m, r: q.r, e: q.e,
        src: 'tg', sub: q.sub || 's1'
      }))
    });
  } catch (e) {
    res.status(200).json({
      ok: false,
      error: (e && e.code) || 'store_error',
      count: 0,
      questions: [],
      overrides: {},
      subjects: subjects.BUILTIN
    });
  }
};
