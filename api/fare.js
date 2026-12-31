// 택시 예상 요금 · Vercel 함수 (카카오모빌리티 자동차 길찾기)
//
//   GET /api/fare?from=airport&to=aewol   (장소는 아래 6곳만)
//     → 200 {km, minutes, taxi, toll, at} · 400 잘못된 장소 · 404 경로 없음 · 429 한도 · 500 키 없음 · 502·504 카카오 오류
//
// 키는 Vercel 환경 변수 KAKAO_REST_API_KEY에서만 읽습니다. 코드에 적지 마세요.
// 실패하면 화면은 요금표 계산식으로 넘어갑니다.
const URL_ = 'https://apis-navi.kakaomobility.com/v1/directions';
// 경도, 위도. 지역 이름은 대표 지점 하나로 잡음
export const POINTS = {
  airport: [126.4930, 33.5070], // 제주국제공항 여객터미널
  city: [126.5312, 33.4996], // 제주시청
  aewol: [126.3098, 33.4628], // 애월 카페거리
  jungmun: [126.4120, 33.2490], // 중문관광단지
  seogwipo: [126.5637, 33.2500], // 서귀포매일올레시장
  seongsan: [126.9365, 33.4620], // 성산일출봉 입구
};
const FRESH = 10 * 60_000; // 10분 동안은 같은 구간을 다시 묻지 않음
const cache = new Map();
const reply = (status, body, cc = 'no-store') => Response.json(body, { status, headers: { 'Cache-Control': cc } });

export async function handle(request, { fetchImpl = fetch, env = process.env, now = Date.now, timeoutMs = 6000 } = {}) {
  if (request.method !== 'GET') return reply(405, { code: 'METHOD' });
  const q = new URL(request.url).searchParams, from = q.get('from'), to = q.get('to');
  if (!Object.hasOwn(POINTS, from) || !Object.hasOwn(POINTS, to) || from === to) return reply(400, { code: 'INPUT' });
  const id = `${from}-${to}`, hit = cache.get(id), ok = 'public, max-age=60, s-maxage=600';
  if (hit && now() - hit.time < FRESH) return reply(200, hit.body, ok);

  const key = String(env.KAKAO_REST_API_KEY ?? '').trim().replace(/^KAKAO_REST_API_KEY\s*=\s*/, '').replace(/^(["'])(.*)\1$/, '$2').replace(/^KakaoAK\s+/i, '').trim();
  if (!key) return reply(500, { code: 'NO_KEY' });
  if (!/^[\x21-\x7e]+$/.test(key)) return reply(500, { code: 'BAD_KEY_FORMAT' });

  try {
    const res = await fetchImpl(`${URL_}?origin=${POINTS[from]}&destination=${POINTS[to]}&summary=true`, {
      headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      const why = String(j?.code ?? '').slice(0, 20);
      console.error(`[fare] 카카오 status=${res.status} code=${why}`);
      return reply(res.status === 429 ? 429 : 502, { code: 'KAKAO_ERROR', upstream: res.status, why });
    }
    const r = j?.routes?.[0], s = r?.summary;
    if (r?.result_code !== 0) return reply(404, { code: 'NO_ROUTE', why: r?.result_code });
    if (!(s?.fare?.taxi > 0) || !(s?.distance > 0)) return reply(502, { code: 'BAD_ANSWER' });
    const body = { km: Math.round(s.distance / 100) / 10, minutes: Math.round(s.duration / 60), taxi: s.fare.taxi, toll: s.fare.toll ?? 0, at: new Date(now()).toISOString() };
    cache.set(id, { time: now(), body });
    return reply(200, body, ok);
  } catch (e) {
    const slow = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    console.error(`[fare] ${slow ? '시간 초과' : '연결 실패'} ${e?.name ?? ''}`);
    return reply(slow ? 504 : 502, { code: slow ? 'TIMEOUT' : 'KAKAO_DOWN' });
  }
}
export default { fetch: request => handle(request) };
