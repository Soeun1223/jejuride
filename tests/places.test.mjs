import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { POINTS } from '../lib/places.js';
import { inJeju, parsePoint } from '../lib/kakao.js';
import { handle as place } from '../api/place.js';
import { handle as bus } from '../api/bus.js';
const get = async (h, u, d) => { const r = await h(new Request('https://a.app/api/' + u), { env: { KAKAO_REST_API_KEY: 'k', DATA_GO_KR_KEY: 'a%2Bb%3D' }, ...d }); return [r.status, await r.json()]; };

test('화면과 서버의 장소 목록이 같고 모두 제주 안', () => {
  const page = Object.fromEntries([...readFileSync(new URL('../index.html', import.meta.url), 'utf8').matchAll(/\{ id: "(\w+)", x: ([\d.]+), y: ([\d.]+), n:/g)].map(m => [m[1], [+m[2], +m[3]]]));
  assert.deepEqual(page, POINTS); for (const [x, y] of Object.values(POINTS)) assert.ok(inJeju(x, y));
  assert.equal(parsePoint('127.0276,37.4979'), null); assert.deepEqual(parsePoint('126.4930,33.5070'), [126.493, 33.507]);
});
test('장소 검색: 제주 밖은 버리고, 꺼진 카카오맵을 구분', async () => {
  let u; const docs = [{ place_name: '함덕해수욕장', road_address_name: '제주특별자치도 제주시 조천읍 1', x: '126.66921', y: '33.54301' }, { place_name: '서울', x: '127', y: '37.5' }];
  const [s, b] = await get(place, 'place?q=' + encodeURIComponent('함덕'), { fetchImpl: async x => { u = x; return Response.json({ documents: docs }); } });
  assert.equal(s, 200); assert.deepEqual(b.places, [{ name: '함덕해수욕장', area: '제주시 조천읍 1', x: 126.6692, y: 33.543 }]); assert.match(u, /rect=/);
  assert.equal((await get(place, 'place?q=' + encodeURIComponent('카페'), { fetchImpl: async () => Response.json({ errorType: 'NotAuthorizedError', message: 'App disabled OPEN_MAP_AND_LOCAL service.' }, { status: 403 }) }))[1].code, 'KAKAO_OFF');
  assert.equal((await get(place, 'place?q='))[0], 400);
});
test('카카오가 꺼져 있으면 오픈스트리트맵에서 찾음', async () => {
  const f = async u => u.includes('dapi.kakao') ? Response.json({ message: 'disabled' }, { status: 403 }) : u.includes('data.go.kr') ? new Response('err', { status: 500 }) : Response.json([{ name: '제주올레 여행자센터', display_name: '제주올레 여행자센터, 중정로, 서귀포시, 제주특별자치도, 63591, 대한민국', lat: '33.2470', lon: '126.5605' }, { name: '서울역', display_name: '서울역', lat: '37.5', lon: '127' }]);
  const [s, b] = await get(place, 'place?q=' + encodeURIComponent('올레 여행자센터'), { fetchImpl: f });
  assert.equal(s, 200); assert.equal(b.osm, true); assert.deepEqual(b.places, [{ name: '제주올레 여행자센터', area: '서귀포시 중정로', x: 126.5605, y: 33.247 }]);
});
test('카카오가 꺼져 있어도 공공데이터 키가 있으면 관광공사에서 먼저 찾음', async () => {
  const f = async u => u.includes('dapi.kakao') ? Response.json({ message: 'disabled' }, { status: 403 }) : u.includes('KorService2') ? Response.json({ response: { header: { resultCode: '0000' }, body: { items: { item: [{ title: '해비치 마트', contenttypeid: '38', mapx: '126.84', mapy: '33.32' }, { title: '해비치 축제', contenttypeid: '15', mapx: '126.84', mapy: '33.32' }, { contenttypeid: '32', title: '해비치 호텔 [한국관광 품질인증]', addr1: '제주특별자치도 서귀포시 표선면', mapx: '126.8440', mapy: '33.3200' }] } } } }) : assert.fail(u);
  assert.deepEqual((await get(place, 'place?q=' + encodeURIComponent('해비치'), { fetchImpl: f }))[1].places, [{ name: '해비치 호텔', area: '서귀포시 표선면', x: 126.844, y: 33.32 }, { name: '해비치 마트', area: '', x: 126.84, y: 33.32 }]);
});
test('버스 도착: 가까운 정류장부터, 이른 버스부터. 키가 없으면 NO_KEY', async () => {
  const ok = item => Response.json({ response: { header: { resultCode: '00' }, body: { items: item ? { item } : '' } } }), seen = [];
  const f = async u => { seen.push(String(u)); return u.includes('BusSttnInfo/GetCrdnt') ? ok([{ nodeid: 'B', nodenm: '먼곳', citycode: 39, gpslong: 126.496, gpslati: 33.507 }, { nodeid: 'A', nodenm: '공항', citycode: 39, gpslong: 126.4931, gpslati: 33.507 }]) : u.includes('nodeId=A') ? ok([{ routeno: 365, arrtime: 600, arrprevstationcnt: 5 }, { routeno: '316', arrtime: 100, arrprevstationcnt: 2 }, { routeno: '316', arrtime: 900, arrprevstationcnt: 9 }, { routeno: '43-2', arrtime: 5, arrprevstationcnt: 1 }]) : ok(null); };
  const [s, b] = await get(bus, 'bus?at=126.4930,33.5070', { fetchImpl: f });
  assert.equal(s, 200); assert.deepEqual(b.stops.map(x => x.name), ['공항', '먼곳']); assert.deepEqual(b.stops[0].buses, [{ no: '316', minutes: 2, stops: 2 }, { no: '365', minutes: 10, stops: 5 }]); assert.match(seen[0], /serviceKey=a%2Bb%3D/);
  assert.equal((await get(bus, 'bus?at=126.5,33.5', { env: {} }))[1].code, 'NO_KEY');
  assert.equal((await get(bus, 'bus?at=127.0,37.5'))[0], 400);
  assert.equal((await get(bus, 'bus?at=126.51,33.5', { fetchImpl: async () => new Response('<OpenAPI_ServiceResponse><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></OpenAPI_ServiceResponse>') }))[1].why, 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR');
});
