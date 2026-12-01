// 작업에서 새로 도착한 결과를 도구 응답으로 바꾸기 (generate_image·ask_ai·get_job이 같이 쓴다).
// 엔진마다 "○○ 도착"으로 하나씩 보여 주고, 남은 것이 있으면 get_job으로 이어 받으라고 알린다.
import { config } from "../config.js";
import { secondsSince, takeNews } from "../jobs/registry.js";
import { markReturned } from "../record.js";
import { versionLine } from "../version.js";
import { formatError, withNotices } from "./respond.js";

const sec = (ms) => `${Math.round(ms / 1000)}초`;

/** 이미지 하나가 도착했을 때의 내용 (그림 + 설명). */
async function imageArrival(job, item) {
  const out = item.value;
  markReturned(out.mdPath, job.requestedAt);
  const content = out.saved.map((s) => ({ type: "image", data: s.preview.base64, mimeType: "image/jpeg" }));
  for (const s of out.saved) for (const small of s.smalls ?? []) content.push({ type: "image", data: small.base64, mimeType: "image/png" });
  const t = out.timing;
  const lines = [
    `■ ${out.engine.folder} 그림 도착 · ${out.engine.label} · 계정 ${out.account}${out.model ? ` · ${out.model}` : ""} · 추론 ${out.effort}`,
    `시간: 엔진 보고 ${sec(out.durationMs)} · 엔진 실행 ${sec(t.engineEnd - t.engineStart)} · 요청부터 ${secondsSince(job, item.finishedAt)}초`,
  ];
  for (const s of out.saved) {
    lines.push(`저장: ${s.path} (${s.width}×${s.height})`);
    if (s.smalls?.length) lines.push(`작은 사본: ${s.smalls.map((x) => `${x.size}px`).join(", ")} (원본 옆 <이름>_<크기>px.png)`);
  }
  lines.push(`기록: ${out.mdPath}`);
  if (out.renamed) lines.push(`같은 이름이 있어 "${out.renamed.from}" 대신 "${out.renamed.to}"로 저장했습니다.`);
  // 사용자에게 보고할 때 그대로 옮길 두 가지: 쓴 토큰과, 엔진에 넣은 프롬프트
  lines.push(out.usageText || "토큰: 엔진이 알려 주지 않았습니다");
  if (out.prompt) lines.push(`프롬프트 (엔진에 그대로 넣은 것):\n${out.prompt}`);
  content.push({ type: "text", text: lines.join("\n") });
  return content;
}

/** 답 하나가 도착했을 때의 글. */
function answerArrival(job, item) {
  const a = item.value;
  const head = `■ ${a.engineName} 답 도착 · ${a.engineLabel}${a.model ? ` (${a.model})` : ""}`;
  if (a.error) return `${head}\n[실패] ${a.error}`;
  const meta = [`${sec(a.durationMs)}`, `요청부터 ${secondsSince(job, item.finishedAt)}초`, a.usageText].filter(Boolean).join(" · ");
  return `${head} — ${meta}\n${a.answer.trim()}`;
}

/** 새로 도착한 결과로 응답을 만든다. 새 결과가 없으면 진행 상황만. */
export async function newsResponse(job) {
  // 모든 엔진이 끝났으면 마지막 정리(질문 기록 쓰기)까지 마친 뒤 한 번에 돌려준다
  if (job.items.every((it) => it.status !== "running")) await job.donePromise;
  const { fresh, waiting, allDone, final } = takeNews(job);
  const content = [];
  for (const item of fresh) {
    if (item.status === "failed") {
      content.push({ type: "text", text: `■ ${item.label} 실패\n${formatError(item.error)}` });
    } else if (job.type === "image") {
      content.push(...(await imageArrival(job, item)));
    } else {
      content.push({ type: "text", text: answerArrival(job, item) });
    }
  }

  const footer = [];
  if (!fresh.length && !allDone) footer.push(`⏳ 아직 진행 중입니다 (요청부터 ${secondsSince(job)}초).`);
  if (waiting.length) {
    footer.push(
      `아직 기다리는 중: ${waiting.map((w) => w.label).join(", ")}`,
      `받은 결과를 사용자에게 먼저 보여 준 뒤, get_job (job_id: "${job.id}")으로 다음 결과를 받으세요.`,
    );
  }
  if (allDone && job.type === "ask" && final?.mdPath) {
    markReturned(final.mdPath, job.requestedAt);
    footer.push(
      `모든 답 도착 (요청부터 ${secondsSince(job)}초). 기록: ${final.mdPath}`,
      "이제 Claude 자신의 답도 더해 공통점·차이·추천을 정리한 비교 보고서를 쓰고, save_ai_report로 이 기록 파일에 붙여 저장하세요.",
    );
  }
  if (job.type === "image" && fresh.some((it) => it.status === "done")) footer.push(ATTACH_NOTE, REPORT_NOTE);
  if (allDone && job.type === "image" && job.items.length > 1) footer.push(`모든 그림 도착 (요청부터 ${secondsSince(job)}초).`);
  if (allDone && job.type === "image" && job.items.some((it) => it.status === "done")) footer.push(await versionLine());
  if (footer.length) content.push({ type: "text", text: footer.join("\n") });

  const onlyFailures = fresh.length > 0 && fresh.every((it) => it.status === "failed") && !waiting.length && allDone;
  return withNotices({ ...(onlyFailures && job.items.every((it) => it.status === "failed") ? { isError: true } : {}), content });
}

/** 그림을 받은 응답마다 붙는 안내. 도구 결과 속 미리보기는 모바일 앱 등에서 보이지 않는다. */
export const ATTACH_NOTE =
  "사용자에게 보여 주기: 위 그림은 도구 결과 안에만 있어 모바일 앱 등에서는 보이지 않습니다. 파일을 대화에 첨부하는 도구(SendUserFile, present_files 등)가 있으면 위 '저장:' 파일(작은 사본이 있으면 그것도)을 답장에 첨부해 보여 주세요. 그런 도구가 없으면 저장 경로를 알려 주세요.";

/** 그림을 받은 응답마다 붙는 안내. 사용자가 결과와 함께 무엇을 넣었고 얼마나 썼는지 바로 볼 수 있게 한다. */
export const REPORT_NOTE =
  "사용자에게 결과를 처음 알릴 때 꼭 함께 적을 것: ① 엔진에 넣은 프롬프트 전문 — 위 '프롬프트' 그대로, 줄이거나 다시 쓰지 않습니다 (여러 엔진에 같은 프롬프트를 넣었으면 한 번만). ② 엔진마다 쓴 토큰 — 위 '토큰:' 줄의 숫자 그대로. 엔진을 표로 비교한다면 '토큰' 행을 넣습니다.";

export const WAIT_NOTE =`결과는 도착하는 대로 돌려준다: 다음 결과가 올 때까지만 기다리고(최대 ${config.responseWaitMs / 1000}초), 남은 결과가 있으면 응답에 작업 번호가 있다 → 받은 것을 사용자에게 먼저 보여 주고 get_job으로 이어 받는다.`;
