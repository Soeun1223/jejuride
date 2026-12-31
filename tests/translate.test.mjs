import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../api/translate.js';
const env = { HASA_API_KEY: 'test' };
const req = (body, origin = 'https://a.app') => new Request('https://a.app/api/translate', { method: 'POST', headers: origin ? { origin, host: 'a.app' } : {}, body: JSON.stringify(body) });
const ai = content => async () => Response.json({ choices: [{ message: { content } }] });
const go = async (b, d, o) => { const r = await handle(req(b, o), { env, ...d }); return [r.status, await r.json()]; };
const b = (text, from = 'en', to = 'ko') => ({ text, from, to });

test('번역문만 돌려주고, 문장은 user 메시지로만 보냄', async () => {
  let sent; const f = async (u, o) => { sent = { u, ...o, body: JSON.parse(o.body) }; return ai('<think>x</think>"약국에 들를 수 있나요?"')(); };
  assert.deepEqual(await go(b('Can you stop at a pharmacy?'), { fetchImpl: f }), [200, { text: '약국에 들를 수 있나요?' }]);
  assert.equal(sent.headers.Authorization, 'Bearer test');
  assert.equal(sent.body.messages[1].content, 'Can you stop at a pharmacy?');
  assert.ok(!sent.body.messages[0].content.includes('pharmacy'));
  assert.equal((await go(b('Can you stop at a pharmacy?'), { fetchImpl: () => { throw 1; } }))[0], 200); // 캐시
});
test('잘못된 입력과 다른 사이트는 거절', async () => {
  for (const x of [b(''), b('a'.repeat(201)), b('a', 'en', 'en'), b('a', 'toString', 'ko'), null]) assert.equal((await go(x))[0], 400);
  assert.equal((await go(b('a'), {}, 'https://evil.app'))[0], 403);
  assert.equal((await go(b('a'), {}, null))[0], 403);
});
test('키 없음·AI 오류·시간 초과·빈 답', async () => {
  assert.equal((await go(b('k'), { env: {} }))[1].code, 'NO_KEY');
  assert.equal((await go(b('k'), { env: { HASA_API_KEY: 'ab••••cd' } }))[1].code, 'BAD_KEY_FORMAT');
  assert.equal((await go(b('e'), { fetchImpl: async () => new Response('', { status: 403 }) }))[0], 502);
  assert.equal((await go(b('t'), { timeoutMs: 20, fetchImpl: (u, o) => new Promise((_, no) => { const hold = setTimeout(() => {}, 1000); o.signal.addEventListener('abort', () => { clearTimeout(hold); no(o.signal.reason); }); }) }))[0], 504);
  assert.equal((await go(b('z'), { fetchImpl: ai('') }))[1].code, 'BAD_ANSWER');
});
test('분당 한도를 넘기면 오픈하사를 부르지 않음', async () => {
  let n = 0; const now = () => 9e15, f = async () => { n++; return ai('ok')(); }, out = [];
  for (let i = 0; i < 12; i++) out.push((await go(b('m' + i), { now, fetchImpl: f }))[0]);
  assert.equal(n, 9); assert.deepEqual(out.slice(9), [429, 429, 429]);
});
test('키에 딸려 온 이름·따옴표를 떼어 냄', async () => {
  let h; const f = async (u, o) => { h = o.headers.Authorization; return ai('ok')(); };
  await go(b('strip'), { now: () => 9.1e15, env: { HASA_API_KEY: ' HASA_API_KEY="abc-1" ' }, fetchImpl: f });
  assert.equal(h, 'Bearer abc-1');
});
