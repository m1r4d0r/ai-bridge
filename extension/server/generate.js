// 이미지 생성 한 건의 전체 흐름:
// 입력 확인 → Codex 실행 → 생성 이미지 복사 → 기록 md → 미리보기.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config.js";
import { runCodex, CodexError, installedCodexVersion } from "./codex.js";
import { findGeneratedImages, resolveReferences } from "./images.js";
import { cleanBaseName, nextFreeName, resolveFolder, timeStamp } from "./naming.js";
import { makePreview } from "./preview.js";
import { writeRecord } from "./record.js";

// Codex가 생성 뒤 결과를 다시 보고 고쳐 그리면 시간·토큰이 두 배 가까이 든다. 기본으로 막는다.
export const SINGLE_PASS_RULE =
  "[작업 규칙: 요청받은 이미지만 생성할 것. 생성 결과를 다시 검토하거나 고쳐 그리지 말 것. 이미지 외의 파일은 만들지 말 것.]";

/**
 * Codex에 넘길 지시: `$imagegen` 접두 + 받은 프롬프트
 * + (있으면) 참고 이미지 안내 + (allowRedraw가 아니면) 한 번만 그리기 규칙.
 */
export function buildCodexPrompt(prompt, references, { allowRedraw = false } = {}) {
  let text = /^\s*\$imagegen\b/.test(prompt) ? prompt : `$imagegen ${prompt}`;
  if (references.length) {
    const list = references.map((r, i) => `${i + 1}) ${path.basename(r)}`).join(", ");
    text += `\n\n[참고 이미지 ${references.length}장 첨부: ${list}]`;
  }
  if (!allowRedraw) text += `\n\n${SINGLE_PASS_RULE}`;
  return text;
}

export function usageLine(usage) {
  if (!usage) return null;
  return `토큰: 입력 ${usage.input_tokens ?? "?"} (캐시 ${usage.cached_input_tokens ?? 0}), 출력 ${usage.output_tokens ?? "?"}`;
}

export function versionLine() {
  return `gpt-image-bridge ${config.version} · Codex ${installedCodexVersion() ?? "없음"}`;
}

/**
 * 반환: { saved: [{ path, width, height, preview }], mdPath, durationMs, effort, usage, renamed }
 * 실패 시 CodexError(kind 포함)나 일반 Error를 던진다.
 */
export async function generateImage({ prompt, filename, folder, reference_paths, reasoning_effort, allow_redraw }) {
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new Error("prompt가 비어 있습니다.");
  }
  const now = new Date();
  const effort = reasoning_effort || config.reasoningEffort;
  const references = resolveReferences(reference_paths ?? []);
  const outDir = resolveFolder(folder, now);
  const requestedBase = cleanBaseName(filename, now);
  fs.mkdirSync(outDir, { recursive: true });

  const codexPrompt = buildCodexPrompt(prompt, references, { allowRedraw: Boolean(allow_redraw) });
  const workDir = path.join(config.tempRoot, "work", `${timeStamp(now)}_${crypto.randomBytes(3).toString("hex")}`);
  fs.mkdirSync(workDir, { recursive: true });

  const startedAt = Date.now();
  try {
    const result = await runCodex({ prompt: codexPrompt, references, cwd: workDir, effort });

    const images = findGeneratedImages({ threadId: result.threadId, startedAt, workDir });
    if (!images.length) {
      const said = result.messages.join("\n").trim();
      throw new CodexError(
        "no_image",
        "Codex 실행은 끝났지만 생성된 이미지가 없습니다." + (said ? `\nCodex 응답:\n${said}` : ""),
      );
    }

    // 이름은 저장 직전에 정해, 실행 중 같은 이름 파일이 생겨도 덮어쓰지 않는다.
    const firstBase = nextFreeName(outDir, requestedBase);
    const saved = [];
    for (const [i, img] of images.entries()) {
      const base = i === 0 ? firstBase : nextFreeName(outDir, `${firstBase}_${i + 1}`);
      const dest = path.join(outDir, base + path.extname(img.path).toLowerCase());
      fs.copyFileSync(img.path, dest, fs.constants.COPYFILE_EXCL);
      const preview = await makePreview(dest);
      saved.push({ path: dest, width: preview.width, height: preview.height, preview });
    }

    const mdPath = path.join(outDir, `${firstBase}.md`);
    writeRecord(mdPath, {
      baseName: firstBase,
      createdAt: now,
      durationMs: result.durationMs,
      prompt,
      codexPrompt,
      references,
      saved,
      threadId: result.threadId,
      messages: result.messages,
      usageText: usageLine(result.usage),
      effort,
      versions: versionLine(),
    });

    return {
      saved,
      mdPath,
      durationMs: result.durationMs,
      effort,
      usage: result.usage,
      renamed: firstBase !== requestedBase ? { from: requestedBase, to: firstBase } : null,
    };
  } finally {
    fs.rm(workDir, { recursive: true, force: true }, () => {});
  }
}
