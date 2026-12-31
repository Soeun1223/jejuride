import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../api/translate.js';
import { handle as ask } from '../api/ask.js';
const env = { GEMINI_API_KEY: 'test' };
let clock = 1e12; const now = () => (clock += 60_001); // 시험끼리 분당 한도를 나눠 쓰지 않게
const req = (body, origin = 'https://a.app') => new Request('https://a.app/api/x', { method: 'POST', headers: origin ? { origin, host: 'a.app' } : {}, body: JSON.stringify(body) });
const ai = data => async () => Response.json({ candidates: [{ content: { parts: [{ text: typeof data === 'string' ? data : JSON.stringify(data) }] } }] });
const run = h => async (b, d, o) => { const r = await h(req(b, o), { env, now, ...d }); return [r.status, await r.json()]; };
const go = run(handle), goAsk = run(ask), b = (text, from = 'en', to = 'ko') => ({ text, from, to }), WAV = 'A'.repeat(200);

test('번역문만 돌려주고, 문장은 user 메시지로만 보냄', async () => {
  let sent; const f = async (u, o) => { sent = { u, ...o, body: JSON.parse(o.body) }; return ai({ lang: 'en', text: '"약국에 들를 수 있나요?"' })(); };
  assert.deepEqual(await go(b('Can you stop at a pharmacy?'), { fetchImpl: f }), [200, { text: '약국에 들를 수 있나요?', lang: 'en' }]);
  assert.equal(sent.headers['x-goog-api-key'], 'test'); assert.ok(!sent.u.includes('test'));
  assert.equal(sent.body.contents[0].parts[0].text, 'Can you stop at a pharmacy?');
  assert.ok(!sent.body.systemInstruction.parts[0].text.includes('pharmacy'));
  assert.equal((await go(b('Can you stop at a pharmacy?'), { fetchImpl: () => { throw 1; } }))[0], 200); // 캐시
});
test('자동 감지: 언어 코드를 정리해 돌려줌', async () => {
  for (const [raw, code] of [['ja', 'ja'], ['zh-CN', 'zh'], ['fil', 'tl'], ['xx', null]]) assert.equal((await go(b('t' + raw, 'auto'), { fetchImpl: ai({ lang: raw, text: 'ok' }) }))[1].lang, code);
});
test('목소리: 받아쓰기·감지·번역, 말소리가 없으면 422', async () => {
  let part; const f = async (u, o) => { part = JSON.parse(o.body).contents[0].parts[0]; return ai({ lang: 'ja', heard: 'いくらですか', text: '얼마예요?' })(); };
  assert.deepEqual(await go({ audio: WAV, from: 'auto', to: 'ko' }, { fetchImpl: f }), [200, { text: '얼마예요?', lang: 'ja', heard: 'いくらですか' }]);
  assert.equal(part.inlineData.mimeType, 'audio/wav');
  assert.equal((await go({ audio: WAV, from: 'auto', to: 'ko' }, { fetchImpl: ai({ lang: '', heard: '', text: '' }) }))[0], 422);
});
test('잘못된 입력과 다른 사이트는 거절', async () => {
  for (const x of [b(''), b('a'.repeat(201)), b('a', 'en', 'en'), b('a', 'toString', 'ko'), b('a', 'en', 'auto'), b('a', 'auto'.slice(0, 2), 'ko'), null, { audio: '<x>', from: 'auto', to: 'ko' }]) assert.equal((await go(x))[0], 400);
  assert.equal((await go(b('a'), {}, 'https://evil.app'))[0], 403);
  assert.equal((await go(b('a'), {}, null))[0], 403);
  assert.equal((await go({ audio: 'A'.repeat(3_700_000), from: 'auto', to: 'ko' }))[0], 413);
});
test('키 없음·AI 오류·시간 초과·이상한 답', async () => {
  assert.equal((await go(b('k'), { env: {} }))[1].code, 'NO_KEY');
  assert.equal((await go(b('k'), { env: { GEMINI_API_KEY: 'ab••••cd' } }))[1].code, 'BAD_KEY_FORMAT');
  assert.equal((await go(b('e'), { fetchImpl: async () => new Response('', { status: 403 }) }))[0], 502);
  assert.equal((await go(b('t'), { timeoutMs: 20, fetchImpl: (u, o) => new Promise((_, no) => { const hold = setTimeout(() => {}, 1000); o.signal.addEventListener('abort', () => { clearTimeout(hold); no(o.signal.reason); }); }) }))[0], 504);
  assert.equal((await go(b('z'), { fetchImpl: ai('not json') }))[1].code, 'BAD_ANSWER');
});
test('분당 한도를 넘기면 AI를 부르지 않음', async () => {
  let n = 0; const same = () => 9e15, f = async () => { n++; return ai({ lang: 'en', text: 'ok' })(); }, out = [];
  for (let i = 0; i < 23; i++) out.push((await go(b('m' + i), { now: same, fetchImpl: f }))[0]);
  assert.equal(n, 20); assert.deepEqual(out.slice(20), [429, 429, 429]); clock = 1e16;
});
test('한도를 넘긴 모델은 다음 모델로, 틀린 키는 바로 중단', async () => {
  const urls = [], f = async u => { urls.push(u); return urls.length === 1 ? Response.json({ error: { status: 'RESOURCE_EXHAUSTED' } }, { status: 429 }) : ai({ lang: 'en', text: '두 번째' })(); };
  assert.equal((await go(b('next'), { fetchImpl: f }))[1].text, '두 번째');
  assert.match(urls[1], /gemini-3\.1-flash-lite:generateContent$/);
  let n = 0; const bad = async () => { n++; return Response.json({ error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 }); };
  assert.equal((await go(b('badkey'), { fetchImpl: bad }))[1].why, 'API_KEY_INVALID'); assert.equal(n, 1);
});
test('질문 이해: 값을 검사하고 목록 밖 장소는 카카오에서 찾음', async () => {
  const at = { now: () => Date.UTC(2026, 11, 31, 14, 30) + Math.random() }, k = { ...env, KAKAO_REST_API_KEY: 'k' };
  const d = { scene: 'taxi', topic: 'other', amount: 50000, from: 'none', to: 'aewol', facts: [{ label: 'a', value: 'b' }], answer: '미터기로 가 달라고 하세요.', steps: ['1. 하나', '둘', '', '셋', '넷'], toSaid: '애월' };
  assert.deepEqual(await goAsk({ text: '애월 5만원' }, { ...at, fetchImpl: ai(d) }), [200, { scene: 'taxi', topic: 'other', amount: 50000, from: null, to: 'aewol', answer: d.answer, steps: ['하나', '둘', '셋'], facts: [] }]);
  const odd = (await goAsk({ text: '애월 애월' }, { ...at, fetchImpl: ai({ ...d, scene: 'hack', amount: 5, from: 'aewol', to: 'aewol', fromSaid: '애월' }) }))[1];
  assert.deepEqual([odd.scene, odd.amount, odd.from, odd.to], ['other', null, 'aewol', null]);
  assert.equal((await goAsk({ text: '막차 끊겼어' }, { ...at, fetchImpl: ai(d) }))[1].to, null); // 말에 없는 장소는 버림
  let prompt; const both = docs => async (u, o) => { if (String(u).includes('dapi.kakao')) return Response.json({ documents: docs }); prompt = JSON.parse(o.body).systemInstruction.parts[0].text; return ai({ ...d, to: 'none', toName: '롯데호텔 제주' + docs.length, toLabel: 'Lotte Hotel', toSaid: 'Lotte Hotel' })(u, o); };
  const hotel = { place_name: '롯데호텔 제주', address_name: '제주특별자치도 서귀포시 색달동', x: '126.41', y: '33.248' };
  assert.deepEqual((await goAsk({ text: 'to lotte hotel', from: '공항' }, { ...at, env: k, fetchImpl: both([hotel]) }))[1].to, { name: '롯데호텔 제주', label: 'Lotte Hotel', x: 126.41, y: 33.248 });
  assert.match(prompt, /It is 23:30 in Jeju now\. Taxis charge 20% more/); assert.match(prompt, /from "공항"/);
  const none = (await goAsk({ text: 'to lotte hotel' }, { ...at, env: k, fetchImpl: both([]) }))[1]; assert.deepEqual([none.to, none.miss], [null, '롯데호텔 제주0']);
  assert.equal((await goAsk({ image: WAV, ui: 'ja' }, { ...at, fetchImpl: ai(d) }))[1].facts.length, 1);
  assert.equal((await goAsk({ audio: WAV }, { ...at, fetchImpl: ai({ ...d, heard: '' }) }))[0], 422);
  assert.equal((await goAsk({ text: '' }))[0], 400);
});
