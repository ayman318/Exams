'use strict';

/**
 * lib/menu.js: أزرار لوحة التحكم (inline keyboards) + أسماء الأوامر بالعربي والإنجليزي.
 *
 * كل الدوال هنا بترجع {text, keyboard} من غير أي شبكة ولا تخزين:
 * api/telegram-webhook.js هو اللي بيقرا البيانات وبيبعت وبيعدّل الرسالة.
 */

const { clip } = require('./parse.js');

const PAGE = 8;           // كام مادة / سؤال في الصفحة الواحدة
const PAGE_GROUP = 6;     // كام مجموعة في صفحة اختيار المجموعة

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function btn(text, data) {
  return { text: String(text).slice(0, 60), callback_data: String(data).slice(0, 64) };
}

function kb(rows) {
  return { inline_keyboard: rows };
}

/** «3 أسئلة» / «سؤالين» / «سؤال» عشان النص يبقى عربي سليم. */
function countLabel(n) {
  const v = Number(n) || 0;
  if (v === 1) return '1 سؤال';
  if (v === 2) return 'سؤالين';
  if (v >= 3 && v <= 10) return v + ' أسئلة';
  return v + ' سؤال';
}

function backHome() {
  return [btn('🏠 القائمة', 'home')];
}

/* ------------------------------------------------------------------ */
/*  أوامر: الإنجليزي زي ما هو + أسماء عربية لنفس الأوامر                */
/* ------------------------------------------------------------------ */

/** يوحّد شكل الأمر: يشيل / و @Bot، ويشيل التشكيل والهمزات (أ إ آ → ا، ة → ه، ى → ي). */
function norm(raw) {
  return String(raw == null ? '' : raw)
    .replace(/^\/+/, '')
    .replace(/@\S+$/, '')
    .trim()
    .toLowerCase()
    .replace(/[\u0640\u064B-\u0652\u0670\u06D6-\u06ED]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\s\-]+/g, '_');
}

const ALIASES = {
  /* لوحة التحكم */
  menu: 'menu', start: 'menu', app: 'menu',
  قائمه: 'menu', القائمه: 'menu', لوحه: 'menu', اللوحه: 'menu', منيو: 'menu',
  ابدا: 'menu', بدايه: 'menu', البدايه: 'menu',

  /* مساعدة */
  help: 'help', format: 'help',
  مساعده: 'help', المساعده: 'help', تعليمات: 'help',

  /* المواد */
  subjects: 'subjects', مواد: 'subjects', المواد: 'subjects', كل_المواد: 'subjects', قائمه_المواد: 'subjects',
  subject: 'subject', ماده: 'subject', الماده: 'subject', مادة_جديده: 'subject',
  use: 'use', استخدم: 'use', اختار: 'use', اختر: 'use', اختيار: 'use', غير_الماده: 'use',
  subjectdel: 'subjectdel', delsubject: 'subjectdel', delsub: 'subjectdel',
  حذف_ماده: 'subjectdel', احذف_ماده: 'subjectdel', امسح_ماده: 'subjectdel',
  confirm: 'confirm', تاكيد: 'confirm', اكد: 'confirm', موافق: 'confirm',
  cancel: 'cancel', الغاء: 'cancel', كنسل: 'cancel', لا: 'cancel',
  restore: 'restore', استرجاع: 'restore', استعاده: 'restore', رجع: 'restore',
  deleted: 'deleted', delsubjects: 'deleted',
  محذوفه: 'deleted', المحذوفه: 'deleted', المواد_المحذوفه: 'deleted', مواد_محذوفه: 'deleted',

  /* الأسئلة */
  list: 'list', questions: 'list', الاسئله: 'list', اسئله: 'list', قائمه_الاسئله: 'list',
  del: 'del', delete: 'del', حذف: 'del', احذف: 'del', امسح: 'del',
  undo: 'undo', تراجع: 'undo', الغاء_الدفعه: 'undo', رجع_الدفعه: 'undo',
  lecture: 'lecture', محاضره: 'lecture', المحاضره: 'lecture', قسم: 'lecture'
};

/** بيرجّع اسم الأمر الداخلي (menu / help / subjects …) أو null. */
function command(raw) {
  const n = norm(raw);
  if (!n) return null;
  return ALIASES[n] || null;
}

/* ------------------------------------------------------------------ */
/*  الشاشات                                                            */
/* ------------------------------------------------------------------ */

function homeView(d) {
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const added = Number((d && d.added) || 0);
  const total = Number((d && d.total) || 0);
  const hidden = Number((d && d.hidden) || 0);
  const next = (d && d.next) || '';
  const gone = Number((d && d.deleted) || 0);
  const lines = ['🎛️ <b>لوحة التحكم</b>', ''];
  if (cur.none) {
    lines.push('⚠️ مفيش مواد دلوقتي.');
  } else {
    lines.push('المادة الحالية: <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code>');
    lines.push('أسئلة المادة: <b>' + total + '</b>' + (added ? ' (منهم <b>' + added + '</b> مضاف)' : '') +
      (hidden ? ' · مخفي: <b>' + hidden + '</b>' : ''));
  }
  if (d && d.lecture) lines.push('المحاضرة الحالية: <b>' + esc(clip(d.lecture, 40)) + '</b>');
  if (next) lines.push('المجموعة الجاية (من «➕ إضافة أسئلة»): <b>' + esc(clip(next, 40)) + '</b>');
  lines.push('');
  lines.push('الموقع للطلبة: ' + (d && d.paused
    ? '<b>متوقف مؤقتاً ⏸️</b>، مش قادرين يبدأوا اختبار'
    : '<b>مفتوح ✅</b>'));
  lines.push('فاتحين الموقع دلوقتي: <b>' + Number((d && d.online) || 0) + '</b>');
  lines.push('');
  lines.push('اختار من الأزرار، أو ابعت الأسئلة على طول وهتنزل في المادة الحالية.');
  lines.push('من «📋 الأسئلة» بتفتح المجموعات، وتدوس على أي سؤال تعدّل نصه أو اختياراته أو إجابته أو شرحه، تنقله، تخفيه أو ترجّعه، أو تحذفه — سواء أصلي أو مضاف.');
  if (!Number((d && d.subjectsCount) || 0)) {
    lines.push('');
    lines.push('اعمل مادة بأمر <code>/subject الاسم</code>، أو رجّع مادة من «🗂️ المواد المحذوفة».');
  }
  const rows = [
    [btn('📚 اختيار المادة (' + Number((d && d.subjectsCount) || 0) + ')', 'subs:0')],
    [btn(next ? '➕ إضافة أسئلة · ' + clip(next, 22) : '➕ إضافة أسئلة', 'add'), btn('📋 الأسئلة', 'list:0')],
    [btn('✏️ اسم مجموعة', 'rlmenu'), btn('🧹 حذف مادة', 'delpick:0')],
    [btn('↩️ إلغاء آخر دفعة', 'undo'), btn('👥 مين معايا', 'live')],
    [btn(d && d.paused ? '▶️ فتح الموقع' : '⏸️ إيقاف الموقع', 'pause'), btn('ℹ️ المساعدة', 'help')]
  ];
  if (gone) rows.splice(3, 0, [btn('🗂️ المواد المحذوفة (' + gone + ')', 'dsubdel:0')]);
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

function subjectsView(d) {
  const mode = d && d.mode === 'del' ? 'del' : 'use';
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const counts = (d && d.counts) || {};
  const list = (d && d.list) || [];
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const page = Math.min(Math.max(0, Number((d && d.page) || 0)), pages - 1);
  const slice = list.slice(page * PAGE, page * PAGE + PAGE);

  const rows = [];
  slice.forEach(s => {
    const n = Number(counts[s.id] || 0);
    const mark = s.id === cur.id ? '✅ ' : '';
    const label = mark + s.name + ' · ' + s.id + (n ? ' · ' + countLabel(n) : '');
    rows.push([btn(clip(label, 58), (mode === 'del' ? 'dsub:' : 'use:') + s.id)]);
  });

  if (list.length) {
    const nav = [];
    const pre = mode === 'del' ? 'delpick:' : 'subs:';
    if (page > 0) nav.push(btn('⬅️', pre + (page - 1)));
    if (pages > 1) nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', pre + (page + 1)));
    if (nav.length > 1) rows.push(nav);
  }
  if (mode !== 'del') rows.push([btn('✏️ اسم المادة', 'srn')]);
  const gone = Number((d && d.deleted) || 0);
  if (mode === 'del' && gone) rows.push([btn('🗂️ المواد المحذوفة (' + gone + ')', 'dsubdel:0')]);
  rows.push(backHome());

  const lines = [];
  if (mode === 'del') {
    lines.push('🧹 <b>حذف مادة</b>', '');
    lines.push('اختار المادة اللي عايز تحذفها. هسألك تأكيد الأول، ومفيش حاجة بتتحذف قبل ما تدوس «تأكيد».');
    lines.push('المادة بتختفي من الموقع ومن كل القوايم، وأسئلتها بتفضل محفوظة، وترجّعها بزرار من «🗂️ المواد المحذوفة».');
    if (!list.length) lines.push('', 'مفيش مواد تتحذف دلوقتي. المواد الجديدة بتتعمل بأمر <code>/subject الاسم</code>.');
  } else {
    lines.push('📚 <b>المواد (' + list.length + ')</b>', '');
    lines.push('المادة الحالية: <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code>');
    lines.push('اختار المادة اللي هتشتغل عليها:');
    if (!list.length) lines.push('', 'مفيش مواد لسه. اعمل مادة بأمر <code>/subject الاسم</code>.');
    else lines.push('', 'مادة جديدة؟ اكتب <code>/subject الاسم</code>.');
  }
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

function listView(d) {
  const mode = d && (d.mode === 'del' || d.mode === 'manage') ? d.mode : 'view';
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const qs = (d && d.questions) || [];
  const pages = Math.max(1, Math.ceil(qs.length / PAGE));
  const page = Math.min(Math.max(0, Number((d && d.page) || 0)), pages - 1);
  const end = qs.length - page * PAGE;
  const start = Math.max(0, end - PAGE);
  const slice = qs.slice(start, end).reverse();   // الأحدث الأول

  const lines = [
    '📋 <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code> · ' + qs.length + ' سؤال مضاف',
    ''
  ];

  const rows = [];
  if (!qs.length) {
    lines.push('مفيش أسئلة مضافة في المادة دي لسه.');
    lines.push('ابعت الأسئلة على طول وهتنزل هنا، أو اكتب /help تشوف الصيغة.');
    rows.push([btn('➕ إضافة أسئلة', 'add')]);
  } else {
    lines.push(mode === 'del'
      ? 'دوس على السؤال اللي عايز تحذفه (هيسألك تأكيد الأول):'
      : mode === 'manage'
        ? 'دوس على أي سؤال تفتحه وتعدّل/تنقل/تحذف:'
        : 'آخر ' + slice.length + ' من ' + qs.length + ':');
    lines.push('');
    slice.forEach(q => {
      const t = q.s === 'tf' ? 'صح/خطأ' : q.s === 'mcq' ? 'اختيار' : q.s === 'list' ? 'عدّد' : 'تطبيقي';
      lines.push('<code>' + q.i + '</code> · ' + esc(clip(q.l, 26)) + ' · ' + t);
      lines.push('   ' + esc(clip(q.q, 70)));
      if (mode === 'del') rows.push([btn('🗑️ ' + q.i + ' · ' + clip(q.l, 24), 'del:' + q.i)]);
      if (mode === 'manage') rows.push([btn(q.i + ' · ' + clip(q.l, 24) + ' · ' + typeLabel(q.s), 'q:' + q.i)]);
    });

    const nav = [];
    const pre = mode === 'del' ? 'dellist:' : 'list:';
    if (page > 0) nav.push(btn('⬅️', pre + (page - 1)));
    if (pages > 1) nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', pre + (page + 1)));
    if (nav.length > 1) rows.push(nav);

    if (mode === 'view') rows.push([btn('🗑️ حذف سؤال', 'dellist:0'), btn('➕ إضافة أسئلة', 'add')]);
    if (mode === 'manage') rows.push([btn('➕ إضافة أسئلة', 'add'), btn('✏️ اسم مجموعة', 'rlmenu')]);
    rows.push(backHome());
  }
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/* ------------------------------------------------------------------ */
/*  الشرح اللي فيه أجزاء مفصولة بـ |                                    */
/* ------------------------------------------------------------------ */

const WHY_LABEL = /^([^\s:：][^:：]{0,24})[:：]\s*([\s\S]+)$/;

/**
 * «الترجمة: … | الإجابة: … | الشرح: …» ← أجزاء بلابلها.
 * بيرجع null لو مفيش | (الأسئلة القديمة)، عشان تتطبع زي ما هي.
 */
function whyParts(e) {
  const t = String(e == null ? '' : e);
  if (t.indexOf('|') === -1) return null;
  const parts = t.split(/\s*\|\s*/).map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  return parts.map(p => {
    const m = p.match(WHY_LABEL);
    if (m && m[2].trim()) return { label: m[1].trim(), text: m[2].trim() };
    return { label: '', text: p };
  });
}

/** سطور الشرح للكارت: كل جزء في سطر، والعنوان عريض. */
function whyLines(e) {
  const parts = whyParts(e);
  if (!parts) return null;
  return parts.map(p => (p.label ? '<b>' + esc(p.label) + ':</b> ' : '') + esc(p.text));
}

function letter(i) {
  return ['a', 'b', 'c', 'd', 'e', 'f'][Number(i)] || String(i);
}

function typeLabel(s) {
  return s === 'tf' ? 'صح/خطأ' : s === 'mcq' ? 'اختيار من متعدد' : s === 'list' ? 'عدّد' : 'تطبيقي';
}

function modelText(q) {
  if (!q || !q.m) return 'مفيش';
  if (q.s === 'app') return q.m.map(p => (Array.isArray(p) ? p[0] + ': ' + p[1] : String(p))).join('\n');
  return q.m.map((t, k) => (k + 1) + '. ' + t).join('\n');
}

/** كارت السؤال: كل حاجة عنه + أزرار التعديل والنقل والإخفاء/الحذف. */
function cardView(q, subj) {
  const lines = [];
  const kind = q.builtin ? '📚 من البنك الأصلي' : '➕ مضاف من البوت';
  lines.push('📄 <b>سؤال ' + esc(q.i) + '</b> · ' + typeLabel(q.s) + ' · ' + kind);
  lines.push('المادة: <b>' + esc(subj ? subj.name : (q.sub || 's1')) + '</b>' + (subj ? ' <code>' + esc(subj.id) + '</code>' : ''));
  lines.push('المجموعة: <b>' + esc(q.l || 'أسئلة جديدة') + '</b>');
  if (q.hidden) lines.push('🙈 <b>مخفي</b>: مش ظاهر للطلبة، ونتايجه القديمة زي ما هي.');
  lines.push('');
  lines.push('<b>السؤال</b>');
  lines.push(esc(clip(q.q, 600)));

  if (q.s === 'mcq' && Array.isArray(q.o) && q.o.length) {
    lines.push('');
    lines.push('<b>الاختيارات</b>');
    q.o.forEach((t, k) => {
      const mark = Number(q.a) === k ? ' ✅' : '';
      lines.push(letter(k) + ') ' + esc(clip(t, 300)) + mark);
    });
  }
  if (q.s === 'tf') {
    lines.push('');
    lines.push('<b>الإجابة الصح:</b> ' + (q.a === 'T' ? 'صح (True) ✅' : 'خطأ (False) ✅'));
  } else if (q.s === 'mcq' && Array.isArray(q.o) && q.o[q.a] != null) {
    lines.push('');
    lines.push('<b>الإجابة الصح:</b> ' + letter(q.a) + ') ' + esc(clip(q.o[q.a], 300)));
  } else if (q.m) {
    lines.push('');
    lines.push('<b>الإجابة النموذجية</b>');
    lines.push('<code>' + esc(modelText(q)) + '</code>');
  }

  lines.push('');
  const why = q.e ? whyLines(q.e) : null;
  if (!q.e) lines.push('<b>الشرح:</b> <i>مفيش</i>');
  else if (!why) lines.push('<b>الشرح:</b> ' + esc(clip(q.e, 400)));
  else {
    lines.push('<b>الشرح:</b>');
    why.forEach(l => lines.push(l));
  }

  const rows = [
    [btn('✏️ نص السؤال', 'qe:' + q.i + ':t'), btn('💬 الشرح', 'qe:' + q.i + ':x')]
  ];
  if (q.s === 'mcq') rows.push([btn('🔤 الاختيارات', 'qe:' + q.i + ':o'), btn('✅ الإجابة', 'qe:' + q.i + ':a')]);
  else rows.push([btn('✅ الإجابة', 'qe:' + q.i + ':a')]);
  rows.push([btn('🏷️ المجموعة', 'qe:' + q.i + ':l'), btn('🔀 نقل لمادة', 'qm:' + q.i)]);
  if (q.hidden) rows.push([btn('↩️ رجّع السؤال', 'unhide:' + q.i), btn('📋 المجموعات', 'list:0')]);
  else if (q.builtin) rows.push([btn('🙈 إخفاء', 'hideq:' + q.i), btn('📋 المجموعات', 'list:0')]);
  else rows.push([btn('🙈 إخفاء', 'hideq:' + q.i), btn('🗑️ حذف', 'qd:' + q.i)]);
  rows.push([btn('⬅️ القائمة', 'list:0'), btn('🏠 الرئيسية', 'home')]);
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/** شاشة سؤال بانتظار رد: العنوان + الشرح، وزرار إلغاء بيرجع للحقل اللي قبله. */
function promptView(title, body, cancel) {
  return {
    text: '✏️ <b>' + esc(title) + '</b>\n\n' + body,
    keyboard: kb([[btn('❌ إلغاء', cancel || 'home')]])
  };
}

/** اختيار مجموعة (محاضرة) لتغيير اسمها. */
function lecturePickView(subj, list) {
  const items = list || [];
  const rows = items.map((l, i) => [btn(clip(l, 55), 'rl:' + i)]);
  rows.push([btn('🏠 القائمة', 'home')]);
  const lines = ['✏️ <b>تغيير اسم مجموعة</b>', ''];
  lines.push('المادة: <b>' + esc(subj.name) + '</b> <code>' + esc(subj.id) + '</code>');
  if (!items.length) {
    lines.push('', 'مفيش أسئلة مضافة في المادة دي لسه، فمفيش مجموعات تتغير.');
  } else {
    lines.push('اختار المجموعة اللي عايز تغيّر اسمها:');
    lines.push('');
    lines.push('بيغيّر اسم الأسئلة المضافة من البوت بس. أسئلة البنك الأصلي في <code>questions.js</code> مش بتتغير من هنا.');
  }
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/** اختيار مادة لنقل سؤال. */
function movePickView(q, list) {
  const items = list || [];
  const rows = items.map(s => [
    btn((s.id === (q.sub || 's1') ? '✅ ' : '') + s.name + ' · ' + s.id, 'mv:' + q.i + ':' + s.id)
  ]);
  rows.push([btn('❌ إلغاء', 'q:' + q.i)]);
  const lines = ['🔀 <b>نقل السؤال ' + esc(q.i) + '</b>', '', 'اختار المادة اللي السؤال ينتقل ليها:', ''];
  lines.push('بعد ما تختار، هسألك اسم المجموعة اللي يتحط فيها (أو <code>-</code> تفضل زي ما هي).');
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/**
 * اختيار مجموعة الأسئلة قبل ما تتبعت (بعد «➕ إضافة أسئلة»).
 * d: {cur, groups, current, chosen, page}
 */
function addGroupView(d) {
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const groups = (d && d.groups) || [];
  const current = (d && d.current) || '';
  const chosen = (d && d.chosen) || '';
  const pages = Math.max(1, Math.ceil(groups.length / PAGE_GROUP));
  const page = Math.min(Math.max(0, Number((d && d.page) || 0)), pages - 1);
  const start = page * PAGE_GROUP;
  const slice = groups.slice(start, start + PAGE_GROUP);

  const rows = [];
  slice.forEach((g, k) => {
    const mark = g === chosen ? '✅ ' : '';
    const now = g === current && g !== chosen ? ' · الحالية' : '';
    rows.push([btn(mark + clip(g, 42) + now, 'ag:' + (start + k))]);
  });

  if (pages > 1) {
    const nav = [];
    if (page > 0) nav.push(btn('⬅️', 'agp:' + (page - 1)));
    nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', 'agp:' + (page + 1)));
    rows.push(nav);
  }

  rows.push([btn('✍️ اسم جديد', 'agn')]);
  if (!groups.length) rows.push([btn('بدون اسم (أسئلة جديدة)', 'agd')]);
  rows.push([btn('❌ إلغاء', 'home'), btn('ℹ️ المساعدة', 'help')]);

  const lines = ['➕ <b>إضافة أسئلة · المجموعة الأول</b>', ''];
  lines.push('المادة: <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code>');
  lines.push('');
  lines.push('الأسئلة الجاية هتنزل في مجموعة إيه؟');
  if (groups.length) {
    lines.push('اختار مجموعة موجودة، أو «✍️ اسم جديد» وتكتب الاسم اللي عايزه.');
  } else {
    lines.push('مفيش مجموعات في المادة دي لسه، فاكتب اسم جديد بـ«✍️ اسم جديد».');
  }
  if (current) lines.push('');
  if (current) lines.push('المجموعة الحالية: <b>' + esc(clip(current, 60)) + '</b>');
  if (chosen) lines.push('المختار دلوقتي: <b>' + esc(clip(chosen, 60)) + '</b> ✅');
  lines.push('');
  lines.push('ولو كتبت سطر <code># الاسم</code> جوه الرسالة نفسها، هو اللي بيتحكم والاسم اللي تختاره هنا بيتلغى.');
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/** بعد ما يختار المجموعة: بنشرح الصيغة ونسيبه يبعت الأسئلة. */
function addReadyView(d) {
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const name = (d && d.name) || '';
  const lines = [
    '✅ <b>المجموعة: ' + esc(clip(name, 60)) + '</b>',
    '',
    'المادة: <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code>',
    '',
    'ابعت الأسئلة دلوقتي في رسالة (أو ملف <code>.txt</code> / <code>.json</code>) وهتنزل في المجموعة دي:',
    '',
    '<code>Q: The sample is a subset of the population.',
    'ANS: صح',
    'WHY: العينة جزء من المجتمع.</code>',
    '',
    '• اختيار من متعدد: <code>A) B) C) D)</code> والإجابة <code>ANS: B</code>.',
    '• <code>@ اسم المادة</code> تحط الأسئلة في مادة تانية.',
    '• <code># اسم تاني</code> جوه الرسالة بيكسب على «' + esc(clip(name, 40)) + '».',
    '• الصيغة كاملة: /help'
  ];
  return {
    text: lines.join('\n'),
    keyboard: kb([
      [btn('✏️ تغيير المجموعة', 'add'), btn('ℹ️ المساعدة', 'help')],
      backHome()
    ])
  };
}

/** تأكيد حذف مادة: المادة بتختفي كلها (مش أسئلتها بس)، والحذف بيرجع. */
function confirmSubjectView(subj, count) {
  const s = subj || { id: 's2', name: '' };
  const n = Number(count || 0);
  const lines = [
    '🗑️ <b>تأكيد حذف مادة</b>',
    '',
    'المادة: <b>' + esc(s.name) + '</b> (' + esc(s.id) + ')',
    'الأسئلة اللي هتختفي من الموقع: ' + n,
    ''
  ];
  if (s.builtin) {
    lines.push('دي مادة البنك الأصلي: أسئلتها في <code>questions.js</code>، ومش بتتشال من الملف.');
  }
  lines.push('المادة نفسها هتختفي من الموقع ومن كل قوايم البوت.');
  lines.push('مفيش حاجة بتتمسح خالص: ترجّعها بزرار واحد من «🗂️ المواد المحذوفة».');
  lines.push('نتايج المتصدرين والإحصائيات القديمة بتفضل زي ما هي.');
  return {
    text: lines.join('\n'),
    keyboard: kb([
      [btn('🗑️ حذف المادة', 'dsubok:' + s.id), btn('❌ إلغاء', 'cxl')],
      backHome()
    ])
  };
}

/**
 * شاشة المواد المحذوفة: كل مادة محذوفة بزرار استرجاع واحد.
 * d: {list:[{id,name,builtin,count,hidden}], page}
 */
function deletedSubjectsView(d) {
  const list = (d && d.list) || [];
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const page = Math.min(Math.max(0, Number((d && d.page) || 0)), pages - 1);
  const start = page * PAGE;
  const slice = list.slice(start, start + PAGE);

  const rows = [];
  slice.forEach(s => {
    rows.push([btn('↩️ رجّع ' + clip(s.name, 26) + ' · ' + s.count + ' سؤال', 'dsubun:' + s.id)]);
  });
  if (pages > 1) {
    const nav = [];
    if (page > 0) nav.push(btn('⬅️', 'dsubdel:' + (page - 1)));
    nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', 'dsubdel:' + (page + 1)));
    rows.push(nav);
  }
  rows.push([btn('🧹 حذف مادة', 'delpick:0'), btn('🏠 القائمة', 'home')]);

  const lines = ['🗂️ <b>المواد المحذوفة (' + list.length + ')</b>', ''];
  if (!list.length) {
    lines.push('مفيش مواد محذوفة. لما تحذف مادة هتلاقيها هنا، وترجّعها في أي وقت.');
  } else {
    lines.push('دول المواد اللي شيلتها من الموقع. مفيش حاجة اتمسحت: دوس على المادة وهترجع بأسئلتها.');
    lines.push('');
    slice.forEach(s => {
      lines.push('• <b>' + esc(clip(s.name, 50)) + '</b> · <code>' + esc(s.id) + '</code> · ' + countLabel(s.count) +
        (s.hidden ? ' · 🙈 ' + s.hidden + ' مخفي' : '') +
        (s.builtin ? ' · 📚 البنك الأصلي' : ''));
    });
  }
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

function confirmQuestionView(q, cancel) {
  const text = [
    '🗑️ <b>تأكيد حذف سؤال</b>',
    '',
    '<code>' + esc(q.i) + '</code> · ' + esc(clip(q.l, 30)),
    esc(clip(q.q, 140)),
    '',
    'الحذف نهائي: السؤال لوحده مش بيتسترجع.'
  ].join('\n');
  return {
    text,
    keyboard: kb([
      [btn('✅ حذف السؤال', 'delok:' + q.i), btn('❌ إلغاء', cancel || 'dellist:0')]
    ])
  };
}

/** توزيع الأنواع في سطر واحد. */
function typeBreakdown(t) {
  const parts = [];
  const c = t || {};
  if (c.tf) parts.push('صح/خطأ ' + c.tf);
  if (c.mcq) parts.push('اختيار ' + c.mcq);
  if (c.list) parts.push('عدّد ' + c.list);
  if (c.app) parts.push('تطبيقي ' + c.app);
  return parts.length ? parts.join(' · ') : 'مفيش أنواع ظاهرة';
}

/**
 * مجمّعات المادة: كل مجموعة بعددها وتوزيع أنواعها.
 * d: {cur, groups:[{l,n,hidden,types}], page, hiddenCount, totalCount}
 */
function groupsView(d) {
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const groups = (d && d.groups) || [];
  const pages = Math.max(1, Math.ceil(groups.length / PAGE));
  const page = Math.min(Math.max(0, Number((d && d.page) || 0)), pages - 1);
  const start = page * PAGE;
  const slice = groups.slice(start, start + PAGE);
  const total = Number((d && d.totalCount) || 0);
  const hidden = Number((d && d.hiddenCount) || 0);

  const rows = [];
  slice.forEach((g, k) => {
    rows.push([btn(clip(g.l, 40) + ' · ' + g.n + (g.hidden ? ' · 🙈' + g.hidden : ''), 'gl:' + (start + k) + ':0')]);
  });
  if (pages > 1) {
    const nav = [];
    if (page > 0) nav.push(btn('⬅️', 'list:' + (page - 1)));
    nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', 'list:' + (page + 1)));
    rows.push(nav);
  }
  rows.push([btn('🙈 المخفية (' + hidden + ')', 'blh:0'), btn('➕ إضافة أسئلة', 'add')]);
  rows.push([btn('✏️ اسم مجموعة', 'rlmenu'), btn('🧹 حذف مادة', 'delpick:0')]);
  rows.push(backHome());

  const lines = [
    '📋 <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code>',
    'الأسئلة: <b>' + total + '</b> في <b>' + groups.length + '</b> مجموعة' + (hidden ? ' · مخفي: <b>' + hidden + '</b>' : ''),
    ''
  ];
  if (!groups.length) {
    lines.push('مفيش أسئلة ظاهرة في المادة دي.');
    lines.push('ابعت أسئلة من «➕ إضافة أسئلة»، أو رجّع المخفي من «🙈 المخفية».');
  } else {
    lines.push('اختار المجموعة اللي عايز تشوف أسئلتها وتعدّلها:');
    lines.push('');
    slice.forEach(g => {
      lines.push('• <b>' + esc(clip(g.l, 40)) + '</b> · ' + g.n + ' سؤال' +
        (g.hidden ? ' (+' + g.hidden + ' مخفي)' : '') + ' · ' + typeBreakdown(g.types));
    });
  }
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/**
 * أسئلة مجموعة واحدة (أصلي ومضاف مع بعض).
 * d: {cur, group, questions, page, index}
 */
function groupQuestionsView(d) {
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const group = (d && d.group) || '';
  const qs = (d && d.questions) || [];
  const index = Number((d && d.index) || 0);
  const pages = Math.max(1, Math.ceil(qs.length / PAGE));
  const page = Math.min(Math.max(0, Number((d && d.page) || 0)), pages - 1);
  const start = page * PAGE;
  const slice = qs.slice(start, start + PAGE);

  const types = { tf: 0, mcq: 0, list: 0, app: 0 };
  let hid = 0;
  qs.forEach(q => {
    if (q.hidden) { hid++; return; }
    types[q.s] = (types[q.s] || 0) + 1;
  });

  const rows = [];
  const lines = [
    '📋 <b>' + esc(clip(group, 60)) + '</b> · ' + qs.length + ' سؤال',
    'المادة: <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code>',
    typeBreakdown(types) + (hid ? ' · مخفي: ' + hid : ''),
    ''
  ];
  if (!qs.length) {
    lines.push('المجموعة دي فاضية.');
  } else {
    lines.push('دوس على أي سؤال تفتحه وتعدّل أي حاجة فيه:');
    lines.push('');
    slice.forEach(q => {
      lines.push((q.hidden ? '🙈 ' : '') + '<code>' + q.i + '</code> · ' + (q.builtin ? '📚' : '➕') + ' · ' + typeLabel(q.s));
      lines.push('   ' + esc(clip(q.q, 70)));
      rows.push([btn((q.hidden ? '🙈 ' : '') + q.i + ' · ' + typeLabel(q.s), 'q:' + q.i)]);
    });
    const nav = [];
    if (page > 0) nav.push(btn('⬅️', 'gl:' + index + ':' + (page - 1)));
    if (pages > 1) nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', 'gl:' + index + ':' + (page + 1)));
    if (nav.length > 1) rows.push(nav);
  }
  rows.push([btn('🗑️ حذف المجموعة', 'gdel:' + index), btn('✏️ اسمها', 'rlmenu')]);
  rows.push([btn('⬅️ المجموعات', 'list:0'), btn('🏠 الرئيسية', 'home')]);
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/**
 * الأسئلة المخفية في المادة.
 * d: {cur, questions, page}
 */
function hiddenView(d) {
  const cur = (d && d.cur) || { id: 's1', name: 'Scientific Research' };
  const qs = (d && d.questions) || [];
  const pages = Math.max(1, Math.ceil(qs.length / PAGE));
  const page = Math.min(Math.max(0, Number((d && d.page) || 0)), pages - 1);
  const start = page * PAGE;
  const slice = qs.slice(start, start + PAGE);

  const rows = [];
  slice.forEach(q => {
    rows.push([btn('📄 ' + q.i, 'q:' + q.i), btn('↩️ رجّع ' + q.i + ' · ' + clip(q.l || 'أسئلة جديدة', 20), 'unhide:' + q.i)]);
  });
  if (pages > 1) {
    const nav = [];
    if (page > 0) nav.push(btn('⬅️', 'blh:' + (page - 1)));
    nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', 'blh:' + (page + 1)));
    rows.push(nav);
  }
  rows.push([btn('⬅️ المجموعات', 'list:0'), btn('🏠 الرئيسية', 'home')]);

  const lines = [
    '🙈 <b>أسئلة مخفية</b> · ' + esc(cur.name) + ' <code>' + esc(cur.id) + '</code>',
    'مش ظاهرة للطلبة، ونتايجها القديمة في المتصدرين والإحصائيات زي ما هي.',
    ''
  ];
  if (!qs.length) lines.push('مفيش أسئلة مخفية في المادة دي.');
  slice.forEach(q => {
    lines.push('<code>' + q.i + '</code> · ' + (q.builtin ? '📚' : '➕') + ' · ' + esc(clip(q.l || 'أسئلة جديدة', 30)) + ' · ' + typeLabel(q.s));
    lines.push('   ' + esc(clip(q.q, 70)));
  });
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

/** تأكيد إخفاء سؤال (بدل الحذف النهائي). */
function confirmHideView(q, cancel) {
  const text = [
    '🙈 <b>تأكيد إخفاء سؤال</b>',
    '',
    '<code>' + esc(q.i) + '</code> · ' + esc(clip(q.l || 'أسئلة جديدة', 30)) + ' · ' + (q.builtin ? '📚 من البنك' : '➕ مضاف'),
    esc(clip(q.q, 140)),
    '',
    'السؤال هيتشال من الموقع ومن الاختبارات الجديدة.',
    'نتايج المتصدرين والإحصائيات اللي اتسجلت عليه بتفضل زي ما هي.',
    'وتقدر ترجّعه في أي وقت من «🙈 المخفية».'
  ].join('\n');
  return {
    text: text,
    keyboard: kb([[btn('🙈 إخفاء السؤال', 'hideok:' + q.i), btn('❌ إلغاء', cancel || ('q:' + q.i))]])
  };
}

/** تأكيد حذف مجموعة كاملة. d: {group, index, count, builtin} */
function confirmGroupView(d) {
  const group = (d && d.group) || '';
  const index = Number((d && d.index) || 0);
  const count = Number((d && d.count) || 0);
  const text = [
    '🗑️ <b>تأكيد حذف مجموعة</b>',
    '',
    'المجموعة: <b>' + esc(clip(group, 50)) + '</b>',
    'فيها <b>' + count + '</b> سؤال ظاهر' + (d && d.builtin ? ' (منهم ' + d.builtin + ' من البنك الأصلي)' : ''),
    '',
    'كل أسئلتها هتتشال من الموقع ومن الاختبارات الجديدة.',
    'الأصلية بتتخبى، والمضافة بتتخبى برضه، وكلهم بيرجعوا من «🙈 المخفية».',
    'نتايج المتصدرين والإحصائيات بتفضل زي ما هي.'
  ].join('\n');
  return {
    text: text,
    keyboard: kb([[btn('🗑️ حذف المجموعة', 'gdelok:' + index), btn('❌ إلغاء', 'gl:' + index + ':0')]])
  };
}

function confirmUndoView(count) {
  const n = Number(count || 0);
  if (!n) {
    return {
      text: 'مفيش دفعة أخيرة مسجلة تتحذف.\nتقدر تحذف سؤال برقمه من «🗑️ حذف سؤال».',
      keyboard: kb([backHome()])
    };
  }
  return {
    text: [
      '⚠️ <b>تأكيد إلغاء آخر دفعة</b>',
      '',
      'هتتشال ' + n + ' سؤال من آخر دفعة اتبعتت للبوت.',
      'لو الدفعة دي قديمة شوية، ممكن تكون اتحذفت خلاص.'
    ].join('\n'),
    keyboard: kb([
      [btn('✅ إلغاء الدفعة', 'undook'), btn('❌ رجوع', 'home')]
    ])
  };
}

/** رسالة نتيجة + أزرار من عند اللي بينادي. */
function noticeView(text, rows) {
  return { text: String(text), keyboard: kb(rows && rows.length ? rows : [backHome()]) };
}

function helpView() {
  return { text: HELP, keyboard: kb([[btn('🎛️ لوحة التحكم', 'home')]]) };
}

/* ------------------------------------------------------------------ */
/*  نص المساعدة                                                        */
/* ------------------------------------------------------------------ */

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
  '• WHY اختياري، لكنه بيظهر للطالب في مراجعة الغلط وفي زرار «اشرح ليه».',
  '',
  '<b>ملف؟</b> ابعتلي ملف <code>.txt</code> أو <code>.json</code> بنفس الصيغة وأنا أقراه كله مرة واحدة.',
  '',
  '<b>أسهل طريقة:</b> /menu بيفتح لوحة أزرار (المواد، إضافة، تعديل الأسئلة، حذف، تأكيد)، مش محتاج تحفظ أي أمر.',
  '',
  '<b>عايز تسأل؟</b> أي رسالة عادية مش أمر ومش أسئلة (زي «إزاي أضيف مادة؟» أو «إيه أضعف قسم؟») المساعد الذكي بيرد عليها بالمصري.',
  'وفيه زرار لإيقاف الموقع مؤقتاً وفتحه، وزرار يقولك كام واحد فاتح الموقع دلوقتي.',
  '',
  '<b>المواد:</b>',
  '/subjects · كل المواد بأرقامها',
  '/subject Pharmacology · تعمل مادة جديدة (أو تختارها لو موجودة)',
  '/use s2 · تختار المادة اللي الأسئلة هتنزل فيها',
  '/subjectdel s2 · تحذف مادة كلها (بتسألك تأكيد الأول)',
  '/restore · المواد المحذوفة، وترجّعها بزرار',
  '',
  '<b>جوه المادة:</b>',
  '/lecture Antibiotics · تحدد المحاضرة الحالية',
  '/list · آخر الأسئلة في المادة الحالية',
  '/del 5003 · تحذف سؤال برقمه',
  '/undo · تلغي آخر دفعة كاملة',
  '/help · الصيغة دي تاني',
  '',
  '<b>نفس الأوامر بالعربي:</b>',
  '/قائمة · /مساعدة · /المواد · /مادة · /استخدم · /الأسئلة · /حذف · /حذف_مادة · /تأكيد · /إلغاء · /استرجاع · /المحذوفة · /تراجع · /محاضرة'
].join('\n');

module.exports = {
  PAGE, esc, btn, kb, backHome, countLabel,
  letter, typeLabel, modelText, whyParts, whyLines,
  norm, command, ALIASES,
  homeView, subjectsView, listView, addGroupView, addReadyView,
  cardView, promptView, lecturePickView, movePickView,
  confirmSubjectView, deletedSubjectsView, confirmQuestionView, confirmUndoView,
  groupsView, groupQuestionsView, hiddenView, typeBreakdown,
  confirmHideView, confirmGroupView,
  noticeView, helpView, HELP
};
