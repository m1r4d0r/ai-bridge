# GPT 이미지 (Codex) — Claude 데스크톱 확장 프로그램

Claude 데스크톱 앱의 대화에서 "GPT로 그려 줘"라고 하면, 내 PC의 Codex CLI가 **내 ChatGPT 구독으로** GPT 이미지를 만들어
PC에 저장하고 대화에 미리보기를 보여 줍니다. API 키가 필요 없습니다.

## 필요한 것

- Windows PC
- Claude 데스크톱 앱
- ChatGPT 구독 (Codex를 쓸 수 있는 요금제)

Node.js나 npm은 **필요 없습니다.** Codex CLI는 처음 쓸 때 대화에서 받아 설치합니다(약 190MB).
이미 npm으로 Codex CLI를 설치해 두었다면 그것도 그대로 씁니다.

## 설치

1. [Releases](https://github.com/m1r4d0r/gpt-image-bridge/releases/latest)에서 `gpt-image-bridge-<버전>.mcpb`를 내려받습니다.
2. Claude 앱 → **설정 → 데스크톱 앱 → 확장 프로그램 관리**에서
   내려받은 `.mcpb` 파일을 고르고 **설치**를 누릅니다.
   (파일을 확장 프로그램 화면에 끌어다 놓아도 됩니다.)
   - 파일을 더블클릭하면 "연결 프로그램"을 묻는 경우가 있습니다. Microsoft Store판 Claude는 .mcpb 파일 연결을
     등록하지 않기 때문입니다. 그 창은 취소하고 위 방법으로 설치하세요.
   - 예전 버전이 설치돼 있으면 **먼저 제거한 뒤** 설치하세요. 그대로 설치하면 두 개가 나란히 설치될 수 있습니다.
     (한 번 설치한 뒤의 새 버전은 자동 업데이트로 받으므로 다시 설치할 일이 거의 없습니다.)
3. Claude 대화에서 **"GPT 이미지 상태 확인해 줘"** 라고 합니다.
   - Codex CLI가 없으면 Claude가 설치를 제안합니다 → 허용 (1~3분)
   - 로그인이 안 되어 있으면 Claude가 로그인 창을 엽니다 → 브라우저에서 ChatGPT로 로그인
4. "GPT로 고양이 그려 줘"로 시험합니다.

## 업데이트

한 번 설치하면 새 버전은 **자동으로** 받습니다.

- 하루 한 번 이 저장소의 [Releases](https://github.com/m1r4d0r/gpt-image-bridge/releases)를 확인합니다.
- 새 버전이 있으면 내려받아 확인값(sha256)을 검사한 뒤, 생성 작업이 없을 때 **바로** 적용합니다. 결과 메시지에 "○ → ○으로 업데이트했습니다"라고 알려 줍니다.
- 적용에 실패하면 이전 버전을 그대로 씁니다.
- 지금 쓰는 버전과 받는 곳은 "GPT 이미지 상태 알려 줘"로 언제든 볼 수 있습니다.
- 지금 바로 확인하려면 "GPT 이미지 업데이트 확인해 줘".
- 설정에서 자동 업데이트를 끄거나, "받을 버전"에 `1.3.0`처럼 적어 특정 버전에 고정할 수 있습니다.
- 확장 프로그램 자체(껍데기)를 바꿔야 하는 큰 변경은 자동으로 적용하지 않고, 새 `.mcpb`를 설치하라고 안내합니다.

## 쓰는 법

| 이렇게 말하면 | 하는 일 |
|---|---|
| "GPT로 ○○ 그려 줘, 16:9" | 생성 → `결과물\날짜` 폴더에 PNG와 기록(.md) 저장, 대화에 미리보기 |
| "xhigh로 그려 줘" | 그 한 번만 추론 강도를 바꿔서 생성 |
| (이미지를 대화에 붙이고) "이걸 참고해서 GPT로 그려 줘" | 붙인 이미지 파일을 참고로 생성. 파일 경로를 못 얻는 환경이면 클립보드에서 가져와 `참고이미지` 폴더에 저장 → 확인 → 생성 |
| "참고이미지 폴더의 cat.png로 그려 줘" | 폴더에 넣어 둔 파일을 이름만으로 참고 |
| "마음에 들 때까지 다듬어서 그려 줘" | Codex가 결과를 검토하고 다시 그리도록 허용 (시간·사용량 증가) |
| "참고이미지 폴더에 뭐 있어?" | 목록 보기 |
| "GPT 이미지 상태 알려 줘" | 버전, 최신 버전, 로그인, 폴더, 설정 확인 |

- 기본은 **한 번만 그립니다.** Codex가 결과를 다시 보고 고쳐 그리면 시간과 사용량이 두 배 가까이 들기 때문입니다.
- 결과 메시지에 걸린 시간과 토큰(입력·캐시·출력), 버전이 함께 나옵니다.
- 같은 이름 파일이 있으면 덮어쓰지 않고 `_v02`, `_v03`…으로 저장합니다.
- 요청이 여러 개면 한 번에 하나씩 차례로 처리합니다.
- 대화에서 중단해도 이미 시작된 생성은 끝까지 진행돼 결과물 폴더에 저장됩니다.

## 폴더

```
사진\gpt-images\            ← 이미지 기본 폴더 (설정에서 변경 가능)
  결과물\2026-11-27\…       ← 생성 결과
  참고이미지\…              ← 참고로 쓸 이미지를 넣어 두는 곳
```

## 설정 (Claude → 설정 → 데스크톱 앱 → 확장 프로그램 관리 → GPT 이미지)

| 항목 | 기본값 | 설명 |
|---|---|---|
| 이미지 기본 폴더 | 사진\gpt-images | 그 아래 결과물·참고이미지 폴더가 생김 |
| 기본 추론 강도 | high | low · medium · high · xhigh |
| 제한 시간(초) | 300 | 한 장을 기다리는 최대 시간 |
| 확장 프로그램 자동 업데이트 | 켜짐 | 하루 한 번 GitHub Releases 확인, 받으면 바로 적용 |
| 받을 버전 | latest | `latest`(최신) 또는 `1.3.0`처럼 고정 |
| Codex CLI 자동 업데이트 | 켜짐 | 하루 한 번 확인, 생성이 끝난 뒤 업데이트하고 결과에 알림 |

결과 메시지 마지막 줄에 지금 쓰는 버전(`gpt-image-bridge 1.3.1 · Codex 0.172.0`)이 표시됩니다.

## 제거

Claude → 설정 → 데스크톱 앱 → 확장 프로그램 관리 → GPT 이미지 → 제거.
아래는 지우지 않으니, 필요 없으면 직접 지우세요.

- 만든 이미지: `사진\gpt-images`
- 확장 프로그램이 받은 Codex CLI: `%LOCALAPPDATA%\gpt-image-bridge` 폴더
- (npm으로 따로 설치했다면) `npm uninstall -g @openai/codex`
- ChatGPT 로그인 정보: `%USERPROFILE%\.codex` — Codex 앱과 함께 쓰므로 Codex를 더 안 쓸 때만 지우세요

## 문제 해결

- **로그인 만료**: "GPT 이미지 로그인해 줘"
- **사용 한도 초과**: ChatGPT 구독 한도가 풀릴 때까지 기다립니다.
- **Codex가 실행되지 않을 때**: `%LOCALAPPDATA%\gpt-image-bridge\codex` 폴더를 지우고 "GPT 이미지 Codex 설치해 줘"
- 로그 파일: Claude → 설정 → 개발자 → 로그 폴더 열기 → `mcp-server-GPT 이미지 (Codex).log` 비슷한 이름

---

## 만드는 사람용

```
extension\
  manifest.json      확장 프로그램 설명서 (설정 칸 포함)
  core.json          기능 묶음(core) 버전과 약속 번호(runtime)
  launcher\          껍데기: core를 불러 도구로 등록, GitHub에서 새 core를 받아 교체
  server\            core: 실제 기능 (생성·참고 이미지·상태·설정)
  test\              시험
scripts\build.mjs    릴리스 파일 만들기 → dist\release-<버전>\
```

시험:

```
cd extension
npm install
npm test                                  ← 생성 없이 시험 (몇 초)
npm run test:update                       ← 자동 업데이트 시험 (가짜 릴리스 서버, 몇 초)
node test\install-test.js <빈 폴더>         ← npm 없이 Codex 받아 설치 (약 190MB)
node test\live-test.js <참고 이미지 경로>   ← 실제 한 장 생성 (1분 안팎)
                                             GPT_IMAGE_CODEX_DIR=<위 폴더>로 하면 받은 Codex로 생성
```

### 새 버전 내기

1. 세 파일의 `version`을 같은 값으로 올립니다: `extension\manifest.json`, `extension\package.json`, `extension\core.json`
   - `launcher\`나 패키지(`package.json`의 dependencies)를 바꿨다면 `core.json`의 `runtime`과
     `launcher\self-update.js`의 `RUNTIME`을 함께 1 올립니다. 이 경우 사용자는 새 `.mcpb`를 다시 설치해야 합니다.
2. 시험 후 빌드: `node scripts\build.mjs` → `dist\release-<버전>\`에 파일 3개가 생깁니다.
3. 커밋하고 올립니다: `git add -A`, `git commit -m "<버전>: 바뀐 점"`, `git push`
4. GitHub → Releases → **Draft a new release**
   - Tag: `v<버전>` (예: `v1.3.1`) — 반드시 `v`로 시작
   - `dist\release-<버전>\`의 파일 3개를 끌어다 놓기:
     `gpt-image-bridge-<버전>.mcpb`, `gpt-image-bridge-core-<버전>.zip`, `gpt-image-bridge-core-<버전>.zip.sha256`
   - **Publish release** → 설치된 확장 프로그램들이 하루 안에 새 core를 받아 적용합니다.

릴리스를 올리는 GitHub 계정은 모든 사용자 PC로 코드를 보낼 수 있으므로, 계정에 2단계 인증을 켜 두세요.
