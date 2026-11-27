// 이미지 옆에 같은 이름으로 남기는 .md 기록 파일.
import fs from "node:fs";
import path from "node:path";

/**
 * info: { baseName, createdAt, durationMs, prompt, codexPrompt, references,
 *         saved: [{ path, width, height }], threadId, messages, usageText, effort, versions }
 */
export function writeRecord(mdPath, info) {
  const lines = [];
  lines.push(`# ${info.baseName}`, "");
  lines.push(`- 생성 시각: ${formatDate(info.createdAt)}`);
  lines.push(`- 걸린 시간: ${(info.durationMs / 1000).toFixed(1)}초`);
  for (const s of info.saved) {
    lines.push(`- 파일: ${path.basename(s.path)} (${s.width}×${s.height})`);
  }
  lines.push(`- 추론 강도: ${info.effort}`);
  lines.push(`- Codex 세션 ID: ${info.threadId ?? "알 수 없음"}`);
  if (info.versions) lines.push(`- 버전: ${info.versions}`);
  lines.push("");

  lines.push("## 프롬프트", "");
  lines.push(fenced(info.prompt), "");

  lines.push("## 참고 이미지", "");
  if (info.references.length) {
    info.references.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  } else {
    lines.push("없음");
  }
  lines.push("");

  lines.push("## Codex에 넘긴 전체 지시", "");
  lines.push(fenced(info.codexPrompt), "");

  lines.push("## Codex 출력 요약", "");
  if (info.messages.length) {
    info.messages.forEach((m) => lines.push(`> ${m.trim().replace(/\n/g, "\n> ")}`, ""));
  } else {
    lines.push("(메시지 없음)", "");
  }
  if (info.usageText) lines.push(info.usageText, "");

  fs.writeFileSync(mdPath, lines.join("\n"), "utf8");
}

/** 내용 안의 가장 긴 백틱 줄보다 긴 울타리로 감싼다. */
function fenced(text) {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((s) => s.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

function formatDate(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}
