'use strict';

/**
 * POST /api/telegram-webhook
 * تيليجرام بيبعت هنا رسايل البوت. بنقبل الأسئلة من صاحب الموقع بس
 * (TELEGRAM_CHAT_ID)، وبنحفظها في نفس التخزين اللي المتصدرين والإحصائيات فيه.
 *
 * كل الأسئلة بتتحفظ جوه «مادة». المادة الأولى Scientific Research (s1) جاهزة،
 * وبيتقدر يعمل مواد جديدة بأمر /subject أو بسطر @ في أول الرسالة.
 *
 * النسخة ٤: لوحة أزرار (callback_query) بدل ما تحفظ الأوامر، وأوامر بالعربي
 * جانب الإنجليزي. كل زر بيتعدّل في نفس الرسالة، والتأكيد (حذف مادة / دفعة)
 * بيبقى أزرار بدل /confirm.
 *
 * متغيرات البيئة: TELEGRAM_BOT_TOKEN، TELEGRAM_CHAT_ID، ADMIN_KEY
 */

const store = require('../lib/store.js');
const custom = require('../lib/custom.js');
const parse = require('../lib/parse.js');
const subjects = require('../lib/subjects.js');
const purge = require('../lib/purge.js');
const menu = require('../lib/menu.js');
const manage = require('../lib/manage.js');
const live = require('../lib/live.js');
const { webhookSecret } = require('../lib/secret.js');

const API = 'https://api.telegram.org';
const MAX_TEXT = 20000;
const PENDING_KEY = 'quiz:subdel:pending';   // نفس المفتاح بتاع النسخة ٣
const UNDO_KEY = 'quiz:subdel:undo';         // نفس المفتاح، فالاسترجاع بيكمل شغل
const PENDING_TTL = 900;                     // ١٥ دقيقة

const esc = menu.esc;
const clip = parse.clip;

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

function reply(token, chatId, text, keyboard) {
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true }
  };
  if (keyboard) payload.reply_markup = keyboard;
  return tg(token, 'sendMessage', payload);
}

/** بيعدّل رسالة اللوحة في مكانها. لو مش قادر (رسالة قديمة/متمسوحة) يبعت واحدة جديدة. */
async function show(token, chatId, messageId, view) {
  const payload = {
    chat_id: chatId,
    text: view.text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: view.keyboard || { inline_keyboard: [] }
  };
  if (messageId) {
    payload.message_id = messageId;
    try {
      await tg(token, 'editMessageText', payload);
      return;
    } catch (e) {
      if (/not modified/i.test(String((e && e.message) || ''))) return;
      delete payload.message_id;   // منمسحش الرسالة ولا بنوقف: بنبعت واحدة جديدة
    }
  }
  await tg(token, 'sendMessage', payload);
}

/* ------------------------------------------------------------------ */
/*  الشاشات (بنجيب البيانات ونسلّمها لـ lib/menu.js)                    */
/* ------------------------------------------------------------------ */

async function homeView() {
  const cur = await subjects.current();
  const counts = await custom.counts();
  const list = await subjects.list();
  const lecture = await custom.getLecture();
  let paused = false;
  let online = 0;
  let next = '';
  try { paused = await live.paused(); } catch (e) { paused = false; }
  try { online = await live.online(); } catch (e) { online = 0; }
  try { next = await manage.chosenGroup(cur.id); } catch (e) { next = ''; }
  return menu.homeView({
    cur, added: counts[cur.id] || 0, subjectsCount: list.length, lecture,
    paused: paused, online: online, next: next
  });
}

async function subjectsView(page, mode) {
  const cur = await subjects.current();
  const counts = await custom.counts();
  let list = await subjects.list();
  if (mode === 'del') list = list.filter(s => !s.builtin);
  return menu.subjectsView({ cur, list, counts, page, mode });
}

async function listView(page, mode) {
  const cur = await subjects.current();
  const questions = await custom.list(cur.id);
  return menu.listView({ cur, questions, page, mode });
}

/* ------------------------------------------------------------------ */
/*  الأفعال (الأوامر المكتوبة والأزرار الاتنين بينادوا نفس الدوال)      */
/* ------------------------------------------------------------------ */

async function getPending() {
  try { return JSON.parse((await store.get(PENDING_KEY)) || 'null'); } catch (e) { return null; }
}

async function setPending(p) {
  return store.set(PENDING_KEY, JSON.stringify(p), { ex: PENDING_TTL });
}

async function deleteSubject(id) {
  const found = await subjects.find(id);
  if (!found) {
    return menu.noticeView('⚠️ المادة <code>' + esc(id) + '</code> مش موجودة خلاص.\nيمكن اتحذفت قبل كده.', [
      [menu.btn('🧹 المواد', 'delpick:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  if (found.builtin) {
    return menu.noticeView('مادة <b>' + esc(found.name) + '</b> (' + esc(found.id) + ') هي البنك الأصلي، وأسئلتها في ملف <code>questions.js</code> على GitHub، فمش بتتحذف من البوت.\nلو عايز تشيلها، شيلها من الملف نفسه.', [
      [menu.btn('🧹 المواد', 'delpick:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const qs = await custom.list(found.id);
  await store.set(UNDO_KEY, JSON.stringify({ sub: found, questions: qs, at: Date.now() }), { ex: 3600 });
  const removed = await custom.removeAll(found.id);
  let purged = { boardRows: 0, lectureRows: 0 };
  try { purged = await purge.purgeSubject(found.id, found.name, qs.map(q => q.i)); } catch (e) { /* نكمل */ }
  const wasCurrent = await subjects.current();
  await subjects.remove(found.id);
  if (wasCurrent.id === found.id) await subjects.setCurrent('s1');
  await store.del(PENDING_KEY);
  return menu.noticeView([
    '🗑️ <b>اتحذفت مادة «' + esc(found.name) + '»</b> (' + esc(found.id) + ')',
    'اتشال منها ' + removed.length + ' سؤال مضاف.',
    'واتشال كمان ' + purged.boardRows + ' صف من لوحة المتصدرين، و ' + purged.lectureRows + ' سطر من إحصائيات المحاضرات.',
    '',
    'لو ده كان بالغلط: زرار «استرجاع» تحت (متاح ساعة).',
    'بيرجّع المادة وأسئلتها، لكن نتايج الطلبة اللي كانت اتسجلت مش بترجع.'
  ].join('\n'), [
    [menu.btn('↩️ استرجاع المادة', 'restore'), menu.btn('🏠 القائمة', 'home')]
  ]);
}

async function deleteQuestion(id) {
  const gone = await custom.remove(id);
  if (!gone) {
    return menu.noticeView('مفيش سؤال بالرقم <code>' + esc(id) + '</code>.\nيمكن اتحذف قبل كده.', [
      [menu.btn('📋 الأسئلة', 'dellist:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const subj = await subjects.find(gone.sub || 's1');
  return menu.noticeView('🗑️ اتحذف السؤال <code>' + esc(id) + '</code> من مادة <b>' +
    esc(subj ? subj.name : (gone.sub || 's1')) + '</b>:\n' + esc(clip(gone.q, 90)), [
    [menu.btn('📋 الأسئلة', 'dellist:0'), menu.btn('🏠 القائمة', 'home')]
  ]);
}

async function undoBatch() {
  const r = await custom.undo();
  if (!r) {
    return menu.noticeView('مفيش دفعة أخيرة مسجلة.\nتقدر تحذف سؤال برقمه من «🗑️ حذف سؤال».', [
      [menu.btn('🗑️ حذف سؤال', 'dellist:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  return menu.noticeView(r.removed
    ? '↩️ اتشالت آخر دفعة (' + r.removed + ' سؤال).'
    : 'الدفعة الأخيرة كانت مش موجودة خلاص.', [
    [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
  ]);
}

async function restoreSubject() {
  let snap = null;
  try { snap = JSON.parse((await store.get(UNDO_KEY)) || 'null'); } catch (e) { snap = null; }
  if (!snap || !snap.sub) {
    return menu.noticeView('مفيش مادة محذوفة قابلة للاسترجاع. (الاسترجاع متاح لمدة ساعة بعد الحذف.)', [
      [menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  await subjects.restore(snap.sub);
  const n = await custom.restoreMany(snap.questions);
  await store.del(UNDO_KEY);
  return menu.noticeView([
    '↩️ رجعت مادة <b>' + esc(snap.sub.name) + '</b> (' + esc(snap.sub.id) + ') و ' + n + ' سؤال.',
    'ملاحظة: نتايج الطلبة في المتصدرين والإحصائيات اللي اتشالت مع الحذف مش بترجع.'
  ].join('\n'), [[menu.btn('🏠 القائمة', 'home')]]);
}

async function undoConfirmView() {
  let info = null;
  try { info = JSON.parse((await store.get(store.KEY.batch)) || 'null'); } catch (e) { info = null; }
  const n = info && Array.isArray(info.ids) ? info.ids.length : 0;
  return menu.confirmUndoView(n);
}

function summaryText(res, skipped, errors, subj, pickedGroup) {
  const lines = [];
  if (res.added && res.added.length) {
    const ids = res.added.map(q => q.i);
    lines.push('✅ <b>اتقبل ' + res.added.length + ' سؤال</b>');
    lines.push('المادة: <b>' + esc(subj.name) + '</b> (' + esc(subj.id) + ')');
    const lecs = [...new Set(res.added.map(q => q.l))];
    if (lecs.length) {
      lines.push('المجموعة: <b>' + esc(lecs.slice(0, 3).join(' · ')) + '</b>' +
        (pickedGroup && lecs.length === 1 && lecs[0] === pickedGroup ? ' (اللي اخترتها)' : ''));
    }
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
    await reply(token, chatId, msg, menu.kb([[menu.btn('ℹ️ المساعدة', 'help'), menu.btn('🏠 القائمة', 'home')]]));
    return;
  }
  const picked = await resolveSubject(parsed);
  const subj = picked.subject;
  // المجموعة اللي اختارها من «➕ إضافة أسئلة» بتتحط على الأسئلة اللي
  // مفيهاش مجموعة صريحة. سطر # جوه الرسالة بيكسب عليها.
  const chosen = await manage.chosenGroup(subj.id);
  if (chosen) {
    parsed.questions.forEach(q => {
      if (!q.l || q.l === parse.DEFAULT_GROUP) q.l = chosen;
    });
  }
  const lec = parsed.lecture || parsed.lectures[0] || chosen || (await custom.getLecture()) || parse.DEFAULT_GROUP;
  const res = await custom.addMany(parsed.questions, subj.id, lec);
  // الاختيار بيفضل لدفعة واحدة بس: بعد ما الأسئلة تنزل، بنشيله عشان
  // مايتطبقش بالغلط على دفعة تانية بعد كده
  if (chosen && res.added && res.added.length) {
    try { await manage.clearAddGroup(); } catch (e) { /* مش حاجز */ }
  }
  let text = summaryText(res, res.skipped, parsed.errors, subj, chosen);
  if (chosen && res.added && res.added.length) {
    text += '\n\nالاختيار ده لدفعة واحدة. دفعة تانية؟ «➕ إضافة أسئلة» واختار نفس المجموعة (هتلاقيها معلّمة «الحالية»).';
  }
  if (picked.created) text = '🆕 عملت مادة جديدة: <b>' + esc(subj.name) + '</b> (' + esc(subj.id) + ')\n' + text;
  const rows = [[menu.btn('📋 عرض الأسئلة', 'list:0'), menu.btn('➕ إضافة أسئلة', 'add')]];
  rows.push([menu.btn('🏠 القائمة', 'home')]);
  await reply(token, chatId, text, menu.kb(rows));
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

/* ------------------------------------------------------------------ */
/*  الأوامر المكتوبة (إنجليزي أو عربي)                                  */
/* ------------------------------------------------------------------ */

async function handleCommand(token, chatId, text) {
  const parts = String(text).trim().split(/\s+/);
  let cmd = menu.command(parts[0]);
  let arg = parts.slice(1).join(' ').trim();

  // «/حذف مادة» مكتوبة بكلمتين: نعاملها حذف مادة، مش حذف سؤال برقم «مادة»
  if (cmd === 'del' && arg && ['ماده', 'الماده', 'subject'].includes(menu.norm(arg))) {
    cmd = 'subjectdel';
    arg = '';
  }

  if (!cmd) {
    await reply(token, chatId, 'مش فاهم الأمر ده. اكتب /help أو /menu، أو استخدم الأزرار.', menu.kb([
      [menu.btn('🎛️ لوحة التحكم', 'home'), menu.btn('ℹ️ المساعدة', 'help')]
    ]));
    return;
  }

  if (cmd === 'menu') {
    const v = await homeView();
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'help') {
    const v = menu.helpView();
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'subjects') {
    const v = await subjectsView(0, 'use');
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'subject') {
    if (!arg) {
      await reply(token, chatId, 'اكتب اسم المادة: <code>/subject Pharmacology</code>', menu.kb([
        [menu.btn('📚 المواد', 'subs:0'), menu.btn('🏠 القائمة', 'home')]
      ]));
      return;
    }
    const made = await subjects.create(arg);
    if (made.error) {
      await reply(token, chatId, 'الاسم مش واضح. جرّب تاني.');
      return;
    }
    await subjects.setCurrent(made.subject.id);
    const v = await homeView();
    v.text = (made.existed
      ? '✅ المادة <b>' + esc(made.subject.name) + '</b> (' + esc(made.subject.id) + ') بقت هي الحالية.'
      : '🆕 عملت مادة جديدة: <b>' + esc(made.subject.name) + '</b> (' + esc(made.subject.id) + ')\nأي أسئلة تبعتاها من دلوقتي هتنزل فيها.')
      + '\n\n' + v.text;
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'use') {
    if (!arg) {
      const v = await subjectsView(0, 'use');
      await reply(token, chatId, v.text, v.keyboard);
      return;
    }
    const found = await subjects.find(arg);
    if (!found) {
      await reply(token, chatId, 'مفيش مادة بالاسم أو الرقم ده. اكتب /subjects تشوف اللي عندك.', menu.kb([
        [menu.btn('📚 المواد', 'subs:0'), menu.btn('🏠 القائمة', 'home')]
      ]));
      return;
    }
    await subjects.setCurrent(found.id);
    const v = await homeView();
    v.text = '✅ بقيت شغال على مادة <b>' + esc(found.name) + '</b> (' + esc(found.id) + ')\n\n' + v.text;
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'list') {
    const v = await listView(0, 'manage');
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'del') {
    const id = Number(arg);
    if (!id) {
      await reply(token, chatId, 'اكتب رقم السؤال: <code>/del 5003</code>\nأو اختار من الأزرار:', menu.kb([
        [menu.btn('🗑️ حذف سؤال', 'dellist:0'), menu.btn('🏠 القائمة', 'home')]
      ]));
      return;
    }
    const v = await deleteQuestion(id);
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'undo') {
    const v = await undoBatch();
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'lecture') {
    if (!arg) {
      const cur = await subjects.current();
      const lec = await custom.getLecture();
      await reply(token, chatId, lec
        ? 'المحاضرة الحالية في «' + esc(cur.name) + '»: <b>' + esc(lec) + '</b>\nتغييرها: <code>/lecture Sampling</code>'
        : 'مفيش محاضرة محددة. اكتب <code>/lecture Sampling</code> أو حط سطر <code># Sampling</code> قبل الأسئلة.',
        menu.kb([[menu.btn('🏠 القائمة', 'home')]]));
      return;
    }
    await custom.setLecture(arg);
    await reply(token, chatId, '✅ المحاضرة بقت: <b>' + esc(clip(arg, 80)) + '</b>', menu.kb([
      [menu.btn('➕ إضافة أسئلة', 'add'), menu.btn('🏠 القائمة', 'home')]
    ]));
    return;
  }

  if (cmd === 'subjectdel') {
    if (!arg) {
      const v = await subjectsView(0, 'del');
      await reply(token, chatId, v.text, v.keyboard);
      return;
    }
    const found = await subjects.find(arg);
    if (!found) {
      await reply(token, chatId, 'مفيش مادة بالاسم أو الرقم ده. اكتب /subjects تشوف اللي عندك.', menu.kb([
        [menu.btn('📚 المواد', 'subs:0'), menu.btn('🏠 القائمة', 'home')]
      ]));
      return;
    }
    if (found.builtin) {
      await reply(token, chatId, 'مادة <b>' + esc(found.name) + '</b> (' + esc(found.id) + ') هي البنك الأصلي، وأسئلتها في ملف <code>questions.js</code> على GitHub، فمش بتتحذف من البوت. لو عايز تشيلها، شيلها من الملف نفسه.');
      return;
    }
    const qs = await custom.list(found.id);
    await setPending({ id: found.id, name: found.name, at: Date.now() });
    const v = menu.confirmSubjectView(found, qs.length);
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'cancel') {
    await store.del(PENDING_KEY);
    const v = await homeView();
    v.text = 'اتلغى الحذف. مفيش حاجة اتشالت.\n\n' + v.text;
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'confirm') {
    const pending = await getPending();
    if (!pending) {
      await reply(token, chatId, 'مفيش حذف مستني تأكيد. ابدأ من زرار «🧹 حذف مادة» أو <code>/subjectdel اسم-المادة</code>.', menu.kb([
        [menu.btn('🧹 حذف مادة', 'delpick:0'), menu.btn('🏠 القائمة', 'home')]
      ]));
      return;
    }
    if (arg && arg !== pending.id && arg.toLowerCase() !== String(pending.name).toLowerCase()) {
      await reply(token, chatId, 'التأكيد مش مطابق. اكتب <code>/confirm ' + esc(pending.id) + '</code> بالظبط، أو /cancel.', menu.kb([
        [menu.btn('✅ تأكيد ' + pending.id, 'dsubok:' + pending.id), menu.btn('❌ إلغاء', 'cxl')]
      ]));
      return;
    }
    const v = await deleteSubject(pending.id);
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'restore') {
    const v = await restoreSubject();
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  await reply(token, chatId, 'مش فاهم الأمر ده. اكتب /help.', menu.kb([
    [menu.btn('🎛️ لوحة التحكم', 'home'), menu.btn('ℹ️ المساعدة', 'help')]
  ]));
}

/* ------------------------------------------------------------------ */
/*  الأزرار (callback_query)                                           */
/* ------------------------------------------------------------------ */

async function handleCallback(token, chatId, cb) {
  const data = String(cb.data || '');
  const messageId = cb.message && cb.message.message_id;
  const cut = data.indexOf(':');
  const head = cut === -1 ? data : data.slice(0, cut);
  const arg = cut === -1 ? '' : data.slice(cut + 1);

  // أي ضغطة زرار بتلغي أي تعديل مستني رد (الحالة القديمة بتبقى مش مفهومة)
  try { await manage.clearPending(); } catch (e) { /* مش مشكلة */ }

  let answered = false;
  async function answer(text, alert) {
    if (answered) return;
    answered = true;
    const payload = { callback_query_id: cb.id };
    if (text) {
      payload.text = clip(text, 190);
      payload.show_alert = !!alert;
    }
    try { await tg(token, 'answerCallbackQuery', payload); } catch (e) { /* الزر بيسيب السبينر */ }
  }

  try {
    if (head === 'nop') { await answer(''); return; }

    if (head === 'home') { await answer(''); await show(token, chatId, messageId, await homeView()); return; }

    if (head === 'help') { await answer(''); await show(token, chatId, messageId, menu.helpView()); return; }

    if (head === 'add') {
      await answer('');
      const r = await manage.beginAddGroup(0);
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'agp') {
      await answer('');
      const r = await manage.beginAddGroup(Number(arg) || 0);
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'ag') {
      const r = await manage.pickAddGroup(Number(arg));
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'agn') {
      const r = await manage.beginAddGroupName();
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'agd') {
      const cur = await subjects.current();
      await manage.setAddGroup(cur.id, parse.DEFAULT_GROUP);
      await answer('');
      await show(token, chatId, messageId, menu.addReadyView({ cur, name: parse.DEFAULT_GROUP }));
      return;
    }

    if (head === 'subs') {
      await answer('');
      await show(token, chatId, messageId, await subjectsView(Number(arg) || 0, 'use'));
      return;
    }

    if (head === 'delpick') {
      await answer('');
      await show(token, chatId, messageId, await subjectsView(Number(arg) || 0, 'del'));
      return;
    }

    if (head === 'use') {
      const found = await subjects.find(arg);
      if (!found) {
        await answer('المادة دي مش موجودة خلاص. اختار واحدة من القائمة.', true);
        await show(token, chatId, messageId, await subjectsView(0, 'use'));
        return;
      }
      await subjects.setCurrent(found.id);
      await answer('المادة الحالية: ' + found.name);
      const v = await homeView();
      v.text = '✅ المادة الحالية بقت <b>' + esc(found.name) + '</b> (' + esc(found.id) + ')\n\n' + v.text;
      await show(token, chatId, messageId, v);
      return;
    }

    if (head === 'dsub') {
      const found = await subjects.find(arg);
      if (!found) {
        await answer('المادة دي مش موجودة خلاص.', true);
        await show(token, chatId, messageId, await subjectsView(0, 'del'));
        return;
      }
      if (found.builtin) {
        await answer('مادة s1 هي البنك الأصلي ومش بتتحذف من البوت.', true);
        await show(token, chatId, messageId, await subjectsView(0, 'del'));
        return;
      }
      const qs = await custom.list(found.id);
      await setPending({ id: found.id, name: found.name, at: Date.now() });
      await answer('');
      await show(token, chatId, messageId, menu.confirmSubjectView(found, qs.length));
      return;
    }

    if (head === 'dsubok') {
      const pending = await getPending();
      if (!pending) {
        await answer('التأكيد ده انتهت صلاحيته (١٥ دقيقة). اختار المادة تاني.', true);
        await show(token, chatId, messageId, await subjectsView(0, 'del'));
        return;
      }
      if (arg && pending.id !== arg) {
        await answer('التأكيد مش مطابق للمادة المستنية. ابدأ من الأول.', true);
        await show(token, chatId, messageId, await subjectsView(0, 'del'));
        return;
      }
      const view = await deleteSubject(pending.id);
      await answer('اتحذفت.', false);
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'cxl') {
      await store.del(PENDING_KEY);
      await answer('اتلغى، مفيش حاجة اتشالت.');
      const v = await homeView();
      v.text = '❌ اتلغى الحذف. مفيش حاجة اتشالت.\n\n' + v.text;
      await show(token, chatId, messageId, v);
      return;
    }

    if (head === 'list') {
      await answer('');
      await show(token, chatId, messageId, await listView(Number(arg) || 0, 'manage'));
      return;
    }

    if (head === 'dellist') {
      await answer('');
      await show(token, chatId, messageId, await listView(Number(arg) || 0, 'del'));
      return;
    }

    if (head === 'del') {
      const id = Number(arg);
      const all = await custom.all();
      const q = all.find(x => Number(x.i) === id);
      if (!q) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await listView(0, 'del'));
        return;
      }
      await answer('');
      await show(token, chatId, messageId, menu.confirmQuestionView(q));
      return;
    }

    if (head === 'delok') {
      const view = await deleteQuestion(Number(arg));
      await answer('اتحذف.');
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'undo') {
      await answer('');
      await show(token, chatId, messageId, await undoConfirmView());
      return;
    }

    if (head === 'undook') {
      const view = await undoBatch();
      await answer('');
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'restore') {
      const view = await restoreSubject();
      await answer('');
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'q') {
      const card = await manage.cardFor(Number(arg));
      if (!card) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await listView(0, 'manage'));
        return;
      }
      await answer('');
      await show(token, chatId, messageId, card);
      return;
    }

    if (head === 'qe') {
      const cut2 = arg.indexOf(':');
      const id = Number(cut2 === -1 ? arg : arg.slice(0, cut2));
      const field = cut2 === -1 ? '' : arg.slice(cut2 + 1);
      const r = await manage.beginEdit(id, field);
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'qm') {
      const r = await manage.beginMove(Number(arg));
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'mv') {
      const cut2 = arg.indexOf(':');
      const id = Number(cut2 === -1 ? arg : arg.slice(0, cut2));
      const sub = cut2 === -1 ? '' : arg.slice(cut2 + 1);
      const r = await manage.beginMoveTo(id, sub);
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'qd') {
      const q = await custom.find(Number(arg));
      if (!q) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await listView(0, 'manage'));
        return;
      }
      await answer('');
      await show(token, chatId, messageId, menu.confirmQuestionView(q, 'q:' + q.i));
      return;
    }

    if (head === 'pause') {
      const now = !(await live.paused());
      await live.setPaused(now);
      await answer(now ? 'الموقع اتقفل مؤقتاً. الطلبة مش هيبدأوا اختبار جديد.' : 'الموقع رجع مفتوح للطلبة.', true);
      await show(token, chatId, messageId, await homeView());
      return;
    }

    if (head === 'live') {
      const n = await live.online();
      await answer('فاتحين الموقع دلوقتي: ' + n, true);
      await show(token, chatId, messageId, await homeView());
      return;
    }

    if (head === 'rlmenu') {
      const r = await manage.beginLectureRename();
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'rl') {
      const r = await manage.beginLectureRenameAt(Number(arg));
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'srn') {
      const r = await manage.beginSubjectRename();
      await answer('');
      await show(token, chatId, messageId, r.view);
      return;
    }

    // زر من نسخة قديمة أو بيانات مش مفهومة: منسيبش الزر بيلف
    await answer('الزرار ده قديم. جبتلك القائمة من جديد.', false);
    await show(token, chatId, messageId, await homeView());
  } finally {
    await answer('');
  }
}

/* ------------------------------------------------------------------ */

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
  if (!update || typeof update !== 'object') {
    res.status(200).json({ ok: true, ignored: true });
    return;
  }

  /* ---- ضغط زر ---- */
  const cb = update.callback_query;
  if (cb) {
    const fromId = String((cb.from && cb.from.id) || '');
    const msgChat = String((cb.message && cb.message.chat && cb.message.chat.id) || fromId);
    if (fromId !== owner || msgChat !== owner) {
      res.status(200).json({ ok: true, ignored: 'not_owner' });
      return;
    }
    try {
      await handleCallback(token, owner, cb);
      res.status(200).json({ ok: true });
    } catch (e) {
      const code = (e && e.code) || 'error';
      try {
        await tg(token, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: code === 'no_store' ? 'التخزين مش متظبط على الموقع.' : 'حصلت مشكلة. جرّب تاني.',
          show_alert: true
        });
      } catch (err) { /* ignore */ }
      res.status(200).json({ ok: false, error: code });
    }
    return;
  }

  /* ---- رسالة عادية ---- */
  const msg = update.message;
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
        await manage.clearPending();
        await handleCommand(token, chatId, text);
      } else {
        const pending = await manage.getPending();
        if (pending) {
          // فيه حقل مستني رد: الرسالة دي هي القيمة الجديدة
          // استثناء: لو البوت سأل عن اسم مجموعة والرسالة دي أسئلة فعلًا،
          // مانخدش الأسئلة كلها كاسم. لو فيها سطر #، الأسئلة تنزل عادي.
          if (pending.kind === 'addname') {
            const probe = parse.parseText(text);
            if (probe.questions.length) {
              if (probe.lecture || (probe.lectures && probe.lectures.length)) {
                await manage.clearPending();
                await storeQuestions(probe, chatId, token);
              } else {
                await reply(token, chatId,
                  'ده شكل أسئلة، مش اسم مجموعة.\n\n' +
                  'اكتب اسم المجموعة لوحده في رسالة (سطر واحد)، وبعدها ابعت الأسئلة.\n' +
                  'أو حط سطر <code># اسم المجموعة</code> فوق الأسئلة في نفس الرسالة.',
                  menu.kb([[menu.btn('➕ إضافة أسئلة', 'add'), menu.btn('🏠 القائمة', 'home')]]));
              }
            } else {
              const r = await manage.applyText(pending, text);
              await reply(token, chatId, r.view.text, r.view.keyboard);
            }
          } else {
            const r = await manage.applyText(pending, text);
            await reply(token, chatId, r.view.text, r.view.keyboard);
          }
        } else {
          await store.del(PENDING_KEY);   // أي رسالة عادية بتلغي حذف مستني تأكيد
          const parsed = parse.parseText(text);
          await storeQuestions(parsed, chatId, token);
        }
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
