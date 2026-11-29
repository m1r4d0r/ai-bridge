// 도구 generate_image: GPT(Codex) 또는 Gemini(Antigravity)로 이미지 생성.
import { z } from "zod";
import { config, EFFORT_LEVELS, ENGINE_IDS } from "../config.js";
import { scheduleCliUpdates } from "../cli-updater.js";
import { generateImage } from "../jobs/image.js";
import { enqueue } from "../queue.js";
import { versionLine } from "../version.js";
import { errorResponse, startHeartbeat, withNotices } from "./respond.js";

const DESCRIPTION = `이미지를 생성해 PC에 저장하고 대화용 미리보기를 돌려준다. 사용자의 구독 로그인을 쓰며 API 키는 쓰지 않는다.
- engine: "gpt" = ChatGPT 유료 구독의 Codex(GPT 이미지), "gemini" = Google 계정의 Antigravity(Nano Banana 2, 무료 계정도 가능). 사용자가 "GPT로"/"제미나이로"라고 하면 그대로, 말이 없으면 생략(설정 기본값 ${config.defaultEngine}).
- prompt는 고치지 않고 그대로 엔진에 넘어간다. 장면·스타일·화면비(예: 16:9, 1:1, 세로 9:16)·글자 내용을 프롬프트 안에 모두 적을 것.
- 한 장에 GPT는 보통 1분 안팎, Gemini는 2~3분. 같은 엔진 요청은 한 번에 하나씩, 다른 엔진끼리는 동시에 처리된다.
- 기본은 한 번만 그리고 다시 고쳐 그리지 않는다. 사용자가 "마음에 들 때까지 다듬어 줘"처럼 원할 때만 allow_redraw: true.
- 결과는 ${config.imagesDir}\\<GPT|Gemini> 폴더에 원본과 같은 이름의 .md 기록으로 남는다. 같은 이름이 있으면 _v02, _v03….
- 대화에서 중단해도 이미 시작된 생성은 끝까지 진행돼 결과 폴더에 저장된다.
- 참고 이미지: reference_paths에 PC의 절대 경로나, 참고이미지 폴더(${config.referencesDir}) 안의 파일 이름(최대 ${config.maxReferences}장).
  대화에 붙인 이미지가 PC 파일 경로로 보이면(예: "[Image: source: 경로]") 그 경로를 그대로 넣는다. 경로를 얻을 수 없을 때만 save_clipboard_image를 쓴다.
- 사용자가 모델이나 추론 강도를 말하면 model, effort로 넘긴다 (모델 목록은 ai_status).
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
        effort: z.enum(EFFORT_LEVELS).optional().describe("추론 강도 (생략하면 설정값). 모델마다 받는 값이 다르다(ai_status). Gemini는 ultra를 max로 쓴다"),
        account: z.string().optional().describe("쓸 계정 이름 (ai_status의 계정 목록, 예: \"무료\"). 생략하면 그 엔진의 기본 계정"),
        allow_redraw: z.boolean().optional().describe("true면 엔진이 결과를 검토하고 다시 그릴 수 있다(시간·사용량 증가). 기본 false"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      const engineId = args.engine ?? config.defaultEngine;
      const { ahead, result } = enqueue(engineId, () => generateImage({ ...args, engine: engineId }));
      const stop = startHeartbeat(extra, ahead > 0 ? "대기·생성 중" : "생성 중");
      try {
        return withNotices(await successResponse(await result));
      } catch (err) {
        console.error("[ai-bridge] 생성 실패:", err);
        return errorResponse(err);
      } finally {
        stop();
        scheduleCliUpdates();
      }
    },
  );
}

async function successResponse(out) {
  const content = out.saved.map((s) => ({ type: "image", data: s.preview.base64, mimeType: "image/jpeg" }));
  const lines = [
    `생성 완료 · ${out.engine.label} · 계정 ${out.account}${out.model ? ` · ${out.model}` : ""} · ${(out.durationMs / 1000).toFixed(0)}초 · 추론 ${out.effort}`,
  ];
  for (const s of out.saved) lines.push(`저장: ${s.path}`, `원본 해상도: ${s.width}×${s.height}`);
  lines.push(`기록: ${out.mdPath}`);
  if (out.renamed) lines.push(`같은 이름이 있어 "${out.renamed.from}" 대신 "${out.renamed.to}"로 저장했습니다.`);
  lines.push(`미리보기는 긴 변 ${config.previewMaxSide}px JPEG이고, 원본은 위 경로의 파일입니다.`);
  if (out.usageText) lines.push(out.usageText);
  lines.push(await versionLine());
  content.push({ type: "text", text: lines.join("\n") });
  return { content };
}
