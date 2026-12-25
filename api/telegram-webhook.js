'use strict';

/**
 * POST /api/telegram-webhook
 * تيليجرام بيبعت هنا رسايل البوت. بنقبل الأسئلة من صاحب الموقع بس
 * (TELEGRAM_CHAT_ID)، وبنحفظها في نفس التخزين اللي المتصدرين والإحصائيات فيه.
 *
 * كل الأسئلة بتتحفظ جوه «مادة». المادة الأولى Scientific Research (s1) جاهزة،
 * وبيتقدر يعمل مواد جديدة بأمر /subject أو بسطر @ في أول الرسالة.
 *
 * متغيرات البيئة: TELEGRAM_BOT_TOKEN، TELEGRAM_CHAT_ID، ADMIN_KEY
 */

const store = require('../lib/store.js');
const custom = require('../lib/custom.js');
const parse = require('../lib/parse.js');
const subjects = require('../lib/subjects.js');
const purge = require('../lib/purge.js');
const { webhookSecret } = require('../lib/secret.js');

const API = 'https://api.telegram.org';
const MAX_TEXT = 20000;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function clip(s, n) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

async function tg(token, method, payload) {
  const r = await fetch(API + '/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(9000)
  });
  let j = {};
  try { j = await r.json(); } catch (e) { /* ignore */ }
  if (!r.ok || !j.ok) throw new Error(j.description || 'HTTP ' + r.status);
  return j.result;
}

function reply(token, chatId, text) {
  return tg(token, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true }
  });
}

const HELP = [
  '<b>ابعتلي الأسئلة بالشكل ده</b> (سؤال ورا سؤال، ولو حبيت حط سطر فاضي بينهم):',
  '',
  '<code>@ Pharmacology',
  '# Antibiotics',
  '',
  'Q: The sample is a subset of the population.',
  'ANS: صح',
  'WHY: العينة جزء من المجتمع.',
  '',
  'Q: Which method selects every tenth case?',
  'A) Simple random',
  'B) Systematic',
  'C) Quota',
  'D) Convenience',
  'ANS: B',
  'WHY: بيختار كل عاشر فرد.</code>',
  '',
  '• <code>@</code> سطر المادة: لو مكتوب، الأسئلة بتنزل فيها (ولو مش موجودة بتتعمل). لو مش مكتوب، بتنزل في المادة الحالية.',
  '• <code>#</code> سطر المحاضرة: كل اللي بعده بيتحط تحتها.',
  '• صح/خطأ: <code>ANS: صح</code> أو <code>ANS: خطأ</code> من غير اختيارات.',
  '• اختيار من متعدد: حط الاختيارات <code>A)</code> <code>B)</code> <code>C)</code> <code>D)</code> والإجابة حرفها.',
  '• بالعربي ينفع كمان: <code>س:</code> للسؤال، <code>الإجابة:</code> للإجابة، <code>شرح:</code> للتفسير.',
  '• WHY اختياري، لكنه بيظهر للطالب في مراجعة الغلط.',
  '',
  '<b>ملف؟</b> ابعتلي ملف <code>.txt</code> أو <code>.json</code> بنفس الصيغة وأنا أقراه كله مرة واحدة.',
  '',
  '<b>المواد:</b>',
  '/subjects · كل المواد بأرقامها',
  '/subject Pharmacology · تعمل مادة جديدة (أو تختارها لو موجودة)',
  '/use s2 · تختار المادة اللي الأسئلة هتنزل فيها',
  '/subjectdel s2 · تحذف مادة (بتسألك تأكيد الأول)',
  '/restore · ترجّع مادة اتحذفت خلال ساعة',
  '',
  '<b>جوه المادة:</b>',
  '/lecture Antibiotics · تحدد المحاضرة الحالية',
  '/list · آخر الأسئلة في المادة الحالية',
  '/del 5003 · تحذف سؤال برقمه',
  '/undo · تلغي آخر دفعة كاملة',
  '/help · الصيغة دي تاني'
].join('\n');

function summaryText(res, skipped, errors, subj) {
  const lines = [];
  if (res.added && res.added.length) {
    const ids = res.added.map(q => q.i);
    lines.push('✅ <b>اتقبل ' + res.added.length + ' سؤال</b>');
    lines.push('المادة: <b>' + esc(subj.name) + '</b> (' + esc(subj.id) + ')');
    const lecs = [...new Set(res.added.map(q => q.l))];
    if (lecs.length) lines.push('المحاضرة: ' + esc(lecs.slice(0, 3).join(' · ')));
    lines.push('الأرقام: ' + Math.min.apply(null, ids) + ' → ' + Math.max.apply(null, ids));
    lines.push('هيظهروا في الموقع جوه مادة «' + esc(subj.name) + '» خلال ثانية.');
  } else {
    lines.push('⚠️ <b>مفيش أسئلة اتقبلت</b>');
  }
  if (skipped) lines.push('اتخطى ' + skipped + ' سؤال (الحد ' + custom.MAX_PER_SUBJECT + ' سؤال مضاف في المادة).');
  if (errors && errors.length) {
    lines.push('');
    lines.push('أخطاء (' + errors.length + '):');
    errors.slice(0, 4).forEach(e => lines.push('• سطر ' + (e.line || '?') + ': ' + esc(clip(e.msg, 90))));
    if (errors.length > 4) lines.push('• وفيه ' + (errors.length - 4) + ' كمان.');
    lines.push('');
    lines.push('اكتب /help تشوف الصيغة الصح.');
  }
  return lines.join('\n');
}

async function resolveSubject(parsed) {
  if (parsed.subject) {
    const made = await subjects.create(parsed.subject);
    if (made.error) return { subject: await subjects.current(), created: false };
    await subjects.setCurrent(made.subject.id);
    return { subject: made.subject, created: !made.existed };
  }
  return { subject: await subjects.current(), created: false };
}

async function storeQuestions(parsed, chatId, token) {
  if (!parsed.questions.length) {
    const msg = parsed.errors && parsed.errors.length
      ? summaryText({ added: [] }, 0, parsed.errors, await subjects.current())
      : 'مفيش أسئلة مفهومة في الرسالة. اكتب /help تشوف الصيغة.';
    await reply(token, chatId, msg);
    return;
  }
  const picked = await resolveSubject(parsed);
  const subj = picked.subject;
  const lec = parsed.lecture || parsed.lectures[0] || (await custom.getLecture()) || 'أسئلة جديدة';
  const res = await custom.addMany(parsed.questions, subj.id, lec);
  let text = summaryText(res, res.skipped, parsed.errors, subj);
  if (picked.created) text = '🆕 عملت مادة جديدة: <b>' + esc(subj.name) + '</b> (' + esc(subj.id) + ')\n' + text;
  await reply(token, chatId, text);
}

async function importDocument(token, msg, chatId) {
  const doc = msg.document;
  const name = String(doc.file_name || 'file');
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!['txt', 'json', 'md', 'csv'].includes(ext)) {
    await reply(token, chatId, 'مش بقدر أقرا النوع ده. ابعتلي <code>.txt</code> أو <code>.json</code> بالصيغة اللي في /help.');
    return;
  }
  if (doc.file_size && doc.file_size > 300000) {
    await reply(token, chatId, 'الملف كبير أوي (الحد 300 كيلو). قسّمه على ملفين.');
    return;
  }
  const info = await tg(token, 'getFile', { file_id: doc.file_id });
  const r = await fetch(API + '/file/bot' + token + '/' + info.file_path, { signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('download_failed');
  const text = await r.text();
  const parsed = ext === 'json' ? parse.parseJSONQuestions(text) : parse.parseText(text);
  await storeQuestions(parsed, chatId, token);
}

async function subjectsText() {
  const list = await subjects.list();
  const counts = await custom.counts();
  const cur = await subjects.current();
  const lines = ['📚 <b>المواد (' + list.length + ')</b>', ''];
  list.forEach(s => {
    const n = counts[s.id] || 0;
    const mark = s.id === cur.id ? ' ✅' : '';
    const extra = s.builtin ? 'البنك الأصلي' : 'مادة مضافة';
    lines.push('<code>' + esc(s.id) + '</code> · <b>' + esc(s.name) + '</b>' + mark +
      '\n   ' + extra + (n ? ' + ' + n + ' سؤال مضاف' : ''));
  });
  lines.push('', '✅ = المادة الحالية. تغييرها: <code>/use s2</code>');
  return lines.join('\n');
}

async function handleCommand(token, chatId, text) {
  const parts = text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase().replace(/@[\w_]+$/, '');
  const arg = parts.slice(1).join(' ').trim();

  if (['/help', '/start', '/format'].includes(cmd)) {
    await reply(token, chatId, HELP);
    return;
  }

  if (cmd === '/subjects') {
    await reply(token, chatId, await subjectsText());
    return;
  }

  if (cmd === '/subject') {
    if (!arg) {
      await reply(token, chatId, 'اكتب اسم المادة: <code>/subject Pharmacology</code>');
      return;
    }
    const made = await subjects.create(arg);
    if (made.error) {
      await reply(token, chatId, 'الاسم مش واضح. جرّب تاني.');
      return;
    }
    await subjects.setCurrent(made.subject.id);
    await reply(token, chatId, made.existed
      ? '✅ المادة <b>' + esc(made.subject.name) + '</b> (' + esc(made.subject.id) + ') بقت هي الحالية.'
      : '🆕 عملت مادة جديدة: <b>' + esc(made.subject.name) + '</b> (' + esc(made.subject.id) + ')\nأي أسئلة تبعتاها من دلوقتي هتنزل فيها.');
    return;
  }

  if (cmd === '/use') {
    if (!arg) {
      await reply(token, chatId, await subjectsText());
      return;
    }
    const found = await subjects.find(arg);
    if (!found) {
      await reply(token, chatId, 'مفيش مادة بالاسم أو الرقم ده. اكتب /subjects تشوف اللي عندك.');
      return;
    }
    await subjects.setCurrent(found.id);
    await reply(token, chatId, '✅ بقيت شغال على مادة <b>' + esc(found.name) + '</b> (' + esc(found.id) + ')');
    return;
  }

  if (cmd === '/list') {
    const cur = await subjects.current();
    const list = await custom.list(cur.id);
    if (!list.length) {
      await reply(token, chatId, 'مفيش أسئلة مضافة في مادة «' + esc(cur.name) + '» لسه. ابعت /help تشوف الصيغة.');
      return;
    }
    const last = list.slice(-12).reverse();
    const lines = ['📚 <b>' + esc(cur.name) + '</b> (' + esc(cur.id) + ') · ' + list.length + ' سؤال مضاف',
      '', 'آخر ' + last.length + ':', ''];
    last.forEach(q => {
      const t = q.s === 'tf' ? 'صح/خطأ' : q.s === 'mcq' ? 'اختيار' : q.s === 'list' ? 'عدّد' : 'تطبيقي';
      lines.push('<code>' + q.i + '</code> · ' + esc(clip(q.l, 24)) + ' · ' + t + '\n   ' + esc(clip(q.q, 64)));
    });
    lines.push('', 'تحذف واحد؟ <code>/del 5003</code>');
    await reply(token, chatId, lines.join('\n'));
    return;
  }

  if (cmd === '/del' || cmd === '/delete') {
    const id = Number(arg);
    if (!id) {
      await reply(token, chatId, 'اكتب رقم السؤال: <code>/del 5003</code>');
      return;
    }
    const gone = await custom.remove(id);
    if (!gone) {
      await reply(token, chatId, 'مفيش سؤال بالرقم ' + id + '. اكتب /list تشوف الأرقام.');
      return;
    }
    const subj = await subjects.find(gone.sub || 's1');
    await reply(token, chatId, '🗑️ اتحذف السؤال <code>' + id + '</code> من مادة <b>' +
      esc(subj ? subj.name : (gone.sub || 's1')) + '</b>: ' + esc(clip(gone.q, 70)));
    return;
  }

  if (cmd === '/undo') {
    const r = await custom.undo();
    if (!r) {
      await reply(token, chatId, 'مفيش دفعة أخيرة مسجلة. استخدم <code>/del رقم</code>.');
      return;
    }
    await reply(token, chatId, r.removed
      ? '↩️ اتشالت آخر دفعة (' + r.removed + ' سؤال).'
      : 'الدفعة الأخيرة كانت مش موجودة خلاص.');
    return;
  }

  if (cmd === '/lecture') {
    if (!arg) {
      const cur = await subjects.current();
      const lec = await custom.getLecture();
      await reply(token, chatId, lec
        ? 'المحاضرة الحالية في «' + esc(cur.name) + '»: <b>' + esc(lec) + '</b>\nتغييرها: <code>/lecture Sampling</code>'
        : 'مفيش محاضرة محددة. اكتب <code>/lecture Sampling</code> أو حط سطر <code># Sampling</code> قبل الأسئلة.');
      return;
    }
    await custom.setLecture(arg);
    await reply(token, chatId, '✅ المحاضرة بقت: <b>' + esc(clip(arg, 80)) + '</b>');
    return;
  }

  if (cmd === '/subjectdel' || cmd === '/delsubject') {
    if (!arg) {
      await reply(token, chatId, 'اكتب اسم أو رقم المادة: <code>/subjectdel s2</code>\nتشوف المواد: /subjects');
      return;
    }
    const found = await subjects.find(arg);
    if (!found) {
      await reply(token, chatId, 'مفيش مادة بالاسم أو الرقم ده. اكتب /subjects تشوف اللي عندك.');
      return;
    }
    if (found.builtin) {
      await reply(token, chatId, 'مادة <b>' + esc(found.name) + '</b> (' + esc(found.id) + ') هي البنك الأصلي، وأسئلتها في ملف <code>questions.js</code> على GitHub، فمش بتتحذف من البوت. لو عايز تشيلها، شيلها من الملف نفسه.');
      return;
    }
    const qs = await custom.list(found.id);
    await store.set('quiz:subdel:pending', JSON.stringify({ id: found.id, name: found.name, at: Date.now() }), { ex: 900 });
    await reply(token, chatId, [
      '⚠️ <b>تأكيد حذف مادة</b>',
      '',
      'المادة: <b>' + esc(found.name) + '</b> (' + esc(found.id) + ')',
      'الأسئلة المضافة اللي هتتحذف: ' + qs.length,
      '',
      'كمان نتايج المادة دي في المتصدرين والإحصائيات هتتشال، عشان الصفحات تفضل متسقة.',
      '',
      'لو متأكد، اكتب خلال ١٥ دقيقة:',
      '<code>/confirm ' + esc(found.id) + '</code>',
      '',
      'وللإلغاء: <code>/cancel</code> أو أي رسالة تانية.'
    ].join('\n'));
    return;
  }

  if (cmd === '/cancel') {
    await store.del('quiz:subdel:pending');
    await reply(token, chatId, 'اتلغى الحذف. مفيش حاجة اتشالت.');
    return;
  }

  if (cmd === '/confirm') {
    let pending = null;
    try { pending = JSON.parse((await store.get('quiz:subdel:pending')) || 'null'); } catch (e) { pending = null; }
    if (!pending) {
      await reply(token, chatId, 'مفيش حذف مستني تأكيد. ابدأ بـ <code>/subjectdel اسم-المادة</code>.');
      return;
    }
    if (arg && arg !== pending.id && arg.toLowerCase() !== String(pending.name).toLowerCase()) {
      await reply(token, chatId, 'التأكيد مش مطابق. اكتب <code>/confirm ' + esc(pending.id) + '</code> بالظبط، أو /cancel.');
      return;
    }
    const qs = await custom.list(pending.id);
    await store.set('quiz:subdel:undo', JSON.stringify({ sub: pending, questions: qs, at: Date.now() }), { ex: 3600 });
    const removed = await custom.removeAll(pending.id);
    let purged = { boardRows: 0, lectureRows: 0 };
    try { purged = await purge.purgeSubject(pending.id, pending.name, qs.map(q => q.i)); } catch (e) { /* نكمل */ }
    await subjects.remove(pending.id);
    const cur = await subjects.current();
    if (cur.id === pending.id) await subjects.setCurrent('s1');
    await store.del('quiz:subdel:pending');
    await reply(token, chatId, [
      '🗑️ <b>اتحذفت مادة «' + esc(pending.name) + '»</b> (' + esc(pending.id) + ')',
      'اتشال منها ' + removed.length + ' سؤال مضاف.',
      'واتشال كمان ' + purged.boardRows + ' صف من لوحة المتصدرين، و ' + purged.lectureRows + ' سطر من إحصائيات المحاضرات.',
      '',
      'لو ده كان بالغلط: <code>/restore</code> خلال ساعة.',
      'بيرجّع المادة وأسئلتها، لكن نتايج الطلبة اللي كانت اتسجلت مش بترجع.'
    ].join('\n'));
    return;
  }

  if (cmd === '/restore') {
    let snap = null;
    try { snap = JSON.parse((await store.get('quiz:subdel:undo')) || 'null'); } catch (e) { snap = null; }
    if (!snap || !snap.sub) {
      await reply(token, chatId, 'مفيش مادة محذوفة قابلة للاسترجاع. (الاسترجاع متاح لمدة ساعة بعد الحذف.)');
      return;
    }
    await subjects.restore(snap.sub);
    const n = await custom.restoreMany(snap.questions);
    await store.del('quiz:subdel:undo');
    await reply(token, chatId, [
      '↩️ رجعت مادة <b>' + esc(snap.sub.name) + '</b> (' + esc(snap.sub.id) + ') و ' + n + ' سؤال.',
      'ملاحظة: نتايج الطلبة في المتصدرين والإحصائيات اللي اتشالت مع الحذف مش بترجع.'
    ].join('\n'));
    return;
  }

  await reply(token, chatId, 'مش فاهم الأمر ده. اكتب /help.');
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(200).json({ ok: true, note: 'webhook' });
    return;
  }

  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const adminKey = String(process.env.ADMIN_KEY || '').trim();
  const owner = String(process.env.TELEGRAM_CHAT_ID || '').trim();

  if (!token || !adminKey || !owner) {
    res.status(200).json({ ok: false, error: 'not_configured' });
    return;
  }

  const expected = webhookSecret(token, adminKey);
  const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  if (got !== expected) {
    res.status(200).json({ ok: false, error: 'bad_secret' });
    return;
  }

  let update = req.body;
  if (typeof update === 'string') {
    try { update = JSON.parse(update); } catch (e) { update = null; }
  }
  const msg = update && update.message;
  if (!msg || !msg.chat) {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }

  const chatId = String(msg.chat.id);
  if (chatId !== owner) {
    res.status(200).json({ ok: true, ignored: 'not_owner' });
    return;
  }

  try {
    if (msg.document) {
      await importDocument(token, msg, chatId);
    } else if (msg.text) {
      const text = String(msg.text);
      if (text.length > MAX_TEXT) {
        await reply(token, chatId, 'الرسالة طويلة أوي. قسّمها على رسالتين، أو ابعتها كملف.');
      } else if (text.trim().startsWith('/')) {
        await handleCommand(token, chatId, text);
      } else {
        await store.del('quiz:subdel:pending');   // أي رسالة عادية بتلغي حذف مستني تأكيد
        const parsed = parse.parseText(text);
        await storeQuestions(parsed, chatId, token);
      }
    }
    res.status(200).json({ ok: true });
  } catch (e) {
    const code = (e && e.code) || 'error';
    let note = 'حصلت مشكلة وأنا بحفظ الأسئلة. جرّب تاني كمان شوية.';
    if (code === 'no_store') note = 'التخزين مش متظبط على الموقع، فمش قادر أحفظ. راجع خطوات الإعداد في README.';
    try { await reply(token, chatId, note); } catch (err) { /* ignore */ }
    res.status(200).json({ ok: false, error: code });
  }
};
