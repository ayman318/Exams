'use strict';

/**
 * lib/manage.js: إدارة الأسئلة من البوت: تعديل نص/اختيارات/إجابة/شرح،
 * نقل سؤال لمادة أو مجموعة تانية، وتغيير اسم مجموعة أو مادة.
 *
 * الفكرة إن التعديل من الموبايل يبقى واقعي: البوت بيسأل عن الحقل،
 * وإنت بتبعت النص الجديد في رسالة، وهو بيرجعلك كارت السؤال بعد التعديل.
 *
 * الحالة اللي مستنية رد بتتخزن في Redis بمفتاح واحد (صاحب البوت واحد،
 * فمفيش تعارض) وبتنتهي بعد ١٥ دقيقة.
 */

const store = require('./store.js');
const custom = require('./custom.js');
const subjects = require('./subjects.js');
const purge = require('./purge.js');
const parse = require('./parse.js');
const menu = require('./menu.js');

const PENDING_KEY = 'quiz:edit:pending';
const LECTURES_KEY = 'quiz:menu:lectures';
const ADD_KEY = 'quiz:add:group';        // المجموعة المختارة للأسئلة الجاية
const ADD_LIST_KEY = 'quiz:add:list';    // قايمة المجموعات اللي اتعرضت في صفحة الاختيار
const TTL = 900;
const ADD_TTL = 43200;                   // ١٢ ساعة: يكفي إنه يكتب الأسئلة براحته
const ADD_LIST_TTL = 3600;
const MAX_TEXT_Q = 600;
const MAX_WHY = 1200;      // الشرح بيتخزن كامل (الشروح الطويلة بتوصل ~٧٩٠ حرف)
const MAX_GROUP = 80;

const clip = parse.clip;
const esc = menu.esc;

function backRow(extra) {
  const rows = [];
  if (extra) rows.push(extra);
  rows.push([menu.btn('🏠 القائمة', 'home')]);
  return rows;
}

/* ------------------------------------------------------------------ */
/*  الحالة المستنية                                                    */
/* ------------------------------------------------------------------ */

async function setPending(p) {
  return store.set(PENDING_KEY, JSON.stringify(p), { ex: TTL });
}

async function getPending() {
  try { return JSON.parse((await store.get(PENDING_KEY)) || 'null'); } catch (e) { return null; }
}

async function clearPending() {
  return store.del(PENDING_KEY);
}

async function saveLectures(sub, list) {
  return store.set(LECTURES_KEY, JSON.stringify({ sub: String(sub), list: list || [] }), { ex: 3600 });
}

/** بيرجع {sub, list} أو null. */
async function loadLectures() {
  try {
    const v = JSON.parse((await store.get(LECTURES_KEY)) || 'null');
    if (!v || !Array.isArray(v.list)) return null;
    return { sub: String(v.sub || ''), list: v.list };
  } catch (e) {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  المجموعة اللي الأسئلة الجاية هتنزل فيها                            */
/* ------------------------------------------------------------------ */

async function setAddGroup(sub, name) {
  return store.set(ADD_KEY, JSON.stringify({ sub: String(sub), name: String(name) }), { ex: ADD_TTL });
}

async function getAddGroup() {
  try {
    const v = JSON.parse((await store.get(ADD_KEY)) || 'null');
    if (!v || !v.name) return null;
    return { sub: String(v.sub || ''), name: String(v.name) };
  } catch (e) {
    return null;
  }
}

async function clearAddGroup() {
  return store.del(ADD_KEY);
}

/** المجموعة المختارة للمادة دي (أو ''). */
async function chosenGroup(subjectId) {
  const a = await getAddGroup();
  if (!a || !subjectId) return '';
  return a.sub === String(subjectId) ? a.name : '';
}

/* ------------------------------------------------------------------ */
/*  كارت السؤال                                                        */
/* ------------------------------------------------------------------ */

async function cardFor(id) {
  const q = await custom.find(id);
  if (!q) return null;
  const subj = await subjects.find(q.sub || 's1');
  return menu.cardView(q, subj);
}

function goneView() {
  return menu.noticeView('السؤال ده مش موجود خلاص (يمكن اتحذف).', [
    [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
  ]);
}

/* ------------------------------------------------------------------ */
/*  بداية التعديل: بنسأل عن الحقل                                      */
/* ------------------------------------------------------------------ */

async function beginEdit(id, field) {
  const q = await custom.find(id);
  if (!q) return { view: goneView() };
  const back = 'q:' + q.i;

  if (field === 't') {
    await setPending({ kind: 'qtext', qid: q.i });
    return {
      view: menu.promptView('تعديل نص السؤال',
        'ابعت نص السؤال الجديد في رسالة.\n\nالحالي:\n<code>' + esc(clip(q.q, 300)) + '</code>', back)
    };
  }

  if (field === 'x') {
    await setPending({ kind: 'qwhy', qid: q.i });
    return {
      view: menu.promptView('تعديل الشرح',
        'ابعت الشرح الجديد في رسالة، أو ابعت <code>-</code> تمسحه.\n\nالحالي:\n<code>' +
        esc(clip(q.e || 'مفيش شرح', 600)) + '</code>', back)
    };
  }

  if (field === 'o') {
    if (q.s !== 'mcq') {
      return {
        view: menu.noticeView('السؤال ده ' + menu.typeLabel(q.s) + '، مفيش فيه اختيارات تتعدل.\nتقدر تعدل الإجابة أو الشرح.', [
          [menu.btn('✅ الإجابة', 'qe:' + q.i + ':a'), menu.btn('⬅️ رجوع', back)]
        ])
      };
    }
    await setPending({ kind: 'qopts', qid: q.i });
    return {
      view: menu.promptView('تعديل الاختيارات',
        'ابعت الاختيارات، كل اختيار في سطر لوحده (٢ لـ ٦ اختيارات).\n\nمثال:\n' +
        '<code>A) Simple random\nB) Systematic\nC) Quota\nD) Convenience</code>\n\n' +
        'الحالي:\n<code>' + esc((q.o || []).map((t, k) => menu.letter(k) + ') ' + t).join('\n')) + '</code>', back)
    };
  }

  if (field === 'a') {
    if (q.s === 'mcq') {
      await setPending({ kind: 'qans', qid: q.i });
      return {
        view: menu.promptView('تعديل الإجابة الصح',
          'ابعت حرف الإجابة الصح (<code>A</code> أو <code>B</code> …) أو رقمها.\n\n' +
          (q.o || []).map((t, k) => menu.letter(k) + ') ' + esc(t)).join('\n'), back)
      };
    }
    if (q.s === 'tf') {
      await setPending({ kind: 'qans', qid: q.i });
      return {
        view: menu.promptView('تعديل الإجابة الصح',
          'ابعت <code>صح</code> أو <code>خطأ</code>.\n\nالحالية: <b>' + (q.a === 'T' ? 'صح' : 'خطأ') + '</b>', back)
      };
    }
    await setPending({ kind: 'qans', qid: q.i });
    return {
      view: menu.promptView('تعديل الإجابة النموذجية',
        (q.s === 'app'
          ? 'ابعت كل بند في سطر بالشكل: <code>العنوان: النص</code>'
          : 'ابعت الإجابة النموذجية، كل بند في سطر') +
        '.\n\nالحالية:\n<code>' + esc(menu.modelText(q)) + '</code>', back)
    };
  }

  if (field === 'l') {
    await setPending({ kind: 'qlec', qid: q.i });
    return {
      view: menu.promptView('تغيير مجموعة السؤال',
        'ابعت اسم المجموعة (المحاضرة) اللي السؤال يتحط فيها.\n\nالحالية: <b>' + esc(q.l || parse.DEFAULT_GROUP) + '</b>', back)
    };
  }

  return { view: goneView() };
}

/* ------------------------------------------------------------------ */
/*  نقل سؤال                                                           */
/* ------------------------------------------------------------------ */

async function beginMove(id) {
  const q = await custom.find(id);
  if (!q) return { view: goneView() };
  const list = await subjects.list();
  return { view: menu.movePickView(q, list) };
}

async function beginMoveTo(id, subId) {
  const q = await custom.find(id);
  if (!q) return { view: goneView() };
  const target = await subjects.find(subId);
  if (!target) {
    return {
      view: menu.noticeView('المادة دي مش موجودة خلاص.', [
        [menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]
      ])
    };
  }
  await setPending({ kind: 'move', qid: q.i, sub: target.id });
  return {
    view: menu.promptView('نقل السؤال ' + q.i + ' لمادة ' + target.name,
      'السؤال هينتقل لمادة <b>' + esc(target.name) + '</b> (<code>' + esc(target.id) + '</code>).\n\n' +
      'ابعت اسم المجموعة (المحاضرة) اللي يتحط فيها، أو ابعت <code>-</code> تخليه في مجموعته الحالية (<b>' +
      esc(q.l || parse.DEFAULT_GROUP) + '</b>).', 'q:' + q.i)
  };
}

/* ------------------------------------------------------------------ */
/*  تغيير اسم مجموعة / مادة                                            */
/* ------------------------------------------------------------------ */

async function beginLectureRename() {
  const cur = await subjects.current();
  const list = await custom.lectures(cur.id);
  await saveLectures(cur.id, list);
  return { view: menu.lecturePickView(cur, list) };
}

async function beginLectureRenameAt(index) {
  const cur = await subjects.current();
  const saved = await loadLectures();
  if (!saved || saved.sub !== cur.id) {
    return { view: menu.noticeView('القايمة دي قديمة (اتغيّرت المادة). افتحها من الأول.', [[menu.btn('✏️ اسم مجموعة', 'rlmenu')]]) };
  }
  const list = saved.list;
  const from = list[Number(index)];
  if (!from) {
    return { view: menu.noticeView('القايمة دي قديمة. افتحها من الأول.', [[menu.btn('✏️ اسم مجموعة', 'rlmenu')]]) };
  }
  const now = await custom.lectures(cur.id);
  if (!now.includes(from)) {
    return { view: menu.noticeView('المجموعة دي مش موجودة خلاص (يمكن اتحذفت أسئلتها).', [[menu.btn('✏️ اسم مجموعة', 'rlmenu')]]) };
  }
  const count = (await custom.list(cur.id)).filter(q => (q.l || parse.DEFAULT_GROUP) === from).length;
  await setPending({ kind: 'lecture', sub: cur.id, subName: cur.name, from: from });
  return {
    view: menu.promptView('تغيير اسم المجموعة',
      'المجموعة: <b>' + esc(from) + '</b>، فيها <b>' + count + '</b> سؤال مضاف.\n\n' +
      'ابعت الاسم الجديد في رسالة.', 'rlmenu')
  };
}

/* ------------------------------------------------------------------ */
/*  اختيار مجموعة الأسئلة قبل ما تتبعت                                  */
/* ------------------------------------------------------------------ */

async function beginAddGroup(page) {
  const cur = await subjects.current();
  const groups = await custom.lectures(cur.id);
  const current = await custom.getLecture();
  const chosen = await chosenGroup(cur.id);
  await store.set(ADD_LIST_KEY, JSON.stringify({ sub: cur.id, list: groups }), { ex: ADD_LIST_TTL });
  return { view: menu.addGroupView({ cur, groups, current, chosen, page: Number(page) || 0 }) };
}

/** اختار مجموعة من القايمة اللي اتعرضت. */
async function pickAddGroup(index) {
  const cur = await subjects.current();
  let saved = null;
  try { saved = JSON.parse((await store.get(ADD_LIST_KEY)) || 'null'); } catch (e) { saved = null; }
  const back = [[menu.btn('➕ إضافة أسئلة', 'add'), menu.btn('🏠 القائمة', 'home')]];
  if (!saved || !Array.isArray(saved.list) || saved.sub !== cur.id) {
    return { view: menu.noticeView('القايمة دي قديمة. افتح «➕ إضافة أسئلة» من الأول.', back) };
  }
  const name = saved.list[Number(index)];
  const now = await custom.lectures(cur.id);
  if (!name || !now.includes(name)) {
    return { view: menu.noticeView('المجموعة دي مش موجودة خلاص (يمكن أسئلتها اتغيرت). اختار واحدة تانية.', back) };
  }
  await setAddGroup(cur.id, name);
  return { view: menu.addReadyView({ cur, name }) };
}

/** «✍️ اسم جديد»: بنسأله يكتب الاسم. */
async function beginAddGroupName() {
  const cur = await subjects.current();
  const chosen = await chosenGroup(cur.id);
  await setPending({ kind: 'addname', sub: cur.id });
  return {
    view: menu.promptView('اسم المجموعة',
      'ابعت اسم المجموعة اللي الأسئلة تنزل فيها. لو المجموعة مش موجودة، هتتعمل لوحدها.\n\n' +
      'المادة: <b>' + esc(cur.name) + '</b>' +
      (chosen ? '\nالمختار دلوقتي: <b>' + esc(clip(chosen, 60)) + '</b>' : ''), 'add')
  };
}

async function beginSubjectRename() {
  const cur = await subjects.current();
  if (cur.id === 's1') {
    return {
      view: menu.noticeView('مادة <b>' + esc(cur.name) + '</b> هي البنك الأصلي، اسمها في <code>questions.js</code> على GitHub، فمش بيتغير من البوت.', [
        [menu.btn('📚 المواد', 'subs:0'), menu.btn('🏠 القائمة', 'home')]
      ])
    };
  }
  await setPending({ kind: 'subject', id: cur.id });
  return {
    view: menu.promptView('تغيير اسم المادة',
      'المادة: <b>' + esc(cur.name) + '</b> (<code>' + esc(cur.id) + '</code>)\n\n' +
      'ابعت الاسم الجديد في رسالة. رقم المادة مش بيتغير، فأسئلتها ونتايجها بتفضل زي ما هي.', 'subs:0')
  };
}

/* ------------------------------------------------------------------ */
/*  تطبيق النص اللي وصل                                               */
/* ------------------------------------------------------------------ */

function parseOptions(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(s => s.trim()).filter(Boolean);
  return lines
    .map(s => s.replace(/^([A-Ha-h]|[أ-ي]|[1-8])\s*[).:：\-]\s*/, '').trim())
    .filter(Boolean);
}

function cleanText(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseModel(q, text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(s => s.trim()).filter(Boolean);
  if (q.s === 'app') {
    const pairs = [];
    for (const line of lines) {
      const m = line.match(/^(.{1,80}?)\s*[:：\-]\s*(.+)$/);
      if (!m) return { error: 'كل بند لازم يكون بالشكل: العنوان: النص\nالسطر اللي مش مفهوم: ' + clip(line, 40) };
      pairs.push([clip(m[1], 80), clip(m[2], 600)]);
    }
    if (!pairs.length) return { error: 'مفيش بنود.' };
    return { m: pairs };
  }
  if (!lines.length) return { error: 'مفيش بنود.' };
  return { m: lines.map(x => clip(x, 300)) };
}

/**
 * بيطبّق ردّه على الحقل المستني.
 * بيرجع {view}: الرسالة اللي تتبعتله، أو {view, keep:true} لو الحقل مش صالح
 * ولسه مستنيين رد تاني.
 */
async function applyText(pending, text) {
  const raw = String(text == null ? '' : text);
  const clean = cleanText(raw);

  if (pending.kind === 'qtext') {
    if (clean.length < 3) {
      return { keep: true, view: menu.promptView('تعديل نص السؤال', 'النص قصير أوي. ابعت نص السؤال تاني (٣ حروف على الأقل).', 'q:' + pending.qid) };
    }
    if (clean.length > MAX_TEXT_Q) {
      return { keep: true, view: menu.promptView('تعديل نص السؤال', 'النص طويل أوي (الحد ' + MAX_TEXT_Q + ' حرف). ابعت نص أقصر.', 'q:' + pending.qid) };
    }
    const q = await custom.update(pending.qid, { q: clean });
    if (!q) return { view: goneView() };
    await clearPending();
    const view = await cardFor(q.i);
    return { view: menu.noticeView('✅ اتعدّل نص السؤال <code>' + q.i + '</code>.\n\n' + view.text, view.keyboard.inline_keyboard) };
  }

  if (pending.kind === 'qwhy') {
    if (clean === '-') {
      const q0 = await custom.update(pending.qid, { e: '' });
      if (!q0) return { view: goneView() };
      await clearPending();
      const v0 = await cardFor(q0.i);
      return { view: menu.noticeView('🗑️ اتشال شرح السؤال <code>' + q0.i + '</code>.\n\n' + v0.text, v0.keyboard.inline_keyboard) };
    }
    if (clean.length < 2) {
      return { keep: true, view: menu.promptView('تعديل الشرح', 'الشرح قصير أوي. ابعته تاني، أو ابعت <code>-</code> تمسحه.', 'q:' + pending.qid) };
    }
    if (clean.length > MAX_WHY) {
      return { keep: true, view: menu.promptView('تعديل الشرح', 'الشرح طويل أوي (الحد ' + MAX_WHY + ' حرف).', 'q:' + pending.qid) };
    }
    const q = await custom.update(pending.qid, { e: clip(clean, MAX_WHY) });
    if (!q) return { view: goneView() };
    await clearPending();
    const view = await cardFor(q.i);
    return { view: menu.noticeView('✅ اتعدّل شرح السؤال <code>' + q.i + '</code>.\n\n' + view.text, view.keyboard.inline_keyboard) };
  }

  if (pending.kind === 'qopts') {
    const opts = parseOptions(raw);
    if (opts.length < 2) {
      return { keep: true, view: menu.promptView('تعديل الاختيارات', 'لازم اختيارين على الأقل، كل واحد في سطر.', 'q:' + pending.qid) };
    }
    if (opts.length > 6) {
      return { keep: true, view: menu.promptView('تعديل الاختيارات', 'الحد ٦ اختيارات.', 'q:' + pending.qid) };
    }
    if (opts.some(o => o.length > 300)) {
      return { keep: true, view: menu.promptView('تعديل الاختيارات', 'فيه اختيار طويل أوي (الحد ٣٠٠ حرف).', 'q:' + pending.qid) };
    }
    const before = await custom.find(pending.qid);
    if (!before) return { view: goneView() };
    const idx = Number(before.a);
    const keepAnswer = Number.isInteger(idx) && idx >= 0 && idx < opts.length;
    const q = await custom.update(pending.qid, keepAnswer ? { o: opts } : { o: opts, a: 0 });
    if (!q) return { view: goneView() };
    await clearPending();
    if (!keepAnswer) {
      // الإجابة القديمة بقت برّه الاختيارات: بنسأله عن الإجابة الصح الجديدة
      await setPending({ kind: 'qans', qid: q.i });
      return {
        view: menu.promptView('الإجابة الصح اتغيرت',
          'الاختيارات اتعدّلت، فمحتاج تحدد الإجابة الصح من جديد.\n\n' +
          opts.map((t, k) => menu.letter(k) + ') ' + esc(t)).join('\n') +
          '\n\nابعت الحرف (<code>A</code> …) أو رقم الاختيار.', 'q:' + q.i)
      };
    }
    const view = await cardFor(q.i);
    return { view: menu.noticeView('✅ اتعدّلت اختيارات السؤال <code>' + q.i + '</code>.\n\n' + view.text, view.keyboard.inline_keyboard) };
  }

  if (pending.kind === 'qans') {
    const q0 = await custom.find(pending.qid);
    if (!q0) return { view: goneView() };
    if (q0.s === 'mcq') {
      const opts = Array.isArray(q0.o) ? q0.o : [];
      const idx = parse.optionIndex(clean);
      if (idx == null || idx < 0 || idx >= opts.length) {
        return {
          keep: true,
          view: menu.promptView('تعديل الإجابة الصح',
            'مش عارف الإجابة من اللي كتبته. ابعت حرف من الاختيارات:\n\n' +
            opts.map((t, k) => menu.letter(k) + ') ' + esc(t)).join('\n'), 'q:' + q0.i)
        };
      }
      const q = await custom.update(q0.i, { a: idx });
      await clearPending();
      const view = await cardFor(q.i);
      return { view: menu.noticeView('✅ اتعدّلت الإجابة الصح للسؤال <code>' + q.i + '</code>.\n\n' + view.text, view.keyboard.inline_keyboard) };
    }
    if (q0.s === 'tf') {
      const t = parse.truthAnswer(clean);
      if (!t) {
        return { keep: true, view: menu.promptView('تعديل الإجابة الصح', 'ابعت <code>صح</code> أو <code>خطأ</code> بالظبط.', 'q:' + q0.i) };
      }
      const q = await custom.update(q0.i, { a: t });
      await clearPending();
      const view = await cardFor(q.i);
      return { view: menu.noticeView('✅ اتعدّلت الإجابة الصح للسؤال <code>' + q.i + '</code>.\n\n' + view.text, view.keyboard.inline_keyboard) };
    }
    const parsed = parseModel(q0, raw);
    if (parsed.error) {
      return { keep: true, view: menu.promptView('تعديل الإجابة النموذجية', esc(parsed.error), 'q:' + q0.i) };
    }
    const q = await custom.update(q0.i, { m: parsed.m });
    await clearPending();
    const view = await cardFor(q.i);
    return { view: menu.noticeView('✅ اتعدّلت الإجابة النموذجية للسؤال <code>' + q.i + '</code>.\n\n' + view.text, view.keyboard.inline_keyboard) };
  }

  if (pending.kind === 'qlec') {
    if (clean.length < 1) {
      return { keep: true, view: menu.promptView('تغيير مجموعة السؤال', 'ابعت اسم المجموعة.', 'q:' + pending.qid) };
    }
    const q = await custom.update(pending.qid, { l: clip(clean, 80) });
    if (!q) return { view: goneView() };
    await clearPending();
    const view = await cardFor(q.i);
    return { view: menu.noticeView('✅ السؤال <code>' + q.i + '</code> بقى في مجموعة <b>' + esc(q.l) + '</b>.\n\n' + view.text, view.keyboard.inline_keyboard) };
  }

  if (pending.kind === 'move') {
    const q0 = await custom.find(pending.qid);
    if (!q0) return { view: goneView() };
    const target = await subjects.find(pending.sub);
    if (!target) {
      await clearPending();
      return { view: menu.noticeView('المادة اللي كان هينتقل ليها مش موجودة خلاص. ابدأ النقل من الأول.', [[menu.btn('📋 الأسئلة', 'list:0')]]) };
    }
    const patch = { sub: target.id };
    if (clean !== '-') {
      if (!clean.length) {
        return { keep: true, view: menu.promptView('نقل السؤال', 'ابعت اسم المجموعة، أو <code>-</code> تخليه في مجموعته الحالية.', 'q:' + q0.i) };
      }
      patch.l = clip(clean, 80);
    }
    const q = await custom.update(q0.i, patch);
    await clearPending();
    const view = await cardFor(q.i);
    return {
      view: menu.noticeView('🔀 السؤال <code>' + q.i + '</code> انتقل لمادة <b>' + esc(target.name) + '</b> (<code>' + esc(target.id) + '</code>)' +
        (patch.l ? ' ومجموعة <b>' + esc(patch.l) + '</b>' : ' وفضل في مجموعته') + '.\n\n' + view.text, view.keyboard.inline_keyboard)
    };
  }

  if (pending.kind === 'lecture') {
    if (clean.length < 1) {
      return { keep: true, view: menu.promptView('تغيير اسم المجموعة', 'ابعت الاسم الجديد.', 'rlmenu') };
    }
    if (clean === pending.from) {
      await clearPending();
      return { view: menu.noticeView('الاسم زي ما هو، مفيش حاجة اتغيرت.', [[menu.btn('✏️ اسم مجموعة', 'rlmenu'), menu.btn('🏠 القائمة', 'home')]]) };
    }
    const to = clip(clean, MAX_GROUP);
    // مش بنخلي مجموعتين في نفس المادة بنفس الاسم، عشان الدمج مش بيترجع
    const others = (await custom.lectures(pending.sub)).filter(g => g !== pending.from);
    if (others.some(g => g.toLowerCase() === to.toLowerCase())) {
      return {
        keep: true,
        view: menu.promptView('تغيير اسم المجموعة',
          'فيه مجموعة تانية في المادة دي اسمها <b>' + esc(to) + '</b>.\n' +
          'اختار اسم مختلف، أو غيّر اسم التانية الأول.\n\n' +
          'المجموعة اللي بتغيّر اسمها: <b>' + esc(pending.from) + '</b>', 'rlmenu')
      };
    }
    const n = await custom.renameLecture(pending.sub, pending.from, to);
    if (!n) {
      await clearPending();
      return { view: menu.noticeView('مفيش أسئلة في المجموعة دي خلاص، فمفيش حاجة اتغيرت.', [[menu.btn('✏️ اسم مجموعة', 'rlmenu'), menu.btn('🏠 القائمة', 'home')]]) };
    }
    let stats = 0;
    try { stats = await purge.renameLectureStats(pending.sub, pending.subName, pending.from, to); } catch (e) { stats = 0; }
    // المجموعة الحالية (اللي اللوحة بتعرضها) لازم تتبع الاسم الجديد،
    // وإلا الاسم القديم يفضل ظاهر ومستخدم في الإضافة
    let followed = false;
    try {
      const curLec = await custom.getLecture();
      if (curLec && curLec === pending.from) { await custom.setLecture(to); followed = true; }
    } catch (e) { followed = false; }
    // ولو كان فيه مجموعة مختارة للأسئلة الجاية بنفس الاسم، ننقلها للاسم الجديد
    try {
      const picked = await getAddGroup();
      if (picked && picked.sub === pending.sub && picked.name === pending.from) await setAddGroup(picked.sub, to);
    } catch (e) { /* مش حاجز */ }
    await clearPending();
    return {
      view: menu.noticeView([
        '✅ <b>اتغير اسم المجموعة</b>',
        'من: <b>' + esc(pending.from) + '</b>',
        'لـ: <b>' + esc(to) + '</b>',
        'الأسئلة اللي اتغيرت: ' + n,
        stats ? 'ونقلت ' + stats + ' عدّاد في الإحصائيات للاسم الجديد.' : 'مفيش عدّادات إحصائيات للاسم القديم.',
        followed ? 'والمحاضرة الحالية بقت الاسم الجديد.' : '',
        '',
        'الأسئلة نفسها زي ما هي، بأرقامها ونتايجها.'
      ].filter(Boolean).join('\n'), [[menu.btn('📋 الأسئلة', 'list:0'), menu.btn('🏠 القائمة', 'home')]])
    };
  }

  if (pending.kind === 'addname') {
    if (clean.length < 1) {
      return { keep: true, view: menu.promptView('اسم المجموعة', 'اكتب اسم المجموعة الأول (حرف واحد على الأقل).', 'add') };
    }
    if (clean.length > MAX_GROUP) {
      return { keep: true, view: menu.promptView('اسم المجموعة', 'الاسم طويل أوي (الحد ' + MAX_GROUP + ' حرف). ابعت اسم أقصر.', 'add') };
    }
    const cur = await subjects.current();
    const name = clip(clean, MAX_GROUP);
    await setAddGroup(cur.id, name);
    await clearPending();
    return { view: menu.addReadyView({ cur, name }) };
  }

  if (pending.kind === 'subject') {
    if (clean.length < 2) {
      return { keep: true, view: menu.promptView('تغيير اسم المادة', 'الاسم قصير أوي. ابعت اسم تاني.', 'subs:0') };
    }
    const r = await subjects.rename(pending.id, clean);
    await clearPending();
    if (r.error === 'builtin') {
      return { view: menu.noticeView('مادة البنك الأصلي اسمها في <code>questions.js</code>، مش بتتغير من البوت.', [[menu.btn('📚 المواد', 'subs:0')]]) };
    }
    if (r.error === 'taken') {
      return { view: menu.noticeView('فيه مادة تانية بنفس الاسم ده. اختار اسم مختلف.', [[menu.btn('📚 المواد', 'subs:0')]]) };
    }
    if (r.error) {
      return { view: menu.noticeView('مش قادر أغيّر الاسم. جرّب تاني.', [[menu.btn('📚 المواد', 'subs:0')]]) };
    }
    let stats = 0;
    try { stats = await purge.renameSubjectStats(r.before, r.subject.name); } catch (e) { stats = 0; }
    return {
      view: menu.noticeView('✅ اسم المادة بقى <b>' + esc(r.subject.name) + '</b> (<code>' + esc(r.subject.id) + '</code>)' +
        (stats ? '\nونقلت ' + stats + ' عدّاد إحصائيات للاسم الجديد.' : '') +
        '\nالرقم زي ما هو، فالأسئلة والمتصدرين شغالين زي ما هم.', [[menu.btn('🏠 القائمة', 'home')]])
    };
  }

  await clearPending();
  return { view: menu.noticeView('مش فاهم الرد. ابدأ من الأول.', backRow()) };
}

module.exports = {
  PENDING_KEY,
  setPending, getPending, clearPending,
  setAddGroup, getAddGroup, clearAddGroup, chosenGroup,
  cardFor, beginEdit, beginMove, beginMoveTo,
  beginLectureRename, beginLectureRenameAt, beginSubjectRename,
  beginAddGroup, pickAddGroup, beginAddGroupName,
  applyText, parseOptions
};
