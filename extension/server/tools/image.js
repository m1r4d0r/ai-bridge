// 도구 generate_image: GPT(Codex) 또는 Gemini(Antigravity)로 이미지 생성.
// 정해진 시간까지만 기다리고, 안 끝나면 작업 번호를 돌려준다 (get_job으로 받아 감).
import { z } from "zod";
import { config, EFFORT_LEVELS, ENGINE_IDS } from "../config.js";
import { scheduleCliUpdates } from "../cli-updater.js";
import { generateImage } from "../jobs/image.js";
import { startJob, waitFor } from "../jobs/registry.js";
import { enqueue } from "../queue.js";
import { imageResult, pendingResult } from "./results.js";
import { startHeartbeat } from "./respond.js";

const DESCRIPTION = `이미지를 생성해 PC에 저장하고 대화용 미리보기를 돌려준다. 사용자의 구독 로그인을 쓰며 API 키는 쓰지 않는다.
- engine: "gpt" = ChatGPT 유료 구독의 Codex(GPT 이미지), "gemini" = Google 계정의 Antigravity(Nano Banana 2, 무료 계정도 가능). 사용자가 "GPT로"/"제미나이로"라고 하면 그대로, 말이 없으면 생략(설정 기본값 ${config.defaultEngine}).
  지시를 정확히 따라야 하는 작업(색·개수·겹침 순서 지정)은 GPT가 더 잘 따른다. Gemini는 2~4배 느리다.
- prompt는 고치지 않고 그대로 엔진에 넘어간다. 장면·스타일·화면비(예: 16:9, 1:1, 세로 9:16)·글자 내용을 프롬프트 안에 모두 적을 것.
- 응답 시간: 최대 wait_sec초(기본 ${config.responseWaitMs / 1000}초)까지 기다리고, 그때까지 안 끝나면 "진행 중"과 작업 번호를 돌려준다 → get_job으로 받아 간다.
  두 엔진을 함께 쓸 때는 각각 따로 부르면 먼저 끝난 쪽 결과부터 받는다.
- 기본은 한 번만 그리고 다시 고쳐 그리지 않는다. 사용자가 "마음에 들 때까지 다듬어 줘"처럼 원할 때만 allow_redraw: true.
- 결과는 ${config.imagesDir}\\<GPT|Gemini> 폴더에 원본과 같은 이름의 .md 기록(프롬프트·시각·토큰)으로 남는다. 같은 이름이 있으면 _v02, _v03….
- 아이콘·로고 작업이면 icon_sizes: [64, 32, 16]으로 작은 사본을 함께 저장·표시해 작은 크기에서 읽히는지 확인할 수 있다.
- 대화에서 중단해도 이미 시작된 생성은 끝까지 진행돼 결과 폴더에 저장된다.
- 참고 이미지: reference_paths에 PC의 절대 경로나, 참고이미지 폴더(${config.referencesDir}) 안의 파일 이름(최대 ${config.maxReferences}장).
  · 이전 결과물은 저장 경로를 그대로 넣는다.
  · 대화에 붙인 이미지가 PC 파일 경로로 보이면(예: "[Image: source: 경로]") 그 경로를 그대로 넣는다.
  · 대화 첨부가 PC 밖(클라우드 작업 공간)에 있으면, 파일을 쓸 수 있는 도구로 참고이미지 폴더에 복사한 뒤 파일 이름만 넣는다.
  · 어느 쪽도 안 되면 save_clipboard_image(사용자가 이미지를 복사해 둔 경우)를 쓴다.
- 사용자가 모델·추론 강도를 말하면 model, effort로 넘긴다 (모델 목록과 모델별 추론 강도는 ai_status). 빠르게 훑는 용도면 effort: low.
- 사용자가 "무료 계정으로"처럼 계정을 말하면 account로 넘긴다 (계정 목록은 ai_status). 없는 계정이면 ai_setup login으로 추가를 안내.`;

export function registerImageTools(server) {
  server.registerTool(
    "generate_image",
    {
      title: "이미지 생성 (GPT·Gemini)",
      description: DESCRIPTION,
      inputSchema: {
        prompt: z.string().min(1).describe("이미지 생성 프롬프트. 그대로 엔진에 전달된다."),
        engine: z.enum(ENGINE_IDS).optional().describe(`gpt 또는 gemini. 생략하면 ${config.defaultEngine}`),
        filename: z.string().optional().describe("저장 파일 이름(확장자 없이). 생략하면 gpt_/gemini_YYYYMMDD_HHMMSS"),
        folder: z.string().optional().describe("저장 폴더 절대 경로. 생략하면 이미지\\<엔진>"),
        reference_paths: z.array(z.string()).max(config.maxReferences).optional().describe("참고 이미지: PC 절대 경로 또는 참고이미지 폴더 안의 파일 이름"),
        model: z.string().optional().describe("엔진 모델 (생략하면 설정값 또는 계정 기본)"),
        effort: z.enum(EFFORT_LEVELS).optional().describe("추론 강도 (생략하면 엔진별 설정값). 모델마다 받는 값이 다르다(ai_status). Gemini는 ultra를 max로 쓴다"),
        account: z.string().optional().describe("쓸 계정 이름 (ai_status의 계정 목록, 예: \"무료\"). 생략하면 그 엔진의 기본 계정"),
        allow_redraw: z.boolean().optional().describe("true면 엔진이 결과를 검토하고 다시 그릴 수 있다(시간·사용량 증가). 기본 false"),
        icon_sizes: z.array(z.number().int().min(8).max(512)).max(6).optional().describe("작은 사본 크기(px). 예: [64, 32, 16]"),
        timeout_sec: z.number().min(30).max(1800).optional().describe(`엔진 제한 시간(초). 생략하면 설정값 ${config.imageTimeoutMs / 1000}`),
        wait_sec: z.number().min(0).max(600).optional().describe(`응답 전에 기다릴 최대 시간(초). 생략하면 ${config.responseWaitMs / 1000}. 0이면 바로 작업 번호만`),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      const engineId = args.engine ?? config.defaultEngine;
      const requestedAt = new Date();
      const job = startJob("image", `${engineId === "gpt" ? "GPT" : "Gemini"} 이미지 · ${args.prompt.slice(0, 40)}`, async () => {
        try {
          return await enqueue(engineId, () => generateImage({ ...args, engine: engineId, requestedAt })).result;
        } finally {
          scheduleCliUpdates();
        }
      });
      const stop = startHeartbeat(extra, "생성 중");
      try {
        const done = await waitFor(job, (args.wait_sec ?? config.responseWaitMs / 1000) * 1000);
        if (!done) return pendingResult(job);
        if (job.status === "failed") console.error("[ai-bridge] 생성 실패:", job.error);
        return await imageResult(job);
      } finally {
        stop();
      }
    },
  );
}
