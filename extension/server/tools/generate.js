// 도구 generate_gpt_image: 이미지 생성.
import { z } from "zod";
import { config, EFFORT_LEVELS } from "../config.js";
import { generateImage, usageLine, versionLine } from "../generate.js";
import { enqueue } from "../queue.js";
import { updateCodexIfDue, takeNotice } from "../codex-updater.js";
import { errorResponse, startHeartbeat } from "./respond.js";

const DESCRIPTION = `PC에 설치된 Codex CLI(ChatGPT 로그인)로 GPT 이미지(gpt-image)를 생성해 PC에 저장하고, 대화용 미리보기를 돌려준다.
- prompt는 고치지 않고 그대로 Codex에 넘어간다. 원하는 장면·스타일·화면비(예: 16:9, 1:1, 세로 9:16)·글자 내용을 프롬프트 안에 모두 적을 것.
- 한 장에 보통 1분 안팎 걸린다. 요청이 여러 개면 한 번에 하나씩 차례로 처리된다.
- Codex는 기본적으로 한 번만 그리고 결과를 다시 고쳐 그리지 않는다(시간·사용량 절약). 사용자가 "마음에 들 때까지 다듬어 줘"처럼 원할 때만 allow_redraw: true.
- 결과는 "결과물\\날짜" 폴더에 원본 PNG와 같은 이름의 .md 기록으로 남는다. 같은 이름이 있으면 _v02, _v03…으로 저장된다.
- 대화에서 중단해도 이미 시작된 생성은 끝까지 진행돼 결과물 폴더에 저장된다.
- 참고 이미지: reference_paths에 PC의 절대 경로나, 참고이미지 폴더(${config.referencesDir}) 안의 파일 이름을 넣는다(최대 ${config.maxReferences}장).
  사용자가 대화에 붙인 이미지가 PC의 파일 경로로 보이면(예: "[Image: source: 경로]") 그 경로를 그대로 넣거나 참고이미지 폴더에 복사해 쓴다.
  파일 경로를 얻을 수 없을 때만 save_clipboard_image로 클립보드에서 가져온다.
- 사용자가 추론 강도를 말하면 reasoning_effort로 넘긴다(기본값은 설정 화면 값).`;

export function registerGenerateTool(server) {
  server.registerTool(
    "generate_gpt_image",
    {
      title: "GPT 이미지 생성 (Codex)",
      description: DESCRIPTION,
      inputSchema: {
        prompt: z.string().min(1).describe("이미지 생성 프롬프트. 그대로 Codex에 전달된다."),
        filename: z.string().optional().describe("저장 파일 이름(확장자 없이). 생략하면 gpt_YYYYMMDD_HHMMSS"),
        folder: z
          .string()
          .optional()
          .describe("저장 폴더 절대 경로. 생략하면 이미지 기본 폴더\\결과물\\YYYY-MM-DD"),
        reference_paths: z
          .array(z.string())
          .max(config.maxReferences)
          .optional()
          .describe("참고 이미지: PC 절대 경로 또는 참고이미지 폴더 안의 파일 이름"),
        reasoning_effort: z
          .enum(EFFORT_LEVELS)
          .optional()
          .describe(`Codex 추론 강도. 생략하면 설정값(${config.reasoningEffort})`),
        allow_redraw: z
          .boolean()
          .optional()
          .describe("true면 Codex가 결과를 검토하고 다시 그릴 수 있다(시간·사용량 증가). 기본 false"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      const { ahead, result } = enqueue(() => generateImage(args));
      const stop = startHeartbeat(extra, ahead > 0 ? "대기·생성 중" : "생성 중");
      try {
        return successResponse(await result);
      } catch (err) {
        console.error("[gpt-image-bridge] 생성 실패:", err);
        return errorResponse(err);
      } finally {
        stop();
        enqueue(() => updateCodexIfDue());
      }
    },
  );
}

function successResponse(out) {
  const content = out.saved.map((s) => ({ type: "image", data: s.preview.base64, mimeType: "image/jpeg" }));
  const lines = [`생성 완료 (${(out.durationMs / 1000).toFixed(0)}초, 추론 ${out.effort})`];
  for (const s of out.saved) lines.push(`저장: ${s.path}`, `원본 해상도: ${s.width}×${s.height}`);
  lines.push(`기록: ${out.mdPath}`);
  if (out.renamed) lines.push(`같은 이름이 있어 "${out.renamed.from}" 대신 "${out.renamed.to}"로 저장했습니다.`);
  lines.push(`미리보기는 긴 변 ${config.previewMaxSide}px JPEG이고, 원본은 위 경로의 PNG입니다.`);
  const usage = usageLine(out.usage);
  if (usage) lines.push(usage);
  const notice = takeNotice();
  if (notice) lines.push(notice);
  lines.push(versionLine());
  content.push({ type: "text", text: lines.join("\n") });
  return { content };
}
