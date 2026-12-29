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
const anyq = require('../lib/anyq.js');
const builtin = require('../lib/builtin.js');
const parse = require('../lib/parse.js');
const subjects = require('../lib/subjects.js');
const purge = require('../lib/purge.js');
const menu = require('../lib/menu.js');
const manage = require('../lib/manage.js');
const live = require('../lib/live.js');
const ai = require('../lib/ai.js');
const act = require('../lib/act.js');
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
  let total = 0, hidden = 0;
  try {
    const qs = await anyq.list(cur.id);
    total = qs.filter(q => !q.hidden).length;
    hidden = qs.filter(q => q.hidden).length;
  } catch (e) { total = 0; hidden = 0; }
  const lecture = await custom.getLecture();
  let paused = false;
  let online = 0;
  let next = '';
  try { paused = await live.paused(); } catch (e) { paused = false; }
  try { online = await live.online(); } catch (e) { online = 0; }
  try { next = await manage.chosenGroup(cur.id); } catch (e) { next = ''; }
  let gone = 0;
  try { gone = (await subjects.deletedAll()).length; } catch (e) { gone = 0; }
  return menu.homeView({
    cur, added: counts[cur.id] || 0, total: total, hidden: hidden,
    subjectsCount: list.length, deleted: gone, lecture,
    paused: paused, online: online, next: next
  });
}

async function subjectsView(page, mode) {
  const cur = await subjects.current();
  const counts = await custom.counts();
  let list = await subjects.list();
  // العدد اللي بيتعرض جنب المادة = كل أسئلتها الظاهرة (أصلي + مضاف)
  const totals = {};
  for (const s of list) {
    try { totals[s.id] = (await anyq.visible(s.id)).length; } catch (e) { totals[s.id] = counts[s.id] || 0; }
  }
  let gone = 0;
  try { gone = (await subjects.deletedAll()).length; } catch (e) { gone = 0; }
  return menu.subjectsView({ cur, list, counts: totals, page, mode, deleted: gone });
}

async function listView(page, mode) {
  const cur = await subjects.current();
  const questions = await custom.list(cur.id);
  return menu.listView({ cur, questions, page, mode });
}

/* ---------------- شاشات الأسئلة: مجموعات ← أسئلة ← كارت ---------------- */

const GROUPS_KEY = 'quiz:bot:groups';

/** شاشة المجموعات: كل مجموعات المادة بعددها وأنواعها (أصلي ومضاف). */
async function groupsScreen(page) {
  const cur = await subjects.current();
  const groups = await anyq.groups(cur.id);
  const qs = await anyq.list(cur.id);
  await store.set(GROUPS_KEY, JSON.stringify({ sub: cur.id, list: groups.map(g => g.l) }), { ex: 3600 });
  return menu.groupsView({
    cur, groups,
    page: Number(page) || 0,
    hiddenCount: qs.filter(q => q.hidden).length,
    totalCount: qs.filter(q => !q.hidden).length
  });
}

/** قايمة المجموعات اللي اتعرضت آخر مرة (للتحقق من رقم المجموعة). */
async function savedGroups(subId) {
  let saved = null;
  try { saved = JSON.parse((await store.get(GROUPS_KEY)) || 'null'); } catch (e) { saved = null; }
  if (!saved || !Array.isArray(saved.list) || saved.sub !== subId) return null;
  return saved.list;
}

/** أسئلة مجموعة واحدة. */
async function groupScreen(index, page) {
  const cur = await subjects.current();
  const back = [[menu.btn('📋 المجموعات', 'list:0'), menu.btn('🏠 القائمة', 'home')]];
  const list = await savedGroups(cur.id);
  const name = list ? list[Number(index)] : null;
  if (!name) {
    return { gone: true, view: menu.noticeView('القايمة دي قديمة (اتغيّر فيها حاجة). افتح «📋 الأسئلة» من الأول.', back) };
  }
  const qs = (await anyq.list(cur.id)).filter(q => (q.l || parse.DEFAULT_GROUP) === name);
  if (!qs.length) {
    return { gone: true, view: menu.noticeView('المجموعة دي مش موجودة خلاص. افتح «📋 الأسئلة» من الأول.', back) };
  }
  return { view: menu.groupQuestionsView({ cur, group: name, questions: qs, page: Number(page) || 0, index: Number(index) || 0 }) };
}

/** الأسئلة المخفية في المادة (أصلي ومضاف). */
async function hiddenScreen(page) {
  const cur = await subjects.current();
  const qs = (await anyq.list(cur.id)).filter(q => q.hidden);
  return menu.hiddenView({ cur, questions: qs, page: Number(page) || 0 });
}

/** حذف مجموعة كاملة = إخفاء كل أسئلتها (الأصلي والمضاف)، وكلهم بيرجعوا. */
async function hideGroup(index) {
  const cur = await subjects.current();
  const list = await savedGroups(cur.id);
  const name = list ? list[Number(index)] : null;
  const back = [[menu.btn('📋 المجموعات', 'list:0'), menu.btn('🏠 القائمة', 'home')]];
  if (!name) {
    return menu.noticeView('القايمة دي قديمة. افتح «📋 الأسئلة» من الأول.', back);
  }
  const qs = (await anyq.list(cur.id)).filter(q => (q.l || parse.DEFAULT_GROUP) === name && !q.hidden);
  let n = 0;
  for (const q of qs) {
    try { await anyq.hide(q.i); n++; } catch (e) { /* نكمل */ }
  }
  return menu.noticeView([
    '🗑️ <b>اتحذفت مجموعة «' + esc(clip(name, 50)) + '»</b>',
    'اتخبى ' + n + ' سؤال من الموقع والاختبارات الجديدة.',
    'الأصلية والمضافة كلهم بيرجعوا من «🙈 المخفية».',
    'نتايج المتصدرين والإحصائيات زي ما هي.'
  ].join('\n'), [
    [menu.btn('🙈 المخفية', 'blh:0'), menu.btn('📋 المجموعات', 'list:0')],
    [menu.btn('🏠 القائمة', 'home')]
  ]);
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
    return menu.noticeView('⚠️ المادة <code>' + esc(id) + '</code> مش موجودة خلاص.\nيمكن اتحذفت قبل كده، شوف «🗂️ المواد المحذوفة».', [
      [menu.btn('🗂️ المواد المحذوفة', 'dsubdel:0'), menu.btn('🧹 حذف مادة', 'delpick:0')],
      [menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  // الحذف = المادة نفسها تختفي. أسئلتها بتفضل زي ما هي، ومش بنخفيها هنا،
  // عشان لو رجّعتها ترجع بنفس حالتها. بنسجّل بس اللي كان مخفي وقت الحذف
  // عشان لو جاي من نسخة قديمة (كانت بتخفي الأسئلة) ترجع ظاهرة مع الاسترجاع.
  const qs = await anyq.list(found.id);
  const vis = qs.filter(q => !q.hidden).length;
  const hid = qs.filter(q => q.hidden).map(q => q.i);
  // نتايج المادة بتتشال من المتصدرين والإحصائيات كمان، وبنحتفظ بصورة منها
  // عشان ترجع زي ما هي لو رجّعت المادة.
  let stats = null;
  try { stats = await purge.takeSubjectStats(found.id, found.name, qs.map(q => q.i)); } catch (e) { stats = null; }
  await subjects.markDeleted(found.id, { hid: hid, stats: stats });
  await store.del(PENDING_KEY);
  const rest = await subjects.list();
  const cur = await subjects.current();

  const lines = [
    '🗑️ <b>اتحذفت مادة «' + esc(found.name) + '»</b> (' + esc(found.id) + ')',
    'المادة اختفت من الموقع ومن كل قوايم البوت.',
    'أسئلتها (' + vis + ') مش هتظهر للطلبة، ومحفوظة زي ما هي.',
    'ونتايجها اتشالت من المتصدرين والإحصائيات، ومحفوظة معاها عشان ترجع لو رجّعتها.'
  ];
  if (hid.length) lines.push('وفيها ' + hid.length + ' سؤال كان مخفي، ويرجع ظاهر مع الاسترجاع.');
  lines.push('');
  if (!rest.length) {
    lines.push('مفيش مواد تانية دلوقتي. اعمل مادة بأمر <code>/subject الاسم</code>، أو رجّع مادة من «🗂️ المواد المحذوفة».');
  } else {
    lines.push('المادة الحالية بقت «' + esc(cur.name) + '».');
  }
  lines.push('غلط؟ زرار «↩️ رجّع المادة» بيرجّعها بأسئلتها في أي وقت.');
  return menu.noticeView(lines.join('\n'), [
    [menu.btn('↩️ رجّع المادة', 'dsubun:' + found.id)],
    [menu.btn('🗂️ المواد المحذوفة', 'dsubdel:0'), menu.btn('🏠 القائمة', 'home')]
  ]);
}

/** شاشة المواد المحذوفة: كل واحدة بعدد أسئلتها. */
async function deletedScreen(page) {
  const recs = await subjects.deletedAll();
  const list = [];
  for (const r of recs) {
    let count = 0, hidden = 0;
    try {
      const qs = await anyq.list(r.id);
      count = qs.filter(q => !q.hidden).length;
      hidden = qs.filter(q => q.hidden).length;
    } catch (e) { count = 0; }
    list.push({ id: r.id, name: r.name || r.id, builtin: !!r.builtin, count: count, hidden: hidden });
  }
  list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
  return menu.deletedSubjectsView({ list, page: Number(page) || 0 });
}

/** الاسترجاع نفسه: المادة ترجع، وأسئلتها اللي كانت مخفية ترجع ظاهرة. */
async function restoreCore(rec) {
  await subjects.undelete(rec.id);
  let back = 0;
  try { back = await anyq.unhideMany(rec.hid || []); } catch (e) { back = 0; }
  try { await purge.putSubjectStats(rec.stats); } catch (e) { /* نكمل */ }
  return back;
}

/** استرجاع مادة محذوفة بضغطة: المادة ترجع، وأسئلتها اللي كانت مخفية ترجع ظاهرة. */
async function restoreOne(ref) {
  const key = String(ref == null ? '' : ref).trim().toLowerCase();
  const recs = await subjects.deletedAll();
  const rec = recs.find(x => String(x.id).toLowerCase() === key || String(x.name || '').toLowerCase() === key);
  if (!rec) {
    return menu.noticeView('مفيش مادة محذوفة بالرقم أو الاسم ده.\nشوف القايمة من «🗂️ المواد المحذوفة».', [
      [menu.btn('🗂️ المواد المحذوفة', 'dsubdel:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const back = await restoreCore(rec);
  try { await subjects.setCurrent(rec.id); } catch (e) { /* نكمل */ }
  const subj = (await subjects.find(rec.id)) || { id: rec.id, name: rec.name };
  let vis = 0;
  try { vis = (await anyq.list(subj.id)).filter(q => !q.hidden).length; } catch (e) { vis = 0; }

  const lines = [
    '↩️ <b>رجعت مادة «' + esc(subj.name) + '»</b> (' + esc(subj.id) + ')',
    'ظاهرة تاني للطلبة وفي قوايم البوت، وفيها ' + vis + ' سؤال.',
    back ? 'ورجع ' + back + ' سؤال كان مخفي ظاهر تاني.' : '',
    'ورجعت نتايجها في المتصدرين والإحصائيات.',
    'وبقت هي المادة الحالية.',
    'هتظهر في الموقع خلال ثواني.'
  ].filter(Boolean);
  return menu.noticeView(lines.join('\n'), [
    [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🗂️ المحذوفة', 'dsubdel:0')],
    [menu.btn('🏠 القائمة', 'home')]
  ]);
}

async function deleteQuestion(id) {
  const q = await anyq.find(id);
  if (!q) {
    return menu.noticeView('مفيش سؤال بالرقم <code>' + esc(id) + '</code>.\nيمكن اتحذف قبل كده.', [
      [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const subj = await subjects.find(q.sub || 's1');
  const subjName = subj ? subj.name : (q.sub || 's1');
  // الأصلي مش بيتشال من questions.js، فالحذف منه = إخفاء (وبيرجع)
  if (q.builtin) {
    await anyq.hide(id);
    return menu.noticeView([
      '🙈 <b>اتخبى السؤال <code>' + esc(id) + '</code></b> من مادة <b>' + esc(subjName) + '</b>',
      esc(clip(q.q, 90)),
      '',
      'أصله في <code>questions.js</code>، فمش بيتشال من الملف.',
      'مش هيظهر للطلبة، ونتايجه القديمة في المتصدرين والإحصائيات زي ما هي.',
      'ترجّعه من «🙈 المخفية» في أي وقت.'
    ].join('\n'), [
      [menu.btn('🙈 المخفية', 'blh:0'), menu.btn('📋 المجموعات', 'list:0')],
      [menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const gone = await custom.remove(id);
  if (!gone) {
    return menu.noticeView('مفيش سؤال بالرقم <code>' + esc(id) + '</code>.\nيمكن اتحذف قبل كده.', [
      [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  return menu.noticeView('🗑️ اتحذف السؤال <code>' + esc(id) + '</code> من مادة <b>' +
    esc(subjName) + '</b>:\n' + esc(clip(gone.q, 90)), [
    [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
  ]);
}

async function undoBatch() {
  // الأحدث: حذف اتسجل في DEL_SNAP ولا دفعة إضافة؟ اللي أحدث هو اللي يترجع.
  let del = null;
  try { del = JSON.parse((await store.get(act.DEL_SNAP_KEY)) || 'null'); } catch (e) { del = null; }
  if (del && Array.isArray(del.items) && del.items.length) {
    let batchAt = 0;
    try {
      const b = JSON.parse((await store.get(store.KEY.batch)) || 'null');
      const m = b && /^b([0-9a-z]+)$/.exec(String(b.id || ''));
      if (m) batchAt = parseInt(m[1], 36) || 0;
    } catch (e) { batchAt = 0; }
    if (Number(del.at || 0) > batchAt) {
      const back = await custom.restoreMany(del.items);
      try { await anyq.unhideMany(del.hid || []); } catch (e) { /* نكمل */ }
      await store.del(act.DEL_SNAP_KEY);
      return menu.noticeView('↩️ رجعت <b>' + menu.countLabel(back) + '</b> اتحذفوا آخر مرة.', [
        [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
      ]);
    }
  }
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

async function restoreLegacy() {
  let snap = null;
  try { snap = JSON.parse((await store.get(UNDO_KEY)) || 'null'); } catch (e) { snap = null; }
  if (snap && snap.sub && Array.isArray(snap.hidden)) {
    let n = 0;
    for (const id of snap.hidden) {
      try { await anyq.unhide(id); n++; } catch (e) { /* نكمل */ }
    }
    await store.del(UNDO_KEY);
    return menu.noticeView('↩️ رجع ' + n + ' سؤال لمادة <b>' + esc(snap.sub.name) + '</b>.\nالأسئلة ظاهرة للطلبة تاني.', [
      [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  if (!snap || !snap.sub) {
    return menu.noticeView('مفيش مواد محذوفة دلوقتي.\nلما تحذف مادة هتلاقيها في «🗂️ المواد المحذوفة»، وترجّعها من هناك في أي وقت.', [
      [menu.btn('🗂️ المواد المحذوفة', 'dsubdel:0')],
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

async function findDeleted(ref) {
  const key = String(ref == null ? '' : ref).trim().toLowerCase();
  if (!key) return null;
  const recs = await subjects.deletedAll();
  return recs.find(x => String(x.id).toLowerCase() === key || String(x.name || '').toLowerCase() === key) || null;
}

async function resolveSubject(parsed) {
  if (parsed.subject) {
    // مادة محذوفة بنفس الاسم؟ بنرجّعها بأسئلتها بدل ما نعمل واحدة جديدة فاضية
    const gone = await findDeleted(parsed.subject);
    if (gone) {
      await restoreCore(gone);
      await subjects.setCurrent(gone.id);
      return { subject: await subjects.current(), created: false, restored: true };
    }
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
  if (!subj || subj.none) {
    await reply(token, chatId, 'مفيش مواد دلوقتي، فمش عارف أحفظ الأسئلة فين.\n' +
      'اعمل مادة بأمر <code>/subject الاسم</code>، أو رجّع مادة من «🗂️ المواد المحذوفة».', menu.kb([
      [menu.btn('🗂️ المواد المحذوفة', 'dsubdel:0')],
      [menu.btn('🎛️ لوحة التحكم', 'home')]
    ]));
    return;
  }
  // المجموعة اللي اختارها من «➕ إضافة أسئلة» بتتحط على الأسئلة اللي
  // مفيهاش مجموعة صريحة. سطر # جوه الرسالة بيكسب عليها.
  if (parsed.forceGroup) {
    parsed.questions.forEach(q => {
      if (!q.l || q.l === parse.DEFAULT_GROUP) q.l = parsed.forceGroup;
    });
  }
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

async function importDocument(token, msg, chatId, opts) {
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
  await act.rememberFile(doc.file_id, name);
  const info = await tg(token, 'getFile', { file_id: doc.file_id });
  const r = await fetch(API + '/file/bot' + token + '/' + info.file_path, { signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('download_failed');
  const text = await r.text();
  const parsed = ext === 'json' ? parse.parseJSONQuestions(text) : parse.parseText(text);
  // من الكابشن: «ارفع مادة باسم Scientific Thinking»
  if (opts && opts.subject) parsed.subject = String(opts.subject).slice(0, 60);
  if (opts && opts.group) parsed.forceGroup = String(opts.group).slice(0, 80);
  await storeQuestions(parsed, chatId, token);
}

/* يرفع آخر ملف اتبعت (لأداة import_file) */
async function importLastFile(token, chatId, args) {
  const rec = await act.lastFile();
  if (!rec) {
    return menu.noticeView('مفيش ملف قريب أرفعه. ابعت الملف الأول (JSON أو نص)، وبعدها قوللي ينزل فين.', [
      [menu.btn('➕ إضافة أسئلة', 'add'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  await importDocument(token, { document: { file_id: rec.id, file_name: rec.name } }, chatId, {
    subject: (args && args.subject) || '',
    group: (args && args.group) || ''
  });
  return null;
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
    const gone = await findDeleted(arg);
    if (gone) {
      const back = await restoreCore(gone);
      await subjects.setCurrent(gone.id);
      const v0 = await homeView();
      v0.text = '↩️ «' + esc(gone.name) + '» كانت محذوفة، فرجّعتها بأسئلتها.' +
        (back ? ' ورجع ' + back + ' سؤال كان مخفي ظاهر.' : '') + '\n\n' + v0.text;
      await reply(token, chatId, v0.text, v0.keyboard);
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
    const v = await groupsScreen(0);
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
    const qs = (await anyq.list(found.id)).filter(q => !q.hidden);
    await setPending({ id: found.id, name: found.name, at: Date.now() });
    const v = menu.confirmSubjectView(found, qs.length);
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'cancel') {
    await store.del(PENDING_KEY);
    try { await act.clearPending(); } catch (e) { /* نكمل */ }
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
    if (arg) {
      const v = await restoreOne(arg);
      await reply(token, chatId, v.text, v.keyboard);
      return;
    }
    const recs = await subjects.deletedAll();
    if (recs.length) {
      const v = await deletedScreen(0);
      await reply(token, chatId, v.text, v.keyboard);
      return;
    }
    const v = await restoreLegacy();
    await reply(token, chatId, v.text, v.keyboard);
    return;
  }

  if (cmd === 'deleted') {
    const v = await deletedScreen(0);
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
      const qs = (await anyq.list(found.id)).filter(q => !q.hidden);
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
      await show(token, chatId, messageId, await groupsScreen(Number(arg) || 0));
      return;
    }

    if (head === 'gl') {
      const parts = String(arg).split(':');
      const r = await groupScreen(Number(parts[0]) || 0, Number(parts[1]) || 0);
      await answer(r.gone ? 'القايمة قديمة، فتحتها من الأول.' : '', !!r.gone);
      await show(token, chatId, messageId, r.view);
      return;
    }

    if (head === 'blh') {
      await answer('');
      await show(token, chatId, messageId, await hiddenScreen(Number(arg) || 0));
      return;
    }

    if (head === 'gdel') {
      const cur = await subjects.current();
      const list = await savedGroups(cur.id);
      const name = list ? list[Number(arg)] : null;
      if (!name) {
        await answer('القايمة قديمة، فتحتها من الأول.', true);
        await show(token, chatId, messageId, await groupsScreen(0));
        return;
      }
      const qs = (await anyq.list(cur.id)).filter(q => (q.l || parse.DEFAULT_GROUP) === name && !q.hidden);
      await answer('');
      await show(token, chatId, messageId, menu.confirmGroupView({
        group: name, index: Number(arg) || 0, count: qs.length,
        builtin: qs.filter(q => q.builtin).length
      }));
      return;
    }

    if (head === 'gdelok') {
      const view = await hideGroup(Number(arg) || 0);
      await answer('اتحذفت.');
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'hideq') {
      const q = await anyq.find(Number(arg));
      if (!q) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await groupsScreen(0));
        return;
      }
      if (q.hidden) {
        await answer('السؤال مخفي خلاص.', true);
        await show(token, chatId, messageId, menu.cardView(q, await subjects.find(q.sub || 's1')));
        return;
      }
      await answer('');
      await show(token, chatId, messageId, menu.confirmHideView(q, 'q:' + q.i));
      return;
    }

    if (head === 'hideok') {
      const id = Number(arg);
      const q = await anyq.hide(id);
      if (!q) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await groupsScreen(0));
        return;
      }
      await answer('اتخبى.');
      const subj = await subjects.find(q.sub || 's1');
      const card = menu.cardView(q, subj);
      card.text = '🙈 <b>اتخبى السؤال <code>' + esc(id) + '</code></b> — مش هيظهر للطلبة، ونتايجه القديمة زي ما هي.\n\n' + card.text;
      await show(token, chatId, messageId, card);
      return;
    }

    if (head === 'unhide') {
      const id = Number(arg);
      const q = await anyq.unhide(id);
      if (!q) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await hiddenScreen(0));
        return;
      }
      await answer('رجّعته.');
      const subj = await subjects.find(q.sub || 's1');
      const card = menu.cardView(q, subj);
      card.text = '✅ <b>السؤال <code>' + esc(id) + '</code> رجع</b> — هيظهر للطلبة تاني.\n\n' + card.text;
      await show(token, chatId, messageId, card);
      return;
    }

    if (head === 'dellist') {
      await answer('');
      await show(token, chatId, messageId, await listView(Number(arg) || 0, 'del'));
      return;
    }

    if (head === 'del') {
      const id = Number(arg);
      const q = await anyq.find(id);
      if (!q) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await listView(0, 'del'));
        return;
      }
      await answer('');
      await show(token, chatId, messageId, q.builtin ? menu.confirmHideView(q) : menu.confirmQuestionView(q));
      return;
    }

    if (head === 'delok') {
      const view = await deleteQuestion(Number(arg));
      await answer('اتحذف.');
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'aidelok' || head === 'aidelno') {
      await answer('');
      if (head === 'aidelno') {
        await act.clearPending();
        await show(token, chatId, messageId, menu.noticeView('تمام، مفيش حاجة اتشالت.'));
        return;
      }
      const p = await act.getPending();
      const view = p ? await act.runDelete(p) : menu.noticeView('مفيش حذف مستني تأكيد.');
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
      const view = await restoreLegacy();
      await answer('');
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'dsubdel') {
      await answer('');
      await show(token, chatId, messageId, await deletedScreen(Number(arg) || 0));
      return;
    }

    if (head === 'dsubun') {
      const view = await restoreOne(arg);
      await answer('رجعت.');
      await show(token, chatId, messageId, view);
      return;
    }

    if (head === 'q') {
      const card = await manage.cardFor(Number(arg));
      if (!card) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await groupsScreen(0));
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
      const q = await anyq.find(Number(arg));
      if (!q) {
        await answer('السؤال ده مش موجود خلاص.', true);
        await show(token, chatId, messageId, await groupsScreen(0));
        return;
      }
      await answer('');
      await show(token, chatId, messageId, q.builtin ? menu.confirmHideView(q) : menu.confirmQuestionView(q, 'q:' + q.i));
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
/*  المساعد الذكي — لصاحب الموقع بس                                   */
/* ------------------------------------------------------------------ */

/* رسالة عادية ولا محاولة إضافة أسئلة؟
   أي علامة من علامات الصيغة (# محاضرة، @ مادة، Q:، ANS:، WHY:، أو سطرين
   اختيارات زي A) B)) بتخليها محاولة إضافة. غير كده بتروح للمساعد. */
function looksLikeQuestions(text, parsed) {
  if (parsed && parsed.questions && parsed.questions.length) return true;
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  let opts = 0;
  for (const l of lines) {
    if (/^(q|question|س|سؤال|السؤال)\s*[:：.)\-]/i.test(l)) return true;
    if (/^(ans|answer|الإجابة|الاجابة|جواب|الجواب)\s*[:：.)\-]/i.test(l)) return true;
    if (/^(why|explain|explanation|شرح|الشرح|التفسير)\s*[:：.)\-]/i.test(l)) return true;
    if (/^#/.test(l) || /^@/.test(l)) return true;
    if (/^([a-hA-H]|[أ-ي])\s*[).:：\-]\s*\S/.test(l)) opts++;
  }
  return opts >= 2;
}

/* صورة سريعة من الموقع تتحط للمساعد كبيانات */
async function siteSnapshot() {
  const out = {};
  try {
    const cur = await subjects.current();
    out.subject = cur && cur.name;
    try { out.total = (await anyq.visible(cur.id)).length; } catch (e) { /* ignore */ }
  } catch (e) { /* ignore */ }
  try { out.subjects = (await subjects.list()).length; } catch (e) { /* ignore */ }
  try { out.online = await live.online(); } catch (e) { /* ignore */ }
  try { out.paused = await live.paused(); } catch (e) { /* ignore */ }
  return out;
}

/* الأدوات اللي المساعد بيستخدمها عشان ينفّذ: كلها دوال موجودة أصلاً فوق. */
function aiIO(token, chatId) {
  return {
    importFile: args => importLastFile(token, chatId, args),
    undo: () => undoBatch(),
    deleteSubject: id => deleteSubject(id)
  };
}

/* بيرد على رسالة عادية من المدير. أي فشل = سطر عربي واضح، ومفيش رسالة إنجليزي. */
async function askAI(token, chatId, text) {
  if (!ai.configured()) {
    await reply(token, chatId, ai.MESSAGES.no_key);
    await handleCommand(token, chatId, '/help');
    return;
  }
  if (String(text).length > ai.MAX_IN) {
    await reply(token, chatId, ai.MESSAGES.long);
    return;
  }
  let ctx = null;
  try { ctx = await siteSnapshot(); } catch (e) { ctx = null; }
  const out = await ai.plan(text, ctx);
  if (!out.ok) {
    // لو نداء الأدوات نفسه فشل (موديل مش بيقبل tools مثلًا)، نرد نص عادي
    if (out.code === 'blocked' || out.code === 'busy' || out.code === 'empty') {
      try {
        const plain = await ai.ask(text, ctx);
        if (plain.ok && plain.text) { await reply(token, chatId, esc(String(plain.text).slice(0, 3500))); return; }
      } catch (e) { /* نكمل برسالة الخطأ */ }
    }
    await reply(token, chatId, ai.MESSAGES[out.code] || ai.MESSAGES.busy);
    return;
  }
  if (out.call) {
    let v = null;
    try {
      v = await act.run(out.call, aiIO(token, chatId));
    } catch (e) {
      v = menu.noticeView('حصلت مشكلة وأنا بنفّذ الطلب. جرّب تاني، أو استخدم الأمر من /help.');
    }
    if (v && v.text) await reply(token, chatId, v.text, v.keyboard);
    return;
  }
  let body = String(out.text || '').trim();
  if (!body) { await reply(token, chatId, ai.MESSAGES.empty); return; }
  if (body.length > 3500) body = body.slice(0, 3480).trim() + '…';
  await reply(token, chatId, esc(body));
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
      let opts = null;
      const cap = String(msg.caption || '').trim();
      if (cap && ai.configured()) {
        let ctx = null;
        try { ctx = await siteSnapshot(); } catch (e) { ctx = null; }
        const out = await ai.plan(cap, ctx);
        if (out.ok && out.call && (out.call.name === 'import_file' || out.call.name === 'set_subject')) {
          const a = out.call.args || {};
          opts = { subject: String(a.subject || a.name || ''), group: String(a.group || '') };
        }
      }
      await importDocument(token, msg, chatId, opts);
    } else if (msg.text) {
      const text = String(msg.text);
      if (text.length > MAX_TEXT) {
        await reply(token, chatId, 'الرسالة طويلة أوي. قسّمها على رسالتين، أو ابعتها كملف.');
      } else if (text.trim().startsWith('/')) {
        await manage.clearPending();
        await handleCommand(token, chatId, text);
      } else {
        const conf = await act.confirm(text, aiIO(token, chatId));
        if (conf.handled) {
          await reply(token, chatId, conf.view.text, conf.view.keyboard);
          res.status(200).json({ ok: true });
          return;
        }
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
          if (looksLikeQuestions(text, parsed)) {
            await storeQuestions(parsed, chatId, token);
          } else {
            // مش أمر ومش أسئلة: المساعد الذكي بيرد (للأدمن بس، اللي وصل هنا أصلاً)
            await askAI(token, chatId, text);
          }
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
