'use strict';
const store = require('./store.js');
const { clip, DEFAULT_GROUP } = require('./parse.js');

const MAX_PER_SUBJECT = 400;   // أقصى عدد أسئلة مضافة في المادة الواحدة
const SEQ_START = 5000;        // أول رقم سؤال مضاف

async function all() {
  const raw = await store.get(store.KEY.custom);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

async function list(subjectId) {
  const arr = await all();
  if (!subjectId) return arr;
  return arr.filter(q => (q.sub || 's1') === subjectId);
}

async function save(arr, batch, lecture) {
  const cmds = [
    ['SET', store.KEY.custom, JSON.stringify(arr)],
    ['SET', store.KEY.updated, String(Date.now())]
  ];
  if (batch) cmds.push(['SET', store.KEY.batch, JSON.stringify({ id: batch.id, ids: batch.ids })]);
  if (lecture) cmds.push(['SET', store.KEY.lecture, clip(lecture, 80)]);
  await store.exec(cmds);
}

async function counts() {
  const arr = await all();
  const out = {};
  arr.forEach(q => {
    const s = q.sub || 's1';
    out[s] = (out[s] || 0) + 1;
  });
  return out;
}

async function addMany(items, subjectId, lecture) {
  const existing = await all();
  const inSubject = existing.filter(q => (q.sub || 's1') === subjectId).length;
  const room = Math.max(0, MAX_PER_SUBJECT - inSubject);
  const take = items.slice(0, room);
  if (!take.length) {
    return { added: [], skipped: items.length, batchId: null, total: inSubject };
  }
  const n = take.length;
  let end = Number(await store.exec(['INCRBY', store.KEY.seq, String(n)]));
  if (!end || end < SEQ_START + n) {
    await store.exec(['SET', store.KEY.seq, String(SEQ_START + n)]);
    end = SEQ_START + n;
  }
  const start = end - n + 1;
  const batchId = 'b' + Date.now().toString(36);
  const now = Date.now();
  const added = take.map((q, k) => Object.assign({}, q, {
    src: 'tg', i: start + k, b: batchId, t: now, sub: subjectId
  }));
  const next = existing.concat(added);
  await save(next, { id: batchId, ids: added.map(q => q.i) }, lecture);
  return { added, skipped: items.length - take.length, batchId, total: inSubject + added.length };
}

async function remove(id) {
  const existing = await all();
  const idx = existing.findIndex(q => Number(q.i) === Number(id));
  if (idx === -1) return null;
  const [gone] = existing.splice(idx, 1);
  await save(existing);
  return gone;
}

async function removeAll(subjectId) {
  const arr = await all();
  const kept = arr.filter(q => (q.sub || 's1') !== subjectId);
  const removed = arr.filter(q => (q.sub || 's1') === subjectId);
  if (removed.length) await save(kept);
  return removed;
}

async function restoreMany(items) {
  if (!items || !items.length) return 0;
  const arr = await all();
  let n = 0;
  items.forEach(q => {
    if (q && q.i && !arr.some(x => Number(x.i) === Number(q.i))) { arr.push(q); n++; }
  });
  if (n) await save(arr);
  return n;
}

/** يخفي سؤال مضاف من الموقع من غير ما يتحذف (يرجع بـunhide). */
async function hide(id) {
  return update(id, { hid: true });
}

/** يرجّع سؤال مخفي. */
async function unhide(id) {
  const arr = await all();
  const it = arr.find(q => Number(q.i) === Number(id));
  if (!it) return null;
  if (it.hid) { delete it.hid; await save(arr); }
  return it;
}

/** يرجّع مجموعة أسئلة مخفية مرة واحدة. */
async function unhideMany(ids) {
  const want = new Set((ids || []).map(Number));
  if (!want.size) return 0;
  const arr = await all();
  let n = 0;
  arr.forEach(q => {
    if (q.hid && want.has(Number(q.i))) { delete q.hid; n++; }
  });
  if (n) await save(arr);
  return n;
}

/** الأسئلة المخفية (اختياريًا في مادة واحدة). */
async function hiddenList(subjectId) {
  const arr = await all();
  return arr.filter(q => q.hid && (!subjectId || (q.sub || 's1') === subjectId));
}

/** اللي بيتعرض للطلبة (اختياريًا في مادة واحدة). */
async function visibleList(subjectId) {
  const arr = await all();
  return arr.filter(q => !q.hid && (!subjectId || (q.sub || 's1') === subjectId));
}

/** سؤال واحد بالرقم (أو null). */
async function find(id) {
  const arr = await all();
  return arr.find(q => Number(q.i) === Number(id)) || null;
}

/** يعدّل حقول سؤال ويحفظ. بيرجع السؤال بعد التعديل أو null لو مش موجود. */
async function update(id, patch) {
  const arr = await all();
  const idx = arr.findIndex(q => Number(q.i) === Number(id));
  if (idx === -1) return null;
  const next = Object.assign({}, arr[idx], patch || {});
  arr[idx] = next;
  await save(arr);
  return next;
}

/** المجموعات (المحاضرات) اللي فيها أسئلة مضافة في المادة دي، بالترتيب. */
async function lectures(subjectId) {
  const arr = await all();
  const out = [];
  arr.forEach(q => {
    if ((q.sub || 's1') !== subjectId) return;
    const l = q.l || DEFAULT_GROUP;
    if (!out.includes(l)) out.push(l);
  });
  return out;
}

/** يغيّر اسم مجموعة (محاضرة) لكل أسئلتها المضافة في المادة. بيرجع عدد الأسئلة. */
async function renameLecture(subjectId, from, to) {
  const arr = await all();
  let n = 0;
  arr.forEach(q => {
    if ((q.sub || 's1') === subjectId && (q.l || DEFAULT_GROUP) === from) {
      q.l = to;
      n++;
    }
  });
  if (n) await save(arr);
  return n;
}

async function undo() {
  const raw = await store.get(store.KEY.batch);
  if (!raw) return null;
  let info;
  try { info = JSON.parse(raw); } catch (e) { return null; }
  const existing = await all();
  const ids = new Set((info.ids || []).map(Number));
  const kept = existing.filter(q => !ids.has(Number(q.i)));
  const removed = existing.length - kept.length;
  if (removed) await save(kept);
  await store.del(store.KEY.batch);
  return { removed, ids: [...ids] };
}

async function getLecture() {
  return (await store.get(store.KEY.lecture)) || '';
}

async function setLecture(name) {
  if (!name) return store.del(store.KEY.lecture);
  return store.set(store.KEY.lecture, clip(name, 80));
}

module.exports = { all, list, counts, addMany, remove, removeAll, restoreMany, undo, getLecture, setLecture, find, update, hide, unhide, unhideMany, hiddenList, visibleList, lectures, renameLecture, MAX_PER_SUBJECT };
