// 도구 gpt_image_status, gpt_image_setup: 상태 확인, Codex 설치·업데이트·로그인, 확장 프로그램 업데이트 확인.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { z } from "zod";
import { config } from "../config.js";
import {
  codexJsPath,
  findNode,
  installedCodexVersion,
  npmGlobalRoot,
  runCodexShort,
} from "../codex.js";
import { enqueue } from "../queue.js";
import { fetchLatestCodexVersion, installCodex, readState, updateCodexIfDue } from "../codex-updater.js";
import { errorResponse, startHeartbeat, text } from "./respond.js";

export function registerSetupTools(server, ctx) {
  server.registerTool(
    "gpt_image_status",
    {
      title: "GPT 이미지 도구 상태",
      description:
        "GPT 이미지 도구의 준비 상태를 보여 준다: 이 확장 프로그램과 Codex CLI 버전, 최신 버전, 업데이트 받는 곳, ChatGPT 로그인 여부, 폴더, 설정값. 사용자가 상태·버전을 묻거나 생성이 안 될 때 사용한다.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => text(await statusReport(ctx)),
  );

  server.registerTool(
    "gpt_image_setup",
    {
      title: "GPT 이미지 도구 설정",
      description: `GPT 이미지 도구에 필요한 것을 설치하거나 로그인한다. 사용자가 요청했거나 gpt_image_status에서 필요하다고 나왔을 때만 쓴다.
- install_codex: Codex CLI 설치 (PC에 Node.js 필요)
- update_codex: Codex CLI를 최신 버전으로 업데이트
- login: ChatGPT 로그인 창을 브라우저로 연다 (사용자가 브라우저에서 로그인을 마쳐야 함)
- check_update: 이 확장 프로그램의 새 버전을 GitHub에서 지금 확인하고, 있으면 받아서 적용`,
      inputSchema: { action: z.enum(["install_codex", "update_codex", "login", "check_update"]) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ action }, extra) => {
      const stop = startHeartbeat(extra, "설치 중");
      try {
        if (action === "login") return text(await startLogin());
        if (action === "check_update") {
          if (!ctx?.selfUpdate) return text("이 실행 환경에서는 확장 프로그램 업데이트를 확인할 수 없습니다.");
          return text(await ctx.selfUpdate.checkNow());
        }
        if (!findNode()) {
          return text("PC에 Node.js가 없습니다. https://nodejs.org 에서 LTS(24 권장)를 설치하고 Claude를 다시 시작한 뒤 재시도하세요.");
        }
        const before = installedCodexVersion();
        const { result } = enqueue(async () => {
          if (action === "update_codex") {
            await updateCodexIfDue({ force: true });
            return installedCodexVersion();
          }
          return installCodex("latest");
        });
        const after = await result;
        if (action === "install_codex") {
          return text(`Codex CLI ${after} 설치 완료.\n다음 단계: ChatGPT 로그인 (gpt_image_setup action: login)`);
        }
        return text(before === after ? `Codex CLI ${after}: 이미 최신입니다.` : `Codex CLI를 ${before} → ${after}(으)로 업데이트했습니다.`);
      } catch (err) {
        return errorResponse(err);
      } finally {
        stop();
      }
    },
  );
}

async function statusReport(ctx) {
  const node = findNode();
  const codex = installedCodexVersion();
  const state = readState();
  let latest = state.latestCodex ?? null;
  try {
    latest = await fetchLatestCodexVersion();
  } catch {}

  let login = "확인 불가";
  if (node && codex) {
    const r = await runCodexShort(["login", "status"]);
    login = /logged in/i.test(r.text) && !/not logged in/i.test(r.text) ? `됨 (${r.text.split("\n")[0]})` : `안 됨 — ${r.text.split("\n")[0]}`;
  }

  const nodeMajor = node ? await nodeVersion(node) : null;
  const selfLines = ctx?.selfUpdate ? await ctx.selfUpdate.describe() : [];
  const lines = [
    `■ 확장 프로그램`,
    `- gpt-image-bridge 기능: ${config.version}`,
    ...(ctx?.launcherVersion ? [`- 설치된 확장 프로그램(껍데기): ${ctx.launcherVersion}`] : []),
    ...selfLines,
    `■ Codex CLI`,
    `- 버전: ${codex ?? "설치 안 됨"}${latest ? ` (최신 ${latest})` : ""}`,
    `- 마지막 업데이트 확인: ${state.lastCheck ? new Date(state.lastCheck).toLocaleString("ko-KR") : "아직 없음"}`,
    `■ 준비 상태`,
    `- PC Node.js: ${node ? `${nodeMajor} (${node})` : "없음 — https://nodejs.org 에서 LTS(24 권장) 설치"}`,
    `- Codex CLI 위치: ${codex ? codexJsPath() : `없음 (npm 전역 폴더: ${npmGlobalRoot()})`}`,
    `- ChatGPT 로그인: ${login}`,
    `■ 폴더`,
    `- 결과물: ${config.outputsDir}`,
    `- 참고이미지: ${config.referencesDir}`,
    `■ 설정 (Claude 설정 → 확장 프로그램에서 변경)`,
    `- 기본 추론 강도: ${config.reasoningEffort}`,
    `- 제한 시간: ${config.timeoutMs / 1000}초`,
    `- Codex 자동 업데이트: ${config.autoUpdateCodex ? "켜짐 (하루 한 번 확인)" : "꺼짐"}`,
  ];
  if (nodeMajor && /^v20\./.test(nodeMajor)) lines.push("※ Node 20은 지원이 끝난 버전입니다. 24 LTS로 올리기를 권합니다.");
  return lines.join("\n");
}

function nodeVersion(node) {
  return new Promise((resolve) => {
    const p = spawn(node, ["--version"], { windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", () => resolve(out.trim() || "?"));
    p.on("error", () => resolve("?"));
  });
}

/** codex login을 띄워 브라우저 로그인 창을 연다. 로그인 주소를 찾으면 함께 돌려준다. */
function startLogin() {
  if (!findNode() || !fs.existsSync(codexJsPath())) {
    return Promise.resolve("Codex CLI가 없습니다. 먼저 gpt_image_setup(action: install_codex)로 설치하세요.");
  }
  return new Promise((resolve) => {
    const child = spawn(findNode(), [codexJsPath(), "login"], { windowsHide: true });
    let out = "";
    const finish = () => {
      const url = out.match(/https:\/\/\S+/)?.[0];
      resolve(
        "브라우저에 ChatGPT 로그인 창을 열었습니다. 로그인을 마친 뒤 gpt_image_status로 확인하세요." +
          (url ? `\n창이 안 열리면 이 주소를 브라우저에 붙여 넣으세요:\n${url}` : ""),
      );
    };
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (err) => resolve(`로그인 창을 열지 못했습니다: ${err.message}`));
    setTimeout(finish, 6000);
  });
}
