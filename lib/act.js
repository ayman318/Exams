'use strict';

/**
 * lib/act.js — تنفيذ أدوات المساعد الذكي.
 *
 * lib/ai.js بيقترح «نداء أداة» (اسم + وسائط)، والملف ده بينفذه بنفس دوال
 * الأوامر الموجودة (subjects / custom / anyq / manage) — مفيش تنفيذ تاني.
 *
 * الحذف مش بيتنفذ من الأداة: الأداة بتقترح، والبوت بيوري العدد والعيّنة
 * ويستنى «أيوه». وكل حذف بيتسجل في DEL_SNAP_KEY عشان /تراجع يرجّعه.
 */

const store = require('./store.js');
const custom = require('./custom.js');
const anyq = require('./anyq.js');
const subjects = require('./subjects.js');
const live = require('./live.js');
const parse = require('./parse.js');
const menu = require('./menu.js');

const LAST_FILE_KEY = 'quiz:bot:lastfile';   // آخر ملف اتبعت (٣٠ دقيقة)
const AI_DEL_KEY = 'quiz:bot:aidel';         // حذف مقترح مستني تأكيد
const DEL_SNAP_KEY = 'quiz:cq:del';          // آخر حذف، لـ/تراجع
const FILE_TTL = 1800;
const DEL_TTL = 900;

const esc = menu.esc;
const clip = parse.clip;

const YES = ['ايوه', 'ايوة', 'ايوا', 'نعم', 'احذف', 'احذفهم', 'امسح', 'شيل', 'اكد', 'تاكيد', 'تمام', 'ماشي', 'اوك', 'ok', 'yes', 'y', 'delete', 'confirm'];
const NO = ['لا', 'بلاش', 'الغاء', 'الغي', 'كنسل', 'استنى', 'مش دلوقتي', 'no', 'n', 'cancel'];

function norm(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/[\u0640\u064B-\u0652\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\w\u0621-\u064a ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function str(v, max) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 80);
}

/* ------------------------------------------------------------------ */
/*  آخر ملف                                                            */
/* ------------------------------------------------------------------ */

async function rememberFile(fileId, name) {
  if (!fileId) return;
  try {
    await store.set(LAST_FILE_KEY, JSON.stringify({
      id: String(fileId), name: str(name, 120), t: Date.now()
    }), { ex: FILE_TTL });
  } catch (e) { /* مش حاجز */ }
}

async function lastFile() {
  let rec = null;
  try { rec = JSON.parse((await store.get(LAST_FILE_KEY)) || 'null'); } catch (e) { rec = null; }
  if (!rec || !rec.id) return null;
  if (Date.now() - Number(rec.t || 0) > FILE_TTL * 1000) return null;
  return rec;
}

/* ------------------------------------------------------------------ */
/*  الحذف المقترح                                                      */
/* ------------------------------------------------------------------ */

async function getPending() {
  let p = null;
  try { p = JSON.parse((await store.get(AI_DEL_KEY)) || 'null'); } catch (e) { p = null; }
  if (!p) return null;
  if (p.kind === 'subject') return p.id ? p : null;
  return Array.isArray(p.ids) && p.ids.length ? p : null;
}

async function setPending(p) {
  return store.set(AI_DEL_KEY, JSON.stringify(p), { ex: DEL_TTL });
}

async function clearPending() {
  return store.del(AI_DEL_KEY);
}

/** بيرجّع الأسئلة اللي المستخدم بيشاور عليها (مادة/مجموعة/أرقام). */
async function pick(call) {
  const a = (call && call.args) || {};
  const subj = a.subject ? await subjects.find(a.subject) : await subjects.current();
  if (!subj || subj.none) return { error: 'مفيش مواد دلوقتي.' };
  let list = await anyq.list(subj.id);
  const group = str(a.group, 80);
  if (group) {
    list = list.filter(q => norm(q.l || parse.DEFAULT_GROUP) === norm(group));
  }
  const ids = Array.isArray(a.ids) ? a.ids.map(Number).filter(n => n) : [];
  if (ids.length) {
    const want = new Set(ids);
    list = list.filter(q => want.has(Number(q.i)));
  }
  return { subject: subj, list: list, group: group };
}

async function proposeDelete(call) {
  const a = (call && call.args) || {};
  const ids0 = Array.isArray(a.ids) ? a.ids.filter(n => Number(n)) : [];
  // «احذف الأسئلة دي» من غير مادة ولا مجموعة ولا أرقام = طلب واسع أوي: نسأل الأول
  if (!str(a.subject, 60) && !str(a.group, 80) && !ids0.length) {
    return menu.noticeView('تحذف أنهي أسئلة بالظبط؟\nقوللي اسم المجموعة (مثلًا «Creativity»)، أو ابعت أرقام الأسئلة.\nمش هحذف حاجة من غير ما أحددها معاك.', [
      [menu.btn('📋 المجموعات', 'list:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const picked = await pick(call);
  if (picked.error) return menu.noticeView(picked.error);
  const qs = picked.list;
  if (!qs.length) {
    return menu.noticeView('مفيش أسئلة مطابقة لطلبك في مادة <b>' + esc(picked.subject.name) + '</b>.\n' +
      'قوللي اسم المجموعة بالظبط، أو ابعت الأرقام.', [
      [menu.btn('📋 المجموعات', 'list:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const ids = qs.map(q => Number(q.i));
  await setPending({ kind: 'questions', ids: ids, sub: picked.subject.id, name: picked.subject.name, group: picked.group, t: Date.now() });
  const hidden = qs.filter(q => q.builtin).length;
  const lines = [
    '⚠️ هحذف ' + menu.countLabel(qs.length) + ' من «' + esc(picked.group || picked.subject.name) + '»',
    '• ' + esc(clip(qs[0].q, 60))
  ];
  if (hidden) lines.push('منهم ' + hidden + ' من بنك الدكتور هيتخبوا مش هيتشالوا.');
  lines.push('أكد بـ«أيوه»؟');
  return menu.noticeView(lines.join('\n'), [
    [menu.btn('✅ أيوه احذف', 'aidelok'), menu.btn('❌ لا', 'aidelno')]
  ]);
}

/** حذف مادة: بيقترح بس، والبوت بيستنى تأكيد. */
async function proposeDeleteSubject(call) {
  const a = (call && call.args) || {};
  const nm = str(a.subject || a.name, 60);
  if (!nm) return menu.noticeView('تحذف أنهي مادة؟ اكتب اسمها.');
  const found = await subjects.find(nm);
  if (!found) {
    const list = await subjects.list();
    return menu.noticeView('مفيش مادة اسمها «' + esc(nm) + '».\nالمواد: ' +
      esc(list.map(x => x.name).join(' · ').slice(0, 300)), [
      [menu.btn('📚 المواد', 'subs:0'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }
  const qs = await anyq.list(found.id);
  const vis = qs.filter(q => !q.hidden).length;
  await setPending({ kind: 'subject', id: found.id, name: found.name, ids: [], t: Date.now() });
  return menu.noticeView('⚠️ هحذف مادة «' + esc(found.name) + '» و' + menu.countLabel(vis) + ' معاها.\n' +
    'هتختفي من الموقع، وترجّعها من «المواد المحذوفة».\nأكد بـ«أيوه»؟', [
    [menu.btn('✅ أيوه احذف', 'aidelok'), menu.btn('❌ لا', 'aidelno')]
  ]);
}

/** بينفّذ الحذف المؤكد ويسجّل نسخة لـ/تراجع. */
async function runDelete(pending) {
  const ids = (pending.ids || []).map(Number);
  const subjId = pending.sub || 's1';
  const items = [];
  let hidden = 0;
  for (const id of ids) {
    const q = await anyq.find(id);
    if (!q) continue;
    if (q.builtin) {
      try { await anyq.hide(id); hidden++; } catch (e) { /* نكمل */ }
    } else {
      const gone = await custom.remove(id);
      if (gone) items.push(gone);
    }
  }
  try {
    await store.set(DEL_SNAP_KEY, JSON.stringify({
      sub: subjId, ids: items.map(q => Number(q.i)), items: items, hid: [], at: Date.now()
    }));
  } catch (e) { /* مش حاجز */ }
  await clearPending();
  return menu.noticeView('🗑️ اتحذف ' + menu.countLabel(items.length + hidden) + ' من «' + esc(pending.group || pending.name || subjId) + '»' +
    (hidden ? ' (منهم ' + hidden + ' اتخبوا).' : '') +
    '\nترجّعهم بـ/تراجع.', [
    [menu.btn('↩️ تراجع', 'undo'), menu.btn('📋 الأسئلة', 'list:0')],
    [menu.btn('🏠 القائمة', 'home')]
  ]);
}

/** رسالة تأكيد/رفض للحذف المقترح. بيرجّع {handled, view}. */
async function confirm(text, io) {
  const p = await getPending();
  if (!p) return { handled: false };
  const n = norm(text);
  if (!n || n.length > 40) return { handled: false };
  if (YES.indexOf(n) > -1) {
    if (p.kind === 'subject') {
      await clearPending();
      if (!io || typeof io.deleteSubject !== 'function') return { handled: true, view: menu.noticeView('مش قادر أحذف المادة دلوقتي.') };
      return { handled: true, view: await io.deleteSubject(p.id) };
    }
    return { handled: true, view: await runDelete(p) };
  }
  if (NO.indexOf(n) > -1) {
    await clearPending();
    return { handled: true, view: menu.noticeView('تمام، مفيش حاجة اتشالت.') };
  }
  return { handled: false };
}

/* ------------------------------------------------------------------ */
/*  الأدوات                                                            */
/* ------------------------------------------------------------------ */

async function run(call, io) {
  const name = String((call && call.name) || '');
  const a = (call && call.args) || {};

  if (name === 'list_subjects') {
    const cur = await subjects.current();
    const list = await subjects.list();
    const lines = ['📚 <b>المواد (' + list.length + ')</b>'];
    list.forEach(s => lines.push((s.id === cur.id ? '• ' : '· ') + '<b>' + esc(s.name) + '</b> <code>' + esc(s.id) + '</code>'));
    return menu.noticeView(lines.join('\n'), [[menu.btn('📚 المواد', 'subs:0'), menu.btn('🏠 القائمة', 'home')]]);
  }

  if (name === 'list_groups') {
    const subj = a.subject ? await subjects.find(a.subject) : await subjects.current();
    if (!subj || subj.none) return menu.noticeView('مفيش مواد دلوقتي.');
    const groups = await anyq.groups(subj.id);
    if (!groups.length) return menu.noticeView('مفيش مجموعات في مادة <b>' + esc(subj.name) + '</b>.');
    const lines = ['🗂️ <b>مجموعات ' + esc(subj.name) + '</b>'];
    groups.forEach(g => lines.push('• <b>' + esc(clip(g.l, 50)) + '</b> — ' + g.n + (g.hidden ? ' (مخفي ' + g.hidden + ')' : '')));
    return menu.noticeView(lines.join('\n'), [[menu.btn('📋 المجموعات', 'list:0'), menu.btn('🏠 القائمة', 'home')]]);
  }

  if (name === 'find_questions') {
    const picked = await pick(call);
    if (picked.error) return menu.noticeView(picked.error);
    const lim = Math.min(Math.max(Number(a.limit) || 8, 1), 15);
    const qs = picked.list.slice(0, lim);
    if (!qs.length) return menu.noticeView('مفيش أسئلة مطابقة.');
    const lines = ['🔎 <b>' + menu.countLabel(picked.list.length) + '</b> في <b>' + esc(picked.subject.name) + '</b>'];
    qs.forEach(q => lines.push('• <code>' + esc(q.i) + '</code> ' + esc(clip(q.q, 70))));
    if (picked.list.length > qs.length) lines.push('• وفيه ' + (picked.list.length - qs.length) + ' كمان.');
    return menu.noticeView(lines.join('\n'), [[menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]]);
  }

  if (name === 'set_subject') {
    const nm = str(a.name, 60);
    if (!nm) return menu.noticeView('محتاج اسم المادة.');
    const gone = await subjects.deletedAll();
    const back = gone.find(x => norm(x.name) === norm(nm) || norm(x.id) === norm(nm));
    if (back) {
      await subjects.undelete(back.id);
      await subjects.setCurrent(back.id);
      return menu.noticeView('↩️ «' + esc(back.name) + '» كانت محذوفة، فرجّعتها.');
    }
    const made = await subjects.create(nm);
    if (made.error) return menu.noticeView('الاسم مش واضح. جرّب تاني.');
    await subjects.setCurrent(made.subject.id);
    return menu.noticeView((made.existed
      ? '✅ المادة <b>' + esc(made.subject.name) + '</b> (' + esc(made.subject.id) + ') بقت هي الحالية.'
      : '🆕 عملت مادة جديدة: <b>' + esc(made.subject.name) + '</b> (' + esc(made.subject.id) + ')'), [
      [menu.btn('➕ إضافة أسئلة', 'add'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }

  if (name === 'import_file') {
    if (!io || typeof io.importFile !== 'function') return menu.noticeView('مش قادر أستورد دلوقتي.');
    return io.importFile({ subject: str(a.subject, 60), group: str(a.group, 80) });
  }

  if (name === 'rename_group') {
    const subj = a.subject ? await subjects.find(a.subject) : await subjects.current();
    if (!subj || subj.none) return menu.noticeView('مفيش مواد دلوقتي.');
    const from = str(a.from, 80);
    const to = str(a.to, 80);
    if (!from || !to) return menu.noticeView('محتاج اسم المجموعة القديم والجديد.');
    const n = await custom.renameLecture(subj.id, from, to);
    if (!n) return menu.noticeView('مفيش مجموعة اسمها <b>' + esc(from) + '</b> في مادة <b>' + esc(subj.name) + '</b>.');
    return menu.noticeView('✅ <b>' + esc(from) + '</b> بقت <b>' + esc(to) + '</b> (' + menu.countLabel(n) + ').');
  }

  if (name === 'propose_delete' || name === 'propose_delete_group') {
    return proposeDelete(call);
  }

  if (name === 'propose_delete_subject') {
    return proposeDeleteSubject(call);
  }

  if (name === 'set_site') {
    const open = a.open === true || String(a.open).toLowerCase() === 'true';
    const was = await live.paused();
    if (open && !was) return menu.noticeView('الموقع مفتوح أصلاً.');
    if (!open && was) return menu.noticeView('الموقع مقفول أصلاً. قول «افتح الموقع» وأنا أفتحه.');
    await live.setPaused(!open);
    if (!open) {
      let n = 0;
      try { n = await live.online(); } catch (e) { n = 0; }
      return menu.noticeView('⏸️ قفلت الموقع. الطلبة بيشوفوا «الموقع متوقف مؤقتاً»' +
        (n ? '، و' + n + ' فاتحين دلوقتي هيقفلوا لوحدهم.' : '.'), [
        [menu.btn('▶️ افتح الموقع', 'pause'), menu.btn('🏠 القائمة', 'home')]
      ]);
    }
    return menu.noticeView('▶️ فتحت الموقع. الطلبة يدخلوا عادي.', [
      [menu.btn('⏸️ اقفل الموقع', 'pause'), menu.btn('🏠 القائمة', 'home')]
    ]);
  }

  if (name === 'undo_last') {
    return io && typeof io.undo === 'function' ? io.undo() : menu.noticeView('مش قادر أتراجع دلوقتي.');
  }

  return menu.noticeView('الأداة دي مش معروفة.');
}

module.exports = {
  rememberFile, lastFile, confirm, run, runDelete, getPending, clearPending,
  LAST_FILE_KEY, AI_DEL_KEY, DEL_SNAP_KEY
};
