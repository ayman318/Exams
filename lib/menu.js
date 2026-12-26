'use strict';

/**
 * lib/menu.js — أزرار لوحة التحكم (inline keyboards) + أسماء الأوامر بالعربي والإنجليزي.
 *
 * كل الدوال هنا بترجع {text, keyboard} من غير أي شبكة ولا تخزين:
 * api/telegram-webhook.js هو اللي بيقرا البيانات وبيبعت وبيعدّل الرسالة.
 */

const { clip } = require('./parse.js');

const PAGE = 8;           // كام مادة / سؤال في الصفحة الواحدة

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function btn(text, data) {
  return { text: String(text).slice(0, 60), callback_data: String(data).slice(0, 64) };
}

function kb(rows) {
  return { inline_keyboard: rows };
}

/** «3 أسئلة» / «سؤالين» / «سؤال» — عشان النص يبقى عربي سليم. */
function countLabel(n) {
  const v = Number(n) || 0;
  if (v === 1) return 'سؤال';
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
  const lines = [
    '🎛️ <b>لوحة التحكم</b>',
    '',
    'المادة الحالية: <b>' + esc(cur.name) + '</b> <code>' + esc(cur.id) + '</code>',
    'أسئلة مضافة فيها: <b>' + added + '</b>'
  ];
  if (d && d.lecture) lines.push('المحاضرة الحالية: <b>' + esc(clip(d.lecture, 40)) + '</b>');
  lines.push('');
  lines.push('اختار من الأزرار، أو ابعت الأسئلة على طول وهتنزل في المادة الحالية.');
  const rows = [
    [btn('📚 اختيار المادة (' + Number((d && d.subjectsCount) || 1) + ')', 'subs:0')],
    [btn('➕ إضافة أسئلة', 'add'), btn('📋 عرض الأسئلة', 'list:0')],
    [btn('🗑️ حذف سؤال', 'dellist:0'), btn('🧹 حذف مادة', 'delpick:0')],
    [btn('↩️ إلغاء آخر دفعة', 'undo'), btn('ℹ️ المساعدة', 'help')]
  ];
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
  rows.push(backHome());

  const lines = [];
  if (mode === 'del') {
    lines.push('🧹 <b>حذف مادة</b>', '');
    lines.push('اختار المادة اللي عايز تحذفها. هسألك تأكيد الأول، ومفيش حاجة بتتحذف قبل ما تدوس «تأكيد».');
    lines.push('مادة <code>s1</code> (البنك الأصلي) مش بتتحذف من البوت.');
    if (!list.length) lines.push('', 'مفيش مواد مضافة تتحذف دلوقتي. المواد الجديدة بتتعمل من البوت بأمر <code>/subject الاسم</code>.');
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
  const mode = d && d.mode === 'del' ? 'del' : 'view';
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
      : 'آخر ' + slice.length + ' من ' + qs.length + ':');
    lines.push('');
    slice.forEach(q => {
      const t = q.s === 'tf' ? 'صح/خطأ' : q.s === 'mcq' ? 'اختيار' : q.s === 'list' ? 'عدّد' : 'تطبيقي';
      lines.push('<code>' + q.i + '</code> · ' + esc(clip(q.l, 26)) + ' · ' + t);
      lines.push('   ' + esc(clip(q.q, 70)));
      if (mode === 'del') rows.push([btn('🗑️ ' + q.i + ' · ' + clip(q.l, 24), 'del:' + q.i)]);
    });

    const nav = [];
    const pre = mode === 'del' ? 'dellist:' : 'list:';
    if (page > 0) nav.push(btn('⬅️', pre + (page - 1)));
    if (pages > 1) nav.push(btn((page + 1) + ' / ' + pages, 'nop'));
    if (page < pages - 1) nav.push(btn('➡️', pre + (page + 1)));
    if (nav.length > 1) rows.push(nav);

    if (mode === 'view') rows.push([btn('🗑️ حذف سؤال', 'dellist:0'), btn('➕ إضافة أسئلة', 'add')]);
    rows.push(backHome());
  }
  return { text: lines.join('\n'), keyboard: kb(rows) };
}

function addView(cur) {
  const c = cur || { id: 's1', name: 'Scientific Research' };
  const lines = [
    '➕ <b>إضافة أسئلة</b>',
    '',
    'المادة الحالية: <b>' + esc(c.name) + '</b> <code>' + esc(c.id) + '</code>',
    '',
    'ابعت الأسئلة في رسالة (أو ملف <code>.txt</code> / <code>.json</code>) بالشكل ده:',
    '',
    '<code># Sampling',
    'Q: The sample is a subset of the population.',
    'ANS: صح',
    'WHY: العينة جزء من المجتمع.</code>',
    '',
    '• <code>@ اسم المادة</code> تحط الأسئلة في مادة تانية.',
    '• <code># المحاضرة</code> تحدد المحاضرة.',
    '• اختيار من متعدد: <code>A) B) C) D)</code> والإجابة <code>ANS: B</code>.',
    '• الصيغة كاملة: /help'
  ];
  return {
    text: lines.join('\n'),
    keyboard: kb([[btn('ℹ️ المساعدة', 'help'), btn('🏠 القائمة', 'home')]])
  };
}

function confirmSubjectView(subj, count) {
  const s = subj || { id: 's2', name: '' };
  const text = [
    '⚠️ <b>تأكيد حذف مادة</b>',
    '',
    'المادة: <b>' + esc(s.name) + '</b> (' + esc(s.id) + ')',
    'الأسئلة المضافة اللي هتتحذف: ' + Number(count || 0),
    '',
    'كمان نتايج المادة دي في المتصدرين والإحصائيات هتتشال، عشان الصفحات تفضل متسقة.',
    '',
    'لو متأكد دوس «تأكيد الحذف». التأكيد صالح ١٥ دقيقة.'
  ].join('\n');
  return {
    text,
    keyboard: kb([
      [btn('✅ تأكيد الحذف', 'dsubok:' + s.id), btn('❌ إلغاء', 'cxl')],
      backHome()
    ])
  };
}

function confirmQuestionView(q) {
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
      [btn('✅ حذف السؤال', 'delok:' + q.i), btn('❌ إلغاء', 'dellist:0')]
    ])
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
  '<b>أسهل طريقة:</b> /menu بيفتح لوحة أزرار (المواد، إضافة، حذف، تأكيد) — مش محتاج تحفظ أي أمر.',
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
  '/help · الصيغة دي تاني',
  '',
  '<b>نفس الأوامر بالعربي:</b>',
  '/قائمة · /مساعدة · /المواد · /مادة · /استخدم · /الأسئلة · /حذف · /حذف_مادة · /تأكيد · /إلغاء · /استرجاع · /تراجع · /محاضرة'
].join('\n');

module.exports = {
  PAGE, esc, btn, kb, backHome, countLabel,
  norm, command, ALIASES,
  homeView, subjectsView, listView, addView,
  confirmSubjectView, confirmQuestionView, confirmUndoView,
  noticeView, helpView, HELP
};
