// 도구 get_job: 남은 결과를 작업 번호로 이어 받는다 (다음 결과가 도착하는 대로).
import { z } from "zod";
import { config } from "../config.js";
import { getJob, waitForNews } from "../jobs/registry.js";
import { newsResponse } from "./results.js";
import { startHeartbeat, text } from "./respond.js";

export function registerJobTools(server) {
  server.registerTool(
    "get_job",
    {
      title: "다음 결과 받기",
      description: `generate_image·ask_ai 응답에 "아직 기다리는 중"과 작업 번호가 있을 때, 다음 결과가 도착하는 대로 받아 온다 (최대 ${config.responseWaitMs / 1000}초 기다림).
받은 결과는 사용자에게 바로 보여 주고(그림은 파일 첨부 도구가 있으면 저장 파일을 첨부), 아직 남았으면 다시 부른다.`,
      inputSchema: { job_id: z.string().describe("작업 번호") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ job_id }, extra) => {
      const job = getJob(job_id);
      if (!job) {
        return text(
          `작업 번호 ${job_id}를 찾을 수 없습니다. Claude나 확장 프로그램이 다시 시작되면 번호는 사라지지만, 끝난 결과는 폴더에 남습니다:\n- 이미지: ${config.imagesDir}\n- 질문답변: ${config.answersDir}`,
        );
      }
      const stop = startHeartbeat(extra, "다음 결과를 기다리는 중");
      try {
        await waitForNews(job, config.responseWaitMs);
        return await newsResponse(job);
      } finally {
        stop();
      }
    },
  );
}
