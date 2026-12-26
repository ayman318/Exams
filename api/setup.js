'use strict';

/**
 * GET /api/setup?key=ADMIN_KEY          → يظبط webhook البوت على الموقع ده
 * GET /api/setup?key=ADMIN_KEY&check=1  → يعرض حالة الـ webhook
 * GET /api/setup?key=ADMIN_KEY&delete=1 → يشيل الـ webhook
 *
 * الصفحة دي بتفتح مرة واحدة من المتصفح، مفيش أي curl.
 */

const crypto = require('crypto');
const store = require('../lib/store.js');
const { webhookSecret } = require('../lib/secret.js');

const API = 'https://api.telegram.org';

// أوامر البوت اللي بتظهر في قايمة تيليجرام (الزرار اللي جنب خانة الكتابة).
// أسماء الأوامر لازم تكون حروف إنجليزي صغيرة؛ العربي بيتكتب بالإيد وبيشتغل برضه.
const COMMANDS = [
  { command: 'menu', description: 'لوحة التحكم بالأزرار' },
  { command: 'help', description: 'صيغة الأسئلة والمساعدة' },
  { command: 'subjects', description: 'كل المواد بأرقامها' },
  { command: 'subject', description: 'مادة جديدة أو اختيارها بالاسم' },
  { command: 'use', description: 'تغيير المادة الحالية' },
  { command: 'list', description: 'آخر الأسئلة في المادة الحالية' },
  { command: 'del', description: 'حذف سؤال برقمه' },
  { command: 'undo', description: 'إلغاء آخر دفعة' },
  { command: 'lecture', description: 'تحديد المحاضرة الحالية' },
  { command: 'subjectdel', description: 'حذف مادة (بتأكيد)' },
  { command: 'confirm', description: 'تأكيد الحذف' },
  { command: 'cancel', description: 'إلغاء' },
  { command: 'restore', description: 'استرجاع مادة اتحذفت' },
  { command: 'start', description: 'البداية ولوحة التحكم' }
];

// ضغطات الأزرار بتيجي في allowed_updates؛ من غيرها تيليجرام مش بيبعتها أصلاً.
const ALLOWED = ['message', 'callback_query'];

function allowedHasButtons(info) {
  const a = info && Array.isArray(info.allowed_updates) ? info.allowed_updates : null;
  if (!a || !a.length) return true;   // فاضية = كل التحديثات مسموحة
  return a.indexOf('callback_query') !== -1;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

async function tg(token, method, payload) {
  const r = await fetch(API + '/bot' + token + '/' + method, {
    method: payload ? 'POST' : 'GET',
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(9000)
  });
  let j = {};
  try { j = await r.json(); } catch (e) { /* ignore */ }
  return { ok: r.ok && j.ok, result: j.result, error: j.description || ('HTTP ' + r.status) };
}

function page(title, bodyHtml, code) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#f3f5f6;--card:#fff;--ink:#11181d;--muted:#5f6b76;--line:#e3e8eb;--accent:#0f766e;--good:#15803d;--bad:#b91c1c}
@media (prefers-color-scheme:dark){:root{--bg:#0e1317;--card:#161d23;--ink:#e9eef2;--muted:#9aa7b2;--line:#27323b;--accent:#2dd4bf;--good:#4ade80;--bad:#f87171}}
*{box-sizing:border-box}
body{margin:0;padding:22px 14px 40px;background:var(--bg);color:var(--ink);
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,"Noto Sans Arabic",system-ui,sans-serif;line-height:1.6}
.wrap{max-width:660px;margin:0 auto}
h1{font-size:22px;margin:0 0 14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px}
.row{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid var(--line);font-size:14.5px}
.row:last-child{border:0}
.row b{font-weight:700}
.ok{color:var(--good);font-weight:700}
.no{color:var(--bad);font-weight:700}
code{background:rgba(127,127,127,.14);padding:2px 6px;border-radius:6px;font-size:13px;word-break:break-all;
direction:ltr;unicode-bidi:isolate;display:inline-block}
.row.col{flex-direction:column;align-items:flex-start;gap:5px}
a{color:var(--accent)}
ul{margin:8px 0;padding-inline-start:20px}
li{margin:6px 0}
.muted{color:var(--muted);font-size:13.5px}
</style></head><body><div class="wrap"><h1>${esc(title)}</h1>${bodyHtml}
<p class="muted">الصفحة دي للتظبيط مرة واحدة. متشاركش الرابط ده مع حد.</p>
</div></body></html>`;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  const q = req.query || {};
  const key = String(q.key || '');
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const adminKey = String(process.env.ADMIN_KEY || '').trim();
  const owner = String(process.env.TELEGRAM_CHAT_ID || '').trim();

  const checks = [
    ['TELEGRAM_BOT_TOKEN', !!token],
    ['TELEGRAM_CHAT_ID', !!owner],
    ['ADMIN_KEY', !!adminKey],
    ['تخزين المتصدرين (Upstash)', store.configured()]
  ];
  const checksHtml = '<div class="card">' + checks.map(([k, v]) =>
    '<div class="row"><span>' + esc(k) + '</span><span class="' + (v ? 'ok' : 'no') + '">' + (v ? 'موجود ✓' : 'ناقص ✗') + '</span></div>'
  ).join('') + '</div>';

  if (!adminKey) {
    res.status(200).send(page('إعداد البوت', checksHtml +
      '<div class="card"><b>لازم تضيف <code>ADMIN_KEY</code> الأول.</b>' +
      '<ul><li>Vercel → المشروع → Settings → Environment Variables</li>' +
      '<li>Key: <code>ADMIN_KEY</code> · Value: أي كلمة سر طويلة من عندك (مثلًا 20 حرف)</li>' +
      '<li>بعد الحفظ اعمل <b>Redeploy</b> وارجع للرابط ده تاني.</li></ul></div>'));
    return;
  }

  if (!key || !same(key, adminKey)) {
    res.status(401).send(page('مفتاح غلط', checksHtml +
      '<div class="card"><b>المفتاح في الرابط مش مطابق لـ <code>ADMIN_KEY</code>.</b>' +
      '<p class="muted">افتح الرابط بالشكل ده: <code>/api/setup?key=المفتاح-بتاعك</code></p></div>'));
    return;
  }

  if (!token) {
    res.status(200).send(page('إعداد البوت', checksHtml +
      '<div class="card"><b>مفيش توكن بوت.</b><p class="muted">ضيف <code>TELEGRAM_BOT_TOKEN</code> واعمل Redeploy.</p></div>'));
    return;
  }

  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const hookUrl = proto + '://' + host + '/api/telegram-webhook';

  try {
    if (q.delete) {
      const r = await tg(token, 'deleteWebhook', { drop_pending_updates: false });
      res.status(200).send(page('اتشال الـ webhook', checksHtml +
        '<div class="card">' + (r.ok
          ? '<b class="ok">تم ✓</b><p class="muted">البوت مش هيستقبل رسايل لحد ما تظبطه تاني.</p>'
          : '<b class="no">فشل:</b> ' + esc(r.error)) + '</div>'));
      return;
    }

    if (q.check) {
      const r = await tg(token, 'getWebhookInfo');
      const info = r.result || {};
      const cmds = await tg(token, 'getMyCommands');
      const nCmds = Array.isArray(cmds.result) ? cmds.result.length : 0;
      const btnOn = allowedHasButtons(info);
      const rows = [
        ['الرابط المسجل', info.url || 'مفيش'],
        ['رسايل مستنية', String(info.pending_update_count || 0)],
        ['الأزرار (callback_query)', btnOn ? 'مستقبلة ✓' : 'مش مستقبلة ✗'],
        ['أوامر القايمة', nCmds ? nCmds + ' أمر' : 'مفيش'],
        ['آخر خطأ', info.last_error_message || 'مفيش']
      ];
      const warn = btnOn ? '' :
        '<div class="card"><b class="no">الأزرار مش هتشتغل كده.</b>' +
        '<p class="muted">الـ webhook مسجل من غير <code>callback_query</code>. افتح ' +
        '<a href="/api/setup?key=' + esc(encodeURIComponent(key)) + '">رابط التظبيط</a> تاني (من غير <code>&check=1</code>) وهو هيسجلها.</p></div>';
      res.status(200).send(page('حالة الـ webhook', checksHtml +
        '<div class="card">' + rows.map(([k, v]) =>
          '<div class="row"><span>' + esc(k) + '</span><span>' + esc(v) + '</span></div>').join('') +
        '</div>' + warn + '<div class="card"><p class="muted">الرابط المتوقع:</p><code>' + esc(hookUrl) + '</code></div>'));
      return;
    }

    const secret = webhookSecret(token, adminKey);
    const r = await tg(token, 'setWebhook', {
      url: hookUrl,
      secret_token: secret,
      allowed_updates: ALLOWED,
      drop_pending_updates: true
    });

    if (!r.ok) {
      res.status(200).send(page('فشل التظبيط', checksHtml +
        '<div class="card"><b class="no">تيليجرام رفض الطلب:</b><p>' + esc(r.error) + '</p>' +
        '<p class="muted">الرابط اللي حاولنا نسجله: <code>' + esc(hookUrl) + '</code></p></div>'));
      return;
    }

    // قايمة الأوامر اللي بتظهر في تيليجرام (لو فشلت، الـ webhook نفسه شغال عادي)
    let cmdNote = '';
    try {
      const scope = /^-?\d+$/.test(owner) ? { type: 'chat', chat_id: Number(owner) } : undefined;
      const payload = { commands: COMMANDS };
      if (scope) payload.scope = scope;
      const c = await tg(token, 'setMyCommands', payload);
      cmdNote = c.ok
        ? '<span class="ok">متسجلة ✓ (' + COMMANDS.length + ' أمر)</span>'
        : '<span class="no">فشلت:</span> ' + esc(c.error);
    } catch (e) {
      cmdNote = '<span class="no">فشلت:</span> ' + esc(e && e.message);
    }

    res.status(200).send(page('تم التظبيط ✓', checksHtml +
      '<div class="card"><b class="ok">البوت متوصل بالموقع دلوقتي.</b>' +
      '<div class="row col"><span>الرابط</span><code>' + esc(hookUrl) + '</code></div>' +
      '<div class="row"><span>السر</span><span class="ok">متظبط ✓</span></div>' +
      '<div class="row"><span>الأزرار</span><span class="ok">مستقبلة ✓ (callback_query)</span></div>' +
      '<div class="row"><span>أوامر القايمة</span>' + cmdNote + '</div>' +
      '<div class="row"><span>الاستقبال</span><span>رسايل نصية + ملفات .txt و .json + ضغطات الأزرار</span></div></div>' +
      '<div class="card"><b>الخطوة الجاية</b><ul>' +
      '<li>افتح البوت في تيليجرام وابعت <code>/start</code> — هتلاقي لوحة أزرار: المواد، إضافة أسئلة، عرض، حذف، وتأكيد.</li>' +
      '<li>ابعت أول مجموعة أسئلة، وهيظهر منها مصدر «الأسئلة الجديدة» في الموقع.</li>' +
      '<li>لو عايز تتأكد: <a href="/api/setup?key=' + esc(encodeURIComponent(key)) + '&check=1">حالة الـ webhook</a>.</li>' +
      '</ul></div>'));
  } catch (e) {
    res.status(200).send(page('مشكلة في الاتصال', checksHtml +
      '<div class="card"><b class="no">مش قادر أوصل لتيليجرام.</b><p class="muted">' + esc(e && e.message) + '</p></div>'));
  }
};
