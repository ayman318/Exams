/* مساعد المذاكرة: زرار عائم + شات، على كل صفحات الموقع.
   المفتاح مش هنا خالص — الصفحة بتكلم /api/chat والسيرفر هو اللي بيكلم جوجل.
   المحادثة بتفضل في الصفحة نفسها، مش بتتخزن على السيرفر. */
(function () {
  'use strict';
  if (window.__srbChat) return;
  window.__srbChat = true;

  var API = '/api/chat';
  var DEV_KEY = 'srb_chat_dev_v1';
  var MAX_SEND = 10;          // أقصى عدد رسائل بتروح للسيرفر مع كل طلب
  var MAX_LEN = 900;          // أقصى طول للرسالة الواحدة من المتصفح

  var T = {
    fab: 'المساعد',
    title: 'مساعد المذاكرة',
    sub: 'اسأل في أي حاجة في المنهج',
    subCtx: 'شايف السؤال اللي قدامك',
    welcome: 'أهلاً بيك. أنا مساعد المذاكرة — اسألني عن أي سؤال أو مصطلح في المنهج، وأنا أشرحلك بالمصري.',
    ctxStrip: 'المساعد شايف السؤال ده',
    ctxWrong: '— وإجابتك غلط',
    placeholder: 'اكتب سؤالك…',
    send: 'ابعت',
    thinking: 'بيفكر…',
    foot: 'المساعد ممكن يغلط — راجع المحاضرة قبل الامتحان.',
    offline: 'مفيش نت دلوقتي. المساعد محتاج اتصال.',
    unreachable: 'مش قادر أوصل للمساعد دلوقتي. جرّب تاني.',
    limited: 'وصلت للحد اليومي من رسائل المساعد. ترجع تكمل بكرة.',
    limitedPh: 'الحد اليومي خلص — بكرة إن شاء الله',
    left: function (n) { return 'فاضلك ' + n + ' رسالة النهاردة'; },
    chips: [
      ['إزاي أحل سؤال اختيار من متعدد؟', 'إزاي أحل سؤال اختيار من متعدد صح؟'],
      ['الفرق بين المتغير المستقل والتابع', 'اشرحلي الفرق بين المتغير المستقل (independent) والتابع (dependent) بمثال.'],
      ['إيه معنى validity و reliability؟', 'إيه معنى validity و reliability، وإيه الفرق بينهم؟']
    ],
    chipsCtx: [
      ['اشرحلي السؤال ده', 'اشرحلي السؤال اللي أنا واقف عليه ده.'],
      ['ليه الإجابة دي صح؟', 'ليه الإجابة الصح هي دي؟ اشرحلي ببساطة.'],
      ['ترجملي المصطلحات', 'ترجملي مصطلحات السؤال ده للعربي واشرح كل واحد.']
    ]
  };

  var state = {
    open: false,
    welcomed: false,
    min: false,
    busy: false,
    limited: false,
    left: null,
    msgs: []      // { role:'user'|'assistant', text }
  };

  function deviceId() {
    try {
      var v = localStorage.getItem(DEV_KEY);
      if (v && v.length >= 8) return v;
      v = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(DEV_KEY, v);
      return v;
    } catch (e) {
      if (!window.__srbChatDev) window.__srbChatDev = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      return window.__srbChatDev;
    }
  }

  function context() {
    try {
      if (typeof window.srbChatContext === 'function') return window.srbChatContext();
    } catch (e) {}
    return null;
  }

  /* ---------- الستايل ---------- */
  var css = [
    'body.srb-chat-on{padding-bottom:calc(92px + env(safe-area-inset-bottom))}',
    '#srb-fab{position:fixed;left:14px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:3000;',
    ' display:flex;align-items:center;gap:7px;border:0;border-radius:999px;padding:10px 14px;',
    ' background:var(--accent);color:var(--accent-ink);font:inherit;font-size:14.5px;font-weight:700;',
    ' box-shadow:0 6px 20px -6px rgba(16,24,32,.45);cursor:pointer;transition:transform .12s,filter .15s}',
    '#srb-fab:hover{filter:brightness(1.06)}',
    '#srb-fab:active{transform:scale(.97)}',
    '#srb-fab svg{width:19px;height:19px;flex-shrink:0}',
    '#srb-fab .srb-dot{width:7px;height:7px;border-radius:50%;background:var(--accent-ink);opacity:.85}',
    'body.srb-chat-open #srb-fab{display:none}',
    '#srb-panel{position:fixed;left:0;right:0;bottom:0;z-index:3001;display:none;flex-direction:column;',
    ' background:var(--card);color:var(--ink);border:1px solid var(--line);border-bottom:0;',
    ' border-radius:20px 20px 0 0;box-shadow:0 -8px 40px -12px rgba(16,24,32,.45);',
    ' height:min(76vh,620px);height:min(76dvh,620px);max-height:calc(100% - 24px);overflow:hidden}',
    'body.srb-chat-open #srb-panel{display:flex}',
    '#srb-panel.srb-min{height:auto}',
    '#srb-panel.srb-min .srb-log,#srb-panel.srb-min .srb-chips,#srb-panel.srb-min .srb-ctx,',
    '#srb-panel.srb-min .srb-composer,#srb-panel.srb-min .srb-foot{display:none}',
    '.srb-head{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--line);',
    ' padding-top:calc(12px + env(safe-area-inset-top) * 0)}',
    '.srb-ava{width:34px;height:34px;border-radius:11px;background:var(--accent-soft);color:var(--accent);',
    ' display:grid;place-items:center;flex-shrink:0}',
    '.srb-ava svg{width:18px;height:18px}',
    '.srb-tt{flex:1;min-width:0;line-height:1.25}',
    '.srb-tt b{display:block;font-size:15px;font-weight:800}',
    '.srb-tt span{display:block;font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.srb-ib{width:34px;height:34px;border-radius:10px;border:1px solid var(--line);background:transparent;',
    ' color:var(--muted);font:inherit;font-size:16px;line-height:1;cursor:pointer;flex-shrink:0}',
    '.srb-ib:hover{color:var(--ink);border-color:var(--accent)}',
    '.srb-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;',
    ' -webkit-overflow-scrolling:touch;overscroll-behavior:contain}',
    '.srb-m{max-width:88%;border-radius:14px;padding:10px 12px;font-size:14.5px;line-height:1.6;',
    ' white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere}',
    '.srb-m.bot{align-self:flex-start;background:var(--bg);border:1px solid var(--line);border-start-start-radius:5px}',
    '.srb-m.me{align-self:flex-end;background:var(--accent);color:var(--accent-ink);border-start-end-radius:5px}',
    '.srb-m.err{align-self:flex-start;background:var(--bad-soft);border:1px solid color-mix(in srgb, var(--bad) 30%, transparent);',
    ' color:var(--ink);border-start-start-radius:5px}',
    '.srb-m strong{font-weight:800}',
    '.srb-m ul{margin:6px 0;padding-inline-start:18px}',
    '.srb-m li{margin:3px 0}',
    '.srb-m p{margin:0 0 7px}',
    '.srb-m p:last-child{margin:0}',
    '.srb-typing{align-self:flex-start;display:flex;gap:4px;padding:12px 14px;background:var(--bg);',
    ' border:1px solid var(--line);border-radius:14px;border-start-start-radius:5px}',
    '.srb-typing i{width:6px;height:6px;border-radius:50%;background:var(--muted);animation:srb-b 1.1s infinite}',
    '.srb-typing i:nth-child(2){animation-delay:.15s}.srb-typing i:nth-child(3){animation-delay:.3s}',
    '@keyframes srb-b{0%,60%,100%{opacity:.25;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}',
    '@media (prefers-reduced-motion: reduce){.srb-typing i{animation:none}}',
    '.srb-chips{display:flex;gap:7px;flex-wrap:wrap;align-self:stretch}',
    '.srb-chips:empty{display:none}',
    '.srb-chips button{font:inherit;font-size:13px;font-weight:600;color:var(--ink);background:transparent;',
    ' border:1px solid var(--line);border-radius:999px;padding:7px 12px;cursor:pointer;text-align:start}',
    '.srb-chips button:hover{border-color:var(--accent);color:var(--accent)}',
    '.srb-ctx{display:none;align-items:center;gap:7px;margin:0 14px 8px;padding:8px 11px;border-radius:11px;',
    ' background:var(--accent-soft);color:var(--accent);font-size:12.5px;font-weight:700}',
    '.srb-ctx.on{display:flex}',
    '.srb-ctx svg{width:15px;height:15px;flex-shrink:0}',
    '.srb-composer{display:flex;align-items:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--line);',
    ' padding-bottom:calc(10px + env(safe-area-inset-bottom))}',
    '.srb-composer textarea{flex:1;min-height:44px;max-height:112px;resize:none;font:inherit;font-size:15px;',
    ' line-height:1.5;color:var(--ink);background:var(--bg);border:1.5px solid var(--line);border-radius:13px;',
    ' padding:11px 12px;margin:0}',
    '.srb-composer textarea:focus{outline:none;border-color:var(--accent)}',
    '.srb-composer button{flex-shrink:0;border:0;border-radius:13px;background:var(--accent);color:var(--accent-ink);',
    ' font:inherit;font-size:14px;font-weight:800;padding:12px 15px;cursor:pointer;min-height:44px}',
    '.srb-composer button:disabled{opacity:.45;cursor:default}',
    '.srb-foot{padding:0 14px 10px;font-size:11.5px;color:var(--muted);text-align:center}',
    '@media (min-width:720px){',
    ' #srb-panel{left:18px;right:auto;bottom:calc(84px + env(safe-area-inset-bottom));width:392px;',
    '  border:1px solid var(--line);border-radius:18px;height:min(70vh,600px);box-shadow:var(--shadow)}',
    ' .srb-composer{padding-bottom:10px}',
    ' #srb-fab{left:18px}',
    '}'
  ].join('\n');

  var style = document.createElement('style');
  style.id = 'srb-chat-css';
  style.textContent = css;
  document.head.appendChild(style);

  /* ---------- الماركب ---------- */
  var fab = document.createElement('button');
  fab.id = 'srb-fab';
  fab.type = 'button';
  fab.setAttribute('aria-label', T.fab);
  fab.setAttribute('aria-expanded', 'false');
  fab.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9.6 9.6 0 0 1-3.3-.6L3 21l1.7-4.6A8.4 8.4 0 0 1 12 3.1a8.4 8.4 0 0 1 9 8.4z"/></svg>'
    + '<span>' + T.fab + '</span>';

  var panel = document.createElement('div');
  panel.id = 'srb-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', T.title);
  panel.innerHTML = ''
    + '<div class="srb-head">'
    + '  <div class="srb-ava" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '    <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"/>'
    + '    <path d="M18.5 15.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z"/></svg></div>'
    + '  <div class="srb-tt"><b>' + T.title + '</b><span id="srb-sub">' + T.sub + '</span></div>'
    + '  <button class="srb-ib" id="srb-min" type="button" aria-label="تصغير">–</button>'
    + '  <button class="srb-ib" id="srb-close" type="button" aria-label="إغلاق">✕</button>'
    + '</div>'
    + '<div class="srb-ctx" id="srb-ctx">'
    + '  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>'
    + '  <span id="srb-ctx-t">' + T.ctxStrip + '</span>'
    + '</div>'
    + '<div class="srb-log" id="srb-log" role="log" aria-live="polite"></div>'
    + '<div class="srb-composer">'
    + '  <textarea id="srb-in" rows="1" placeholder="' + T.placeholder + '" aria-label="' + T.placeholder + '" maxlength="' + MAX_LEN + '"></textarea>'
    + '  <button id="srb-send" type="button">' + T.send + '</button>'
    + '</div>'
    + '<div class="srb-foot">' + T.foot + '</div>';

  function mount() {
    if (!document.body) return;
    document.body.appendChild(fab);
    document.body.appendChild(panel);
    document.body.classList.add('srb-chat-on');
    wire();
  }

  var log, input, sendBtn, subEl, ctxEl, ctxText, chipsEl;

  function wire() {
    log = document.getElementById('srb-log');
    input = document.getElementById('srb-in');
    sendBtn = document.getElementById('srb-send');
    subEl = document.getElementById('srb-sub');
    ctxEl = document.getElementById('srb-ctx');
    ctxText = document.getElementById('srb-ctx-t');
    chipsEl = document.getElementById('srb-chips');
    if (!chipsEl) {              // الاقتراحات بتتحرك جوّه المحادثة، فبتتعمل هنا
      chipsEl = document.createElement('div');
      chipsEl.className = 'srb-chips';
      chipsEl.id = 'srb-chips';
    }

    fab.addEventListener('click', function () { open(); });
    document.getElementById('srb-close').addEventListener('click', function () { close(); });
    document.getElementById('srb-min').addEventListener('click', function () {
      state.min = !state.min;
      panel.classList.toggle('srb-min', state.min);
      document.getElementById('srb-min').textContent = state.min ? '+' : '–';
      document.getElementById('srb-min').setAttribute('aria-label', state.min ? 'تكبير' : 'تصغير');
      if (!state.min) setTimeout(function () { input.focus(); }, 30);
    });
    sendBtn.addEventListener('click', function () { send(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });
    input.addEventListener('input', function () {
      input.style.height = 'auto';
      input.style.height = Math.min(112, input.scrollHeight) + 'px';
      sendBtn.disabled = state.busy || state.limited;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) close();
    });
  }

  /* ---------- عرض الرسايل ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ماركداون بسيط: **عريض**، سطور - أو • تبقى ليستة، والأرقام زي ما هي */
  function fmt(txt) {
    var lines = esc(txt).split(/\n{2,}/);
    return lines.map(function (block) {
      var rows = block.split('\n');
      var out = [];
      var list = [];
      function flush() {
        if (list.length) {
          out.push('<ul>' + list.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>');
          list = [];
        }
      }
      rows.forEach(function (r) {
        var line = r.trim();
        if (!line) { flush(); return; }
        var m = line.match(/^[-•*]\s+(.*)$/);
        if (m) { list.push(bold(m[1])); return; }
        flush();
        out.push('<p>' + bold(line) + '</p>');
      });
      flush();
      return out.join('');
    }).join('');
  }

  function bold(s) {
    return s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  function bubble(kind, txt) {
    var el = document.createElement('div');
    el.className = 'srb-m ' + kind;
    if (kind === 'bot') el.innerHTML = fmt(txt);
    else el.textContent = txt;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function typing(on) {
    var old = document.getElementById('srb-typing');
    if (old) old.remove();
    if (!on) return;
    var el = document.createElement('div');
    el.className = 'srb-typing';
    el.id = 'srb-typing';
    el.setAttribute('aria-label', T.thinking);
    el.innerHTML = '<i></i><i></i><i></i>';
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }

  function paintChips() {
    var ctx = context();
    var list = ctx ? T.chipsCtx : T.chips;
    chipsEl.innerHTML = '';
    if (state.msgs.length) return;    // أول ما المحادثة تبدأ، الاقتراحات بتتشال
    if (chipsEl.parentNode !== log) log.appendChild(chipsEl);
    list.forEach(function (pair) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = pair[0];
      b.addEventListener('click', function () {
        input.value = pair[1];
        input.dispatchEvent(new Event('input'));
        send();
      });
      chipsEl.appendChild(b);
    });
  }

  function paintContext() {
    var ctx = context();
    if (ctx && ctx.question) {
      ctxEl.classList.add('on');
      ctxText.textContent = T.ctxStrip + (ctx.verdict === 'wrong' ? ' ' + T.ctxWrong : '');
      subEl.textContent = T.subCtx;
    } else {
      ctxEl.classList.remove('on');
      subEl.textContent = state.left != null ? T.left(state.left) : T.sub;
    }
  }

  function setBusy(on) {
    state.busy = on;
    input.disabled = on || state.limited;
    sendBtn.disabled = on || state.limited;
    sendBtn.textContent = on ? '…' : T.send;
  }

  function open() {
    if (state.open) { input.focus(); return; }
    state.open = true;
    document.body.classList.add('srb-chat-open');
    fab.setAttribute('aria-expanded', 'true');
    paintContext();
    if (!state.welcomed) {
      bubble('bot', T.welcome);
      state.welcomed = true;
    }
    paintChips();
    setTimeout(function () {
      if (window.matchMedia && window.matchMedia('(min-width:720px)').matches) input.focus();
      log.scrollTop = log.scrollHeight;
    }, 60);
  }

  function close() {
    state.open = false;
    document.body.classList.remove('srb-chat-open');
    fab.setAttribute('aria-expanded', 'false');
  }

  function send() {
    if (state.busy || state.limited) return;
    var txt = String(input.value || '').trim().slice(0, MAX_LEN);
    if (!txt) return;
    input.value = '';
    input.style.height = 'auto';
    bubble('me', txt);
    state.msgs.push({ role: 'user', text: txt });
    chipsEl.innerHTML = '';
    setBusy(true);
    typing(true);

    var payload = {
      device: deviceId(),
      messages: state.msgs.slice(-MAX_SEND),
      context: context()
    };

    fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        return { ok: r.ok, json: j };
      });
    }).then(function (res) {
      typing(false);
      var j = res.json || {};
      if (res.ok && j.ok && j.reply) {
        bubble('bot', j.reply);
        state.msgs.push({ role: 'assistant', text: j.reply });
        if (typeof j.left === 'number') state.left = j.left;
        paintContext();
        setBusy(false);
        return;
      }
      var msg = j.message || T.unreachable;
      if (j.error === 'limited') {
        state.limited = true;
        input.placeholder = T.limitedPh;
        msg = j.message || T.limited;
      }
      bubble('err', msg);
      setBusy(false);
    }).catch(function () {
      typing(false);
      bubble('err', navigator.onLine === false ? T.offline : T.unreachable);
      setBusy(false);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
