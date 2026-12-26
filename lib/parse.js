'use strict';

/**
 * lib/parse.js — يقرأ الأسئلة اللي بتيجي من تيليجرام (نص أو ملف JSON)
 * ويحوّلها لصيغة البنك: {s, l, q, o, a, m, e}
 */

const RE = {
  lec: /^#+\s*(?:محاضرة|المحاضرة|lecture|section|قسم)?\s*[:：\-]?\s*(.+)$/i,
  subj: /^@\s*(?:مادة|المادة|subject)?\s*[:：\-]?\s*(.+)$/i,
  lecPlain: /^(?:محاضرة|المحاضرة|lecture)\s*[:：]\s*(.+)$/i,
  q: /^(?:q|question|س|سؤال|السؤال)\s*[:：.)\-]\s*(.*)$/i,
  ans: /^(?:ans|answer|الإجابة|الاجابة|جواب|الجواب)\s*[:：.)\-]\s*(.*)$/i,
  why: /^(?:why|explain|explanation|e|شرح|الشرح|التفسير|ليه|لماذا)\s*[:：.)\-]\s*(.*)$/i,
  opt: /^([a-hA-H]|[أ-ي]|[1-8])\s*[).:：\-]\s*(.+)$/
};

const AR_OPTS = ['أ', 'ب', 'ج', 'د', 'ه', 'و', 'ز', 'ح'];

// المجموعة الافتراضية لما مفيش # ولا مجموعة مختارة
const DEFAULT_GROUP = 'أسئلة جديدة';

function clean(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function clip(s, n) {
  const t = clean(s);
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function truthAnswer(v) {
  const t = clean(v).toLowerCase().replace(/[.،,]/g, '');
  if (['t', 'true', 'صح', 'ص', 'صح.', 'correct', 'yes', 'نعم'].includes(t)) return 'T';
  if (['f', 'false', 'خطأ', 'خطا', 'خ', 'غلط', 'wrong', 'no', 'لا'].includes(t)) return 'F';
  return null;
}

function optionIndex(v) {
  const t = clean(v).toLowerCase();
  if (/^[a-h]$/.test(t)) return t.charCodeAt(0) - 97;
  const ai = AR_OPTS.indexOf(t);
  if (ai > -1) return ai;
  if (/^[1-8]$/.test(t)) return Number(t) - 1;
  return null;
}

/** يحوّل نص لمجموعة أسئلة. */
function parseText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const blocks = [];
  const errors = [];
  const lectures = [];
  let cur = null;
  let lastField = null;   // 'q' | 'opt' | 'why'
  let lecture = '';
  let subject = '';

  const push = () => {
    if (cur && (cur.q || cur.options.length)) blocks.push(cur);
    cur = null;
    lastField = null;
  };

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    const n = idx + 1;
    if (!line) { push(); return; }

    let m;
    if ((m = line.match(RE.subj))) {
      push();
      subject = clean(m[1]);
      return;
    }
    if ((m = line.match(RE.lecPlain))) {
      push();
      lecture = clean(m[1]);
      if (lecture && !lectures.includes(lecture)) lectures.push(lecture);
      return;
    }
    if (line.startsWith('#')) {
      m = line.match(RE.lec);
      push();
      lecture = clean(m ? m[1] : line.replace(/^#+/, ''));
      if (lecture && !lectures.includes(lecture)) lectures.push(lecture);
      return;
    }
    if ((m = line.match(RE.q))) {
      push();
      cur = { q: clean(m[1]), options: [], ans: '', why: '', line: n };
      lastField = 'q';
      return;
    }
    if (!cur) {
      // نص من غير Q: نعتبره بداية سؤال
      cur = { q: clean(line), options: [], ans: '', why: '', line: n };
      lastField = 'q';
      return;
    }
    if ((m = line.match(RE.ans))) {
      cur.ans = clean(m[1]);
      lastField = null;
      return;
    }
    if ((m = line.match(RE.why))) {
      cur.why = clean(m[1]);
      lastField = 'why';
      return;
    }
    if ((m = line.match(RE.opt))) {
      cur.options.push(clean(m[2]));
      lastField = 'opt';
      return;
    }
    // سطر تكملة
    if (lastField === 'q') cur.q = clean(cur.q + ' ' + line);
    else if (lastField === 'opt' && cur.options.length) {
      cur.options[cur.options.length - 1] = clean(cur.options[cur.options.length - 1] + ' ' + line);
    } else if (lastField === 'why') cur.why = clean(cur.why + ' ' + line);
    else errors.push({ line: n, msg: 'سطر مش مفهوم: ' + clip(line, 40) });
  });
  push();

  const questions = [];
  blocks.forEach((b, i) => {
    const res = normalize({
      q: b.q,
      o: b.options,
      a: b.ans,
      e: b.why,
      l: lecture
    });
    if (res.ok) questions.push(res.q);
    else errors.push({ line: b.line, msg: 'سؤال رقم ' + (i + 1) + ': ' + res.error });
  });

  return { questions, errors, lectures, lecture, subject };
}

/** يقرأ مصفوفة JSON بصيغة البنك. */
function parseJSONQuestions(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { questions: [], errors: [{ line: 0, msg: 'الملف مش JSON صالح' }], lectures: [], lecture: '', subject: '' };
  }
  if (data && !Array.isArray(data) && Array.isArray(data.questions)) data = data.questions;
  if (!Array.isArray(data)) {
    return { questions: [], errors: [{ line: 0, msg: 'الملف لازم يكون مصفوفة أسئلة' }], lectures: [], lecture: '', subject: '' };
  }
  const questions = [];
  const errors = [];
  const lectures = [];
  data.forEach((item, i) => {
    const res = normalize(item);
    if (res.ok) {
      questions.push(res.q);
      if (res.q.l && !lectures.includes(res.q.l)) lectures.push(res.q.l);
    } else errors.push({ line: 0, msg: 'سؤال رقم ' + (i + 1) + ': ' + res.error });
  });
  return { questions, errors, lectures, lecture: '', subject: '' };
}

/** يتحقق من سؤال ويحوّله للصيغة النهائية (من غير i). */
function normalize(o) {
  if (!o || typeof o !== 'object') return { ok: false, error: 'بيانات ناقصة' };
  const q = clean(o.q || o.question || o.text);
  if (q.length < 3) return { ok: false, error: 'نص السؤال ناقص' };
  if (q.length > 600) return { ok: false, error: 'نص السؤال طويل جدًا (الحد 600 حرف)' };
  const l = clip(o.l || o.lecture || o.section || DEFAULT_GROUP, 80) || DEFAULT_GROUP;
  // الشرح بيتخزن لآخر السطر ومفيش قص على ٤٠٠ زي الأول (فيه شروح بتوصل ~٧٩٠ حرف)
  const e = clip(o.e || o.why || o.explanation || '', 1200);
  const opts = Array.isArray(o.o || o.options) ? (o.o || o.options).map(x => clean(x)).filter(Boolean) : [];
  let a = o.a != null ? o.a : o.answer;

  if (opts.length >= 2) {
    if (opts.length > 6) return { ok: false, error: 'أكثر من 6 اختيارات' };
    if (opts.some(x => x.length > 300)) return { ok: false, error: 'اختيار طويل جدًا' };
    let idx = typeof a === 'number' ? a : optionIndex(a);
    if (idx == null || idx < 0 || idx >= opts.length) {
      return { ok: false, error: 'مفيش إجابة صح واضحة (اكتب ANS: A أو B أو C أو D)' };
    }
    return { ok: true, q: { s: 'mcq', l, q, o: opts, a: idx, e } };
  }

  const tf = truthAnswer(a);
  if (tf) return { ok: true, q: { s: 'tf', l, q, a: tf, e } };

  const model = o.m || o.model;
  if (Array.isArray(model) && model.length) {
    const isPairs = model.every(x => Array.isArray(x));
    if (isPairs) {
      return {
        ok: true,
        q: { s: 'app', l, q, m: model.map(p => [clip(p[0], 80), clip(p[1], 600)]), e }
      };
    }
    return { ok: true, q: { s: 'list', l, q, m: model.map(x => clip(x, 300)), e } };
  }

  return { ok: false, error: 'مش عارف نوع السؤال: ضيف اختيارات (A) B) …) أو ANS: صح/خطأ' };
}

module.exports = { DEFAULT_GROUP, parseText, parseJSONQuestions, normalize, truthAnswer, optionIndex, clip };
