'use strict';

/**
 * 易支付协议（MD5 签名家族）客户端——建单 / 查单 / 通知验签。
 *
 * 三个端点（路径由网关决定，路径名是协议家族约定）：
 *   POST/GET {gateway}/submit.php   表单收单（页面跳转）
 *   POST     {gateway}/mapi.php     程序化收单（API 返回支付信息）
 *   POST     {gateway}/api.php      查询：act=order 查订单、act=query 查流水
 *
 * 约束（与服务端一致）：
 *   - 商户号 pid：8 位数字（首位非 0）；
 *   - 金额 money：元为单位，`1.1` / `1.10` 两种十进制写法均可；
 *   - notify_url / return_url：https；
 *   - 支付方式 type：`alipay` / `wxpay`（QQ 钱包不在协议面支持范围内）；
 *   - 出站参数固定 V1 形态：不含空值，`sign_type=MD5` 不参与签名；
 *   - 通知回执：HTTP 2xx 且响应体为 `success`（部分实现回大写，按大小写不敏感处理）。
 */

const { computeSign, buildCanonicalSignString, verifySign } = require('./sign');

const MONEY_PATTERN = /^\d+(?:\.\d{1,2})?$/u;
const PID_PATTERN = /^[1-9]\d{7}$/u;
const HTTPS_PATTERN = /^https:\/\//u;
const SUPPORTED_TYPES = Object.freeze(['alipay', 'wxpay']);

const NOTIFY_ACK = 'success';

class ProtocolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ProtocolError';
    this.code = code;
  }
}

function assertCommonOrderFields(order) {
  if (!PID_PATTERN.test(String(order.pid ?? ''))) {
    throw new ProtocolError('PID_INVALID', 'pid 必须是 8 位数字（首位非 0）');
  }
  if (typeof order.secret !== 'string' || order.secret === '') {
    throw new ProtocolError('SECRET_MISSING', '缺少商户密钥 secret');
  }
  if (!MONEY_PATTERN.test(String(order.money ?? ''))) {
    throw new ProtocolError('MONEY_INVALID', 'money 必须是元为单位的正数，最多两位小数（如 1.10）');
  }
  if (!HTTPS_PATTERN.test(String(order.notifyUrl ?? ''))) {
    throw new ProtocolError('NOTIFY_URL_INVALID', 'notifyUrl 必须是 https 地址');
  }
  if (order.returnUrl !== undefined && order.returnUrl !== '' && !HTTPS_PATTERN.test(String(order.returnUrl))) {
    throw new ProtocolError('RETURN_URL_INVALID', 'returnUrl 必须是 https 地址');
  }
  if (order.type !== undefined && order.type !== '' && !SUPPORTED_TYPES.includes(order.type)) {
    throw new ProtocolError('TYPE_UNSUPPORTED', `type 仅支持 ${SUPPORTED_TYPES.join(' / ')}；QQ 钱包不在协议面支持范围内`);
  }
}

/**
 * 构造签名后的建单参数（submit.php / mapi.php 通用）。
 * 出站形态与服务端一致：不含空值字段；`sign_type=MD5` 在参数里、但不参与签名。
 */
function buildOrderParams(order) {
  assertCommonOrderFields(order);
  const params = {
    pid: String(order.pid),
    out_trade_no: String(order.outTradeNo),
    name: String(order.name ?? order.outTradeNo),
    money: String(order.money),
    notify_url: String(order.notifyUrl),
    type: order.type || '',
    sign_type: 'MD5',
    sign: '',
  };
  if (order.returnUrl !== undefined && order.returnUrl !== '') {
    params.return_url = String(order.returnUrl);
  }
  params.sign = computeSign(params, order.secret);
  return params;
}

/**
 * submit.php 跳转收单：返回带签名参数的完整 URL（GET 形态）。
 * 插件/表单形态也可把返回的 params 用 POST 表单提交——两者都收。
 */
function buildSubmitUrl(order) {
  const params = buildOrderParams(order);
  const base = String(order.gateway || '').replace(/\/+$/u, '');
  if (!/^https:\/\//u.test(base)) {
    throw new ProtocolError('GATEWAY_INVALID', 'gateway 必须是 https 网关基址');
  }
  const query = Object.keys(params)
    .filter((key) => params[key] !== '')
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
    .join('&');
  return `${base}/submit.php?${query}`;
}

/**
 * mapi.php 程序化收单（Node ≥18，内置 fetch）。
 * 返回网关的 JSON 应答（各网关字段以自身文档为准）。
 */
async function mapiCreateOrder(order) {
  const params = buildOrderParams(order);
  const base = String(order.gateway || '').replace(/\/+$/u, '');
  if (!/^https:\/\//u.test(base)) {
    throw new ProtocolError('GATEWAY_INVALID', 'gateway 必须是 https 网关基址');
  }
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== '') body.append(key, value);
  }
  const response = await fetch(`${base}/mapi.php`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new ProtocolError('GATEWAY_HTTP_ERROR', `mapi.php HTTP ${response.status}`);
  }
  return response.json();
}

/**
 * api.php 查订单（act=order）。查询参数与表单体同键同值镜像（兼容面既支持）。
 */
async function queryOrder({ gateway, pid, secret, outTradeNo }) {
  const base = String(gateway || '').replace(/\/+$/u, '');
  // api.php 认证约定：查询面不带 MD5 签名，要求直传 `key`＝商户密钥（经典易支付查询形态）。
  const params = {
    act: 'order',
    pid: String(pid),
    key: String(secret),
    out_trade_no: String(outTradeNo),
  };
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) body.append(key, value);
  const response = await fetch(`${base}/api.php`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new ProtocolError('GATEWAY_HTTP_ERROR', `api.php HTTP ${response.status}`);
  }
  return response.json();
}

/**
 * 验证异步通知（notify）。`params` 为 URL 解码后的通知参数映射。
 * 状态字段 `trade_status === 'TRADE_SUCCESS'` 才是支付成功；
 * 验签通过 ≠ 支付成功，两件事都要查。拿到 `trade_no` 后建议主动查单核对再发货。
 */
function verifyNotify(params, secret) {
  const sign = verifySign(params, secret);
  if (!sign.ok) return sign;
  const tradeStatus = params.trade_status;
  if (tradeStatus !== 'TRADE_SUCCESS') {
    return { ok: true, paid: false, tradeNo: params.trade_no || null, outTradeNo: params.out_trade_no || null };
  }
  return {
    ok: true,
    paid: true,
    tradeNo: params.trade_no || null,
    outTradeNo: params.out_trade_no || null,
    money: params.money || null,
  };
}

/**
 * 通知应答体。HTTP 2xx + 该字符串即确认收到；其他任何形态网关会按失败重投。
 */
function notifyAck() {
  return NOTIFY_ACK;
}

module.exports = {
  ProtocolError,
  SUPPORTED_TYPES,
  NOTIFY_ACK,
  buildCanonicalSignString,
  computeSign,
  verifySign,
  buildOrderParams,
  buildSubmitUrl,
  mapiCreateOrder,
  queryOrder,
  verifyNotify,
  notifyAck,
};
