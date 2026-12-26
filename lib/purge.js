'use strict';

/**
 * lib/purge.js — تنضيف بيانات مادة اتحذفت من المتصدرين والإحصائيات،
 * عشان الصفحات تفضل متسقة وميظهرش فيها صفوف لمادة مش موجودة.
 */

const store = require('./store.js');

function fields(v) {
  if (!v) return [];
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < v.length; i += 2) out.push(v[i]);
    return out;
  }
  return Object.keys(v);
}

async function purgeSubject(subId, subName, questionIds) {
  const stats = { boardRows: 0, lectureRows: 0, questionRows: 0 };

  // 1) صفوف المادة في لوحة «كل المواد»
  const kill = [];
  try {
    const flat = await store.zrevrange(store.KEY.lb, 0, 499, true);
    const ids = [];
    for (let i = 0; i < (flat || []).length; i += 2) ids.push(flat[i]);
    if (ids.length) {
      const [vals] = await store.exec([['HMGET', store.KEY.lbData, ...ids]]);
      ids.forEach((id, k) => {
        let e = {};
        try { e = JSON.parse((vals && vals[k]) || '{}'); } catch (err) { e = {}; }
        if ((e.sub || 's1') === subId) kill.push(id);
      });
    }
  } catch (e) { /* اللوحة ممكن تكون فاضية */ }

  const cmds = [];
  if (kill.length) {
    cmds.push(['ZREM', store.KEY.lb, ...kill]);
    cmds.push(['HDEL', store.KEY.lbData, ...kill]);
    stats.boardRows = kill.length;
  }
  cmds.push(['DEL', 'quiz:lb:' + subId]);
  cmds.push(['DEL',
    'quiz:st:' + subId + ':qs', 'quiz:st:' + subId + ':qw',
    'quiz:st:' + subId + ':ls', 'quiz:st:' + subId + ':lw']);

  // 2) عدادات الأسئلة في الإحصائيات العامة
  if (questionIds && questionIds.length) {
    const ids = questionIds.map(String);
    cmds.push(['HDEL', store.KEY.qSeen, ...ids]);
    cmds.push(['HDEL', store.KEY.qWrong, ...ids]);
    stats.questionRows = ids.length;
  }

  // 3) عدادات المحاضرات العامة مكتوبة بالشكل "اسم المادة · المحاضرة"
  try {
    const [ls, lw] = await store.exec([
      ['HGETALL', store.KEY.lSeen],
      ['HGETALL', store.KEY.lWrong]
    ]);
    const pref = (subName || '') + ' · ';
    const a = fields(ls).filter(f => f.indexOf(pref) === 0);
    const b = fields(lw).filter(f => f.indexOf(pref) === 0);
    if (a.length) cmds.push(['HDEL', store.KEY.lSeen, ...a]);
    if (b.length) cmds.push(['HDEL', store.KEY.lWrong, ...b]);
    stats.lectureRows = a.length;
  } catch (e) { /* مش مشكلة */ }

  await store.exec(cmds);
  return stats;
}

/* ------------------------------------------------------------------ */
/*  مادة بتتحذف: بناخد صورة من نتايجها وبعدين نشيلها                    */
/* ------------------------------------------------------------------ */

const SUB_KEYS = sub => [
  'quiz:lb:' + sub,
  'quiz:st:' + sub + ':qs',
  'quiz:st:' + sub + ':qw',
  'quiz:st:' + sub + ':ls',
  'quiz:st:' + sub + ':lw'
];

function pairsOf(flat) {
  const out = [];
  if (!Array.isArray(flat)) return out;
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/**
 * بتاخد صورة كاملة من نتايج المادة (لوحة المتصدرين + الإحصائيات) وبعدين
 * بتشيلها من المتصدرين والإحصائيات. الصورة بترجع مع الاسترجاع زي ما هي.
 */
async function takeSubjectStats(subId, subName, questionIds) {
  const snap = { board: [], sub: {}, qSeen: [], qWrong: [], lSeen: [], lWrong: [] };
  const cmds = [];

  // 1) صفوف المادة في لوحة «كل المواد»
  try {
    const flat = await store.zrevrange(store.KEY.lb, 0, 499, true);
    const ids = [];
    const scores = [];
    for (let i = 0; i < (flat || []).length; i += 2) { ids.push(flat[i]); scores.push(flat[i + 1]); }
    if (ids.length) {
      const [vals] = await store.exec([['HMGET', store.KEY.lbData, ...ids]]);
      ids.forEach((id, k) => {
        let e = {};
        try { e = JSON.parse((vals && vals[k]) || '{}'); } catch (err) { e = {}; }
        if ((e.sub || 's1') === subId) snap.board.push([id, scores[k], vals[k] || '{}']);
      });
    }
  } catch (e) { /* اللوحة ممكن تكون فاضية */ }

  if (snap.board.length) {
    cmds.push(['ZREM', store.KEY.lb, ...snap.board.map(x => x[0])]);
    cmds.push(['HDEL', store.KEY.lbData, ...snap.board.map(x => x[0])]);
  }

  // 2) هاشات المادة نفسها
  for (const key of SUB_KEYS(subId)) {
    try {
      const [flat] = await store.exec([['HGETALL', key]]);
      const pr = pairsOf(flat);
      if (pr.length) { snap.sub[key] = pr; cmds.push(['DEL', key]); }
    } catch (e) { /* مش مشكلة */ }
  }

  // 3) عدّادات الأسئلة في الإحصائيات العامة
  const ids = (questionIds || []).map(String);
  if (ids.length) {
    try {
      const [seen, wrong] = await store.exec([
        ['HMGET', store.KEY.qSeen, ...ids],
        ['HMGET', store.KEY.qWrong, ...ids]
      ]);
      ids.forEach((id, k) => {
        if (seen && seen[k] != null) snap.qSeen.push([id, seen[k]]);
        if (wrong && wrong[k] != null) snap.qWrong.push([id, wrong[k]]);
      });
      if (snap.qSeen.length) cmds.push(['HDEL', store.KEY.qSeen, ...snap.qSeen.map(x => x[0])]);
      if (snap.qWrong.length) cmds.push(['HDEL', store.KEY.qWrong, ...snap.qWrong.map(x => x[0])]);
    } catch (e) { /* مش مشكلة */ }
  }

  // 4) عدّادات المحاضرات العامة مكتوبة بالشكل "اسم المادة · المحاضرة"
  try {
    const [ls, lw] = await store.exec([
      ['HGETALL', store.KEY.lSeen],
      ['HGETALL', store.KEY.lWrong]
    ]);
    const pref = (subName || '') + ' · ';
    const a = pairsOf(ls).filter(p => p[0].indexOf(pref) === 0);
    const b = pairsOf(lw).filter(p => p[0].indexOf(pref) === 0);
    if (a.length) { snap.lSeen = a; cmds.push(['HDEL', store.KEY.lSeen, ...a.map(x => x[0])]); }
    if (b.length) { snap.lWrong = b; cmds.push(['HDEL', store.KEY.lWrong, ...b.map(x => x[0])]); }
  } catch (e) { /* مش مشكلة */ }

  if (cmds.length) {
    try { await store.exec(cmds); } catch (e) { /* نكمل: الحذف أهم */ }
  }
  return snap;
}

/** بترجّع نتايج مادة اتاخدت في takeSubjectStats زي ما كانت. */
async function putSubjectStats(snap) {
  if (!snap || typeof snap !== 'object') return 0;
  const cmds = [];
  let n = 0;
  (snap.board || []).forEach(row => {
    if (!Array.isArray(row) || row.length < 3) return;
    cmds.push(['ZADD', store.KEY.lb, String(row[1]), String(row[0])]);
    cmds.push(['HSET', store.KEY.lbData, String(row[0]), String(row[2])]);
    n++;
  });
  Object.keys(snap.sub || {}).forEach(key => {
    const pr = snap.sub[key] || [];
    if (pr.length) cmds.push(['HSET', key, ...pr.reduce((acc, p) => acc.concat([p[0], p[1]]), [])]);
  });
  [['qSeen', store.KEY.qSeen], ['qWrong', store.KEY.qWrong], ['lSeen', store.KEY.lSeen], ['lWrong', store.KEY.lWrong]]
    .forEach(([field, key]) => {
      const pr = snap[field] || [];
      if (pr.length) cmds.push(['HSET', key, ...pr.reduce((acc, p) => acc.concat([p[0], p[1]]), [])]);
    });
  if (cmds.length) {
    try { await store.exec(cmds); } catch (e) { return 0; }
  }
  return n;
}

/** بيغيّر أسماء الحقول في هاش إحصائي (مجاميع آمنة: بيجمع على الاسم الجديد ويشيل القديم). */
async function remapHash(key, mapFn) {
  let flat = [];
  try {
    const [v] = await store.exec([['HGETALL', key]]);
    flat = Array.isArray(v) ? v : [];
  } catch (e) {
    return 0;
  }
  const cmds = [];
  let n = 0;
  for (let i = 0; i < flat.length; i += 2) {
    const from = flat[i];
    const to = mapFn(from);
    if (!to || to === from) continue;
    cmds.push(['HINCRBY', key, to, String(Number(flat[i + 1] || 0))]);
    cmds.push(['HDEL', key, from]);
    n++;
  }
  if (cmds.length) {
    try { await store.exec(cmds); } catch (e) { /* الإحصائيات مش حاجز */ }
  }
  return n;
}

/** لمّا مجموعة (محاضرة) يتغير اسمها: ننقل عدّاداتها للاسم الجديد. */
async function renameLectureStats(subId, subName, from, to) {
  const pref = (subName || '') + ' · ';
  const a = await remapHash('quiz:st:' + subId + ':ls', f => (f === from ? to : null));
  const b = await remapHash('quiz:st:' + subId + ':lw', f => (f === from ? to : null));
  const c = await remapHash(store.KEY.lSeen, f => (f === pref + from ? pref + to : null));
  const d = await remapHash(store.KEY.lWrong, f => (f === pref + from ? pref + to : null));
  return a + b + c + d;
}

/** لمّا اسم مادة يتغير: ننقل عدّادات محاضراتها (مكتوبة «اسم المادة · المحاضرة»). */
async function renameSubjectStats(oldName, newName) {
  if (!oldName || !newName || oldName === newName) return 0;
  const a = oldName + ' · ';
  const b = newName + ' · ';
  const map = f => (f.indexOf(a) === 0 ? b + f.slice(a.length) : null);
  const x = await remapHash(store.KEY.lSeen, map);
  const y = await remapHash(store.KEY.lWrong, map);
  return x + y;
}

module.exports = { purgeSubject, takeSubjectStats, putSubjectStats, renameLectureStats, renameSubjectStats };
