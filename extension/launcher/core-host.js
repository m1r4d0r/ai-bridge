// core를 불러 MCP 도구로 등록하고, 새 core를 받으면 작업이 없을 때 그 자리에서 교체한다.
// 도구 이름은 유지하고 설명·입력 형식·처리 함수만 바꾼다(Claude에게 도구 목록 변경 알림이 간다).
import path from "node:path";
import { pathToFileURL } from "node:url";

const IDLE_POLL_MS = 5000;

export class CoreHost {
  constructor({ server, updater, launcherVersion }) {
    this.server = server;
    this.updater = updater;
    this.launcherVersion = launcherVersion;
    this.handles = new Map();
    this.core = null;
    this.source = null;
    this.pending = null;
    this.notices = [];
    this.idleTimer = null;
  }

  ctx() {
    return {
      launcherVersion: this.launcherVersion,
      selfUpdate: {
        describe: async () => this.updater.describe(this.core?.version, this.source),
        checkNow: () => this.checkAndApply({ manual: true }),
      },
    };
  }

  /** dir의 core를 불러 도구를 등록(또는 교체)한다. 실패하면 던지고, 기존 도구는 그대로 둔다. */
  async load(dir, source) {
    const url = pathToFileURL(path.join(dir, "server", "core.js")).href;
    const mod = await import(url);
    const core = mod.createCore(this.ctx());
    if (!Array.isArray(core?.tools) || core.tools.length === 0) throw new Error("core에 도구가 없습니다.");
    this.apply(core);
    this.core = core;
    this.source = source;
  }

  apply(core) {
    const names = new Set();
    for (const t of core.tools) {
      names.add(t.name);
      const callback = this.wrap(t.name);
      const existing = this.handles.get(t.name);
      if (existing) {
        existing.update({
          title: t.config.title,
          description: t.config.description,
          paramsSchema: t.config.inputSchema,
          annotations: t.config.annotations,
          callback,
        });
      } else {
        this.handles.set(t.name, this.server.registerTool(t.name, t.config, callback));
      }
    }
    for (const [name, handle] of this.handles) {
      if (!names.has(name)) {
        handle.remove();
        this.handles.delete(name);
      }
    }
  }

  /** 도구 호출을 지금 core로 넘기고, 끝나면 알림을 붙이고 업데이트 할 일을 챙긴다. */
  wrap(name) {
    return async (args, extra) => {
      const tool = this.core.tools.find((t) => t.name === name);
      if (!tool) return { isError: true, content: [{ type: "text", text: `도구 ${name}을(를) 찾을 수 없습니다.` }] };
      let result;
      try {
        result = await tool.handler(args, extra);
      } finally {
        this.afterCall();
      }
      return this.attachNotices(result);
    };
  }

  attachNotices(result) {
    if (!this.notices.length || !result?.content) return result;
    const text = this.notices.splice(0).join("\n");
    return { ...result, content: [...result.content, { type: "text", text }] };
  }

  afterCall() {
    if (this.pending) this.trySwap();
    else if (this.updater.isDue()) this.checkAndApply().catch((err) => console.error("[ai-bridge] 업데이트 확인 실패:", err.message));
  }

  /**
   * 새 버전을 확인하고, 받았으면 작업이 없을 때 적용한다. 결과를 글로 돌려준다.
   * 자동 확인(manual 아님)에서 새 버전을 받지 못했으면, 다음 도구 응답에 직접 받을 곳을 알림으로 붙인다 (같은 버전은 하루 한 번).
   */
  async checkAndApply({ manual = false } = {}) {
    let r;
    try {
      r = await this.updater.check(this.core.version, { manual });
    } catch (err) {
      const text = this.updater.failureText(err);
      if (!manual && this.updater.shouldNotify(err)) this.notices.push(text);
      return text;
    }
    switch (r.status) {
      case "disabled":
        return "자동 업데이트가 꺼져 있습니다.";
      case "up_to_date":
        return `최신 상태입니다 (지금 ${this.core.version}, GitHub ${r.version}).`;
      case "skipped":
        return `v${r.version}은(는) 전에 적용에 실패해 건너뜁니다.`;
      case "incompatible":
        this.notices.push(`새 버전 ${r.version}은(는) 확장 프로그램을 새로 설치해야 적용됩니다: ${r.url}`);
        return `새 버전 ${r.version}은(는) 확장 프로그램을 새로 설치해야 합니다: ${r.url}`;
      case "use_bundled":
      case "downloaded": {
        this.pending = { dir: r.dir, version: r.version, source: r.status === "use_bundled" ? "bundled" : "update" };
        const swap = await this.trySwap();
        if (!swap) return `새 버전 ${r.version}을(를) 받았습니다. 진행 중인 작업이 끝나면 바로 적용합니다.`;
        // 교체 결과는 trySwap이 알림으로 남겼으니, 이 응답에서는 그 알림만 보이게 한다.
        return swap.ok ? "" : `새 버전 ${r.version}을(를) 받았지만 적용하지 못했습니다.`;
      }
      default:
        return `알 수 없는 결과: ${r.status}`;
    }
  }

  /**
   * 작업이 없으면 교체하고 { ok, from, to }를 돌려준다(실패면 ok: false, 기존 core 유지).
   * 작업 중이면 null을 돌려주고 잠시 뒤 다시 시도한다.
   */
  async trySwap() {
    if (!this.pending) return null;
    if (!this.core.isIdle()) {
      if (!this.idleTimer) {
        this.idleTimer = setTimeout(() => {
          this.idleTimer = null;
          this.trySwap();
        }, IDLE_POLL_MS);
      }
      return null;
    }
    const { dir, version, source } = this.pending;
    this.pending = null;
    const from = this.core.version;
    try {
      await this.load(dir, source);
      this.updater.markActive(source === "bundled" ? null : version);
      this.notices.push(`AI 브리지 기능을 ${from} → ${version}(으)로 업데이트했습니다.`);
      console.error(`[ai-bridge] core ${from} → ${version} 적용`);
      return { ok: true, from, to: version };
    } catch (err) {
      console.error(`[ai-bridge] core ${version} 적용 실패:`, err);
      if (source !== "bundled") this.updater.markBad(version);
      this.notices.push(`새 버전 ${version} 적용에 실패해 ${from}을(를) 계속 씁니다: ${err.message}`);
      return { ok: false, from, to: version };
    }
  }
}
