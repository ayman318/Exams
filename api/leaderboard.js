'use strict';

/**
 * GET /api/leaderboard?limit=50&subject=all|s1|s2
 * أعلى النتائج، لكل المواد أو لمادة واحدة.
 */

const store = require('../lib/store.js');
const subjects = require('../lib/subjects.js');

function num(v, d) {
  const n = Math.round(Number(v));
  return isFinite(n) && n > 0 ? n : d;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=60');

  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  if (!store.configured()) {
    res.status(200).json({ ok: false, error: 'no_store', entries: [], subjects: subjects.BUILTIN });
    return;
  }

  const q = req.query || {};
  const want = String(q.subject || 'all');
  const limit = Math.min(num(q.limit, 50), 200);

  try {
    const list = await subjects.list();
    // اسم المادة من القايمة الحالية، مش النسخة القديمة اللي اتخزنت مع المحاولة،
    // عشان تغيير اسم المادة يبان على المتصدرين على طول
    const names = {};
    list.forEach(s => { names[s.id] = s.name; });
    const key = want === 'all' ? store.KEY.lb : 'quiz:lb:' + want;

    const flat = await store.zrevrange(key, 0, limit - 1, true);
    const pairs = [];
    for (let i = 0; i < (flat || []).length; i += 2) pairs.push({ id: flat[i] });

    const out = { ok: true, count: 0, entries: [], subjects: list, subject: want };
    if (!pairs.length) {
      res.status(200).json(out);
      return;
    }
    const [values] = await store.exec([['HMGET', store.KEY.lbData, ...pairs.map(p => p.id)]]);
    out.entries = pairs.map((p, k) => {
      let e = {};
      try { e = JSON.parse((values && values[k]) || '{}'); } catch (err) { e = {}; }
      const sid = e.sub || 's1';
      return {
        rank: k + 1,
        name: String(e.n || 'بدون اسم'),
        score: Number(e.s || 0),
        total: Number(e.t || 0),
        pct: Number(e.p || 0),
        mode: e.m === 'exam' ? 'exam' : 'practice',
        secs: Number(e.d || 0),
        at: e.at || null,
        source: e.src || '',
        sub: sid,
        subName: names[sid] || String(e.sn || '')
      };
    });
    out.count = out.entries.length;
    res.status(200).json(out);
  } catch (e) {
    res.status(200).json({ ok: false, error: (e && e.code) || 'store_error', entries: [], subjects: [] });
  }
};
