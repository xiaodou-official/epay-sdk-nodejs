# epay-sdk-nodejs · 易支付协议 Node.js SDK

易支付 / 彩虹支付**协议家族**（MD5 签名）的 Node.js 客户端：建单（`submit.php` / `mapi.php`）、查单（`api.php`）、异步通知验签，**零依赖**（Node ≥18 内置能力），附金标向量自检——任何人都能离线复算签名串。

> **这是什么、不是什么**：本 SDK 实现的是一类用共享密钥 MD5 签名的老式收款**协议**（行业俗称「易支付 / 彩虹支付」），按协议家族通用规则实现，不隶属任何特定实现方；默认示例网关为[小豆支付开放平台](https://xdfair.cn/docs/epay-compat/)。资金由持牌支付公司收付结算、进商户自己的结算账户；这不是「免签 / 第四方代收」。本仓与任何上游系统不构成官方合作或官方认证。

## 它解决什么

你的系统（发卡、独角数卡、New API、Sub2API、done-hub、充值/卡密类系统……）里已装易支付类插件，或者你想用代码直接对接：把**网关地址、商家 ID（pid）、商户密钥**三个值交给本 SDK，剩下的签名、排序、编码、验签、应答它来做。

```js
const { buildSubmitUrl, verifyNotify, notifyAck, queryOrder } = require('./src/client');

// 1) 建单：拿到带签名的跳转 URL（submit.php）
const url = buildSubmitUrl({
  gateway: 'https://pay.example.com',          // 网关基址（后台「易支付接口配置」页给出）
  pid: '10001234',                              // 商家 ID
  secret: process.env.EPAY_SECRET,              // 商户密钥（只放环境变量，不入库）
  outTradeNo: 'T202612090001',                  // 你侧订单号
  name: 'VIP会员',
  money: '1.10',                                // 元，最多两位小数
  type: 'alipay',                               // alipay | wxpay（QQ 钱包不在协议面支持范围）
  notifyUrl: 'https://shop.example.com/notify', // 必须 https
  returnUrl: 'https://shop.example.com/return', // 必须 https
});
res.redirect(url);

// 2) 异步通知：验签 + 状态判断（Express 形态）
app.post('/notify', (req, res) => {
  const result = verifyNotify(req.body, process.env.EPAY_SECRET);
  if (!result.ok) return res.status(400).send('fail');          // 验签失败，网关会重投
  if (result.paid) {
    // 建议拿到 result.tradeNo 后主动 queryOrder 核对再发货（验签通过 ≠ 支付成功）
    fulfillOrder(result.outTradeNo, result.tradeNo);            // 你的发货逻辑，做幂等
  }
  res.send(notifyAck());                                        // 'success'，2xx 即确认收到
});

// 3) 主动查单（api.php，act=order）
const order = await queryOrder({ gateway, pid, secret, outTradeNo: 'T202612090001' });
```

## 协议要点（写错的都死在这几处）

| 要点 | 说明 |
| --- | --- |
| 签名串 | 参数（解码后原值）→ 剔除 `sign` / `sign_type` / **空值** → 键名 ASCII 升序 → `k=v` 用 `&` 拼接 → **直接接密钥**（无分隔符）→ MD5 小写 hex |
| 中文 | 按 UTF-8 参与 MD5；URL 编码只在传输层，签名串里永远是原值 |
| 空值 | 出站不含空值参数（`type` 不传就不发），这样服务端无论「剔空值」还是「不剔」两种验签写法都能过 |
| 金额 | 元为单位，`1.1` 与 `1.10` 两种写法都合法，最多两位小数 |
| 通知回执 | HTTP **2xx** 且响应体为 `success`（部分实现回大写 `SUCCESS`，语义相同） |
| 签名比较 | 恒定时间比较（`timingSafeEqual`），先归一小写再比，不泄漏差异位置 |

自检（离线，不需要任何密钥）：

```bash
node --test test/        # 8 组金标向量：建单/通知/面板式三形态 + 篡改与容错
```

金标向量钉住三个最容易写错的地方：**键名排序**、**空值剔除**、**签名串直连密钥**。向量与协议服务端同源（附录 A，独立复算一致）。

## 与各系统的对应关系

| 系统 | 接入形态 |
| --- | --- |
| 独角数卡 | 网关填**完整地址含 `/submit.php`**（面板式：不传 `type`） |
| New API / done-hub / Sub2API / orion-key | 三值填进它们内置的易支付配置即可，见[配置模板与排错](https://xdfair.cn/compatibility/epay/) |
| 自研系统 | 直接用本 SDK 的 `buildSubmitUrl` / `mapiCreateOrder` / `queryOrder` / `verifyNotify` |

协议层字段级说明：[易支付协议兼容](https://xdfair.cn/docs/epay-compat/)；参数签名算不通时，先用[易支付签名校验工具](https://xdfair.cn/tools/epay-sign/)在浏览器里本地比对（零联网、不保存密钥）。

## 边界

- 只做收单与查单：不含 API 退款、批量查询、修改结算账户；
- 不支持 RSA 新形态（那是签名 API 的面，见[开放平台主仓](https://github.com/xiaodou-official/xiaodou-open-platform)）；
- `type` 仅 `alipay` / `wxpay`，QQ 钱包不在协议面支持范围内（SDK 会拒绝并说明）；
- 上线前用**一笔小额真实订单**跑通下单、通知、查单三项，再切生产流量。

## English

`epay-sdk-nodejs` is a zero-dependency Node.js (≥18) client for the MD5-signed "Epay" protocol family widely used by Chinese digital-goods systems: order creation (`submit.php` / `mapi.php`), order query (`api.php`), and async-notification signature verification, with offline golden-vector self-tests.

- Sign rule: URL-decoded original values → drop `sign` / `sign_type` / empty values → sort keys by ASCII → join as `k=v&…` → append the merchant secret directly (no separator) → MD5 lowercase hex. Chinese text participates as UTF-8.
- Acknowledge a notification with HTTP 2xx and body `success` (some implementations reply `SUCCESS`; treat it case-insensitively).
- `type` accepts `alipay` / `wxpay` only. Money is in CNY yuan with up to two decimal places.
- Protocol-level docs: <https://xdfair.cn/docs/epay-compat/> · Signature checker tool: <https://xdfair.cn/tools/epay-sign/>
- The default example gateway is the Xiaodou Open Platform (<https://github.com/xiaodou-official/xiaodou-open-platform>). Funds are settled by a licensed payment institution into the merchant's own account. This repository is a protocol-family implementation and is not officially affiliated with any particular upstream system.

## License

MIT © 2026 宇智人工智能（深圳）有限公司
