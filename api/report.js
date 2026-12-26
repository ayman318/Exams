'use strict';

/**
 * POST /api/report
 * يستقبل بداية/نهاية الاختبار من المتصفح، ويبعتها رسالة على تيليجرام،
 * ويسجل النتيجة في المتصدرين والإحصائيات لو التخزين متظبط.
 *
 * متغيرات البيئة:
 *   TELEGRAM_BOT_TOKEN        (مطلوب)  التوكن اللي BotFather بيديه
 *   TELEGRAM_CHAT_ID          (اختياري) لو مش موجود، بنجيبه من getUpdates وبنكاشه
 *   TELEGRAM_TZ               (اختياري) التوقيت في الرسالة، الافتراضي Africa/Cairo
 *   UPSTASH_REDIS_REST_URL    (اختياري) تخزين المتصدرين والإحصائيات
 *   UPSTASH_REDIS_REST_TOKEN  (اختياري)
 */

const crypto = require('crypto');
const store = require('../lib/store.js');
const live = require('../lib/live.js');
const subjects = require('../lib/subjects.js');

const API = 'https://api.telegram.org';
const TZ = process.env.TELEGRAM_TZ || 'Africa/Cairo';

// كاش على مستوى الـ instance: بيفضل موجود طول ما الـ lambda سخنة
let chatCache = { id: null, at: 0 };
const CHAT_TTL = 10 * 60 * 1000;

// منع تكرار نفس الرسالة (retry من المتصفح أو دبل تاب)
const seen = new Map();
const SEEN_TTL = 30 * 60 * 1000;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

function firstTime(key) {
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > SEEN_TTL) seen.delete(k);
  if (seen.has(key)) return false;
  seen.set(key, now);
  return true;
}

function forget(key) {
  seen.delete(key);
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function clip(s, n) {
  const t = String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function num(v, max) {
  const n = Math.round(Number(v));
  if (!isFinite(n) || n < 0) return 0;
  return Math.min(n, max == null ? 100000 : max);
}

function when(iso) {
  const d = iso ? new Date(iso) : new Date();
  const t = isNaN(d.getTime()) ? new Date() : d;
  try {
    return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: TZ
    }).format(t);
  } catch (e) {
    return t.toISOString().replace('T', ' ').slice(0, 16);
  }
}

function duration(sec) {
  const s0 = num(sec);
  if (s0 < 60) return s0 + ' ثانية';
  const m = Math.floor(s0 / 60);
  const s = s0 % 60;
  if (m < 60) return m + ' دقيقة' + (s ? ' و' + s + ' ثانية' : '');
  return Math.floor(m / 60) + ' ساعة و' + (m % 60) + ' دقيقة';
}

// المادة الأصلية ليها «مصدر»، والمواد اللي بيعملها هو ليها «أقسام» بس
function sourceLabel(sub) {
  const id = clip(sub, 12) || 's1';
  return subjects.BUILTIN.some(s => s.id === id) ? 'المصدر' : 'القسم';
}

function modeText(m) {
  if (m === 'exam') return 'امتحان';
  if (m === 'review') return 'مراجعة الغلط';
  return 'تدريب';
}

function startText(b) {
  const lines = [
    '🟡 <b>حد بدأ الاختبار</b>',
    'الاسم: <b>' + esc(clip(b.name, 40) || 'بدون اسم') + '</b>'
  ];
  if (b.subName) lines.push('المادة: ' + esc(clip(b.subName, 60)));
  lines.push(sourceLabel(b.sub) + ': ' + esc(clip(b.source, 60) || 'مش محدد'));
  if (b.lecture) lines.push('المحاضرة: ' + esc(clip(b.lecture, 60)));
  lines.push('النوع: ' + esc(clip(b.types, 40) || 'مش محدد'));
  if (b.mode === 'exam') lines.push('الوضع: امتحان بمؤقت');
  lines.push('عدد الأسئلة: ' + num(b.total, 1000));
  lines.push('الوقت: ' + esc(when(b.startedAt)));
  return lines.join('\n');
}

function finishText(b) {
  const total = num(b.total, 1000);
  const score = Math.min(num(b.score, 1000), total || 1000);
  const pct = total > 0 ? Math.round((score / total) * 100) : num(b.percentage, 100);
  const lines = [
    '🟢 <b>خلص الاختبار</b>',
    'الاسم: <b>' + esc(clip(b.name, 40) || 'بدون اسم') + '</b>'
  ];
  if (b.subName) lines.push('المادة: ' + esc(clip(b.subName, 60)));
  lines.push('النتيجة: <b>' + score + ' من ' + total + '</b> (' + pct + '%)');
  lines.push(sourceLabel(b.sub) + ': ' + esc(clip(b.source, 60) || 'مش محدد'));
  if (b.lecture) lines.push('المحاضرة: ' + esc(clip(b.lecture, 60)));
  lines.push('النوع: ' + esc(clip(b.types, 40) || 'مش محدد'));
  if (b.mode === 'exam') lines.push('الوضع: امتحان بمؤقت');
  if (b.mode === 'review') lines.push('الوضع: مراجعة الغلط');
  lines.push('المدة: ' + esc(duration(b.timeTakenSec)));
  lines.push('الوقت: ' + esc(when(b.finishedAt)));
  return lines.join('\n');
}

async function tg(token, method, payload, query) {
  const url = API + '/bot' + token + '/' + method + (query ? '?' + query : '');
  let r;
  try {
    r = await fetch(url, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(8000)
    });
  } catch (e) {
    throw new HttpError(504, 'telegram_unreachable', 'مش قادر أوصل لتيليجرام: ' + e.message);
  }
  let j = {};
  try {
    j = await r.json();
  } catch (e) {
    /* رد مش JSON */
  }
  if (!r.ok || !j.ok) {
    throw new HttpError(502, method + '_failed', j.description || 'HTTP ' + r.status);
  }
  return j.result;
}

async function resolveChatId(token) {
  const fromEnv = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  if (fromEnv) return { id: fromEnv, source: 'env' };
  if (chatCache.id && Date.now() - chatCache.at < CHAT_TTL) return { id: chatCache.id, source: 'cache' };

  const updates = await tg(
    token,
    'getUpdates',
    null,
    'limit=100&allowed_updates=' + encodeURIComponent('["message"]')
  );
  const list = Array.isArray(updates) ? updates : [];
  let found = null;
  for (const u of list) {
    const m = u.message || u.edited_message;
    if (m && m.chat && m.chat.type === 'private' && m.chat.id) found = m.chat.id;
  }
  if (found == null) {
    throw new HttpError(
      409,
      'no_chat',
      'مفيش محادثة خاصة لقيتها في getUpdates، يعني مفيش حد بعت للبوت /start لسه.'
    );
  }
  chatCache = { id: found, at: Date.now() };
  return { id: found, source: 'getUpdates' };
}

function hintFor(code) {
  switch (code) {
    case 'no_chat':
      return 'افتح البوت في تيليجرام وابعتله /start مرة واحدة، وبعدين جرّب تاني. أو حدّد TELEGRAM_CHAT_ID بنفسك.';
    case 'getUpdates_failed':
      return 'لو البوت عليه webhook شغال، getUpdates مش هتشتغل. اقفل الـ webhook أو حدّد TELEGRAM_CHAT_ID يدويًا.';
    case 'sendMessage_failed':
      return 'اتأكد إن التوكن صح وإن صاحب المحادثة بعت للبوت /start الأول.';
    case 'telegram_unreachable':
      return 'مشكلة شبكة مؤقتة من السيرفر لتيليجرام. جرّب تاني.';
    default:
      return undefined;
  }
}

function mask(id) {
  const s = String(id);
  return s.length <= 4 ? '***' : s.slice(0, 4) + '***';
}

/* ---------- التخزين: المتصدرين + الإحصائيات ---------- */

async function recordFinish(body, runId) {
  if (!store.configured()) return { stored: false, reason: 'no_store' };

  const sub = clip(body.sub, 12) || 's1';
  const subName = clip(body.subName, 60) || sub;
  // مادة اتحذفت من البوت: مش بنسجل لها نتايج جديدة (أسئلتها مش على الموقع أصلاً)
  try {
    const gone = await subjects.deletedIds();
    if (gone.some(x => String(x) === String(sub))) {
      return { stored: false, reason: 'subject_deleted' };
    }
  } catch (e) { /* نكمل */ }
  const kQ = 'quiz:st:' + sub + ':qs';
  const kW = 'quiz:st:' + sub + ':qw';
  const kL = 'quiz:st:' + sub + ':ls';
  const kLW = 'quiz:st:' + sub + ':lw';
  const lbSub = 'quiz:lb:' + sub;

  const name = clip(body.name, 40);
  const total = num(body.total, 1000);
  const score = Math.min(num(body.score, 1000), total || 1000);
  const pct = total > 0 ? Math.round((score / total) * 100) : num(body.percentage, 100);
  const secs = num(body.timeTakenSec, 86400);
  const mode = body.mode === 'exam' ? 'exam' : body.mode === 'review' ? 'review' : 'practice';
  const qs = Array.isArray(body.qs) ? body.qs.slice(0, 200) : [];

  const cmds = [];
  const doneIds = new Set();
  const lecs = new Set();
  for (const it of qs) {
    if (!it || typeof it !== 'object') continue;
    const qid = num(it.i, 999999);
    if (!qid || doneIds.has(qid)) continue;
    doneIds.add(qid);
    const ok = it.ok === true;
    cmds.push(['HINCRBY', store.KEY.qSeen, String(qid), '1']);
    if (!ok) cmds.push(['HINCRBY', store.KEY.qWrong, String(qid), '1']);
    cmds.push(['HINCRBY', kQ, String(qid), '1']);
    if (!ok) cmds.push(['HINCRBY', kW, String(qid), '1']);
    const lec = clip(it.l, 60);
    if (lec && lecs.size < 40) {
      if (!lecs.has(lec)) lecs.add(lec);
      cmds.push(['HINCRBY', kL, lec, '1']);
      if (!ok) cmds.push(['HINCRBY', kLW, lec, '1']);
      const lecGlobal = clip(subName + ' · ' + lec, 90);
      cmds.push(['HINCRBY', store.KEY.lSeen, lecGlobal, '1']);
      if (!ok) cmds.push(['HINCRBY', store.KEY.lWrong, lecGlobal, '1']);
    }
  }

  cmds.push(['HINCRBY', store.KEY.meta, 'attempts', '1']);
  cmds.push(['HSET', store.KEY.meta, 'last', new Date().toISOString()]);

  let entryId = null;
  // محاولة أقل من ٥ أسئلة بتتحسب لو الطالب حل المادة كلها (مادة صغيرة)
  const ranked = mode !== 'review' && (total >= 5 || body.full === true) && !!name;
  if (ranked) {
    entryId = crypto.randomUUID();
    const z = pct * 1000000 + Math.min(total, 999) * 1000 + (999 - Math.min(secs, 998));
    const entry = {
      n: name, s: score, t: total, p: pct, m: mode,
      d: secs, at: new Date().toISOString(), src: clip(body.source, 40),
      sub: sub, sn: subName
    };
    const json = JSON.stringify(entry);
    // لوحة المادة بتقبل أي محاولة كاملة (حتى لو المادة صغيرة).
    // لوحة «كل المواد» بتقبل من ٥ أسئلة وطالع بس، عشان المحاولات تبقى متقاربة.
    if (total >= 5) cmds.push(['ZADD', store.KEY.lb, String(z), entryId]);
    cmds.push(['ZADD', lbSub, String(z), entryId]);
    cmds.push(['HSET', store.KEY.lbData, entryId, json]);
    cmds.push(['ZREMRANGEBYRANK', store.KEY.lb, '0', '-501']);
    cmds.push(['ZREMRANGEBYRANK', lbSub, '0', '-501']);
  }

  try {
    if (cmds.length) await store.exec(cmds, 6000);
  } catch (e) {
    return { stored: false, reason: e && e.code ? e.code : 'store_error' };
  }

  let rank = null, grank = null;
  if (entryId) {
    try {
      const r = await store.zrevrank(lbSub, entryId);
      if (r != null && r < 500) rank = r + 1;
      const g = await store.zrevrank(store.KEY.lb, entryId);
      if (g != null && g < 500) grank = g + 1;
    } catch (e) { /* الرتبة مش أساسية */ }
  }
  return { stored: true, rank, grank, sub };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  // فحص سريع من المتصفح: هل الإعدادات موجودة؟
  if (req.method === 'GET') {
    res.status(200).json({
      ok: true,
      hasToken: !!String(process.env.TELEGRAM_BOT_TOKEN || '').trim(),
      hasChatIdEnv: !!String(process.env.TELEGRAM_CHAT_ID || '').trim(),
      cachedChatId: chatCache.id ? mask(chatCache.id) : null,
      timezone: TZ,
      store: store.configured()
    });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) {
    res.status(500).json({
      ok: false,
      error: 'missing_token',
      message:
        'TELEGRAM_BOT_TOKEN مش متسجل. ضيفه في Vercel: Project → Settings → Environment Variables، وبعدين اعمل Redeploy.'
    });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      body = null;
    }
  }
  if (!body || typeof body !== 'object') {
    res.status(400).json({ ok: false, error: 'bad_body' });
    return;
  }

  const event = body.event === 'start' ? 'start' : body.event === 'finish' ? 'finish' : null;
  if (!event) {
    res.status(400).json({ ok: false, error: 'unknown_event', message: 'event لازم يكون start أو finish' });
    return;
  }

  // الموقع متوقف مؤقتاً: مفيش محاولات جديدة بتتسجل ومفيش إشعارات بتتبعت
  let isPaused = false;
  try { isPaused = await live.paused(); } catch (e) { isPaused = false; }
  if (isPaused) {
    res.status(200).json({ ok: true, paused: true, stored: false, event: event });
    return;
  }

  const runId = clip(body.runId, 60) || 'no-run';
  const key = runId + ':' + event;

  // منع التكرار: في الكاش المحلي، وكمان في التخزين لو موجود (بيشتغل مع أكتر من instance)
  if (!firstTime(key)) {
    res.status(200).json({ ok: true, deduped: true, event });
    return;
  }
  if (store.configured()) {
    try {
      const first = await store.set('quiz:done:' + key, '1', { nx: true, ex: 7200 });
      if (first === null) {
        res.status(200).json({ ok: true, deduped: true, event });
        return;
      }
    } catch (e) { /* لو التخزين واقع، نكمل */ }
  }

  let stored = { stored: false, reason: 'skipped' };
  if (event === 'finish') {
    stored = await recordFinish(body, runId);
  }

  try {
    const chat = await resolveChatId(token);
    const text = event === 'start' ? startText(body) : finishText(body);
    await tg(token, 'sendMessage', {
      chat_id: chat.id,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true }
    });
    res.status(200).json({
      ok: true,
      sent: true,
      event,
      chatIdSource: chat.source,
      stored: stored.stored,
      storeReason: stored.stored ? undefined : stored.reason,
      rank: stored.rank || null,
      grank: stored.grank || null,
      subject: stored.sub || null
    });
  } catch (err) {
    forget(key); // نسمح بمحاولة تانية لو الإرسال فشل
    const status = err instanceof HttpError ? err.status : 500;
    const code = err && err.code ? err.code : 'error';
    res.status(status).json({
      ok: false,
      error: code,
      message: err && err.message ? err.message : 'خطأ غير متوقع',
      hint: hintFor(code),
      stored: stored.stored,
      rank: stored.rank || null,
      grank: stored.grank || null
    });
  }
};
