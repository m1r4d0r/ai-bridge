// 도구 save_clipboard_image, list_reference_images: 참고이미지 폴더 관리.
import path from "node:path";
import { z } from "zod";
import { config } from "../config.js";
import { saveClipboardImage } from "../clipboard.js";
import { listReferenceImages } from "../images.js";
import { cleanBaseName, nextFreeName, timeStamp } from "../naming.js";
import { makePreview } from "../preview.js";
import { errorResponse, text } from "./respond.js";

export function registerReferenceTools(server) {
  server.registerTool(
    "save_clipboard_image",
    {
      title: "클립보드 이미지를 참고이미지 폴더에 저장",
      description: `PC 클립보드에 있는 이미지를 참고이미지 폴더(${config.referencesDir})에 저장하고 미리보기를 돌려준다.
대화에 붙인 이미지의 PC 파일 경로를 얻을 수 없을 때만 쓴다(경로가 있으면 generate_gpt_image에 그 경로를 바로 넘긴다).
붙일 때 복사한 이미지가 클립보드에 남아 있는 것을 이용한다.
돌아온 미리보기가 대화에 붙은 이미지와 같은지 반드시 비교하고, 다르면 사용자에게 이미지를 다시 복사해 달라고 한다.`,
      inputSchema: {
        filename: z.string().optional().describe("저장 파일 이름(확장자 없이). 생략하면 clipboard_YYYYMMDD_HHMMSS"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ filename }) => {
      try {
        const base = nextFreeName(
          config.referencesDir,
          filename ? cleanBaseName(filename) : `clipboard_${timeStamp()}`,
        );
        const saved = await saveClipboardImage(path.join(config.referencesDir, `${base}.png`));
        if (saved.kind === "none") {
          return {
            isError: true,
            content: [{ type: "text", text: "클립보드에 이미지가 없습니다. 이미지를 다시 복사(Ctrl+C)한 뒤 요청해 주세요." }],
          };
        }
        const preview = await makePreview(saved.path);
        const lines = [
          `참고이미지 폴더에 저장: ${saved.path}`,
          `파일 이름: ${path.basename(saved.path)} (${preview.width}×${preview.height})`,
        ];
        if (saved.kind === "file") lines.push(`탐색기에서 복사한 파일을 가져왔습니다: ${saved.source}`);
        if (saved.others?.length) lines.push(`복사된 다른 이미지 ${saved.others.length}개는 가져오지 않았습니다.`);
        lines.push("이 미리보기가 대화에 붙인 이미지와 같은지 확인하세요.");
        return {
          content: [
            { type: "image", data: preview.base64, mimeType: "image/jpeg" },
            { type: "text", text: lines.join("\n") },
          ],
        };
      } catch (err) {
        return errorResponse(err);
      }
    },
  );

  server.registerTool(
    "list_reference_images",
    {
      title: "참고이미지 폴더 목록",
      description: `참고이미지 폴더(${config.referencesDir})의 이미지 목록을 최근 것부터 보여 준다. 여기 있는 파일은 generate_gpt_image의 reference_paths에 파일 이름만으로 쓸 수 있다.`,
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const files = listReferenceImages();
      if (!files.length) {
        return text(`참고이미지 폴더가 비어 있습니다: ${config.referencesDir}\n이 폴더에 이미지를 넣거나, 대화에 붙인 이미지를 save_clipboard_image로 저장하세요.`);
      }
      const rows = files.slice(0, 50).map((f) => {
        const rel = path.relative(config.referencesDir, f.path);
        const when = new Date(f.mtimeMs).toLocaleString("ko-KR");
        return `- ${rel} (${Math.round(f.size / 1024)}KB, ${when})`;
      });
      const more = files.length > 50 ? `\n…외 ${files.length - 50}개` : "";
      return text(`참고이미지 폴더: ${config.referencesDir}\n${rows.join("\n")}${more}`);
    },
  );
}
