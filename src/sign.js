'use strict';

/**
 * 易支付协议（MD5 签名家族）V1 签名/验签——零依赖实现。
 *
 * 统一口径（与协议服务端一致，附录 A 金标向量可复算）：
 *   接收参数（URL 解码后的原值）→ 剔除 `sign`/`sign_type`/空值 →
 *   键名 ASCII 升序 → `k=v` 以 `&` 拼接 → **直接接密钥**（无分隔符）→
 *   md5 小写十六进制。
 *
 * 中文按 UTF-8 参与 md5；传输层负责 URL 编码，签名串里一律是原值。
 */

const crypto = require('node:crypto');

const SIGN_EXCLUDED_KEYS = Object.freeze(['sign', 'sign_type']);

const SIGN_PATTERN = /^[0-9a-fA-F]{32}$/u;

function isEmptyValue(value) {
  return value === undefined || value === null || value === '';
}

/**
 * 构造 V1 签名串。`params` 为 URL 解码后的原值映射（值一律字符串）。
 */
function buildCanonicalSignString(params) {
  const excluded = new Set(SIGN_EXCLUDED_KEYS);
  return Object.keys(params)
    .filter((key) => !excluded.has(key))
    .filter((key) => !isEmptyValue(params[key]))
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
}

/** 计算签名（32 位小写 hex）。 */
function computeSign(params, secret) {
  return crypto
    .createHash('md5')
    .update(buildCanonicalSignString(params) + String(secret), 'utf8')
    .digest('hex');
}

/**
 * 验签。返回结构化结果而非抛错：
 *   { ok: true } 或 { ok: false, reason: 'SIGN_MISSING' | 'SIGN_MALFORMED' | 'SIGN_MISMATCH' }
 * 比较用恒定时间：两侧先归一为小写 hex 再 `timingSafeEqual`，不泄漏差异位置。
 */
function verifySign(params, secret) {
  const received = params?.sign;
  if (typeof received !== 'string' || received === '') {
    return { ok: false, reason: 'SIGN_MISSING' };
  }
  if (!SIGN_PATTERN.test(received)) {
    return { ok: false, reason: 'SIGN_MALFORMED' };
  }
  if (typeof secret !== 'string' || secret === '') {
    return { ok: false, reason: 'SIGN_MISMATCH' };
  }
  const expected = computeSign(params, secret);
  const a = Buffer.from(expected.toLowerCase(), 'utf8');
  const b = Buffer.from(received.toLowerCase(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'SIGN_MISMATCH' };
  }
  return { ok: true };
}

module.exports = {
  SIGN_EXCLUDED_KEYS,
  SIGN_PATTERN,
  buildCanonicalSignString,
  computeSign,
  verifySign,
};
