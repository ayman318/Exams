'use strict';

/**
 * lib/subjects.js — المواد (subjects).
 * المادة الأولى موجودة في questions.js (window.SUBJECTS) ورقمها s1 دايمًا.
 * المواد اللي بتتعمل من البوت بتتخزن في التخزين المشترك.
 *
 * الحذف مش مسح: المادة بتتسجل في قايمة «محذوفة» في التخزين، فبتختفي من
 * كل القوايم والموقع، وأسئلتها بتفضل زي ما هي. ترجّعها بزرار واحد.
 */

const store = require('./store.js');

// نفس التعريف اللي في questions.js. لو غيّرت اسم المادة الأولى، عدّله في الاتنين.
const BUILTIN = [{ id: 's1', name: 'Scientific Research' }];

const KEY = {
  list: 'quiz:subjects',
  seq: 'quiz:sub:seq',
  cur: 'quiz:cur:sub',
  bname: 'quiz:sub:builtin:name',   // اسم المادة الأصلية لو اتغير من البوت
  del: 'quiz:subs:del'              // المواد المحذوفة: [{id, name, builtin, hid, t}]
};

/** مادة وهمية بترجع لما كل المواد تتحذف، عشان شاشات البوت متقعش. */
const NONE = { id: '-', name: 'مفيش مادة', builtin: false, none: true };

function clean(s) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseArr(raw) {
  if (!raw) return [];
  try {
    const a = JSON.parse(raw);
    return Array.isArray(a) ? a : [];
  } catch (e) {
    return [];
  }
}

async function stored() {
  return parseArr(await store.get(KEY.list));
}

/** أسماء المواد الأصلية المعدّلة من البوت: {s1: 'الاسم الجديد'} */
async function builtinNames() {
  const raw = await store.get(KEY.bname);
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch (e) {
    return {};
  }
}

/** كل المواد، وفيها المحذوفة (للاستخدام الداخلي). */
async function all() {
  const extra = await stored();
  const bn = await builtinNames();
  const out = BUILTIN.map(s => ({ id: s.id, name: bn[s.id] ? String(bn[s.id]) : s.name, builtin: true }));
  extra.forEach(x => {
    if (x && x.id && !out.some(o => o.id === x.id)) {
      out.push({ id: x.id, name: clean(x.name) || x.id, builtin: false });
    }
  });
  return out;
}

/** المواد المحذوفة: [{id, name, builtin, hid:[أرقام الأسئلة المخفية وقت الحذف], t}] */
async function deletedAll() {
  return parseArr(await store.get(KEY.del));
}

/** أرقام المواد المحذوفة بس. */
async function deletedIds() {
  return (await deletedAll()).map(x => String(x.id));
}

/** المواد اللي بتتعرض: من غير المحذوفة. */
async function list() {
  const gone = new Set(await deletedIds());
  return (await all()).filter(s => !gone.has(s.id));
}

async function find(ref) {
  const r = clean(ref).toLowerCase();
  if (!r) return null;
  const live = await list();
  return live.find(s => s.id.toLowerCase() === r) || live.find(s => s.name.toLowerCase() === r) || null;
}

async function create(name) {
  const nm = clean(name).slice(0, 60);
  if (!nm) return { error: 'empty' };
  const existing = await find(nm);
  if (existing) return { subject: existing, existed: true };
  const arr = await stored();
  const used = new Set((await all()).map(s => s.id));
  let n = Number(await store.exec(['INCR', KEY.seq]));
  if (!n || n < 2) {
    await store.exec(['SET', KEY.seq, '2']);
    n = 2;
  }
  // الرقم ممكن يكون محجوز لمادة اتحذفت قبل كده: ناخد اللي بعده
  let guard = 0;
  while (used.has('s' + n) && guard < 50) {
    n = Number(await store.exec(['INCR', KEY.seq]));
    guard++;
  }
  const subj = { id: 's' + n, name: nm, t: Date.now() };
  arr.push(subj);
  await store.set(KEY.list, JSON.stringify(arr));
  return { subject: subj, existed: false };
}

/**
 * المادة الحالية. لو اللي متخزن اتحذف أو مش موجود، بنرجع أول مادة موجودة،
 * ولو كلهم محذوفين بنرجع NONE (مش null) عشان الشاشات تكمل من غير ما تقع.
 */
async function current() {
  const live = await list();
  const id = await store.get(KEY.cur);
  if (id) {
    const hit = live.find(s => s.id === id);
    if (hit) return hit;
    // اللي متخزن مش موجود (اتحذف): نثبّت أول مادة بداله
    if (live.length) {
      try { await setCurrent(live[0].id); } catch (e) { /* نكمل */ }
    }
  }
  if (live.length) return live[0];
  return NONE;
}

async function setCurrent(id) {
  return store.set(KEY.cur, String(id));
}

/** يغيّر اسم مادة (الرقم بيفضل زي ما هو، فالأسئلة والإحصائيات بتفضل مربوطة). */
async function rename(id, name) {
  const nm = clean(name).slice(0, 60);
  if (!nm) return { error: 'empty' };
  if (id === BUILTIN[0].id) {
    // اسم البنك الأصلي بيتخزن كتعديل فوق الملف، فمش محتاج نشر جديد
    const all0 = await list();
    if (all0.some(s => s.id !== id && String(s.name).trim().toLowerCase() === nm.toLowerCase())) {
      return { error: 'taken' };
    }
    const before0 = (all0.find(s => s.id === id) || BUILTIN[0]).name;
    const bn = await builtinNames();
    bn[id] = nm;
    await store.set(KEY.bname, JSON.stringify(bn));
    return { subject: { id: id, name: nm }, before: before0 };
  }
  const arr = await stored();
  const it = arr.find(s => s.id === id);
  if (!it) return { error: 'missing' };
  // كل الأسماء (وفيها البنك الأصلي) مش الأسماء المخزنة بس
  const all0 = await list();
  if (all0.some(s => s.id !== id && String(s.name).trim().toLowerCase() === nm.toLowerCase())) {
    return { error: 'taken' };
  }
  const before = clean(it.name) || id;
  it.name = nm;
  await store.set(KEY.list, JSON.stringify(arr));
  return { subject: { id: id, name: nm }, before: before };
}

/** حذف مادة من التخزين (المواد اللي عملها هو بس؛ مش بيستخدم في شاشة الحذف). */
async function remove(id) {
  const arr = await stored();
  const idx = arr.findIndex(s => s.id === id);
  if (idx === -1) return null;
  const [gone] = arr.splice(idx, 1);
  await store.set(KEY.list, JSON.stringify(arr));
  return gone;
}

async function restore(subj) {
  if (!subj || !subj.id) return null;
  const arr = await stored();
  if (!arr.some(s => s.id === subj.id)) {
    arr.push({ id: subj.id, name: subj.name, t: subj.t || Date.now() });
    await store.set(KEY.list, JSON.stringify(arr));
  }
  return subj;
}

/**
 * «حذف» مادة: بتتسجل في قايمة المحذوفة وبتختفي من كل حاجة.
 * hid = أرقام الأسئلة اللي كانت مخفية وقت الحذف، عشان ترجع ظاهرة مع الاسترجاع.
 */
async function markDeleted(id, extra) {
  const found = (await all()).find(s => s.id === id);
  if (!found) return null;
  const arr = await deletedAll();
  const rec = {
    id: found.id,
    name: found.name,
    builtin: !!found.builtin,
    hid: extra && Array.isArray(extra.hid) ? extra.hid.slice(0, 3000) : [],
    stats: extra && extra.stats ? extra.stats : null,
    t: Date.now()
  };
  const at = arr.findIndex(x => String(x.id) === String(found.id));
  if (at === -1) arr.push(rec);
  else arr[at] = rec;
  await store.set(KEY.del, JSON.stringify(arr));
  // لو دي كانت المادة الحالية، ننقل الحالية لواحدة موجودة
  const curId = await store.get(KEY.cur);
  if (curId && curId === found.id) {
    const rest = await list();
    if (rest.length) await setCurrent(rest[0].id);
    else await store.del(KEY.cur);
  }
  return rec;
}

/** استرجاع مادة محذوفة: بترجع للقايمة زي ما كانت (ونفس رقمها). */
async function undelete(id) {
  const arr = await deletedAll();
  const at = arr.findIndex(x => String(x.id) === String(id));
  if (at === -1) return null;
  const [rec] = arr.splice(at, 1);
  await store.set(KEY.del, JSON.stringify(arr));
  return rec;
}

function label(s) {
  return s ? s.name + ' (' + s.id + ')' : '';
}

module.exports = {
  BUILTIN, KEY, NONE,
  all, list, find, create, current, setCurrent, rename, remove, restore,
  deletedAll, deletedIds, markDeleted, undelete,
  builtinNames, label, clean
};
