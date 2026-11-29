# AI 브리지 (GPT·Gemini) — Claude 데스크톱 확장 프로그램

Claude 데스크톱 앱의 대화에서 내 **ChatGPT·Google 구독 로그인**으로

- **이미지 생성**: "GPT로 그려 줘"(Codex) / "제미나이로 그려 줘"(Antigravity · Nano Banana 2)
- **다른 AI에게 묻기**: 같은 질문을 GPT·Gemini에 보내고, Claude가 자기 답과 함께 비교 보고서를 씁니다.

API 키가 필요 없고, Node.js도 필요 없습니다.

## 필요한 것

- Windows PC, Claude 데스크톱 앱
- GPT로 그리려면: **ChatGPT 유료 구독**(Plus 이상). 무료 계정은 Codex 이미지 생성이 막혀 있습니다.
- Gemini로 그리려면: **Google 계정** (무료도 가능, 주간 한도 있음. Google AI Pro/Ultra는 한도가 큼)
- 둘 중 하나만 있어도 됩니다.

## 설치

1. [Releases](https://github.com/m1r4d0r/ai-bridge/releases/latest)에서 `ai-bridge-<버전>.mcpb`를 내려받습니다.
2. Claude 앱 → **설정 → 데스크톱 앱 → 확장 프로그램 관리**에서 그 파일을 고르고 **설치**를 누릅니다.
   - 더블클릭은 Microsoft Store판 Claude에서 "연결 프로그램"을 묻고 동작하지 않습니다. 위 화면에서 설치하세요.
   - 예전 버전(예: "GPT 이미지 (Codex)")이 있으면 **먼저 제거**하세요. 두 개가 나란히 설치될 수 있습니다.
3. 대화에서 **"AI 브리지 상태 확인해 줘"** 라고 합니다. Claude가 필요한 것을 안내합니다.
   - 엔진이 없으면 설치를 제안합니다 → 허용 (GPT 약 190MB, Gemini 약 240MB, 각각 1~3분)
   - 로그인이 안 되어 있으면 **브라우저에 로그인 탭**을 엽니다 → 로그인만 하면 끝 (터미널·코드 입력 없음)
4. "GPT로 고양이 그려 줘", "제미나이로 고양이 그려 줘"로 시험합니다.

한 번 설치하면 새 버전은 자동으로 받습니다.

## 쓰는 법

| 이렇게 말하면 | 하는 일 |
|---|---|
| "GPT로 ○○ 그려 줘, 16:9" | Codex로 생성 (보통 1분 안팎) |
| "제미나이로 ○○ 그려 줘" | Antigravity로 생성 (보통 2~3분) |
| (이미지를 대화에 붙이고) "이걸 참고해서 그려 줘" | 붙인 이미지를 참고로 생성. 경로를 못 얻는 환경이면 클립보드에서 가져옴 |
| "참고이미지 폴더의 cat.png로 그려 줘" | 폴더에 넣어 둔 파일을 이름만으로 참고 |
| "xhigh로", "gemini-4-neon-high 모델로" | 그 한 번만 추론 강도·모델을 바꿔서 실행 |
| "마음에 들 때까지 다듬어서 그려 줘" | 엔진이 결과를 검토하고 다시 그리도록 허용 (시간·사용량 증가) |
| "GPT랑 제미나이한테 물어보고 비교해 줘: …" | 두 AI에게 동시에 묻고, Claude가 비교 보고서 작성·저장 |
| "AI 브리지 상태 알려 줘" | 버전, 엔진별 계정·로그인·요금제·쓸 수 있는 모델(모델별 추론 강도), 폴더, 설정 |
| "제미나이 무료 계정 추가해 줘" | 브라우저 로그인으로 "무료"라는 계정을 추가 (GPT도 같음) |
| "제미나이 무료 계정으로 그려 줘" | 그 한 번만 그 계정으로 실행 |
| "GPT 기본 계정을 회사로 바꿔 줘" | 계정을 말하지 않을 때 쓸 계정을 바꿈 |

- 기본은 **한 번만 그립니다** (다시 고쳐 그리면 시간·사용량이 두 배 가까이 듦).
- 결과 메시지에 엔진, 걸린 시간, 토큰, 버전이 함께 나옵니다.
- 같은 엔진 요청은 한 번에 하나씩, GPT와 Gemini는 동시에 처리됩니다.
- 대화에서 중단해도 이미 시작된 생성은 끝까지 진행돼 결과 폴더에 저장됩니다.

## 계정 여러 개 쓰기

엔진마다 계정을 이름 붙여 여러 개 둘 수 있습니다. 처음 로그인한 계정은 "기본"입니다.

- **추가**: "제미나이 ○○ 계정 추가해 줘" → 브라우저에서 그 계정으로 로그인. 브라우저가 다른 계정으로 로그인돼 있으면 계정 선택 화면에서 고르거나, 안내되는 주소를 InPrivate 창에 붙여 넣으세요.
- **쓰기**: "○○ 계정으로 그려 줘 / 물어봐 줘" → 그 한 번만 그 계정. "기본 계정을 ○○로 바꿔 줘" → 이후 계속.
- **지우기**: "○○ 계정 지워 줘" ("기본"과 지금 기본 계정은 지울 수 없음)
- GPT는 계정마다 로그인 폴더(`%USERPROFILE%\.ai-bridge\profiles\gpt\<이름>`)를 따로 둡니다.
- Gemini는 로그인 자리가 하나뿐이라, 계정마다 로그인 값을 Windows 자격 증명 관리자 안(`ai-bridge:antigravity:<이름>`)에 보관해 두고 쓸 때 바꿔 넣습니다. 로그인 값은 자격 증명 관리자 밖으로 나오지 않습니다.
- ChatGPT **무료** 계정은 이미지는 안 되지만 질문(ask_ai)은 됩니다.

## 폴더

```
문서\AI 브리지\              ← 설정에서 바꿀 수 있음
  이미지\GPT\                gpt_20261129_150312.png + 같은 이름 .md (프롬프트·엔진·모델·시간·토큰)
  이미지\Gemini\             gemini_20261129_151002.png + .md
  참고이미지\                참고로 쓸 이미지 (두 엔진이 같이 씀)
  질문답변\                  2026-11-29_1503_<질문>.md (질문, 엔진별 답, Claude 비교 보고서)
```

같은 이름이 있으면 덮어쓰지 않고 `_v02`, `_v03`…으로 저장합니다.

## 설정 (설정 → 데스크톱 앱 → 확장 프로그램 관리 → AI 브리지 → 구성)

| 항목 | 기본값 |
|---|---|
| AI 브리지 폴더 | 문서\AI 브리지 |
| 이미지 생성 켜기 / 다른 AI에게 묻기 켜기 | 켜짐 / 켜짐 (끄면 그 도구가 Claude에게 안 보임) |
| 기본 이미지 엔진 | gpt (또는 gemini) |
| GPT 기본 모델 / 추론 강도 | 계정 기본 / high |
| Gemini 기본 모델 / 추론 강도 | 계정 기본 / high |
| 이미지 제한 시간 / 질문 제한 시간 | 400초 / 180초 |
| 확장 프로그램 자동 업데이트 / 받을 버전 | 켜짐 / latest |
| 엔진 CLI 자동 업데이트 | 켜짐 (Codex. Antigravity는 스스로 업데이트) |

## 업데이트

- 하루 한 번 이 저장소의 [Releases](https://github.com/m1r4d0r/ai-bridge/releases)를 확인해, 새 버전을 받으면 확인값(sha256) 검사 후 작업이 없을 때 **바로** 적용합니다.
- 적용에 실패하면 이전 버전을 그대로 씁니다. 지금 바로 확인: "AI 브리지 업데이트 확인해 줘".
- 껍데기를 바꿔야 하는 큰 변경은 자동 적용하지 않고 새 `.mcpb` 설치를 안내합니다.

## 제거

설정 → 데스크톱 앱 → 확장 프로그램 관리 → AI 브리지 → 제거. 아래는 지우지 않으니 필요 없으면 직접 지우세요.

- 결과물: `문서\AI 브리지`
- 받은 엔진 CLI와 프로그램 파일: `%USERPROFILE%\.ai-bridge`
- 로그인 정보: ChatGPT는 `%USERPROFILE%\.codex`, Google은 Windows 자격 증명 관리자의 `gemini:antigravity` (Codex 앱·Antigravity와 같이 쓰므로 더 안 쓸 때만)

## 문제 해결

- **로그인 만료**: "GPT(제미나이) 로그인해 줘"
- **사용 한도 초과**: 한도가 풀릴 때까지 기다리거나 다른 엔진을 씁니다.
- **GPT 무료 계정**: Codex 이미지 생성이 막혀 있습니다 → Gemini 엔진을 쓰세요.
- **엔진이 실행되지 않을 때**: `%USERPROFILE%\.ai-bridge\codex`(또는 `agy`) 폴더를 지우고 "엔진 설치해 줘".

---

## 만드는 사람용

```
extension\
  manifest.json      확장 프로그램 설명서 (설정 칸 포함)
  core.json          기능 묶음(core) 버전과 약속 번호(runtime)
  launcher\          껍데기: core를 불러 도구로 등록, GitHub에서 새 core를 받아 교체
  server\            core
    engines\         codex.js(GPT), antigravity.js(Gemini), common.js
    jobs\            image.js(생성 한 건), ask.js(여러 AI 질문)
    tools\           Claude가 보는 도구 7개
  test\              시험
scripts\build.mjs    릴리스 파일 만들기 → dist\release-<버전>\
docs\2.0-설계.md     설계와 시험으로 확인한 사실
```

시험:

```
cd extension
npm install
npm test                                     ← 생성 없이 시험 (몇십 초)
npm run test:update                          ← 자동 업데이트 시험 (가짜 릴리스 서버)
node test\install-test.js <빈 폴더> [gpt|gemini|all]   ← 엔진 CLI 받아 설치
node test\live-test.js <참고 이미지 경로>      ← 실제 계정으로 GPT·Gemini 생성과 질문 (3~4분)
```

### 새 버전 내기

1. 세 파일의 `version`을 같은 값으로 올립니다: `extension\manifest.json`, `extension\package.json`, `extension\core.json`
   - `launcher\`나 패키지(dependencies)를 바꿨다면 `core.json`의 `runtime`과 `launcher\self-update.js`의 `RUNTIME`을 함께 1 올립니다 (사용자는 새 `.mcpb` 재설치).
2. 시험 후 빌드: `node scripts\build.mjs` → `dist\release-<버전>\`에 파일 5개 (1.x 사용자에게 재설치를 안내하는 예전 이름 사본 포함)
3. 커밋·push 후 릴리스: `gh release create v<버전> dist\release-<버전>\* --title <버전> --notes "…"` (태그는 반드시 `v`로 시작)

릴리스를 올리는 GitHub 계정은 모든 사용자 PC로 코드를 보낼 수 있으므로 2단계 인증을 켜 두세요.
