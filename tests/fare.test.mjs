import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../api/fare.js';
const env = { KAKAO_REST_API_KEY: 'k1' };
const go = async (qs, d = {}) => { const r = await handle(new Request('https://a.app/api/fare?' + qs), { env, ...d }); return [r.status, await r.json()]; };
const kakao = (summary, result_code = 0) => async () => Response.json({ routes: [{ result_code, summary }] });

test('거리·시간·택시요금을 정리해 돌려주고 10분간 다시 묻지 않음', async () => {
  let n = 0, seen, t = 1e12; const f = async (u, o) => { n++; seen = [u, o.headers.Authorization]; return kakao({ distance: 21340, duration: 2110, fare: { taxi: 23100, toll: 0 } })(); };
  const [s, b] = await go('from=airport&to=aewol', { fetchImpl: f, now: () => t });
  assert.equal(s, 200); assert.deepEqual([b.km, b.minutes, b.taxi], [21.3, 35, 23100]);
  assert.match(seen[0], /origin=126\.493,33\.507&destination=126\.3098,33\.4628/); assert.equal(seen[1], 'KakaoAK k1');
  await go('from=airport&to=aewol', { fetchImpl: f, now: () => t + 5e5 }); assert.equal(n, 1);
  await go('from=airport&to=aewol', { fetchImpl: f, now: () => t + 7e5 }); assert.equal(n, 2);
});
test('목록에 없는 장소·키 없음·카카오 오류·경로 없음', async () => {
  for (const q of ['', 'from=airport&to=airport', 'from=airport&to=seoul', 'from=toString&to=city']) assert.equal((await go(q))[0], 400);
  assert.equal((await go('from=city&to=aewol', { env: {} }))[1].code, 'NO_KEY');
  assert.deepEqual(await go('from=city&to=aewol', { fetchImpl: async () => Response.json({ code: -401 }, { status: 401 }) }), [502, { code: 'KAKAO_ERROR', upstream: 401, why: '-401' }]);
  assert.equal((await go('from=city&to=aewol', { fetchImpl: kakao(undefined, 102) }))[0], 404);
  assert.equal((await go('from=city&to=aewol', { fetchImpl: kakao({ distance: 5, fare: {} }) }))[1].code, 'BAD_ANSWER');
});
