'use strict';

/**
 * lib/store.js — تخزين مشترك على Upstash Redis عبر REST.
 * مفيش أي مكتبات: fetch بس. لو المتغيرات مش موجودة، كل الدوال بترجع خطأ no_store
 * والموقع بيكمل شغل عادي من غير المتصدرين والإحصائيات.
 */

const KEY = {
  custom:   'quiz:cq',
  updated:  'quiz:cq:updated',
  seq:      'quiz:cq:seq',
  lecture:  'quiz:cq:lecture',
  batch:    'quiz:cq:batch',
  lb:       'quiz:lb',
  lbData:   'quiz:lb:d',
  qSeen:    'quiz:st:qs',
  qWrong:   'quiz:st:qw',
  lSeen:    'quiz:st:ls',
  lWrong:   'quiz:st:lw',
  meta:     'quiz:meta'
};

class StoreError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function conf() {
  const url = String(
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || ''
  ).trim().replace(/\/+$/, '');
  const token = String(
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || ''
  ).trim();
  return url && token ? { url, token } : null;
}

function configured() {
  return !!conf();
}

/** ينفّذ أمر واحد أو pipe من أوامر. */
async function exec(cmds, timeoutMs) {
  const c = conf();
  if (!c) throw new StoreError('no_store');
  const single = !Array.isArray(cmds[0]);
  let r;
  try {
    r = await fetch(c.url + (single ? '' : '/pipeline'), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
      signal: AbortSignal.timeout(timeoutMs || 5000)
    });
  } catch (e) {
    throw new StoreError('store_unreachable', e && e.message);
  }
  if (!r.ok) throw new StoreError('store_http_' + r.status);
  let j;
  try {
    j = await r.json();
  } catch (e) {
    throw new StoreError('store_bad_json');
  }
  if (single) {
    if (j && j.error) throw new StoreError('store_error', String(j.error));
    return j ? j.result : null;
  }
  if (!Array.isArray(j)) throw new StoreError('store_bad_response');
  const out = [];
  for (const it of j) {
    if (it && it.error) throw new StoreError('store_error', String(it.error));
    out.push(it ? it.result : null);
  }
  return out;
}

async function get(key) {
  return exec(['GET', key]);
}

async function set(key, value, opts) {
  const cmd = ['SET', key, String(value)];
  if (opts && opts.nx) cmd.push('NX');
  if (opts && opts.ex) cmd.push('EX', String(opts.ex));
  return exec(cmd);
}

async function del(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  if (!list.length) return 0;
  return exec(['DEL', ...list]);
}

async function incr(key) {
  return Number(await exec(['INCR', key]));
}

async function expire(key, sec) {
  return exec(['EXPIRE', key, String(sec)]);
}

async function hgetall(key) {
  const r = await exec(['HGETALL', key]);
  if (!r) return {};
  if (!Array.isArray(r)) return r;
  const o = {};
  for (let i = 0; i < r.length; i += 2) o[r[i]] = r[i + 1];
  return o;
}

async function hincrby(key, field, n) {
  return Number(await exec(['HINCRBY', key, field, String(n)]));
}

async function hdel(key, fields) {
  const list = Array.isArray(fields) ? fields : [fields];
  return exec(['HDEL', key, ...list]);
}

async function zadd(key, score, member) {
  return exec(['ZADD', key, String(score), String(member)]);
}

async function zrevrange(key, start, stop, withScores) {
  const cmd = ['ZREVRANGE', key, String(start), String(stop)];
  if (withScores) cmd.push('WITHSCORES');
  return exec(cmd);
}

async function zrevrank(key, member) {
  const r = await exec(['ZREVRANK', key, String(member)]);
  return r == null ? null : Number(r);
}

async function zrem(key, members) {
  const list = Array.isArray(members) ? members : [members];
  return exec(['ZREM', key, ...list]);
}

async function zremrangebyrank(key, start, stop) {
  return exec(['ZREMRANGEBYRANK', key, String(start), String(stop)]);
}

async function zremrangebyscore(key, min, max) {
  return exec(['ZREMRANGEBYSCORE', key, String(min), String(max)]);
}

async function zcard(key) {
  return Number(await exec(['ZCARD', key]));
}

module.exports = {
  KEY, StoreError, configured, exec,
  get, set, del, incr, expire,
  hgetall, hincrby, hdel,
  zadd, zrevrange, zrevrank, zrem, zremrangebyrank, zremrangebyscore, zcard
};
