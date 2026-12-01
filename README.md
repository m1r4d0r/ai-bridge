<p align="center"><img src="docs/logo.gif" width="480" alt="AI 브리지 로고"></p>

# AI 브리지 (GPT·Gemini) — Claude 데스크톱 확장 프로그램

Claude 데스크톱 앱의 대화에서 내 **ChatGPT·Google 구독 로그인**으로

- **이미지 생성**: "GPT로 그려 줘"(Codex) / "제미나이로 그려 줘"(Antigravity · Nano Banana 2)
- **다른 AI에게 묻기**: 같은 질문을 GPT·Gemini에 보내고, Claude가 자기 답과 함께 비교 보고서를 씁니다.

API 키가 필요 없고, Node.js도 필요 없습니다.

<p align="center">
  <a href="https://youtu.be/qGx34vkgqyc"><img src="https://img.youtube.com/vi/qGx34vkgqyc/hqdefault.jpg" width="480" alt="AI 브리지 소개 영상"></a><br>
  ▶ <a href="https://youtu.be/qGx34vkgqyc">소개 영상 보기 (YouTube)</a>
</p>

## 어디서 쓸 수 있나

Claude Code 안에서 Codex·Gemini CLI를 부르는 스킬은 이미 여럿 있습니다. AI 브리지는 PC에 로컬 MCP로 설치되어, Claude Code가 아닌 **일반 대화**에서도 쓸 수 있게 만들었습니다.

| 쓰는 곳 | 사용 |
|---|---|
| Claude 데스크톱 앱의 대화 | 됩니다 |
| 폰의 Claude 대화 | AI 브리지가 설치된 PC에 연결된 대화라면 됩니다 (그 PC가 켜져 있고 Claude 데스크톱 앱이 열려 있을 때) |
| Claude Code 클라우드 세션 | **안 됩니다** (PC에 설치된 확장을 부를 수 없음) |

## 필요한 것

- 컴퓨터와 Claude 앱:

  | 운영체제 | 쓰는 곳 | 상태 |
  |---|---|---|
  | Windows | Claude 데스크톱 앱 | 실제 PC에서 확인함 |
  | macOS | Claude 데스크톱 앱 | ⚠️ **실기기에서 아직 시험하지 못했습니다** |
  | Linux | Claude Code (터미널판. Linux용 데스크톱 앱은 없음) | ⚠️ **실기기에서 아직 시험하지 못했습니다** |

  macOS·Linux는 코드로 할 수 있는 부분까지만 맞춰 두었습니다. GitHub의 macOS·Linux 컴퓨터에서 자동 시험(엔진 설치·실행, 자동 업데이트, macOS 키체인 다루기)은 통과하지만 — Linux의 로그인 보관함(Secret Service)은 시험 환경에 없어 확인하지 못했고 — 실제 로그인·이미지 생성·Claude 앱 설치는 아직 해 보지 않았습니다. 해 보시고 문제가 있으면 [Issues](https://github.com/saeoh-s5/ai-bridge/issues)에 알려 주세요.
- GPT로 그리려면: **ChatGPT 유료 구독**(Plus 이상). 무료 계정은 Codex 이미지 생성이 막혀 있습니다.
- Gemini로 그리려면: **Google 계정** (무료도 가능, 주간 한도 있음. Google AI Pro/Ultra는 한도가 큼)
- 둘 중 하나만 있어도 됩니다.

## 설치

1. [Releases](https://github.com/saeoh-s5/ai-bridge/releases/latest)에서 `ai-bridge-<버전>.mcpb`를 내려받습니다.
   - 이 파일 하나만 받으면 됩니다. 같은 화면의 `ai-bridge-core-<버전>.zip`, `.sha256`, Source code는 프로그램이 자동 업데이트에 쓰는 파일이라 받지 않아도 됩니다.
2. Claude 앱 → **설정 → 데스크톱 앱 → 확장 프로그램 관리**를 열고, 받은 파일을 그 화면에 **끌어다 놓습니다**.
   - 파일을 고르는 버튼은 없고 끌어다 놓는 자리만 있습니다.
   - 더블클릭은 Microsoft Store판 Claude에서 "연결 프로그램"을 묻고 동작하지 않습니다. 위 화면에 끌어다 놓으세요.
3. 대화에서 **"AI 브리지 상태 확인해 줘"** 라고 합니다. Claude가 필요한 것을 안내합니다.
   - 엔진이 없으면 설치를 제안합니다 → 허용 (GPT 약 190MB, Gemini 약 240MB, 각각 1~3분)
   - 로그인이 안 되어 있으면 **브라우저에 로그인 탭**을 엽니다 → 로그인만 하면 끝 (터미널·코드 입력 없음)
4. "GPT로 고양이 그려 줘", "제미나이로 고양이 그려 줘"로 시험합니다.

한 번 설치하면 새 버전은 자동으로 받습니다. macOS도 같은 방법으로 설치합니다.

### Linux (Claude Code) — 실기기 미시험

Node.js 20.9 이상과 `unzip`이 필요합니다.

```bash
mkdir -p ~/.ai-bridge/app && cd ~/.ai-bridge/app
curl -LO https://github.com/saeoh-s5/ai-bridge/releases/latest/download/ai-bridge-<버전>.mcpb
unzip -o ai-bridge-<버전>.mcpb && rm ai-bridge-<버전>.mcpb
claude mcp add --scope user ai-bridge -- node ~/.ai-bridge/app/launcher/index.js
```

- 결과 폴더는 `~/Documents/AI 브리지` (`xdg-user-dir DOCUMENTS`가 있으면 그 아래)입니다.
- Gemini 로그인·계정 전환에는 Secret Service(`secret-tool`, 보통 `libsecret-tools` 꾸러미)가 필요합니다.
- 클립보드 이미지 가져오기는 `wl-paste`(Wayland) 또는 `xclip`(X11)이 있어야 합니다.

## 쓰는 법

| 이렇게 말하면 | 하는 일 |
|---|---|
| "GPT로 ○○ 그려 줘, 16:9" | Codex로 생성 (보통 1분 안팎) |
| "제미나이로 ○○ 그려 줘" | Antigravity로 생성 (보통 2~3분) |
| "GPT랑 제미나이 둘 다로 그려 줘" | 둘 다 바로 시작, 먼저 완성된 그림부터 보여 줌 |
| (이미지를 대화에 붙이고) "이걸 참고해서 그려 줘" | 붙인 이미지를 참고로 생성. 경로를 못 얻는 환경이면 클립보드에서 가져옴 |
| "참고이미지 폴더의 cat.png로 그려 줘" | 폴더에 넣어 둔 파일을 이름만으로 참고 |
| "xhigh로", "gemini-4-neon-high 모델로" | 그 한 번만 추론 강도·모델을 바꿔서 실행 |
| "마음에 들 때까지 다듬어서 그려 줘" | 엔진이 결과를 검토하고 다시 그리도록 허용 (시간·사용량 증가) |
| "GPT랑 제미나이한테 물어보고 비교해 줘: …" | 두 AI에게 동시에 묻고 **답이 오는 대로** "GPT 답 도착"·"Gemini 답 도착"으로 보여 준 뒤, 다 오면 Claude가 비교 보고서 작성·저장 |
| "AI 브리지 상태 알려 줘" | 버전, 엔진별 계정·로그인·요금제·쓸 수 있는 모델(모델별 추론 강도), 폴더, 설정 |
| "제미나이 무료 계정 추가해 줘" | 브라우저 로그인으로 "무료"라는 계정을 추가 (GPT도 같음) |
| "제미나이 무료 계정으로 그려 줘" | 그 한 번만 그 계정으로 실행 |
| "GPT 기본 계정을 회사로 바꿔 줘" | 계정을 말하지 않을 때 쓸 계정을 바꿈 |

- 기본은 **한 번만 그립니다** (다시 고쳐 그리면 시간·사용량이 두 배 가까이 듦).
- **도착하는 대로 받아 보기**: 여러 엔진에 보낸 요청은 모두 바로 시작하고, 먼저 끝난 그림·답부터 보여 줍니다. 남은 결과는 Claude가 이어서 받아 옵니다(`get_job`). 사용자가 신경 쓸 필요는 없습니다.
- 결과 메시지에 엔진, 시간(엔진 보고·엔진 실행·요청부터), 토큰, 버전이 함께 나오고, 기록 md에 **요청 받음 / 엔진 시작 / 엔진 끝 / 결과 반환** 시각이 남습니다.
- 도구 결과 속 미리보기는 모바일 앱에서 안 보이므로, Claude에게 파일 첨부 도구가 있으면 저장된 그림을 답장에 첨부해 보여 주도록 안내합니다.
- 아이콘 작업이면 "64·32·16px로도 보여 줘" → 작은 사본을 원본 옆에 저장하고 함께 보여 줍니다.
- 요청은 기다리지 않고 동시에 처리됩니다. 예외 하나: Gemini는 PC에 한 계정만 로그인될 수 있어서, *다른 Gemini 계정* 일이 겹치면 앞 계정 일이 끝난 뒤 계정을 바꿔 시작합니다.
- 긴 코드·문서를 받는 질문은 추론 강도를 medium 이하로 하거나 제한 시간을 늘려 달라고 하세요.
- 대화에서 중단해도 이미 시작된 생성은 끝까지 진행돼 결과 폴더에 저장됩니다.

## 계정 여러 개 쓰기

엔진마다 계정을 이름 붙여 여러 개 둘 수 있습니다. 처음 로그인한 계정은 "기본"입니다.

- **추가**: "제미나이 ○○ 계정 추가해 줘" → 브라우저에서 그 계정으로 로그인. 브라우저가 다른 계정으로 로그인돼 있으면 계정 선택 화면에서 고르거나, 안내되는 주소를 InPrivate 창에 붙여 넣으세요.
- **쓰기**: "○○ 계정으로 그려 줘 / 물어봐 줘" → 그 한 번만 그 계정. "기본 계정을 ○○로 바꿔 줘" → 이후 계속.
- **다시 로그인**: "제미나이 다시 로그인해 줘" → 지우지 않고 그 계정을 새 로그인으로 바꿉니다. 로그인이 만료됐거나 상태에 "로그인 다시 필요"가 나올 때.
- **지우기**: "○○ 계정 지워 줘" ("기본"과 지금 기본 계정은 지울 수 없음)
- GPT는 계정마다 로그인 폴더(`~/.ai-bridge/profiles/gpt/<이름>`, Windows는 `%USERPROFILE%\.ai-bridge\…`)를 따로 둡니다.
- Gemini는 로그인 자리가 하나뿐이라, 계정마다 로그인 값을 운영체제의 로그인 보관함에 보관해 두고 쓸 때 바꿔 넣습니다. 로그인 값은 화면이나 기록에 나오지 않습니다.
  - Windows: 자격 증명 관리자 `ai-bridge:antigravity:<이름>`
  - macOS: 키체인 (서비스 `ai-bridge`, 계정 `antigravity:<이름>`) — 실기기 미시험
  - Linux: Secret Service (같은 이름) — 실기기 미시험
  - `gemini:antigravity` 항목은 Antigravity 앱과 같이 씁니다. 그래서 AI 브리지가 직접 로그인시킨 계정만 로그인된 것으로 봅니다. 새로 설치한 PC에 Antigravity 앱 등의 로그인이 남아 있어도, AI 브리지로 한 번 로그인해야 Gemini를 씁니다.
  - 실행 중 Antigravity가 로그인을 요구하면(코드 붙여 넣기 화면) 바로 멈추고, 그 계정은 다시 로그인할 때까지 "로그인 다시 필요"로 표시합니다.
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
| 이미지 제한 시간 / 질문 제한 시간 | 400초 / 180초 (대화에서 한 번만 늘릴 수도 있음) |
| 결과를 기다리는 최대 시간 | 100초 (이 시간 안에 아무 결과가 없으면 진행 상황만 먼저 알림) |
| 확장 프로그램 자동 업데이트 / 받을 버전 | 켜짐 / latest |
| 엔진 CLI 자동 업데이트 | 켜짐 (Codex. Antigravity는 스스로 업데이트) |

## 업데이트

- 시작할 때와 쓰는 동안 3시간마다 이 저장소의 [Releases](https://github.com/saeoh-s5/ai-bridge/releases)를 확인해, 새 버전을 받으면 확인값(sha256) 검사 후 작업이 없을 때 **바로** 적용합니다.
- 적용에 실패하면 이전 버전을 그대로 씁니다. 지금 바로 확인: "AI 브리지 업데이트 확인해 줘".
- 학교·회사망처럼 일부가 막힌 곳을 위해: 서버 주소 하나가 응답하지 않으면 다른 주소로 받고, 릴리스 파일 서버(`release-assets.githubusercontent.com`)가 막혀 있으면 같은 버전의 소스 묶음(`codeload.github.com`)에서 받습니다. GitHub API는 쓰지 않습니다 (여러 PC가 같은 IP로 나가는 곳에서 횟수 제한에 걸리지 않도록).
- 그래도 받지 못하면 30분 뒤 다시 시도하고, 새 버전의 릴리스 주소를 알림으로 보여 줍니다. 그 주소에서 `.mcpb`를 받아 다시 설치하면 됩니다. 상태("AI 브리지 상태 확인해 줘")에도 "업데이트 문제"로 나옵니다.
- 껍데기를 바꿔야 하는 큰 변경은 자동 적용하지 않고 새 `.mcpb` 설치를 안내합니다.

## 제거

설정 → 데스크톱 앱 → 확장 프로그램 관리 → AI 브리지 → 제거. 아래는 지우지 않으니 필요 없으면 직접 지우세요.

- 결과물: `문서\AI 브리지` (macOS·Linux는 `~/Documents/AI 브리지`)
- 받은 엔진 CLI와 프로그램 파일: `%USERPROFILE%\.ai-bridge` (macOS·Linux는 `~/.ai-bridge`)
- 로그인 정보: ChatGPT는 `~/.codex`, Google은 로그인 보관함(Windows 자격 증명 관리자·macOS 키체인·Linux Secret Service)의 `gemini:antigravity` (Codex 앱·Antigravity와 같이 쓰므로 더 안 쓸 때만)
- Linux는 `claude mcp remove ai-bridge` 후 `~/.ai-bridge/app` 폴더를 지웁니다.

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
    platform.js      운영체제마다 다른 것 (실행 파일 이름, 압축 풀기, 프로세스 끄기, 문서 폴더)
    engines\         codex.js(GPT), antigravity.js(Gemini), common.js, credstore.js(로그인 보관함)
    jobs\            image.js(생성 한 건), ask.js(여러 AI 질문)
    tools\           Claude가 보는 도구 8개
    jobs\registry.js 작업 묶음 (엔진별 결과를 도착하는 대로 get_job으로)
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
node test\credstore-test.js                  ← 로그인 보관함 (시험 전용 이름만 씀)
node test\gemini-login-test.js               ← Gemini 로그인 판정 (Linux 전용, 가짜 보관함·가짜 agy)
node test\login-prompt-probe.js              ← agy가 로그인을 요구할 때 실제로 내보내는 것 받아 적기 (보관함은 읽기만 함)
node test\live-test.js <참고 이미지 경로>      ← 실제 계정으로 GPT·Gemini 생성과 질문 (3~4분)
```

GitHub에 올리면 `.github/workflows/test.yml`이 Windows·macOS·Linux에서 위 시험(실제 계정 시험 제외)을 자동으로 돌립니다. 릴리스 파일 만들기(`build.mjs`)는 Windows에서만 합니다.

### 새 버전 내기

1. 세 파일의 `version`을 같은 값으로 올립니다: `extension\manifest.json`, `extension\package.json`, `extension\core.json`
   - `launcher\`나 패키지(dependencies)를 바꿨다면 `core.json`의 `runtime`과 `launcher\self-update.js`의 `RUNTIME`을 함께 1 올립니다 (사용자는 새 `.mcpb` 재설치).
2. 시험 후 빌드: `node scripts\build.mjs` → `dist\release-<버전>\`에 파일 3개. 셋 다 릴리스에 올립니다.
   - `ai-bridge-<버전>.mcpb`: 처음 설치용. 껍데기 + core + 패키지 (약 52MB)
   - `ai-bridge-core-<버전>.zip`: 자동 업데이트용. `core.json`과 `server\`만 묶은 것 (약 64KB). 이미 설치된 PC는 이것만 받아 기능을 바꿉니다.
   - `ai-bridge-core-<버전>.zip.sha256`: core zip이 제대로 받아졌는지 대조하는 확인값
   - core zip과 `.sha256`이 빠지면 2.4.2 이하의 껍데기는 업데이트하지 못합니다.
   - 릴리스에 GitHub가 자동으로 붙이는 Source code (zip)도 쓰입니다: 릴리스 파일 서버가 막힌 곳에서는 2.4.3 이상의 껍데기가 거기서 core를 꺼냅니다.
3. 커밋·push 후 릴리스: `gh release create v<버전> dist\release-<버전>\* --title <버전> --notes "…"` (태그는 반드시 `v`로 시작)

릴리스를 올리는 GitHub 계정은 모든 사용자 PC로 코드를 보낼 수 있으므로 2단계 인증을 켜 두세요.
