'use strict';

/**
 * lib/live.js: حالة الموقع: مفتوح ولا متوقف، وكام واحد فاتح دلوقتي.
 *
 * «متوقف» مجرد مفتاح في التخزين (quiz:paused)، مش مسح لأي بيانات.
 * «فاتح دلوقتي» مجموعة مرتبة (sorted set) بوقت آخر نبضة لكل زائر؛
 * اللي عدّى عليه أكتر من دقيقة بيتشال، فالرقم مبيزيدش لوحده.
 */

const store = require('./store.js');

const PAUSED_KEY = 'quiz:paused';
const LIVE_KEY = 'quiz:live';
const WINDOW_MS = 60000;      // الزائر بيتحسب موجود لو نبض خلال آخر دقيقة

function configured() {
  return store.configured();
}

async function paused() {
  if (!store.configured()) return false;         // من غير تخزين: الموقع بيفضل شغال
  try {
    return (await store.get(PAUSED_KEY)) === '1';
  } catch (e) {
    return false;                                // لو التخزين وقع، منقفلش الموقع بالغلط
  }
}

async function setPaused(on) {
  if (on) return store.set(PAUSED_KEY, '1');
  return store.del(PAUSED_KEY);
}

function cleanId(v) {
  const s = String(v == null ? '' : v).trim();
  return /^[A-Za-z0-9_-]{4,40}$/.test(s) ? s : '';
}

/** نبضة زائر: بيسجّل وقته ويشيل اللي عدّت دقيقته، وبيرجّع العدد الحالي. */
async function ping(id) {
  const who = cleanId(id);
  if (!who) return null;
  const now = Date.now();
  await store.exec([
    ['ZADD', LIVE_KEY, String(now), who],
    ['ZREMRANGEBYSCORE', LIVE_KEY, '-inf', String(now - WINDOW_MS)]
  ]);
  return store.zcard(LIVE_KEY);
}

/** العدد الحالي من غير نبضة (مع تنضيف اللي خلص وقته). */
async function online() {
  if (!store.configured()) return 0;
  try {
    const now = Date.now();
    await store.exec([['ZREMRANGEBYSCORE', LIVE_KEY, '-inf', String(now - WINDOW_MS)]]);
    return await store.zcard(LIVE_KEY);
  } catch (e) {
    return 0;
  }
}

module.exports = { PAUSED_KEY, LIVE_KEY, WINDOW_MS, configured, paused, setPaused, ping, online, cleanId };
