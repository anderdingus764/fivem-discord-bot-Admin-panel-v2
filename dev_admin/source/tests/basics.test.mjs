import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { read } from './fake/world.mjs';

const { LuaFactory } = createRequire(import.meta.url)('wasmoon');
const engine = await new LuaFactory().createEngine();
engine.doStringSync(read('server/crypto.lua'));
engine.doStringSync(read('server/address.lua'));
const text = (value) => `"${[...Buffer.from(value)].map((b) => `\\${String(b).padStart(3, '0')}`).join('')}"`;

test('the hashing gives the official results for every length', () => {
  const vectors = [
    [Buffer.alloc(20, 0x0b), 'Hi There', 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7'],
    ['Jefe', 'what do ya want for nothing?', '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843'],
    [Buffer.alloc(131, 0xaa), 'Test Using Larger Than Block-Size Key - Hash Key First', '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54'],
  ];
  for (const [key, message, wanted] of vectors) assert.equal(engine.doStringSync(`return Crypto.hmac(${text(key)})(${text(message)})`), wanted);
  for (let i = 0; i <= 130; i++) {
    const message = 'a'.repeat(i);
    assert.equal(engine.doStringSync(`return Crypto.sha256(${text(message)})`), createHash('sha256').update(message).digest('hex'), `length ${i}`);
    assert.equal(engine.doStringSync(`return Crypto.hmac("secret")(${text(message)})`), createHmac('sha256', 'secret').update(message).digest('hex'), `length ${i}`);
  }
});

test('addresses are read the same way in every spelling, and private ones are recognised', () => {
  const parse = (value) => JSON.parse(engine.doStringSync(`local a = Address.parse(${text(value)}) return a and ('["%s","%s",%s]'):format(a.exact, a.near, a.public) or 'null'`));
  assert.deepEqual(parse('203.0.113.7'), ['4:203.0.113.7', '4:203.0.113', true]);
  for (const same of ['203.0.113.7:30120', '::ffff:203.0.113.7', '[::ffff:cb00:7107]:30120']) assert.deepEqual(parse(same), parse('203.0.113.7'), same);
  assert.deepEqual(parse('[2A02:810:1:2::9]:5000'), ['6:2a02:810:1:2', '6:2a02:810:1', true]);
  assert.deepEqual(parse('2a02:810:1:2:aaaa:bbbb:cccc:dddd'), parse('2a02:0810:0001:0002::1'));
  for (const inside of ['10.0.0.1', '127.0.0.1', '100.64.1.1', '172.18.0.1', '192.168.1.1', '::1', 'fe80::1%eth0', 'fd00::1']) assert.equal(parse(inside)[2], false, inside);
  for (const broken of ['', 'x', '1.2.3', '1.2.3.256', '1:2:3', '1::2::3', '12345::', 'a.b.c.d', ':::']) assert.equal(parse(broken), null, broken);
});
