import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../api/translate.js';
const env = { GEMINI_API_KEY: 'test' };
const req = (body, origin = 'https://a.app') => new Request('https://a.app/api/translate', { method: 'POST', headers: origin ? { origin, host: 'a.app' } : {}, body: JSON.stringify(body) });
const ai = content => async () => Response.json({ candidates: [{ content: { parts: [{ text: content }] } }] });
const go = async (b, d, o) => { const r = await handle(req(b, o), { env, ...d }); return [r.status, await r.json()]; };
const b = (text, from = 'en', to = 'ko') => ({ text, from, to });

test('번역문만 돌려주고, 문장은 user 메시지로만 보냄', async () => {
  let sent; const f = async (u, o) => { sent = { u, ...o, body: JSON.parse(o.body) }; return ai('<think>x</think>"약국에 들를 수 있나요?"')(); };
  assert.deepEqual(await go(b('Can you stop at a pharmacy?'), { fetchImpl: f }), [200, { text: '약국에 들를 수 있나요?' }]);
  assert.equal(sent.headers['x-goog-api-key'], 'test');
  assert.ok(!sent.u.includes('test'));
  assert.equal(sent.body.contents[0].parts[0].text, 'Can you stop at a pharmacy?');
  assert.ok(!sent.body.systemInstruction.parts[0].text.includes('pharmacy'));
  assert.equal((await go(b('Can you stop at a pharmacy?'), { fetchImpl: () => { throw 1; } }))[0], 200); // 캐시
});
test('잘못된 입력과 다른 사이트는 거절', async () => {
  for (const x of [b(''), b('a'.repeat(201)), b('a', 'en', 'en'), b('a', 'toString', 'ko'), null]) assert.equal((await go(x))[0], 400);
  assert.equal((await go(b('a'), {}, 'https://evil.app'))[0], 403);
  assert.equal((await go(b('a'), {}, null))[0], 403);
});
test('키 없음·AI 오류·시간 초과·빈 답', async () => {
  assert.equal((await go(b('k'), { env: {} }))[1].code, 'NO_KEY');
  assert.equal((await go(b('k'), { env: { GEMINI_API_KEY: 'ab••••cd' } }))[1].code, 'BAD_KEY_FORMAT');
  assert.equal((await go(b('e'), { fetchImpl: async () => new Response('', { status: 403 }) }))[0], 502);
  assert.equal((await go(b('t'), { timeoutMs: 20, fetchImpl: (u, o) => new Promise((_, no) => { const hold = setTimeout(() => {}, 1000); o.signal.addEventListener('abort', () => { clearTimeout(hold); no(o.signal.reason); }); }) }))[0], 504);
  assert.equal((await go(b('z'), { fetchImpl: ai('') }))[1].code, 'BAD_ANSWER');
});
test('분당 한도를 넘기면 AI를 부르지 않음', async () => {
  let n = 0; const now = () => 9e15, f = async () => { n++; return ai('ok')(); }, out = [];
  for (let i = 0; i < 23; i++) out.push((await go(b('m' + i), { now, fetchImpl: f }))[0]);
  assert.equal(n, 20); assert.deepEqual(out.slice(20), [429, 429, 429]);
});
test('키에 딸려 온 이름·따옴표를 떼어 냄', async () => {
  let h; const f = async (u, o) => { h = o.headers['x-goog-api-key']; return ai('ok')(); };
  await go(b('strip'), { now: () => 9.1e15, env: { GEMINI_API_KEY: ' GEMINI_API_KEY="abc-1" ' }, fetchImpl: f });
  assert.equal(h, 'abc-1');
});
test('한도를 넘긴 모델은 다음 모델로, 틀린 키는 바로 중단', async () => {
  const urls = [], now = () => 9.2e15;
  const f = async u => { urls.push(u); return urls.length === 1 ? Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 429 }) : ai('두 번째')(); };
  assert.deepEqual(await go(b('next'), { now, fetchImpl: f }), [200, { text: '두 번째' }]);
  assert.match(urls[1], /gemini-3\.1-flash-lite:generateContent$/);
  let n = 0; const bad = async () => { n++; return Response.json({ error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 }); };
  assert.equal((await go(b('badkey'), { now, fetchImpl: bad }))[1].why, 'API_KEY_INVALID'); assert.equal(n, 1);
});
