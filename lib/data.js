// 공공데이터포털 호출 공통 부분 · 키는 Vercel 환경 변수 DATA_GO_KR_KEY에서만 읽습니다. 코드에 적지 마세요.
export function dataKey(env = process.env) {
  const key = String(env.DATA_GO_KR_KEY ?? '').trim().replace(/^DATA_GO_KR_KEY\s*=\s*/, '').replace(/^(["'])(.*)\1$/, '$2').trim();
  if (/%[0-9a-f]{2}/i.test(key)) try { return decodeURIComponent(key); } catch {} // 인코딩 키를 넣어도 되게
  return key;
}
// 목록을 돌려줌. 실패하면 {status, why}가 붙은 오류를 던짐
export async function dataGo(path, params, key, { fetchImpl = fetch, timeoutMs = 7000 } = {}) {
  const res = await fetchImpl(`https://apis.data.go.kr/${path}?${new URLSearchParams({ serviceKey: key, _type: 'json', pageNo: '1', ...params })}`, { signal: AbortSignal.timeout(timeoutMs) });
  const raw = await res.text(); let j = null; try { j = JSON.parse(raw); } catch {}
  const head = j?.response?.header;
  if (!res.ok || !/^0+$/.test(head?.resultCode ?? '')) { const m = j?.OpenAPI_ServiceResponse?.cmmMsgHeader, why = String(head?.resultMsg ?? (m && [m.returnAuthMsg, m.returnReasonCode, m.errMsg].filter(Boolean).join(' ')) ?? j?.resultMsg ?? raw.match(/<(?:returnAuthMsg|returnReasonCode)>([^<]+)/)?.[1] ?? raw.replace(/<[^>]*>/g, ' ').trim()).replace(/[^\w ]/g, '').slice(0, 80); throw Object.assign(new Error('data.go.kr'), { status: res.status, why }); }
  const x = j.response.body?.items?.item; return Array.isArray(x) ? x : x ? [x] : [];
}
