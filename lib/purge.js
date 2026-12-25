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

module.exports = { purgeSubject };
