// 카카오 호출 공통 부분 · api/fare.js, api/place.js, api/ask.js가 함께 씁니다.
// 키는 Vercel 환경 변수 KAKAO_REST_API_KEY에서만 읽습니다. 코드에 적지 마세요.
import { dataGo, dataKey } from './data.js';
export const json = (status, body, cc = 'no-store') => Response.json(body, { status, headers: { 'Cache-Control': cc } });
export const JEJU = [126.08, 33.05, 127.02, 33.62]; // 경도·위도 범위 (우도·마라도 포함)
export const inJeju = (x, y) => x >= JEJU[0] && x <= JEJU[2] && y >= JEJU[1] && y <= JEJU[3];
// "126.4930,33.5070" → [126.493, 33.507]. 제주 밖이면 null
export function parsePoint(s) {
  if (!/^\d{3}\.\d{1,8},\d{2}\.\d{1,8}$/.test(s ?? '')) return null;
  const [x, y] = s.split(',').map(n => Math.round(n * 1e4) / 1e4);
  return inJeju(x, y) ? [x, y] : null;
}
// 다른 사이트의 화면에서 우리 키로 부르는 것을 막음
export const foreign = request => ['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site'));
export function limiter(perMinute) { let recent = []; return now => { recent = recent.filter(x => now - x < 60_000); if (recent.length >= perMinute) return false; recent.push(now); return true; }; }

export async function kakao(url, tag, { fetchImpl = fetch, env = process.env, timeoutMs = 6000 } = {}) {
  const key = String(env.KAKAO_REST_API_KEY ?? '').trim().replace(/^KAKAO_REST_API_KEY\s*=\s*/, '').replace(/^(["'])(.*)\1$/, '$2').replace(/^KakaoAK\s+/i, '').trim();
  if (!key) return { error: json(500, { code: 'NO_KEY' }) };
  if (!/^[\x21-\x7e]+$/.test(key)) return { error: json(500, { code: 'BAD_KEY_FORMAT' }) };
  try {
    const res = await fetchImpl(url, { headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(timeoutMs) });
    const data = await res.json().catch(() => null);
    if (res.ok) return { data };
    const why = String(data?.code ?? data?.errorType ?? '').slice(0, 20), off = /disabled/i.test(data?.message ?? '');
    console.error(`[${tag}] 카카오 status=${res.status} ${why}${off ? ' 서비스 꺼짐' : ''}`);
    return { error: json(res.status === 429 ? 429 : 502, { code: off ? 'KAKAO_OFF' : 'KAKAO_ERROR', upstream: res.status, why }) };
  } catch (e) {
    const slow = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    console.error(`[${tag}] ${slow ? '시간 초과' : '연결 실패'} ${e?.name ?? ''}`);
    return { error: json(slow ? 504 : 502, { code: slow ? 'TIMEOUT' : 'KAKAO_DOWN' }) };
  }
}

const found = new Map();
// 예비 검색 1: 한국관광공사 국문 관광정보(호텔·관광지·음식점). DATA_GO_KR_KEY가 있을 때만
// 이름이 똑같은 곳 → 관광지 → 숙소 → 음식점 → 가게 순. 행사(15)·여행 코스(25)는 장소가 아니라서 뺌
const KIND = { 12: 0, 14: 1, 28: 1, 32: 2, 39: 3, 38: 4 };
async function tour(q, deps = {}) {
  const key = dataKey(deps.env); if (!key) return [];
  const plain = x => x.replace(/\s/g, ''), words = q.split(/\s+/), rows = async keyword => dataGo('B551011/KorService2/searchKeyword2', { MobileOS: 'ETC', MobileApp: 'JejuRide', numOfRows: '100', arrange: 'A', keyword, lDongRegnCd: '50' }, key, { ...deps, timeoutMs: 4000 });
  try {
    const at = n => Math.round(n * 1e4) / 1e4;
    let list = await rows(q);
    // "애월 카페"처럼 동네와 종류를 함께 적으면 종류로 찾고 주소에서 동네를 거름
    if (!list.length && words.length === 2) list = (await rows(words[1])).filter(d => plain(`${d.addr1 ?? ''}${d.title ?? ''}`).includes(words[0]));
    return list.filter(d => KIND[d.contenttypeid] !== undefined)
      .map(d => ({ name: String(d.title ?? '').replace(/\s*\[.*?\]/g, '').slice(0, 60), area: String(d.addr1 ?? '').replace(/^제주(특별자치도)?\s*/, '').slice(0, 60), x: at(d.mapx), y: at(d.mapy), rank: KIND[d.contenttypeid] }))
      .map(d => ({ ...d, rank: plain(d.name) === plain(q) ? -2 : d.rank - (plain(d.name).startsWith(plain(q)) ? .5 : 0) })).sort((a, b) => a.rank - b.rank)
      .filter(d => d.name && inJeju(d.x, d.y)).slice(0, 8).map(({ rank, ...d }) => d);
  } catch (e) { console.error(`[place] 관광공사 status=${e?.status ?? ''} ${e?.why || e?.name}`); return []; }
}
// 예비 검색 2: 오픈스트리트맵(Nominatim). 사용 정책에 따라 1초에 한 번만, 검색 단추를 눌렀을 때만 부름. 화면에 © OpenStreetMap 표시 필요
let nextAt = 0;
async function osm(q, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  const wait = nextAt - Date.now(); nextAt = Math.max(Date.now(), nextAt) + 1000;
  if (wait > 3000) return null; if (wait > 0) await new Promise(ok => setTimeout(ok, wait));
  try {
    const u = new URLSearchParams({ q, format: 'jsonv2', limit: '8', countrycodes: 'kr', bounded: '1', viewbox: JEJU.join(), 'accept-language': 'ko' });
    const res = await fetchImpl(`https://nominatim.openstreetmap.org/search?${u}`, { headers: { 'User-Agent': 'JejuRide/1.0 (+https://github.com/Soeun1223/jejuride)' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) { console.error(`[place] OSM status=${res.status}`); return null; }
    const at = n => Math.round(n * 1e4) / 1e4, seen = new Set();
    return (await res.json()).map(d => { const [name, ...rest] = String(d.display_name ?? '').split(', '); return { name: String(d.name || name).slice(0, 60), area: rest.filter(x => !/^\d{5}$|대한민국|제주특별자치도/.test(x)).reverse().slice(0, 3).join(' ').slice(0, 60), x: at(d.lon), y: at(d.lat) }; })
      .filter(p => p.name && inJeju(p.x, p.y) && !seen.has(p.name + p.area) && seen.add(p.name + p.area));
  } catch (e) { console.error(`[place] OSM ${e?.name ?? '오류'}`); return null; }
}
// 제주 안에서 이름으로 장소 찾기. 카카오가 안 되면 오픈스트리트맵 → {places:[{name, area, x, y}]} 또는 {error}
export async function searchPlaces(q, deps) {
  q = q.trim(); if (found.has(q)) return { places: found.get(q) };
  const u = new URLSearchParams({ query: q, rect: JEJU.join(), size: '8' });
  const r = await kakao(`https://dapi.kakao.com/v2/local/search/keyword.json?${u}`, 'place', { timeoutMs: 4000, ...deps });
  if (r.error) {
    const near = await tour(q, deps); if (near.length) { found.set(q, near); return { places: near }; }
    const places = await osm(q, deps); if (!places) return r;
    if (places.length) found.set(q, Object.assign(places, { osm: true })); return { places: Object.assign(places, { osm: true }) };
  }
  const places = (r.data?.documents ?? []).map(d => ({ name: String(d.place_name ?? '').slice(0, 60), area: String(d.road_address_name || d.address_name || '').replace(/^제주(특별자치도)?\s*/, '').slice(0, 60), x: Math.round(d.x * 1e4) / 1e4, y: Math.round(d.y * 1e4) / 1e4 })).filter(p => p.name && inJeju(p.x, p.y));
  if (found.size >= 300) found.delete(found.keys().next().value);
  found.set(q, places); return { places };
}
