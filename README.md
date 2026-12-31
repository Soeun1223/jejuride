# JejuRide 제주라이드

외국인·관광객용 제주 모빌리티 웹앱 시제품입니다. 화면은 `index.html` 한 파일, 번역은 Vercel 함수 `api/translate.js`가 맡습니다.

## 배포 (Vercel)

1. Vercel에서 이 저장소를 Import (Framework Preset: Other)
2. Environment Variables에 `GEMINI_API_KEY` 추가. 키를 코드나 이 저장소에 적지 마세요
3. Deploy. 이후 `main`에 올리면 자동으로 다시 배포됩니다

나중에 키를 넣거나 바꿨다면 다시 배포(Redeploy)해야 적용됩니다.

## 2인 통역의 번역 순서

준비된 문장·기본 회화(인터넷 불필요) → 구글 Gemini(Flash-Lite) → 크롬 내장 번역 → MyMemory

- Gemini 키는 Google AI Studio에서 발급. 무료 등급은 하루 한도가 있고, 입력 내용이 구글 제품 개선에 쓰일 수 있습니다
- GitHub Pages에는 서버가 없어 Gemini 단계를 건너뜁니다

시험: `npm test`
