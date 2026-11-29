// 여러 AI에게 같은 질문: 엔진마다 따로 바로 묻고(askOne), 모두 도착하면 질문답변\에 md로 남긴다(writeAskRecord).
import fs from "node:fs";
import path from "node:path";
import { pickAccount } from "../accounts.js";
import { config } from "../config.js";
import { getEngine } from "../engines/index.js";
import { removePath } from "../engines/common.js";
import { track } from "../queue.js";
import { answerBaseName, nextFreeName } from "../naming.js";
import { writeAnswerRecord } from "../record.js";
import { newWorkDir } from "./image.js";

/**
 * 엔진 하나에 묻는다. 실패해도 던지지 않고 error를 담아 돌려준다 (다른 엔진 답은 그대로 받도록).
 * args: { question, models: { gpt?, gemini? }, accounts: { gpt?, gemini? }, effort, timeout_sec }
 * 반환: { engineId, engineName, engineLabel, model, effort, answer?, error?, durationMs, usageText, startedAt, endedAt }
 */
export async function askOne(id, args) {
  const engine = getEngine(id);
  const model = args.models?.[id] || config.engines[id].model || null;
  const effort = args.effort || config.engines[id].effort;
  const timeoutMs = args.timeout_sec ? Math.min(1800, Math.max(30, args.timeout_sec)) * 1000 : config.askTimeoutMs;
  const base = { engineId: id, engineName: engine.folder, engineLabel: engine.label, model, effort };
  try {
    const account = pickAccount(id, args.accounts?.[id]);
    base.engineLabel = `${engine.label} · 계정 ${account}`;
    const startedAt = new Date();
    const workDir = newWorkDir(startedAt);
    try {
      const r = await track(id, () => engine.ask({ question: args.question, workDir, model, effort, timeoutMs, account }));
      return { ...base, answer: r.answer, durationMs: r.durationMs, usageText: r.usageText, startedAt, endedAt: new Date() };
    } catch (err) {
      return { ...base, error: err.message, errorKind: err.kind, startedAt, endedAt: new Date() };
    } finally {
      removePath(workDir);
    }
  } catch (err) {
    return { ...base, error: err.message };
  }
}

/** 모든 답이 모이면 기록 파일을 쓴다. 반환: md 경로. */
export function writeAskRecord(args, answers, requestedAt) {
  fs.mkdirSync(config.answersDir, { recursive: true });
  const name = nextFreeName(config.answersDir, answerBaseName(args.title || args.question, requestedAt));
  const mdPath = path.join(config.answersDir, `${name}.md`);
  writeAnswerRecord(mdPath, {
    title: args.title || args.question.split("\n")[0].slice(0, 60),
    createdAt: requestedAt,
    question: args.question,
    answers,
  });
  return mdPath;
}
