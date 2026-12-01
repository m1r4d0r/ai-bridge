// 이미지 생성 한 건: 입력 확인 → 엔진 실행 → 결과 복사(이미지\<엔진>) → 기록 md → 미리보기.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pickAccount } from "../accounts.js";
import { config } from "../config.js";
import { getEngine } from "../engines/index.js";
import { removePath } from "../engines/common.js";
import { resolveReferences } from "../images.js";
import { cleanBaseName, nextFreeName, resolveImageFolder, timeStamp } from "../naming.js";
import { makePreview, saveSmallCopies } from "../preview.js";
import { writeImageRecord } from "../record.js";
import { versionLine } from "../version.js";

export function newWorkDir(now = new Date()) {
  const dir = path.join(config.workRoot, `${timeStamp(now)}_${crypto.randomBytes(3).toString("hex")}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * args: { engine, prompt, filename, folder, reference_paths, model, effort, allow_redraw, account,
 *         timeout_sec, icon_sizes, requestedAt }
 * 반환: { engine, account, saved: [{ path, width, height, preview, smalls }], mdPath, durationMs, model, effort,
 *         usageText, prompt, renamed, timing: { requestedAt, engineStart, engineEnd } }
 */
export async function generateImage(args) {
  const engine = getEngine(args.engine);
  if (typeof args.prompt !== "string" || !args.prompt.trim()) throw new Error("prompt가 비어 있습니다.");
  const now = new Date();
  const timing = { requestedAt: args.requestedAt ?? now, engineStart: now, engineEnd: null };
  const settings = config.engines[engine.id];
  const model = args.model || settings.model || null;
  const effort = args.effort || settings.effort;
  const account = pickAccount(engine.id, args.account);
  const references = resolveReferences(args.reference_paths ?? []);
  const outDir = resolveImageFolder(engine.folder, args.folder);
  const requestedBase = cleanBaseName(args.filename, engine.filePrefix, now);
  const timeoutMs = args.timeout_sec ? Math.min(1800, Math.max(30, args.timeout_sec)) * 1000 : config.imageTimeoutMs;
  fs.mkdirSync(outDir, { recursive: true });

  const workDir = newWorkDir(now);
  try {
    const r = await engine.generateImage({
      prompt: args.prompt,
      references,
      workDir,
      model,
      effort,
      allowRedraw: Boolean(args.allow_redraw),
      account,
      timeoutMs,
    });
    timing.engineEnd = new Date();

    // 이름은 저장 직전에 정해, 실행 중 같은 이름 파일이 생겨도 덮어쓰지 않는다.
    const firstBase = nextFreeName(outDir, requestedBase);
    const saved = [];
    for (const [i, file] of r.files.entries()) {
      const base = i === 0 ? firstBase : nextFreeName(outDir, `${firstBase}_${i + 1}`);
      const dest = path.join(outDir, base + path.extname(file).toLowerCase());
      fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
      const preview = await makePreview(dest);
      const smalls = args.icon_sizes?.length ? await saveSmallCopies(dest, args.icon_sizes) : [];
      saved.push({ path: dest, width: preview.width, height: preview.height, preview, smalls });
    }

    const mdPath = path.join(outDir, `${firstBase}.md`);
    writeImageRecord(mdPath, {
      baseName: firstBase,
      createdAt: now,
      durationMs: r.durationMs,
      engineLabel: `${engine.label} · 계정 ${account}`,
      model,
      effort,
      prompt: args.prompt,
      enginePrompt: r.enginePrompt,
      references,
      saved,
      sessionId: r.sessionId,
      messages: r.messages,
      usageText: r.usageText,
      versions: await versionLine(),
      timing,
    });

    return {
      engine,
      account,
      saved,
      mdPath,
      durationMs: r.durationMs,
      model,
      effort,
      usageText: r.usageText,
      prompt: args.prompt,
      timing,
      renamed: firstBase !== requestedBase ? { from: requestedBase, to: firstBase } : null,
    };
  } finally {
    removePath(workDir);
  }
}
