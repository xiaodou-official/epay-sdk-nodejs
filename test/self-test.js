'use strict';

// 金标向量自检（node --test）。向量来源：易支付兼容面清单附录 A（r3 复算钉死）。
// 密钥为虚构值，仅作向量基线；真实密钥不得入仓。
//
//   node --test test/

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildCanonicalSignString, computeSign, verifySign } = require('../src/sign');
const { buildOrderParams, verifyNotify, notifyAck, ProtocolError } = require('../src/client');

const KEY = '0123456789abcdef0123456789abcdef';
const PID = '10001234';

// A-1 建单（V1 标准，type=alipay）
const VECTOR_BUILD_V1 = {
  params: {
    money: '1.10',
    name: 'VIP会员',
    notify_url: 'https://shop.example.com/notify',
    out_trade_no: 'T202610130001',
    pid: PID,
    return_url: 'https://shop.example.com/return',
    type: 'alipay',
  },
  signString: 'money=1.10&name=VIP会员&notify_url=https://shop.example.com/notify&out_trade_no=T202610130001&pid=10001234&return_url=https://shop.example.com/return&type=alipay',
  sign: '7c0825574d041c39e7910b7fc91ab8e0',
};

// A-2 出站通知（标准形态）
const VECTOR_NOTIFY_V1 = {
  params: {
    money: '1.10',
    name: 'VIP会员',
    out_trade_no: 'T202610130001',
    pid: PID,
    trade_no: 'op_9f2k7qw3zp5m8t1y4b6n0r2d4h',
    trade_status: 'TRADE_SUCCESS',
    type: 'alipay',
  },
  signString: 'money=1.10&name=VIP会员&out_trade_no=T202610130001&pid=10001234&trade_no=op_9f2k7qw3zp5m8t1y4b6n0r2d4h&trade_status=TRADE_SUCCESS&type=alipay',
  sign: '846f28e3b628efa5126a7a75fe30587f',
};

// A-3 建单（面板式：无 type、sign_type 不入签名、money 浮点写法）
const VECTOR_BUILD_PANEL = {
  params: {
    money: '1.1',
    name: 'T202610130002',
    notify_url: 'https://shop.example.com/notify',
    out_trade_no: 'T202610130002',
    pid: PID,
    return_url: 'https://shop.example.com/return',
  },
  signString: 'money=1.1&name=T202610130002&notify_url=https://shop.example.com/notify&out_trade_no=T202610130002&pid=10001234&return_url=https://shop.example.com/return',
  sign: '47e459706498516d14494b08c7d44c22',
};

test('A-1 建单向量：签名串逐字节一致', () => {
  assert.equal(buildCanonicalSignString(VECTOR_BUILD_V1.params), VECTOR_BUILD_V1.signString);
  assert.equal(computeSign(VECTOR_BUILD_V1.params, KEY), VECTOR_BUILD_V1.sign);
});

test('A-2 通知向量：签名串逐字节一致，验签通过', () => {
  assert.equal(buildCanonicalSignString(VECTOR_NOTIFY_V1.params), VECTOR_NOTIFY_V1.signString);
  assert.equal(computeSign(VECTOR_NOTIFY_V1.params, KEY), VECTOR_NOTIFY_V1.sign);
  assert.deepEqual(verifySign({ ...VECTOR_NOTIFY_V1.params, sign: VECTOR_NOTIFY_V1.sign }, KEY), { ok: true });
});

test('A-3 面板式向量：无 type 也逐字节一致', () => {
  assert.equal(buildCanonicalSignString(VECTOR_BUILD_PANEL.params), VECTOR_BUILD_PANEL.signString);
  assert.equal(computeSign(VECTOR_BUILD_PANEL.params, KEY), VECTOR_BUILD_PANEL.sign);
});

test('验签：签名缺失/畸形/篡改各返结构化原因', () => {
  const params = { ...VECTOR_NOTIFY_V1.params };
  assert.deepEqual(verifySign(params, KEY).reason, 'SIGN_MISSING');
  assert.deepEqual(verifySign({ ...params, sign: 'zzzz' }, KEY).reason, 'SIGN_MALFORMED');
  const tampered = { ...params, sign: VECTOR_NOTIFY_V1.sign };
  tampered.money = '99.99';
  assert.deepEqual(verifySign(tampered, KEY).reason, 'SIGN_MISMATCH');
});

test('验签：大写 hex 容忍（比较前归一小写）', () => {
  assert.deepEqual(verifySign({ ...VECTOR_NOTIFY_V1.params, sign: VECTOR_NOTIFY_V1.sign.toUpperCase() }, KEY), { ok: true });
});

test('client.buildOrderParams：出站含 sign_type=MD5 且签名与 A-1 一致', () => {
  const params = buildOrderParams({
    gateway: 'https://pay.example.com',
    pid: PID,
    secret: KEY,
    outTradeNo: 'T202610130001',
    name: 'VIP会员',
    money: '1.10',
    type: 'alipay',
    notifyUrl: 'https://shop.example.com/notify',
    returnUrl: 'https://shop.example.com/return',
  });
  const { sign_type: signType, sign, ...signed } = params;
  assert.equal(signType, 'MD5');
  assert.equal(computeSign(signed, KEY), VECTOR_BUILD_V1.sign);
  // 空值不出站：未传 type 时 params 不含 type 键值出站
  const noType = buildOrderParams({
    gateway: 'https://pay.example.com',
    pid: PID,
    secret: KEY,
    outTradeNo: 'T202610130002',
    money: '1.1',
    notifyUrl: 'https://shop.example.com/notify',
    returnUrl: 'https://shop.example.com/return',
  });
  assert.equal(noType.type, '');
  const { sign: sign2, sign_type: st2, ...signed2 } = noType;
  assert.equal(computeSign(signed2, KEY), VECTOR_BUILD_PANEL.sign);
});

test('client：qqpay/非 https/http 参数 fail-closed', () => {
  const base = { pid: PID, secret: KEY, outTradeNo: 'T1', money: '1.00', notifyUrl: 'https://s.example.com/n' };
  assert.throws(() => buildOrderParams({ ...base, type: 'qqpay' }), (e) => e instanceof ProtocolError && e.code === 'TYPE_UNSUPPORTED');
  assert.throws(() => buildOrderParams({ ...base, notifyUrl: 'http://s.example.com/n' }), (e) => e.code === 'NOTIFY_URL_INVALID');
  assert.throws(() => buildOrderParams({ ...base, money: '1.000' }), (e) => e.code === 'MONEY_INVALID');
  assert.throws(() => buildOrderParams({ ...base, pid: '01234567' }), (e) => e.code === 'PID_INVALID');
});

test('client.verifyNotify：TRADE_SUCCESS 判 paid，其他状态不判成功', () => {
  const paid = verifyNotify({ ...VECTOR_NOTIFY_V1.params, sign: VECTOR_NOTIFY_V1.sign }, KEY);
  assert.equal(paid.ok, true);
  assert.equal(paid.paid, true);
  assert.equal(paid.tradeNo, 'op_9f2k7qw3zp5m8t1y4b6n0r2d4h');

  const notPaid = verifyNotify(
    { ...VECTOR_NOTIFY_V1.params, trade_status: 'WAIT_BUYER_PAY', sign: computeSign(
      { ...VECTOR_NOTIFY_V1.params, trade_status: 'WAIT_BUYER_PAY' }, KEY) },
    KEY,
  );
  assert.equal(notPaid.ok, true);
  assert.equal(notPaid.paid, false);

  assert.equal(notifyAck(), 'success');
});
