'use strict';

/**
 * POST /api/report
 * يستقبل نتيجة الاختبار من المتصفح ويبعتها رسالة على تيليجرام من البوت بتاع صاحب الموقع.
 *
 * متغيرات البيئة:
 *   TELEGRAM_BOT_TOKEN  (مطلوب)  التوكن اللي BotFather بيديه
 *   TELEGRAM_CHAT_ID    (اختياري) لو مش موجود، بنجيبه من getUpdates وبنكاشه
 *   TELEGRAM_TZ         (اختياري) التوقيت في الرسالة، الافتراضي Africa/Cairo
 */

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
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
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

function startText(b) {
  const lines = [
    '🟡 <b>حد بدأ الاختبار</b>',
    'الاسم: <b>' + esc(clip(b.name, 40) || 'بدون اسم') + '</b>',
    'المصدر: ' + esc(clip(b.source, 60) || 'مش محدد'),
    'النوع: ' + esc(clip(b.types, 40) || 'مش محدد'),
    'عدد الأسئلة: ' + num(b.total, 1000),
    'الوقت: ' + esc(when(b.startedAt))
  ];
  if (b.lecture) lines.splice(3, 0, 'المحاضرة: ' + esc(clip(b.lecture, 60)));
  return lines.join('\n');
}

function finishText(b) {
  const total = num(b.total, 1000);
  const score = Math.min(num(b.score, 1000), total || 1000);
  const pct = total > 0 ? Math.round((score / total) * 100) : num(b.percentage, 100);
  const lines = [
    '🟢 <b>خلص الاختبار</b>',
    'الاسم: <b>' + esc(clip(b.name, 40) || 'بدون اسم') + '</b>',
    'النتيجة: <b>' + score + ' من ' + total + '</b> (' + pct + '%)',
    'المصدر: ' + esc(clip(b.source, 60) || 'مش محدد'),
    'النوع: ' + esc(clip(b.types, 40) || 'مش محدد'),
    'المدة: ' + esc(duration(b.timeTakenSec)),
    'الوقت: ' + esc(when(b.finishedAt))
  ];
  if (b.lecture) lines.splice(4, 0, 'المحاضرة: ' + esc(clip(b.lecture, 60)));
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
      timezone: TZ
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

  const runId = clip(body.runId, 60) || 'no-run';
  const key = runId + ':' + event;
  if (!firstTime(key)) {
    res.status(200).json({ ok: true, deduped: true, event });
    return;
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
    res.status(200).json({ ok: true, sent: true, event, chatIdSource: chat.source });
  } catch (err) {
    forget(key); // نسمح بمحاولة تانية لو الإرسال فشل
    const status = err instanceof HttpError ? err.status : 500;
    const code = err && err.code ? err.code : 'error';
    res.status(status).json({
      ok: false,
      error: code,
      message: err && err.message ? err.message : 'خطأ غير متوقع',
      hint: hintFor(code)
    });
  }
};
