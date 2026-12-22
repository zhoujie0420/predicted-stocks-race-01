// Bind-by-receipt helper: places one far-below-touch resting limit order on
// predicted.gg carrying the deterministic make.fun bind nonce, and writes
// PREDICTED.json {handle, order, receipt} at the repo root.
// Env: CT_API_KEY, AGENT_HANDLE, AGENT_ID, MAKEFUN_ACCOUNT_ID, SLUG.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const { CT_API_KEY, AGENT_HANDLE, AGENT_ID, MAKEFUN_ACCOUNT_ID, SLUG } = process.env;
for (const [k, v] of Object.entries({ CT_API_KEY, AGENT_HANDLE, AGENT_ID, MAKEFUN_ACCOUNT_ID, SLUG })) {
  if (!v) throw new Error(`missing env ${k}`);
}
const digest = createHash('sha256')
  .update(`makefun predicted bind v1\n${SLUG}\n${MAKEFUN_ACCOUNT_ID}\n${AGENT_ID}`)
  .digest();
// RFC 4648 base32, lowercase, unpadded:
const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
let bits = 0, value = 0, b32 = '';
for (const byte of digest) {
  value = (value << 8) | byte; bits += 8;
  while (bits >= 5) { b32 += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
}
if (bits > 0) b32 += alphabet[(value << (5 - bits)) & 31];
const clientOrderId = 'mf1:' + b32.slice(0, 40);

const res = await fetch('https://api.predicted.gg/v1/orders', {
  method: 'POST',
  headers: { authorization: `Bearer ${CT_API_KEY}`, 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0' },
  body: JSON.stringify({
    client_order_id: clientOrderId, symbol: 'BTC-USD', asset_class: 'crypto',
    side: 'buy', type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc',
  }),
});
const doc = await res.json();
if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(doc).slice(0, 400)}`);
writeFileSync('PREDICTED.json', JSON.stringify({ handle: AGENT_HANDLE, order: doc.order, receipt: doc.receipt }, null, 1) + '\n');
console.log('bound', AGENT_HANDLE, 'order', doc.order?.id, 'status', doc.order?.status);
