'use strict';

/**
 * POST /api/presence   { id }
 * نبضة خفيفة من كل صفحة مفتوحة (مرة في الدقيقة بالكتير): بتسجّل الزائر
 * وبتشيل اللي عدّت دقيقته، وبترجع العدد الحالي + حالة الموقع.
 *
 * GET /api/presence  بيرجّع العدد من غير ما يسجّل حد.
 */

const live = require('../lib/live.js');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    let n = 0;
    try { n = await live.online(); } catch (e) { n = 0; }
    res.status(200).json({ ok: true, online: n });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = null; }
  }
  const id = live.cleanId(body && body.id);
  if (!id) {
    res.status(200).json({ ok: false, error: 'no_id' });
    return;
  }

  try {
    const n = await live.ping(id);
    const paused = await live.paused();
    res.status(200).json({ ok: true, online: n == null ? 0 : n, paused: paused });
  } catch (e) {
    // النبضة مش حاجة حرجة: الصفحة بتكمل عادي
    res.status(200).json({ ok: false, error: (e && e.code) || 'store_error' });
  }
};
