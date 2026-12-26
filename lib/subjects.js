'use strict';

/**
 * lib/subjects.js — المواد (subjects).
 * المادة الأولى موجودة في questions.js (window.SUBJECTS) ورقمها s1 دايمًا.
 * المواد اللي بتتعمل من البوت بتتخزن في التخزين المشترك.
 */

const store = require('./store.js');

// نفس التعريف اللي في questions.js. لو غيّرت اسم المادة الأولى، عدّله في الاتنين.
const BUILTIN = [{ id: 's1', name: 'Scientific Research' }];

const KEY = {
  list: 'quiz:subjects',
  seq: 'quiz:sub:seq',
  cur: 'quiz:cur:sub',
  bname: 'quiz:sub:builtin:name'   // اسم المادة الأصلية لو اتغير من البوت
};

function clean(s) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function stored() {
  const raw = await store.get(KEY.list);
  if (!raw) return [];
  try {
    const a = JSON.parse(raw);
    return Array.isArray(a) ? a : [];
  } catch (e) {
    return [];
  }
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

async function list() {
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

async function find(ref) {
  const r = clean(ref).toLowerCase();
  if (!r) return null;
  const all = await list();
  return all.find(s => s.id.toLowerCase() === r) || all.find(s => s.name.toLowerCase() === r) || null;
}

async function create(name) {
  const nm = clean(name).slice(0, 60);
  if (!nm) return { error: 'empty' };
  const existing = await find(nm);
  if (existing) return { subject: existing, existed: true };
  const arr = await stored();
  let n = Number(await store.exec(['INCR', KEY.seq]));
  if (!n || n < 2) {
    await store.exec(['SET', KEY.seq, '2']);
    n = 2;
  }
  const subj = { id: 's' + n, name: nm, t: Date.now() };
  arr.push(subj);
  await store.set(KEY.list, JSON.stringify(arr));
  return { subject: subj, existed: false };
}

async function current() {
  const id = await store.get(KEY.cur);
  if (!id) return BUILTIN[0];
  const s = await find(id);
  return s || BUILTIN[0];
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
  const all = await list();
  if (all.some(s => s.id !== id && String(s.name).trim().toLowerCase() === nm.toLowerCase())) {
    return { error: 'taken' };
  }
  const before = clean(it.name) || id;
  it.name = nm;
  await store.set(KEY.list, JSON.stringify(arr));
  return { subject: { id: id, name: nm }, before: before };
}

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

function label(s) {
  return s ? s.name + ' (' + s.id + ')' : '';
}

module.exports = { BUILTIN, KEY, list, find, create, current, setCurrent, rename, remove, restore, builtinNames, label, clean };
