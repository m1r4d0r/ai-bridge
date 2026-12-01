// 도구 ask_ai, save_ai_report: 여러 AI에게 같은 질문을 하고, Claude의 비교 보고서를 기록에 붙인다.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { config, EFFORT_LEVELS, ENGINE_IDS } from "../config.js";
import { getEngine } from "../engines/index.js";
import { askOne, writeAskRecord } from "../jobs/ask.js";
import { startJob, waitForNews } from "../jobs/registry.js";
import { appendReport } from "../record.js";
import { preflight } from "./preflight.js";
import { WAIT_NOTE, newsResponse } from "./results.js";
import { errorResponse, startHeartbeat, text } from "./respond.js";

const ASK_DESCRIPTION = `같은 질문을 GPT(Codex)와 Gemini(Antigravity)에게 동시에 보내 각자의 답을 받아 온다. 사용자의 구독 로그인을 쓴다.
- 다른 AI들은 이 대화를 모른다. 필요한 배경·조건·원하는 답 형식을 question 안에 모두 적어 보낼 것.
  PC 파일을 보게 하려면 절대 경로를 적는다 (읽기만 가능, 고치지는 못함 — 고친 내용은 답으로 받는다).
- 시작하기 전에 엔진이 설치·로그인되어 있는지 먼저 본다. 안 되어 있으면 시작하지 않고 "[설치 필요]"·"[로그인 필요]"로 답한다. 그 답에 적힌 한 문장으로만 사용자에게 묻고, 좋다고 하면 답에 적힌 순서(ai_setup install·login)대로 한 뒤 같은 요청을 다시 한다.
- ${WAIT_NOTE}
  답이 도착할 때마다 "○○ 답 도착"으로 사용자에게 바로 보여 준다.
- 모든 답이 도착하면 기록 파일(${config.answersDir})이 생긴다. 그때 Claude 자신의 답도 더해 공통점·차이·추천을 정리한
  비교 보고서를 대화에 쓰고, save_ai_report로 그 기록 파일에 붙여 저장한다.
- 긴 코드·문서를 받는 질문은 effort를 medium 이하로 하거나 timeout_sec를 늘린다.`;

export function registerAskTools(server) {
  server.registerTool(
    "ask_ai",
    {
      title: "다른 AI에게 묻기 (GPT·Gemini)",
      description: ASK_DESCRIPTION,
      inputSchema: {
        question: z.string().min(1).describe("보낼 질문 (배경 포함)"),
        engines: z.array(z.enum(ENGINE_IDS)).min(1).optional().describe("물어볼 엔진. 생략하면 gpt, gemini 둘 다"),
        title: z.string().optional().describe("기록 파일 제목 (생략하면 질문 앞부분)"),
        model_gpt: z.string().optional().describe("GPT 모델 (생략하면 설정값·계정 기본)"),
        model_gemini: z.string().optional().describe("Gemini 모델 (생략하면 설정값·계정 기본)"),
        account_gpt: z.string().optional().describe("GPT 계정 이름 (생략하면 기본 계정)"),
        account_gemini: z.string().optional().describe("Gemini 계정 이름 (생략하면 기본 계정)"),
        effort: z.enum(EFFORT_LEVELS).optional().describe("추론 강도 (생략하면 엔진별 설정값). 코드처럼 긴 답은 high 이상에서 오래 걸린다"),
        timeout_sec: z.number().min(30).max(1800).optional().describe(`엔진 하나의 제한 시간(초). 생략하면 설정값 ${config.askTimeoutMs / 1000}. 긴 코드·문서를 받을 때 늘린다`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      const engines = [...new Set(args.engines?.length ? args.engines : ["gpt", "gemini"])];
      // 시작하기 전에: 물어볼 엔진이 설치·로그인돼 있지 않으면 보내지 않고, 무엇을 할지부터 묻게 한다
      try {
        const notice = await preflight("ask", engines, (id) => (id === "gpt" ? args.account_gpt : args.account_gemini));
        if (notice) return text(notice);
      } catch (err) {
        return errorResponse(err);
      }
      const askArgs = {
        question: args.question,
        title: args.title,
        effort: args.effort,
        timeout_sec: args.timeout_sec,
        models: { gpt: args.model_gpt, gemini: args.model_gemini },
        accounts: { gpt: args.account_gpt, gemini: args.account_gemini },
      };
      try {
        const job = startJob(
          "ask",
          `질문(${engines.join("·")}) · ${(args.title || args.question).slice(0, 40)}`,
          engines.map((id) => ({ key: id, label: `${getEngine(id).folder} 답`, run: () => askOne(id, askArgs) })),
          async (items) => ({ mdPath: writeAskRecord(askArgs, items.map((it) => it.value), job.requestedAt) }),
        );
        const stop = startHeartbeat(extra, "답을 기다리는 중");
        try {
          await waitForNews(job, config.responseWaitMs);
          return await newsResponse(job);
        } finally {
          stop();
        }
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "save_ai_report",
    {
      title: "비교 보고서 저장",
      description: "ask_ai가 만든 기록 파일(md) 끝에 Claude가 쓴 비교 보고서를 붙여 저장한다.",
      inputSchema: {
        record_path: z.string().describe("ask_ai 결과의 '기록:' 경로"),
        report: z.string().min(1).describe("비교 보고서 (마크다운)"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ record_path, report }) => {
      try {
        const p = path.resolve(record_path);
        const real = (x) => fs.realpathSync.native(x).toLowerCase();
        if (!p.endsWith(".md") || !fs.existsSync(p) || real(path.dirname(p)) !== real(config.answersDir)) {
          throw new Error(`질문답변 폴더의 기록 파일만 쓸 수 있습니다: ${record_path}`);
        }
        appendReport(p, report);
        return text(`비교 보고서를 저장했습니다: ${p}`);
      } catch (err) {
        return errorResponse(err);
      }
    },
  );
}
