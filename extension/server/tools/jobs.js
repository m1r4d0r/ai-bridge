// 도구 get_job: generate_image·ask_ai가 시간 안에 안 끝나 돌려준 작업 번호로 결과를 받아 간다.
import { z } from "zod";
import { config } from "../config.js";
import { getJob, waitFor } from "../jobs/registry.js";
import { pendingResult, resultFor } from "./results.js";
import { startHeartbeat, text } from "./respond.js";

export function registerJobTools(server) {
  server.registerTool(
    "get_job",
    {
      title: "작업 결과 받기",
      description: `generate_image·ask_ai가 "아직 진행 중"과 함께 돌려준 작업 번호로 결과를 받아 온다.
최대 wait_sec초(기본 ${config.responseWaitMs / 1000}초) 기다렸다가, 끝났으면 결과(이미지·답)를, 아니면 진행 상황(먼저 끝난 엔진의 답 포함)을 돌려준다. 아직이면 다시 부른다.`,
      inputSchema: {
        job_id: z.string().describe("작업 번호"),
        wait_sec: z.number().min(0).max(600).optional().describe(`최대 기다릴 시간(초). 기본 ${config.responseWaitMs / 1000}`),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ job_id, wait_sec }, extra) => {
      const job = getJob(job_id);
      if (!job) {
        return text(
          `작업 번호 ${job_id}를 찾을 수 없습니다. Claude나 확장 프로그램이 다시 시작되면 번호는 사라지지만, 끝난 결과는 폴더에 남습니다:\n- 이미지: ${config.imagesDir}\n- 질문답변: ${config.answersDir}`,
        );
      }
      const stop = startHeartbeat(extra, "결과를 기다리는 중");
      try {
        const done = await waitFor(job, (wait_sec ?? config.responseWaitMs / 1000) * 1000);
        return done ? await resultFor(job) : pendingResult(job);
      } finally {
        stop();
      }
    },
  );
}
