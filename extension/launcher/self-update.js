// 확장 프로그램 기능 묶음(core)의 업데이트: GitHub 릴리스에서 새 core를 받아 검사하고 풀어 둔다.
// 적용(교체)은 core-host.js가 한다.
//
// 받는 순서 (GitHub API는 쓰지 않는다 — 로그인 없는 API는 공인 IP 하나당 한 시간 60번이라, 여러 PC가 같은 IP로 나가는 곳에서 금방 막힌다):
//   1) 최신 버전: github.com/<저장소>/releases/latest 가 넘겨주는 주소(…/releases/tag/v<버전>)에서 읽는다.
//   2) 릴리스 파일: …/releases/download/v<버전>/ai-bridge-core-<버전>.zip 과 .sha256 (확인값 검사)
//   3) 2가 안 받아지면 그 버전의 소스 묶음(codeload.github.com/<저장소>/zip/refs/tags/v<버전>)에서 extension/core.json과 extension/server를 꺼낸다.
//      릴리스 파일 서버(release-assets.githubusercontent.com)가 막힌 곳을 위한 길이다. core zip은 소스의 이 두 가지를 그대로 묶은 것이라 내용이 같다.
// 모든 요청은 net.js로 보내, 서버 주소 하나가 응답하지 않아도 나머지 주소로 받는다.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { httpGet } from "./net.js";

export const DEFAULT_REPO = "saeoh-s5/ai-bridge";
// 껍데기와 core 사이의 약속 번호. 껍데기가 제공하는 패키지(node_modules)나 core를 부르는 방식이 바뀌면 올린다.
// 번호가 다른 core는 받지 않고, 확장 프로그램을 새로 설치하라고 안내한다.
export const RUNTIME = 2;

const HOUR_MS = 60 * 60 * 1000;
/** 켜 둔 동안 다시 확인하는 간격. (시작할 때는 항상 한 번 확인한다.) */
const CHECK_MS = 3 * HOUR_MS;
/** 실패한 뒤 다시 해 보는 간격. 연달아 QUICK_RETRIES번 실패하면 평소 간격으로 돌아간다. */
const RETRY_MS = HOUR_MS / 2;
const QUICK_RETRIES = 4;
/** 같은 버전을 못 받았다는 알림은 이 간격으로 한 번만. */
const NOTICE_MS = 24 * HOUR_MS;
const HEADERS = { "User-Agent": "ai-bridge" };

/** 업데이트 실패. stage: discover(최신 버전을 모름) | download | verify | extract. version은 알아낸 새 버전(있으면). */
export class UpdateError extends Error {
  constructor(stage, message, version = null) {
    super(message);
    this.stage = stage;
    this.version = version;
  }
}

function envValue(name) {
  const v = (process.env[name] ?? "").trim();
  return v === "" || v.includes("${") ? "" : v;
}

/** "1.10.0" 비교. a가 더 크면 양수. */
export function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

/** core 폴더의 core.json을 읽는다. 없거나 깨졌으면 null. */
export function readCoreInfo(dir) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(dir, "core.json"), "utf8"));
    if (typeof info.version !== "string" || !fs.existsSync(path.join(dir, "server", "core.js"))) return null;
    return info;
  } catch {
    return null;
  }
}

export class SelfUpdater {
  constructor({ extRoot }) {
    this.bundledDir = extRoot;
    this.bundledVersion = readCoreInfo(extRoot)?.version ?? "0.0.0";
    this.repo = envValue("AI_BRIDGE_UPDATE_REPO") || DEFAULT_REPO;
    // 아래 둘은 시험에서 가짜 서버로 돌릴 때만 바꾼다.
    this.webBase = envValue("AI_BRIDGE_UPDATE_WEB") || "https://github.com";
    this.archiveBase = envValue("AI_BRIDGE_UPDATE_ARCHIVE") || "https://codeload.github.com";
    this.dir = envValue("AI_BRIDGE_UPDATES_DIR") || path.join(extRoot, "updates");
    this.enabled = envValue("AI_BRIDGE_AUTO_UPDATE") !== "false";
    const pin = envValue("AI_BRIDGE_UPDATE_VERSION").replace(/^v/i, "").toLowerCase();
    this.pin = pin && pin !== "latest" && /^\d+\.\d+\.\d+$/.test(pin) ? pin : "latest";
    this.checking = null;
  }

  get releasesUrl() {
    return `https://github.com/${this.repo}/releases`;
  }

  /** 그 버전의 릴리스 화면 (설치 파일을 직접 받는 곳). */
  releaseUrl(version) {
    return `${this.releasesUrl}/tag/v${version}`;
  }

  readState() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, "state.json"), "utf8"));
    } catch {
      return {};
    }
  }

  writeState(patch) {
    fs.mkdirSync(this.dir, { recursive: true });
    const next = { ...this.readState(), ...patch };
    fs.writeFileSync(path.join(this.dir, "state.json"), JSON.stringify(next, null, 2), "utf8");
    return next;
  }

  /** 시작할 때 쓸 core: 받아 둔 업데이트가 유효하고 설정과 맞으면 그것, 아니면 설치 파일에 든 것. */
  initialCore() {
    const { active } = this.readState();
    if (active) {
      const dir = path.join(this.dir, active);
      const info = readCoreInfo(dir);
      const wanted =
        this.pin === "latest" ? compareVersions(active, this.bundledVersion) > 0 : active === this.pin;
      if (info && info.version === active && info.runtime === RUNTIME && wanted) {
        return { dir, version: active, source: "update" };
      }
    }
    return { dir: this.bundledDir, version: this.bundledVersion, source: "bundled" };
  }

  /** 지금 다시 확인할 때인지. 실패한 뒤에는 30분마다(연달아 QUICK_RETRIES번까지), 그 밖에는 3시간마다. */
  isDue() {
    if (!this.enabled) return false;
    const { lastCheck, failure } = this.readState();
    if (failure) return Date.now() - failure.at > (failure.count < QUICK_RETRIES ? RETRY_MS : CHECK_MS);
    return !lastCheck || Date.now() - lastCheck > CHECK_MS;
  }

  /**
   * 릴리스를 확인하고, 지금 것과 다른 버전이 필요하면 받아서 풀어 둔다.
   * 반환 status: disabled | up_to_date | skipped | use_bundled | downloaded | incompatible
   * 실패하면 UpdateError를 던지고 상태 파일에 남긴다 (lastCheck는 끝까지 성공했을 때만 바뀐다).
   */
  check(currentVersion, { manual = false } = {}) {
    if (!this.enabled && !manual) return Promise.resolve({ status: "disabled" });
    if (!this.checking) {
      this.checking = this.#check(currentVersion)
        .then(
          (r) => {
            this.writeState({ lastCheck: Date.now(), failure: null });
            return r;
          },
          (err) => {
            const prev = this.readState().failure;
            this.writeState({
              failure: {
                at: Date.now(),
                count: (prev?.count ?? 0) + 1,
                stage: err.stage ?? "unknown",
                version: err.version ?? null,
                message: err.message,
              },
            });
            throw err;
          },
        )
        .finally(() => {
          this.checking = null;
        });
    }
    return this.checking;
  }

  /** 최신 릴리스의 버전. API 대신 releases/latest가 넘겨주는 주소에서 읽는다. */
  async #latestVersion() {
    const url = `${this.webBase}/${this.repo}/releases/latest`;
    let res;
    try {
      res = await httpGet(url, { method: "HEAD", headers: HEADERS, timeoutMs: 30000 });
    } catch (err) {
      throw new UpdateError("discover", `새 버전이 있는지 확인하지 못했습니다: ${err.message}`);
    }
    const m = /\/releases\/tag\/v?(\d+\.\d+\.\d+)\/?$/.exec(new URL(res.url).pathname);
    if (!m) throw new UpdateError("discover", `최신 릴리스의 버전을 읽지 못했습니다 (${res.status}): ${res.url}`);
    return m[1];
  }

  async #check(currentVersion) {
    const version = this.pin === "latest" ? await this.#latestVersion() : this.pin;
    const url = this.releaseUrl(version);
    const state = this.writeState({ latest: version, latestUrl: url });

    if (this.pin === "latest" ? compareVersions(version, currentVersion) <= 0 : version === currentVersion) {
      return { status: "up_to_date", version };
    }
    if ((state.bad ?? []).includes(version)) return { status: "skipped", version };
    if (version === this.bundledVersion) return { status: "use_bundled", version, dir: this.bundledDir };

    const tmp = path.join(this.dir, `${version}.tmp`);
    const target = path.join(this.dir, version);
    removeCoreDir(tmp);
    fs.mkdirSync(tmp, { recursive: true });
    let via;
    try {
      via = await this.#fetchCore(version, tmp);
    } catch (err) {
      removeCoreDir(tmp);
      throw err;
    }

    const info = readCoreInfo(tmp);
    if (!info || info.version !== version) {
      removeCoreDir(tmp);
      throw new UpdateError("extract", `받은 core의 내용이 올바르지 않습니다 (v${version}).`, version);
    }
    if (info.runtime !== RUNTIME) {
      removeCoreDir(tmp);
      return { status: "incompatible", version, url };
    }
    // core는 패키지(zod·sharp 등)를 껍데기의 node_modules에서 빌려 쓴다. 폴더 위치와 상관없이 찾도록 연결한다.
    fs.symlinkSync(path.join(this.bundledDir, "node_modules"), path.join(tmp, "node_modules"), "junction");
    removeCoreDir(target);
    await renameWithRetry(tmp, target);
    return { status: "downloaded", version, dir: target, via };
  }

  /** 그 버전의 core.json과 server/를 dest에 풀어 놓는다. 반환: "release"(릴리스 파일) | "archive"(소스 묶음). */
  async #fetchCore(version, dest) {
    const zipName = `ai-bridge-core-${version}.zip`;
    const base = `${this.webBase}/${this.repo}/releases/download/v${version}`;
    const zipPath = path.join(this.dir, zipName);
    let releaseError;
    try {
      const zip = await download(`${base}/${zipName}`);
      const expected = (await download(`${base}/${zipName}.sha256`)).toString("utf8").trim().split(/\s+/)[0].toLowerCase();
      const actual = crypto.createHash("sha256").update(zip).digest("hex");
      // 확인값이 틀린 파일이 왔으면 다른 길로 돌아가지 않고 멈춘다.
      if (actual !== expected) throw new UpdateError("verify", `받은 파일의 확인값이 맞지 않아 적용하지 않았습니다 (v${version}).`, version);
      fs.writeFileSync(zipPath, zip);
      try {
        await extractZip(zipPath, dest);
      } catch (err) {
        throw new UpdateError("extract", err.message, version);
      } finally {
        fs.rmSync(zipPath, { force: true });
      }
      return "release";
    } catch (err) {
      if (err instanceof UpdateError) throw err;
      releaseError = err;
    }

    // 릴리스 파일을 못 받았다: 같은 버전의 소스 묶음에서 꺼낸다.
    const src = path.join(this.dir, `${version}.src`);
    const srcZip = path.join(this.dir, `source-${version}.zip`);
    try {
      fs.rmSync(src, { recursive: true, force: true });
      fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(srcZip, await download(`${this.archiveBase}/${this.repo}/zip/refs/tags/v${version}`));
      await extractZip(srcZip, src);
      // 묶음 안은 "<저장소>-<버전>/extension/…" 꼴이다.
      const top = fs.readdirSync(src, { withFileTypes: true }).filter((e) => e.isDirectory());
      const ext = top.length === 1 ? path.join(src, top[0].name, "extension") : "";
      if (!ext || !fs.existsSync(path.join(ext, "core.json")) || !fs.existsSync(path.join(ext, "server"))) {
        throw new Error("소스 묶음에 extension/core.json과 extension/server가 없습니다");
      }
      fs.cpSync(path.join(ext, "core.json"), path.join(dest, "core.json"));
      fs.cpSync(path.join(ext, "server"), path.join(dest, "server"), { recursive: true });
      console.error(`[ai-bridge] 릴리스 파일을 받지 못해 소스 묶음에서 core ${version}을(를) 꺼냈습니다: ${releaseError.message}`);
      return "archive";
    } catch (err) {
      throw new UpdateError(
        "download",
        `릴리스 파일: ${releaseError.message} / 소스 묶음: ${err.message}`,
        version,
      );
    } finally {
      fs.rmSync(srcZip, { force: true });
      fs.rmSync(src, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
    }
  }

  /** 실패를 사용자에게 보여 줄 글. 새 버전이 있는 줄은 아는데 적용하지 못했으면 직접 받을 곳을 붙인다. */
  failureText(err) {
    if (!err.version) return `업데이트 확인 실패: ${err.message}`;
    return [
      `새 버전 ${err.version}이(가) 있지만 자동으로 받지 못했습니다.`,
      `- 원인: ${err.message}`,
      "- 30분 뒤 다시 시도합니다. 그동안 지금 버전은 그대로 쓸 수 있습니다.",
      `- 계속 안 되면 여기서 ai-bridge-${err.version}.mcpb를 받아 다시 설치해 주세요: ${this.releaseUrl(err.version)}`,
    ].join("\n");
  }

  /** 자동 확인이 실패했을 때 알림을 띄울지. 새 버전을 못 받은 경우에만, 같은 버전은 하루에 한 번 (띄운다고 답하면 기록한다). */
  shouldNotify(err) {
    if (!err.version) return false;
    const { notified } = this.readState();
    if (notified?.version === err.version && Date.now() - notified.at < NOTICE_MS) return false;
    this.writeState({ notified: { version: err.version, at: Date.now() } });
    return true;
  }

  /** 적용에 성공한 버전을 기록하고, 쓰지 않는 다른 버전 폴더는 지운다. bundled면 version은 null. */
  markActive(version) {
    this.writeState({ active: version });
    let entries = [];
    try {
      entries = fs.readdirSync(this.dir, { withFileTypes: true });
    } catch {}
    for (const e of entries) {
      if (e.isDirectory() && e.name !== version) removeCoreDir(path.join(this.dir, e.name));
    }
  }

  markBad(version) {
    const { bad = [] } = this.readState();
    this.writeState({ bad: [...new Set([...bad, version])] });
    removeCoreDir(path.join(this.dir, version));
  }

  /** 상태 도구에 보여 줄 줄들. */
  describe(currentVersion, source) {
    const st = this.readState();
    const when = (t) => (t ? new Date(t).toLocaleString("ko-KR") : "아직 없음");
    return [
      `- 지금 쓰는 기능: ${currentVersion} (${source === "update" ? "GitHub에서 받은 업데이트" : "설치 파일에 포함된 것"})`,
      `- 업데이트 받는 곳: ${this.releasesUrl}`,
      `- 받을 버전: ${this.pin === "latest" ? "최신" : `${this.pin} 고정`}`,
      `- 자동 업데이트: ${this.enabled ? "켜짐 (시작할 때와 쓰는 동안 3시간마다 확인, 받으면 작업이 없을 때 바로 적용)" : "꺼짐"}`,
      `- 마지막 확인: ${when(st.lastCheck)}${st.latest ? ` · GitHub 최신 ${st.latest}` : ""}`,
      ...(st.failure
        ? [
            `- 업데이트 문제 (${when(st.failure.at)}, 연달아 ${st.failure.count}번): ${st.failure.message}`,
            ...(st.failure.version ? [`  직접 받기: ${this.releaseUrl(st.failure.version)}`] : []),
          ]
        : []),
    ];
  }
}

/** 받은 core 폴더를 지운다. node_modules 연결은 연결만 먼저 끊어, 껍데기의 패키지가 지워지지 않게 한다. */
export function removeCoreDir(dir) {
  const link = path.join(dir, "node_modules");
  try {
    if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link);
  } catch {}
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
}

/** 백신이 방금 푼 파일을 검사하는 동안 잠깐 잠그면 이름 바꾸기가 실패한다. 잠김 오류면 조금씩 기다렸다 다시 한다 (최대 약 10초). */
export async function renameWithRetry(from, to, { tries = 20, delayMs = 500 } = {}) {
  for (let i = 1; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (i >= tries || !["EPERM", "EBUSY", "EACCES"].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/** 파일 하나를 받는다 (넘겨주기를 따라가고, 응답 없는 주소는 건너뛴다). 200이 아니면 던진다. */
async function download(url) {
  const res = await httpGet(url, { headers: { ...HEADERS, Accept: "application/octet-stream" }, timeoutMs: 120000 });
  if (res.status !== 200) throw new Error(`내려받기 실패 (${res.status}): ${url}`);
  return res.body;
}

/**
 * zip을 풀 수 있는 tar. Windows는 기본 tar.exe(bsdtar)를 절대 경로로 부른다 — PATH의 다른 tar(Git의 GNU tar 등)는 zip과 드라이브 경로를 못 다룬다.
 * macOS의 /usr/bin/tar도 bsdtar다. Linux의 GNU tar는 zip을 못 풀어서 null (extractZip이 unzip 등을 쓴다).
 */
export const ZIP_TAR =
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : process.platform === "darwin"
      ? "/usr/bin/tar"
      : null;

const runOk = (exe, args) =>
  new Promise((resolve) =>
    execFile(exe, args, { windowsHide: true }, (err, _out, stderr) => resolve(err ? `${exe}: ${stderr || err.message}` : null)),
  );

/** zip을 dest에 푼다. Linux는 unzip → bsdtar → python3 순으로 있는 것을 쓴다. */
async function extractZip(zipPath, dest) {
  const tries = ZIP_TAR
    ? [[ZIP_TAR, ["-xf", zipPath, "-C", dest]]]
    : [
        ["unzip", ["-o", "-q", zipPath, "-d", dest]],
        ["bsdtar", ["-xf", zipPath, "-C", dest]],
        ["python3", ["-c", "import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", zipPath, dest]],
      ];
  let last = "";
  for (const [exe, args] of tries) {
    last = await runOk(exe, args);
    if (!last) return;
  }
  throw new Error(`압축 풀기 실패: ${last}`);
}
