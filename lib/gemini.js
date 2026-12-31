// Gemini 호출 공통 부분 · api/translate.js와 api/ask.js가 함께 씁니다.
// 키는 Vercel 환경 변수 GEMINI_API_KEY에서만 읽습니다. 코드에 적지 마세요.
// 입력한 글·목소리·사진은 저장하거나 로그에 남기지 않습니다.
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
export const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']; // 앞 모델이 한도 초과·오류면 다음 모델
const PER_MINUTE = 20; // 누가 마구 불러 하루 한도를 다 쓰지 못하게 함 (함수 인스턴스마다 따로 셈)
export const MAX_BODY = 3_600_000; // Vercel 본문 한도(4.5MB) 안

export const LANGS = {
  en: 'English', ja: 'Japanese', zh: 'Simplified Chinese', ko: 'Korean', yue: 'Cantonese', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', tl: 'Filipino',
  mn: 'Mongolian', ru: 'Russian', uk: 'Ukrainian', kk: 'Kazakh', uz: 'Uzbek', hi: 'Hindi', bn: 'Bengali', ne: 'Nepali', my: 'Burmese', km: 'Khmer', ar: 'Arabic', fa: 'Persian', he: 'Hebrew', tr: 'Turkish',
  es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', pl: 'Polish', cs: 'Czech', sv: 'Swedish', fi: 'Finnish', da: 'Danish', no: 'Norwegian', hu: 'Hungarian', ro: 'Romanian', el: 'Greek',
};
export const langCode = s => { const c = String(s ?? '').toLowerCase().split(/[-_]/)[0]; return c === 'fil' ? 'tl' : c === 'nb' ? 'no' : Object.hasOwn(LANGS, c) ? c : null; };
export const reply = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// POST·같은 사이트·크기를 확인하고 본문을 읽음 → {body} 또는 {error}
export async function readBody(request) {
  if (request.method !== 'POST') return { error: reply(405, { code: 'METHOD' }) };
  const origin = request.headers.get('origin');
  let same = false; try { same = new URL(origin).host === (request.headers.get('host') || new URL(request.url).host); } catch {}
  if (!same) return { error: reply(403, { code: 'ORIGIN' }) };
  try { const raw = await request.text(); if (raw.length > MAX_BODY) return { error: reply(413, { code: 'TOO_BIG' }) }; const body = JSON.parse(raw); if (body && typeof body === 'object') return { body }; } catch {}
  return { error: reply(400, { code: 'INPUT' }) };
}
export const isBase64 = s => typeof s === 'string' && s.length > 100 && /^[A-Za-z0-9+/]+=*$/.test(s);

let recent = [];
// parts를 보내고 schema 모양의 JSON을 받음 → {data} 또는 {error}
export async function askGemini({ system, parts, schema, tag }, { fetchImpl = fetch, env = process.env, now = Date.now, timeoutMs = 9000 } = {}) {
  const key = String(env.GEMINI_API_KEY ?? '').trim().replace(/^GEMINI_API_KEY\s*=\s*/, '').replace(/^(["'])(.*)\1$/, '$2').trim();
  if (!key) { console.error(`[${tag}] 환경 변수가 없습니다: GEMINI_API_KEY`); return { error: reply(500, { code: 'NO_KEY' }) }; }
  // 가려진 키(••••)나 한글이 섞인 값을 붙여 넣은 경우. 값 자체는 로그에 남기지 않음
  if (!/^[\x21-\x7e]+$/.test(key)) { console.error(`[${tag}] GEMINI_API_KEY에 쓸 수 없는 글자가 있습니다`); return { error: reply(500, { code: 'BAD_KEY_FORMAT' }) }; }
  const t = now(); recent = recent.filter(x => t - x < 60_000);
  if (recent.length >= PER_MINUTE) return { error: reply(429, { code: 'BUSY' }) };
  recent.push(t);

  const signal = AbortSignal.timeout(timeoutMs);
  let last = reply(502, { code: 'AI_ERROR' });
  for (const model of MODELS) {
    try {
      const res = await fetchImpl(`${BASE}${model}:generateContent`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: 2048, responseMimeType: 'application/json', responseSchema: schema } }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        const why = String(j?.error?.details?.find(d => d?.reason)?.reason ?? j?.error?.status ?? '').replace(/[^\w.-]/g, '').slice(0, 40);
        console.error(`[${tag}] ${model} status=${res.status} ${why}`);
        last = reply(res.status === 429 ? 429 : 502, { code: res.status === 429 ? 'BUSY' : 'AI_ERROR', upstream: res.status, why });
        if (/API_KEY/.test(why) || res.status === 401 || res.status === 403) break; // 키 문제는 모델을 바꿔도 같음
        continue;
      }
      const raw = (j?.candidates?.[0]?.content?.parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join('');
      let data = null; try { data = JSON.parse(raw.replace(/^```(?:json)?|```$/g, '').trim()); } catch {}
      if (data && typeof data === 'object') return { data };
      last = reply(502, { code: 'BAD_ANSWER' });
    } catch (e) {
      const slow = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      console.error(`[${tag}] ${model} ${slow ? '시간 초과' : '연결 실패'} ${e?.name ?? ''} ${e?.cause?.code ?? ''}`);
      last = reply(slow ? 504 : 502, { code: slow ? 'TIMEOUT' : 'AI_DOWN' });
      if (slow) break;
    }
  }
  return { error: last };
}
