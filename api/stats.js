'use strict';

/**
 * GET /api/stats?subject=all|s1|s2
 * إحصائيات: كل سؤال اتحل كام مرة واتغلط كام مرة، ونفس الحاجة لكل محاضرة.
 */

const store = require('../lib/store.js');
const subjects = require('../lib/subjects.js');

function pair(seen, wrong) {
  const out = {};
  for (const k of Object.keys(seen || {})) {
    out[k] = { s: Number(seen[k] || 0), w: Number(wrong[k] || 0) };
  }
  for (const k of Object.keys(wrong || {})) {
    if (!out[k]) out[k] = { s: Number(seen[k] || 0), w: Number(wrong[k] || 0) };
  }
  return out;
}

function flat(v) {
  if (!v) return {};
  if (!Array.isArray(v)) return v;
  const o = {};
  for (let i = 0; i < v.length; i += 2) o[v[i]] = v[i + 1];
  return o;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=60');

  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  if (!store.configured()) {
    res.status(200).json({ ok: false, error: 'no_store', questions: {}, lectures: {}, attempts: 0, subjects: subjects.BUILTIN });
    return;
  }

  const q = req.query || {};
  const want = String(q.subject || 'all');
  const kQ = want === 'all' ? store.KEY.qSeen : 'quiz:st:' + want + ':qs';
  const kW = want === 'all' ? store.KEY.qWrong : 'quiz:st:' + want + ':qw';
  const kL = want === 'all' ? store.KEY.lSeen : 'quiz:st:' + want + ':ls';
  const kLW = want === 'all' ? store.KEY.lWrong : 'quiz:st:' + want + ':lw';

  try {
    const r = await store.exec([
      ['HGETALL', kQ],
      ['HGETALL', kW],
      ['HGETALL', kL],
      ['HGETALL', kLW],
      ['HGET', store.KEY.meta, 'attempts']
    ]);
    const list = await subjects.list();
    res.status(200).json({
      ok: true,
      subject: want,
      subjects: list,
      attempts: Number(r[4] || 0),
      questions: pair(flat(r[0]), flat(r[1])),
      lectures: pair(flat(r[2]), flat(r[3]))
    });
  } catch (e) {
    res.status(200).json({ ok: false, error: (e && e.code) || 'store_error', questions: {}, lectures: {}, attempts: 0, subjects: [] });
  }
};
