// 작업 결과를 도구 응답으로 바꾸기 (generate_image·ask_ai가 바로 끝났을 때와 get_job이 같이 쓴다).
import { config } from "../config.js";
import { elapsedSec } from "../jobs/registry.js";
import { markReturned } from "../record.js";
import { versionLine } from "../version.js";
import { errorResponse, text, withNotices } from "./respond.js";

/** 이미지 작업 결과. 처음 돌려줄 때 기록에 "결과 반환" 시각을 채운다. */
export async function imageResult(job) {
  if (job.status === "failed") return errorResponse(job.error);
  const out = job.result;
  if (!job.returned) {
    markReturned(out.mdPath, job.requestedAt);
    job.returned = true;
  }
  const content = out.saved.map((s) => ({ type: "image", data: s.preview.base64, mimeType: "image/jpeg" }));
  for (const s of out.saved) for (const small of s.smalls ?? []) content.push({ type: "image", data: small.base64, mimeType: "image/png" });
  const t = out.timing;
  const lines = [
    `생성 완료 · ${out.engine.label} · 계정 ${out.account}${out.model ? ` · ${out.model}` : ""} · 추론 ${out.effort}`,
    `시간: 엔진 보고 ${(out.durationMs / 1000).toFixed(0)}초 · 엔진 실행 ${((t.engineEnd - t.engineStart) / 1000).toFixed(0)}초 · 요청부터 ${elapsedSec(job)}초`,
  ];
  for (const s of out.saved) {
    lines.push(`저장: ${s.path}`, `원본 해상도: ${s.width}×${s.height}`);
    if (s.smalls?.length) lines.push(`작은 사본: ${s.smalls.map((x) => `${x.size}px`).join(", ")} (원본 옆 <이름>_<크기>px.png)`);
  }
  lines.push(`기록: ${out.mdPath}`);
  if (out.renamed) lines.push(`같은 이름이 있어 "${out.renamed.from}" 대신 "${out.renamed.to}"로 저장했습니다.`);
  lines.push(`미리보기는 긴 변 ${config.previewMaxSide}px JPEG이고, 원본은 위 경로의 파일입니다.`);
  if (out.usageText) lines.push(out.usageText);
  lines.push(await versionLine());
  content.push({ type: "text", text: lines.join("\n") });
  return withNotices({ content });
}

function answerBlock(a) {
  const head = `■ ${a.engineLabel}${a.model ? ` (${a.model})` : ""}`;
  if (a.error) return `${head}\n[실패] ${a.error}`;
  const meta = [`${(a.durationMs / 1000).toFixed(0)}초`, a.usageText].filter(Boolean).join(" · ");
  return `${head} — ${meta}\n${a.answer.trim()}`;
}

/** 질문 작업 결과. */
export function askResult(job) {
  if (job.status === "failed") return errorResponse(job.error);
  const r = job.result;
  if (!job.returned) {
    markReturned(r.mdPath, job.requestedAt);
    job.returned = true;
  }
  return text(
    `${r.answers.map(answerBlock).join("\n\n")}\n\n(요청부터 ${elapsedSec(job)}초)\n기록: ${r.mdPath}\n(비교 보고서를 쓴 뒤 save_ai_report로 이 파일에 붙여 저장하세요.)`,
  );
}

/** 아직 진행 중인 작업: 번호와 지금까지 나온 결과(먼저 끝난 엔진의 답). */
export function pendingResult(job) {
  const lines = [`⏳ 아직 진행 중입니다 (${elapsedSec(job)}초 경과). 작업 번호: ${job.id}`, `작업: ${job.label}`];
  const done = Object.values(job.partial.answers ?? {});
  if (done.length) {
    lines.push("", "먼저 끝난 답:", "", done.map(answerBlock).join("\n\n"));
    const waiting = (job.partial.engines ?? []).filter((id) => !job.partial.answers[id]);
    if (waiting.length) lines.push("", `기다리는 엔진: ${waiting.join(", ")}`);
  }
  lines.push("", `get_job (job_id: "${job.id}")으로 결과를 받아 가세요. 이미 시작된 작업은 대화를 멈춰도 끝까지 진행되어 폴더에 저장됩니다.`);
  return text(lines.join("\n"));
}

export const resultFor = (job) => (job.type === "image" ? imageResult(job) : askResult(job));
