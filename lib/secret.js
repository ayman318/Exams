'use strict';
const crypto = require('crypto');

/** سر الـ webhook المشتق من التوكن + مفتاح الأدمن. ثابت طول ما الاتنين ما اتغيروش. */
function webhookSecret(token, adminKey) {
  return crypto.createHash('sha256').update('quiz|' + token + '|' + adminKey).digest('hex').slice(0, 32);
}

module.exports = { webhookSecret };
