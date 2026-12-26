'use strict';

/**
 * lib/anyq.js — سؤال واحد، سواء كان مضاف من البوت أو من البنك الأصلي.
 *
 * البوت بيسأل هنا، والفرق بين الاتنين بيتحل في مكان واحد:
 *   المضاف  → بيتعدل/بيتحذف في التخزين بتاعه زي الأول، وله إخفاء كمان.
 *   الأصلي  → بيتعدل/بيتخفي كـ«تعديل فوق الملف» (lib/builtin.js)،
 *             فمفيش حاجة محتاجة تعديل في questions.js ولا نشر جديد.
 */

const custom = require('./custom.js');
const builtin = require('./builtin.js');

const DEFAULT_GROUP = 'أسئلة جديدة';

function mark(q) {
  if (!q) return null;
  const out = Object.assign({}, q);
  out.builtin = !!(q.builtin === true);
  out.hidden = q.hidden === true || q.hid === true;
  return out;
}

/** السؤال بأي مصدر (أو null). */
async function find(id) {
  const c = await custom.find(id);
  if (c) return mark(Object.assign({}, c, { builtin: false }));
  return mark(await builtin.find(id));
}

/** أصلي ولا مضاف؟ */
async function isBuiltin(id) {
  if (await custom.find(id)) return false;
  return builtin.isBuiltin(id);
}

/** تعديل حقول سؤال، أي كان مصدره (نص، اختيارات، إجابة، شرح، مجموعة، مادة). */
async function update(id, fields) {
  if (await custom.find(id)) return custom.update(id, fields);
  return builtin.patch(id, fields);
}

/** إخفاء من الموقع (مش حذف). */
async function hide(id) {
  if (await custom.find(id)) return mark(await custom.hide(id));
  return mark(await builtin.hide(id));
}

/** رجّع سؤال مخفي. */
async function unhide(id) {
  if (await custom.find(id)) return mark(await custom.unhide(id));
  return mark(await builtin.unhide(id));
}

/** رجّع مجموعة أسئلة مخفية (أصلي ومضاف) في قراية وكتابة واحدة لكل مصدر. */
async function unhideMany(ids) {
  const list = (ids || []).map(Number).filter(n => n);
  if (!list.length) return 0;
  const cust = await custom.all();
  const mine = new Set(cust.map(q => Number(q.i)));
  const cIds = list.filter(id => mine.has(id));
  const bIds = list.filter(id => !mine.has(id));
  let n = 0;
  if (cIds.length) { try { n += await custom.unhideMany(cIds); } catch (e) { /* نكمل */ } }
  if (bIds.length) { try { n += await builtin.unhideMany(bIds); } catch (e) { /* نكمل */ } }
  return n;
}

/**
 * حذف نهائي: المضاف بيتشال من التخزين، والأصلي بيتخبى
 * (لأن أصله في questions.js، فمفيش حاجة تتشال من الداتابيز).
 */
async function remove(id) {
  const c = await custom.find(id);
  if (c) return { removed: true, hidden: false, q: c };
  const q = await builtin.find(id);
  if (!q) return null;
  await builtin.hide(id);
  return { removed: false, hidden: true, q: q };
}

/** كل أسئلة المادة: الأصلي والمضاف، والمخفي جوّاهم ومعلّم hidden. */
async function list(subjectId) {
  const b = (await builtin.list(subjectId)).map(mark);
  const c = (await custom.list(subjectId)).map(q => mark(Object.assign({}, q, { builtin: false })));
  return b.concat(c);
}

/** اللي بيتعرض للطلبة بس. */
async function visible(subjectId) {
  return (await list(subjectId)).filter(q => !q.hidden);
}

/** المجموعات في مادة: الاسم، عدد الظاهر، عدد المخفي، وتوزيع الأنواع. */
async function groups(subjectId) {
  const qs = await list(subjectId);
  const at = new Map();
  const out = [];
  qs.forEach(q => {
    const l = q.l || DEFAULT_GROUP;
    if (!at.has(l)) {
      at.set(l, out.length);
      out.push({ l: l, n: 0, hidden: 0, last: 0, types: { tf: 0, mcq: 0, list: 0, app: 0 } });
    }
    const g = out[at.get(l)];
    if (q.t && Number(q.t) > g.last) g.last = Number(q.t);
    if (q.hidden) { g.hidden++; return; }
    g.n++;
    g.types[q.s] = (g.types[q.s] || 0) + 1;
  });
  // اللي اتلمس آخر مرة الأول (مجموعاته فيها أسئلة جديدة/مضافة)، والباقي بترتيب البنك
  out.sort((a, b) => (b.last || 0) - (a.last || 0));
  return out;
}

module.exports = { find, isBuiltin, update, hide, unhide, unhideMany, remove, list, visible, groups, mark };
