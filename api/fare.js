// 택시 예상 요금 · Vercel 함수 (카카오모빌리티 자동차 길찾기)
//
//   GET /api/fare?from=airport&to=126.3098,33.4628   (lib/places.js의 이름 또는 제주 안의 "경도,위도")
//     → 200 {km, minutes, taxi, toll, at} · 400 잘못된 장소 · 404 경로 없음 · 429 한도 · 500 키 없음 · 502·504 카카오 오류
import { foreign, json, kakao, limiter, parsePoint } from '../lib/kakao.js';
import { POINTS } from '../lib/places.js';
const FRESH = 10 * 60_000; // 10분 동안은 같은 구간을 다시 묻지 않음
const cache = new Map(), allow = limiter(60);
const point = s => Object.hasOwn(POINTS, s ?? '') ? POINTS[s] : parsePoint(s);

export async function handle(request, deps = {}) {
  const now = deps.now ?? Date.now;
  if (request.method !== 'GET') return json(405, { code: 'METHOD' });
  if (foreign(request)) return json(403, { code: 'ORIGIN' });
  const q = new URL(request.url).searchParams, a = point(q.get('from')), b = point(q.get('to')), id = `${a}>${b}`;
  if (!a || !b || String(a) === String(b)) return json(400, { code: 'INPUT' });
  const hit = cache.get(id), ok = 'public, max-age=60, s-maxage=600';
  if (hit && now() - hit.time < FRESH) return json(200, hit.body, ok);
  if (!allow(now())) return json(429, { code: 'BUSY' });

  const r = await kakao(`https://apis-navi.kakaomobility.com/v1/directions?origin=${a}&destination=${b}&summary=true`, 'fare', deps);
  if (r.error) return r.error;
  const route = r.data?.routes?.[0], s = route?.summary;
  if (route?.result_code !== 0) return json(404, { code: 'NO_ROUTE', why: route?.result_code });
  if (!(s?.fare?.taxi > 0) || !(s?.distance > 0)) return json(502, { code: 'BAD_ANSWER' });
  const body = { km: Math.round(s.distance / 100) / 10, minutes: Math.round(s.duration / 60), taxi: s.fare.taxi, toll: s.fare.toll ?? 0, at: new Date(now()).toISOString() };
  if (cache.size >= 500) cache.delete(cache.keys().next().value);
  cache.set(id, { time: now(), body });
  return json(200, body, ok);
}
export default { fetch: request => handle(request) };
