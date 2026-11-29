// 결과 옆에 남기는 .md 기록 파일 (이미지 기록, 질문·답변 기록).
import fs from "node:fs";
import path from "node:path";

/**
 * 이미지 기록.
 * info: { baseName, createdAt, durationMs, engineLabel, model, effort, prompt, enginePrompt, references,
 *         saved: [{ path, width, height }], sessionId, messages, usageText, versions }
 */
export function writeImageRecord(mdPath, info) {
  const lines = [`# ${info.baseName}`, ""];
  lines.push(`- 생성 시각: ${formatDate(info.createdAt)}`);
  lines.push(`- 엔진: ${info.engineLabel}${info.model ? ` · 모델 ${info.model}` : ""} · 추론 ${info.effort}`);
  lines.push(`- 걸린 시간: ${(info.durationMs / 1000).toFixed(1)}초`);
  for (const s of info.saved) lines.push(`- 파일: ${path.basename(s.path)} (${s.width}×${s.height})`);
  if (info.sessionId) lines.push(`- 세션 ID: ${info.sessionId}`);
  if (info.usageText) lines.push(`- ${info.usageText}`);
  if (info.versions) lines.push(`- 버전: ${info.versions}`);
  lines.push("", "## 프롬프트", "", fenced(info.prompt), "", "## 참고 이미지", "");
  if (info.references.length) info.references.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  else lines.push("없음");
  lines.push("", "## 엔진에 넘긴 전체 지시", "", fenced(info.enginePrompt), "", "## 엔진 응답", "");
  if (info.messages.length) info.messages.forEach((m) => lines.push(quote(m), ""));
  else lines.push("(응답 없음)", "");
  fs.writeFileSync(mdPath, lines.join("\n"), "utf8");
}

/**
 * 질문·답변 기록.
 * info: { title, createdAt, question, answers: [{ engineLabel, model, effort, durationMs, usageText, answer, error }] }
 */
export function writeAnswerRecord(mdPath, info) {
  const lines = [`# ${info.title}`, "", `- 시각: ${formatDate(info.createdAt)}`, "", "## 질문", "", fenced(info.question), ""];
  for (const a of info.answers) {
    lines.push(`## ${a.engineLabel}${a.model ? ` (${a.model})` : ""}`, "");
    const meta = [`추론 ${a.effort}`];
    if (a.durationMs != null) meta.push(`${(a.durationMs / 1000).toFixed(1)}초`);
    if (a.usageText) meta.push(a.usageText);
    lines.push(`- ${meta.join(" · ")}`, "");
    lines.push(a.error ? `> 실패: ${a.error}` : a.answer.trim(), "");
  }
  fs.writeFileSync(mdPath, lines.join("\n"), "utf8");
}

/** 질문 기록 끝에 Claude의 비교 보고서를 붙인다. */
export function appendReport(mdPath, report) {
  fs.appendFileSync(mdPath, `\n## Claude 비교 보고서\n\n${report.trim()}\n`, "utf8");
}

function quote(text) {
  return `> ${String(text).trim().replace(/\n/g, "\n> ")}`;
}

/** 내용 안의 가장 긴 백틱 줄보다 긴 울타리로 감싼다. */
export function fenced(text) {
  const longest = Math.max(2, ...(String(text).match(/`+/g) ?? []).map((s) => s.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

function formatDate(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
