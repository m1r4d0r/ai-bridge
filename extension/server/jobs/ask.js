// 여러 AI에게 같은 질문: 엔진마다 동시에 묻고(같은 엔진은 대기열로 하나씩), 답을 모아 질문답변\에 md로 남긴다.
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
 * args: { question, engines: ["gpt","gemini"], models: { gpt?, gemini? }, accounts: { gpt?, gemini? }, effort, title }
 * 반환: { mdPath, answers: [{ engineId, engineLabel, model, effort, answer?, error?, durationMs, usageText }] }
 */
export async function askAll(args) {
  if (typeof args.question !== "string" || !args.question.trim()) throw new Error("question이 비어 있습니다.");
  const ids = [...new Set(args.engines?.length ? args.engines : ["gpt", "gemini"])];
  const now = new Date();

  const answers = await Promise.all(
    ids.map(async (id) => {
      const engine = getEngine(id);
      const model = args.models?.[id] || config.engines[id].model || null;
      const effort = args.effort || config.engines[id].effort;
      let account;
      try {
        account = pickAccount(id, args.accounts?.[id]);
      } catch (err) {
        return { engineId: id, engineLabel: engine.label, model, effort, error: err.message };
      }
      const base = { engineId: id, engineLabel: `${engine.label} · 계정 ${account}`, model, effort };
      const { result } = enqueue(id, async () => {
        const workDir = newWorkDir(now);
        try {
          return await engine.ask({ question: args.question, workDir, model, effort, timeoutMs: config.askTimeoutMs, account });
        } finally {
          removePath(workDir);
        }
      });
      try {
        const r = await result;
        return { ...base, answer: r.answer, durationMs: r.durationMs, usageText: r.usageText };
      } catch (err) {
        return { ...base, error: err.message, errorKind: err.kind };
      }
    }),
  );

  fs.mkdirSync(config.answersDir, { recursive: true });
  const name = nextFreeName(config.answersDir, answerBaseName(args.title || args.question, now));
  const mdPath = path.join(config.answersDir, `${name}.md`);
  writeAnswerRecord(mdPath, { title: args.title || args.question.split("\n")[0].slice(0, 60), createdAt: now, question: args.question, answers });
  return { mdPath, answers };
}
