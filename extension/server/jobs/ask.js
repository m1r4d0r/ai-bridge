// 여러 AI에게 같은 질문: 엔진마다 동시에 묻고(같은 엔진은 대기열로 하나씩), 답을 모아 질문답변\에 md로 남긴다.
// 먼저 끝난 엔진의 답은 onAnswer로 바로 넘겨, 느린 엔진을 기다리는 동안에도 보여 줄 수 있게 한다.
import fs from "node:fs";
import path from "node:path";
import { pickAccount } from "../accounts.js";
import { config } from "../config.js";
import { getEngine } from "../engines/index.js";
import { removePath } from "../engines/common.js";
import { enqueue } from "../queue.js";
import { answerBaseName, nextFreeName } from "../naming.js";
import { writeAnswerRecord } from "../record.js";
import { newWorkDir } from "./image.js";

/**
 * args: { question, engines: ["gpt","gemini"], models: { gpt?, gemini? }, accounts: { gpt?, gemini? }, effort, title,
 *         timeout_sec, requestedAt }
 * onAnswer(answer): 엔진 하나가 끝날 때마다 불린다.
 * 반환: { mdPath, answers: [{ engineId, engineLabel, model, effort, answer?, error?, durationMs, usageText, startedAt, endedAt }] }
 */
export async function askAll(args, onAnswer = () => {}) {
  if (typeof args.question !== "string" || !args.question.trim()) throw new Error("question이 비어 있습니다.");
  const ids = [...new Set(args.engines?.length ? args.engines : ["gpt", "gemini"])];
  const now = args.requestedAt ?? new Date();
  const timeoutMs = args.timeout_sec ? Math.min(1800, Math.max(30, args.timeout_sec)) * 1000 : config.askTimeoutMs;

  const answers = await Promise.all(
    ids.map(async (id) => {
      const engine = getEngine(id);
      const model = args.models?.[id] || config.engines[id].model || null;
      const effort = args.effort || config.engines[id].effort;
      let answer;
      try {
        const account = pickAccount(id, args.accounts?.[id]);
        const base = { engineId: id, engineLabel: `${engine.label} · 계정 ${account}`, model, effort };
        let startedAt = null;
        const { result } = enqueue(id, async () => {
          startedAt = new Date();
          const workDir = newWorkDir(startedAt);
          try {
            return await engine.ask({ question: args.question, workDir, model, effort, timeoutMs, account });
          } finally {
            removePath(workDir);
          }
        });
        try {
          const r = await result;
          answer = { ...base, answer: r.answer, durationMs: r.durationMs, usageText: r.usageText, startedAt, endedAt: new Date() };
        } catch (err) {
          answer = { ...base, error: err.message, errorKind: err.kind, startedAt, endedAt: new Date() };
        }
      } catch (err) {
        answer = { engineId: id, engineLabel: engine.label, model, effort, error: err.message };
      }
      onAnswer(answer);
      return answer;
    }),
  );

  fs.mkdirSync(config.answersDir, { recursive: true });
  const name = nextFreeName(config.answersDir, answerBaseName(args.title || args.question, now));
  const mdPath = path.join(config.answersDir, `${name}.md`);
  writeAnswerRecord(mdPath, { title: args.title || args.question.split("\n")[0].slice(0, 60), createdAt: now, question: args.question, answers });
  return { mdPath, answers };
}
