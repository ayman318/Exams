'use strict';

/**
 * GET /api/status
 * حالة الموقع للطلبة: { ok, paused }
 * الصفحة بتسأل عليه وهي بتفتح، ولو متوقف بتوري «الموقع متوقف مؤقتاً».
 */

const live = require('../lib/live.js');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
    return;
  }
  let paused = false;
  try {
    paused = await live.paused();
  } catch (e) {
    paused = false;
  }
  res.status(200).json({ ok: true, paused: paused });
};
