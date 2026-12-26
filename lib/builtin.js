'use strict';

/**
 * lib/builtin.js — أسئلة البنك الأصلي (questions.js) من ناحية البوت.
 *
 * البنك الأصلي ساكن في ملف questions.js ومش بيتعدل من البوت، فالتعديل
 * والإخفاء بيتخزنوا في Redis كـ«تعديلات» فوق السؤال الأصلي:
 *   { "12": { hidden: true }, "34": { q: "نص جديد", e: "شرح جديد" } }
 * أي حاجة مش مكتوبة في التعديل بتفضل زي ما هي في الملف.
 *
 * الإخفاء مش حذف: السؤال بيفضل في الملف، فعدّادات المتصدرين والإحصائيات
 * اللي اتسجلت عليه بتفضل زي ما هي، وتقدر ترجّعه في أي وقت.
 */

const store = require('./store.js');

const KEY = 'quiz:builtin:over';
const MAX_TEXT_Q = 600;
const MAX_WHY = 1200;

let cachedBank = null;

function clip(s, n) {
  const t = String(s == null ? '' : s).replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

/** البنك الأصلي من الملف (مرة واحدة في الـ lambda). */
function bank() {
  if (cachedBank) return cachedBank;
  let mod = null;
  try { mod = require('../questions.js'); } catch (e) { mod = null; }
  const list = mod && Array.isArray(mod.BANK) ? mod.BANK : [];
  const byId = new Map();
  list.forEach(q => { if (q && q.i != null) byId.set(Number(q.i), q); });
  cachedBank = { list: list, byId: byId };
  return cachedBank;
}

/** السؤال زي ما هو في الملف (من غير أي تعديل)، أو null لو مش أصلي. */
function base(id) {
  return bank().byId.get(Number(id)) || null;
}

function isBuiltin(id) {
  return !!base(id);
}

async function raw() {
  const s = await store.get(KEY);
  if (!s) return {};
  try {
    const o = JSON.parse(s);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch (e) {
    return {};
  }
}

async function save(o) {
  return store.set(KEY, JSON.stringify(o));
}

function merge(q, patch) {
  const out = Object.assign({}, q, patch || {});
  out.builtin = true;
  out.hidden = !!(patch && patch.hidden === true);
  return out;
}

/** السؤال بعد التعديلات، أو null لو مش من البنك الأصلي. */
async function find(id) {
  const q = base(id);
  if (!q) return null;
  const o = await raw();
  return merge(q, o[String(id)]);
}

/** أسئلة البنك الأصلي في مادة (المخفية جوّاها، ومعلّمة hidden). */
async function list(subjectId) {
  const o = await raw();
  const out = [];
  bank().list.forEach(q => {
    const m = merge(q, o[String(q.i)]);
    if (subjectId && (m.sub || 's1') !== subjectId) return;
    out.push(m);
  });
  return out;
}

/** اللي بيتعرض للطلبة: من غير المخفي. */
async function visible(subjectId) {
  return (await list(subjectId)).filter(q => !q.hidden);
}

async function hidden(subjectId) {
  return (await list(subjectId)).filter(q => q.hidden);
}

/** تعديل حقول سؤال أصلي. بيرجع السؤال بعد التعديل. */
async function patch(id, fields) {
  const q = base(id);
  if (!q) return null;
  const o = await raw();
  const cur = o[String(id)] || {};
  const next = Object.assign({}, cur, fields || {});
  if (next.q != null) next.q = clip(next.q, MAX_TEXT_Q);
  if (next.e != null) next.e = clip(next.e, MAX_WHY);
  if (next.l != null) next.l = clip(next.l, 80);
  if (Array.isArray(next.o)) next.o = next.o.slice(0, 6).map(t => clip(t, 300));
  o[String(id)] = next;
  await save(o);
  return find(id);
}

async function hide(id) {
  return patch(id, { hidden: true });
}

/** يرجّع سؤال مخفي (وبيسيبه بتعديلاته لو كان متعدّل). */
async function unhide(id) {
  const q = base(id);
  if (!q) return null;
  const o = await raw();
  const cur = o[String(id)];
  if (!cur) return find(id);
  delete cur.hidden;
  if (Object.keys(cur).length) o[String(id)] = cur;
  else delete o[String(id)];
  await save(o);
  return find(id);
}

/** يرجّع مجموعة أسئلة مخفية مرة واحدة (قراية وكتابة واحدة، مش لكل سؤال). */
async function unhideMany(ids) {
  const list = (ids || []).map(Number).filter(n => n);
  if (!list.length) return 0;
  const o = await raw();
  let n = 0;
  list.forEach(id => {
    const cur = o[String(id)];
    if (!cur || cur.hidden !== true) return;
    delete cur.hidden;
    if (Object.keys(cur).length) o[String(id)] = cur;
    else delete o[String(id)];
    n++;
  });
  if (n) await save(o);
  return n;
}

/** عدد المخفي والمتعدّل (للوحة)، اختياريًا في مادة واحدة. */
async function counts(subjectId) {
  const o = await raw();
  let hid = 0, edited = 0, total = 0;
  bank().list.forEach(q => {
    const p = o[String(q.i)] || null;
    const sub = (p && p.sub) || q.sub || 's1';
    if (subjectId && sub !== subjectId) return;
    total++;
    if (p && p.hidden === true) hid++;
    else if (p) edited++;
  });
  return { hidden: hid, edited: edited, total: total };
}

/** اللي بيروح للموقع: خريطة التعديلات زي ما هي. */
async function payload() {
  return raw();
}

module.exports = {
  KEY, MAX_TEXT_Q, MAX_WHY,
  bank, base, isBuiltin, find, list, visible, hidden, patch, hide, unhide, unhideMany, counts, payload, clip
};
