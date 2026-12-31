// 가까운 정류장의 실시간 버스 도착 · Vercel 함수 (국토교통부 TAGO)
//
//   GET /api/bus?at=126.4930,33.5070
//     → 200 {stops:[{name, meters, buses:[{no, minutes, stops}]}], at} · 400 입력 · 403 다른 사이트 · 429 한도 · 500 NO_KEY · 502·504 오류
//
// 공공데이터포털에서 "국토교통부_(TAGO)_버스정류소정보"와 "버스도착정보" 두 개를 활용신청하고
// 일반 인증키를 Vercel 환경 변수 DATA_GO_KR_KEY에 넣으세요. 키가 없으면 화면은 시간을 지어내지 않고 지도 앱으로 안내합니다.
import { foreign, json, limiter, parsePoint } from '../lib/kakao.js';
const BASE = 'https://apis.data.go.kr/1613000/', allow = limiter(30), cache = new Map(), FRESH = 30_000;
const meters = ([x1, y1], x2, y2) => Math.round(Math.hypot((x2 - x1) * 92_900, (y2 - y1) * 110_900));

async function tago(path, params, key, { fetchImpl = fetch, timeoutMs = 7000 } = {}) {
  const res = await fetchImpl(`${BASE}${path}?${new URLSearchParams({ serviceKey: key, _type: 'json', pageNo: '1', ...params })}`, { signal: AbortSignal.timeout(timeoutMs) });
  const raw = await res.text(); let j = null; try { j = JSON.parse(raw); } catch {}
  const head = j?.response?.header;
  if (!res.ok || head?.resultCode !== '00') { const why = String(head?.resultMsg ?? raw.match(/<(?:returnAuthMsg|returnReasonCode)>([^<]+)/)?.[1] ?? '').replace(/[^\w ]/g, '').slice(0, 50); throw Object.assign(new Error('tago'), { status: res.status, why }); }
  const x = j.response.body?.items?.item; return Array.isArray(x) ? x : x ? [x] : [];
}
export async function handle(request, deps = {}) {
  const { env = process.env, now = Date.now } = deps;
  if (request.method !== 'GET') return json(405, { code: 'METHOD' });
  if (foreign(request)) return json(403, { code: 'ORIGIN' });
  const at = parsePoint(new URL(request.url).searchParams.get('at')); if (!at) return json(400, { code: 'INPUT' });
  let key = String(env.DATA_GO_KR_KEY ?? '').trim().replace(/^DATA_GO_KR_KEY\s*=\s*/, '').replace(/^(["'])(.*)\1$/, '$2').trim();
  if (!key) return json(500, { code: 'NO_KEY' });
  if (/%[0-9a-f]{2}/i.test(key)) try { key = decodeURIComponent(key); } catch {} // 인코딩 키를 넣어도 되게
  const id = String(at), hit = cache.get(id); if (hit && now() - hit.time < FRESH) return json(200, hit.body);
  if (!allow(now())) return json(429, { code: 'BUSY' });
  try {
    const near = (await tago('BusSttnInfoInqireService/getCrdntPrxmtSttnList', { gpsLati: at[1], gpsLong: at[0], numOfRows: '30' }, key, deps))
      .map(s => ({ id: s.nodeid, city: s.citycode, name: String(s.nodenm ?? ''), meters: meters(at, +s.gpslong, +s.gpslati) })).filter(s => s.id && s.name).sort((a, b) => a.meters - b.meters).slice(0, 4);
    const stops = await Promise.all(near.map(async s => {
      const all = (await tago('ArvlInfoInqireService/getSttnAcctoArvlPrearngeInfoList', { cityCode: s.city, nodeId: s.id, numOfRows: '30' }, key, deps))
        .map(b => ({ no: String(b.routeno ?? ''), minutes: Math.round(b.arrtime / 60), stops: +b.arrprevstationcnt || 0 })).filter(b => b.no && b.minutes >= 0).sort((a, b) => a.minutes - b.minutes);
      return { name: s.name, meters: s.meters, buses: all.slice(0, 5) };
    }));
    const body = { stops, at: new Date(now()).toISOString() };
    if (cache.size >= 200) cache.clear(); cache.set(id, { time: now(), body });
    return json(200, body);
  } catch (e) {
    const slow = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    console.error(`[bus] ${slow ? '시간 초과' : `오류 status=${e?.status ?? ''} ${e?.why ?? e?.name}`}`);
    return json(slow ? 504 : 502, { code: slow ? 'TIMEOUT' : 'BUS_ERROR', upstream: e?.status, why: e?.why });
  }
}
export default { fetch: request => handle(request) };
