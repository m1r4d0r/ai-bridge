// 도구 ai_status, ai_setup: 상태 확인, 엔진 설치·업데이트·로그인, 확장 프로그램 업데이트 확인.
import path from "node:path";
import { z } from "zod";
import { DEFAULT_ACCOUNT, accountExists, accountName, defaultAccount, removeAccount, setDefaultAccount } from "../accounts.js";
import { config, ENGINE_IDS } from "../config.js";
import { ENGINES, findInstall, getEngine } from "../engines/index.js";
import { exclusive } from "../queue.js";
import { engineState } from "../state.js";
import { forgetChecks } from "./preflight.js";
import { errorResponse, startHeartbeat, text } from "./respond.js";

export function registerSetupTools(server, ctx) {
  server.registerTool(
    "ai_status",
    {
      title: "AI 브리지 상태",
      description:
        "AI 브리지의 준비 상태를 보여 준다: 확장 프로그램 버전과 업데이트, 엔진(GPT·Gemini)별 설치·버전·로그인·요금제·쓸 수 있는 모델, 폴더, 설정값. 사용자가 상태·버전·모델을 묻거나 생성이 안 될 때 사용한다.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => text(await statusReport(ctx)),
  );

  server.registerTool(
    "ai_setup",
    {
      title: "AI 브리지 설정",
      description: `엔진 설치·업데이트·로그인·계정 관리, 확장 프로그램 업데이트 확인. 사용자가 요청했거나 ai_status에서 필요하다고 나왔을 때만 쓴다.
- install: 엔진 CLI 설치 (gpt: Codex 약 190MB, gemini: Antigravity 약 240MB). Node.js 불필요. 1~3분.
  설치·로그인은 사용자가 좋다고 한 뒤에 한다. 안 되어 있으면 길게 설명하지 말고 "○○를 쓰려면 엔진을 먼저 설치해야 해요. 설치할까요?", "○○ 계정으로 로그인해야 해요. 브라우저에 로그인 창을 열까요?"처럼 짧게 묻는다.
- update: 엔진 CLI를 최신으로
- login: 기본 브라우저에 로그인 탭을 연다. 사용자는 브라우저에서 로그인만 하면 된다 (gpt: ChatGPT, gemini: Google).
  account에 새 이름을 주면 그 이름의 계정을 추가한다 (예: "무료", "회사"). 생략하면 "기본" 계정.
  이미 있는 계정이면 다시 로그인해서 바꾼다 (로그인이 만료됐거나 "로그인 다시 필요"일 때).
- use_account: 그 엔진의 기본 계정을 account로 바꾼다 (이후 계정을 말하지 않은 요청에 쓰임)
- remove_account: account 계정을 지운다 ("기본"과 지금 기본 계정은 못 지움)
- check_update: AI 브리지 확장 프로그램의 새 버전을 GitHub에서 지금 확인하고, 있으면 받아서 적용 (engine 무시)`,
      inputSchema: {
        action: z.enum(["install", "update", "login", "use_account", "remove_account", "check_update"]),
        engine: z.enum(ENGINE_IDS).optional().describe("gpt 또는 gemini (check_update는 필요 없음)"),
        account: z.string().optional().describe("계정 이름 (login·use_account·remove_account)"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ action, engine: engineId, account }, extra) => {
      const stop = startHeartbeat(extra, "처리 중");
      try {
        if (action === "check_update") {
          if (!ctx?.selfUpdate) return text("이 실행 환경에서는 확장 프로그램 업데이트를 확인할 수 없습니다.");
          return text((await ctx.selfUpdate.checkNow()) || "업데이트를 확인했습니다.");
        }
        if (!engineId) throw new Error("engine(gpt 또는 gemini)을 정해 주세요.");
        const engine = getEngine(engineId);
        forgetChecks(); // 설치·로그인·계정이 바뀌니, 다음 요청에서 준비 상태를 다시 본다
        const name = accountName(account) ?? DEFAULT_ACCOUNT;
        if (action === "login") return text(await engine.startLogin(name));
        if (action === "use_account") {
          if (!(await accountExists(engine.id, name))) {
            throw new Error(`${engine.label} 계정 "${name}"이 없습니다. 먼저 action: login, account: "${name}"으로 추가하세요.`);
          }
          setDefaultAccount(engine.id, name);
          return text(`${engine.label}의 기본 계정을 "${name}"(으)로 바꿨습니다.`);
        }
        if (action === "remove_account") {
          await exclusive(engine.id, () => removeAccount(engine.id, name));
          return text(`${engine.label} 계정 "${name}"을 지웠습니다.`);
        }
        const r = await exclusive(engine.id, async () => {
          if (action === "install") return { to: await engine.install("latest") };
          return engine.update();
        });
        if (action === "install") {
          const now = await findInstall(engine);
          const login = await engine.loginStatus(defaultAccount(engine.id)).catch(() => null);
          const who = engine.id === "gpt" ? "ChatGPT" : "Google";
          return text(
            `${engine.label} CLI ${r.to} 설치 완료.` +
              (now ? `\n지금 쓰는 것: ${now.version ?? "?"} (${engine.sourceLabel(now.source)})` : "") +
              (login?.loggedIn
                ? "\n이미 로그인되어 있어 바로 쓸 수 있습니다. 하던 요청이 있으면 그대로 다시 실행하세요."
                : `\n아직 로그인되어 있지 않습니다. 사용자에게 "설치가 끝났어요. 이제 ${who} 계정으로 로그인해야 해요. 브라우저에 로그인 창을 열까요?"라고만 묻고, 좋다고 하면 ai_setup (engine: ${engine.id}, action: login)`),
          );
        }
        return text(r.from === r.to ? `${engine.label} CLI ${r.to}: 이미 최신입니다.` : `${engine.label} CLI를 ${r.from ?? "없음"} → ${r.to}(으)로 업데이트했습니다.`);
      } catch (err) {
        return errorResponse(err);
      } finally {
        stop();
      }
    },
  );
}

async function engineLines(engine) {
  const found = await findInstall(engine).catch(() => null);
  const st = engineState(engine.id);
  const lines = [`■ ${engine.label}`];
  if (!found) {
    lines.push(`- 설치 안 됨 — 쓰려면 먼저 설치해야 합니다. 사용자에게 "설치할까요?"라고 묻고, 좋다고 하면 ai_setup (engine: ${engine.id}, action: install)`);
    return lines;
  }
  lines.push(
    `- 버전: ${found.version ?? "?"} (${engine.sourceLabel(found.source)})${st.latest ? ` · 최신 ${st.latest}` : ""}`,
    `- 위치: ${found.exe}`,
  );
  const def = defaultAccount(engine.id);
  const { names, current } = await engine.accounts().catch(() => ({ names: [], current: null }));
  const all = [...new Set([def, ...names])];
  lines.push(`- 계정 (기본: ${def}${engine.id === "gemini" && current ? ` · 지금 들어가 있는 계정: ${current}` : ""}):`);
  for (const name of all) {
    const login = await engine.loginStatus(name).catch((e) => ({ loggedIn: false, text: e.message }));
    const hint = login.loggedIn ? "" : ` — ai_setup (engine: ${engine.id}, action: login${name === DEFAULT_ACCOUNT ? "" : `, account: "${name}"`})`;
    lines.push(`  · ${name}${name === def ? " ★" : ""}: ${login.text}${hint}`);
  }
  const s = config.engines[engine.id];
  lines.push(`- 기본 모델: ${s.model || "계정 기본"} · 추론 ${s.effort}`);
  // GPT는 계정별 목록을 바로 읽고, Gemini는 지금 들어가 있는 계정의 목록만 볼 수 있다.
  const modelsFor = engine.id === "gpt" ? def : current;
  if (modelsFor) {
    const models = await engine.models(modelsFor).catch(() => null);
    if (models?.length) {
      const fmt = (m) => (m.efforts?.length ? `${m.slug}(${m.efforts.join("/")})` : m.slug);
      lines.push(`- 쓸 수 있는 모델 (계정 ${modelsFor}): ${models.map(fmt).join(", ")}`);
    } else if (engine.id === "gpt") {
      lines.push(`- 쓸 수 있는 모델: 이 계정으로 한 번 실행한 뒤 표시됩니다`);
    }
  }
  if (engine.autoUpdates) {
    lines.push(
      `- 자동 업데이트: ${config.autoUpdateCli ? "켜짐 (하루 한 번)" : "꺼짐"}${st.lastCheck ? ` · 마지막 확인 ${new Date(st.lastCheck).toLocaleString("ko-KR")}` : ""}`,
    );
  } else {
    lines.push("- 자동 업데이트: 엔진이 스스로 함");
  }
  return lines;
}

async function statusReport(ctx) {
  const selfLines = ctx?.selfUpdate ? await ctx.selfUpdate.describe() : [];
  const engineBlocks = await Promise.all(Object.values(ENGINES).map(engineLines));
  return [
    "■ AI 브리지",
    `- 기능 버전: ${config.version}`,
    ...(ctx?.launcherVersion ? [`- 설치된 확장 프로그램(껍데기): ${ctx.launcherVersion}`] : []),
    ...selfLines,
    `- 켜진 기능: ${[config.imageEnabled && "이미지 생성", config.askEnabled && "다른 AI에게 묻기"].filter(Boolean).join(", ") || "없음"}`,
    `- 기본 이미지 엔진: ${config.defaultEngine}`,
    ...engineBlocks.flat(),
    "■ 폴더",
    `- 이미지: ${path.join(config.imagesDir, "GPT")}, ${path.sep}Gemini`,
    `- 참고이미지: ${config.referencesDir}`,
    `- 질문답변: ${config.answersDir}`,
    `- 프로그램 파일: ${config.dataDir}`,
    "■ 제한 시간",
    `- 이미지 ${config.imageTimeoutMs / 1000}초 · 질문 ${config.askTimeoutMs / 1000}초`,
    "(설정 변경: Claude 설정 → 데스크톱 앱 → 확장 프로그램 관리 → AI 브리지 → 구성)",
  ].join("\n");
}
