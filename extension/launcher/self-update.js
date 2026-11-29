// 확장 프로그램 기능 묶음(core)의 업데이트: GitHub 릴리스에서 새 core를 받아 검사하고 풀어 둔다.
// 적용(교체)은 core-host.js가 한다.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_REPO = "m1r4d0r/ai-bridge";
// 껍데기와 core 사이의 약속 번호. 껍데기가 제공하는 패키지(node_modules)나 core를 부르는 방식이 바뀌면 올린다.
// 번호가 다른 core는 받지 않고, 확장 프로그램을 새로 설치하라고 안내한다.
export const RUNTIME = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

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
    this.apiBase = envValue("AI_BRIDGE_UPDATE_API") || "https://api.github.com";
    this.dir = envValue("AI_BRIDGE_UPDATES_DIR") || path.join(extRoot, "updates");
    this.enabled = envValue("AI_BRIDGE_AUTO_UPDATE") !== "false";
    const pin = envValue("AI_BRIDGE_UPDATE_VERSION").replace(/^v/i, "").toLowerCase();
    this.pin = pin && pin !== "latest" && /^\d+\.\d+\.\d+$/.test(pin) ? pin : "latest";
    this.checking = null;
  }

  get releasesUrl() {
    return `https://github.com/${this.repo}/releases`;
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

  isDue() {
    const { lastCheck } = this.readState();
    return this.enabled && (!lastCheck || Date.now() - lastCheck > DAY_MS);
  }

  /**
   * 릴리스를 확인하고, 지금 것과 다른 버전이 필요하면 받아서 풀어 둔다.
   * 반환 status: disabled | up_to_date | skipped | use_bundled | downloaded | incompatible
   */
  check(currentVersion, { manual = false } = {}) {
    if (!this.enabled && !manual) return Promise.resolve({ status: "disabled" });
    if (!this.checking) {
      this.checking = this.#check(currentVersion).finally(() => {
        this.checking = null;
      });
    }
    return this.checking;
  }

  async #check(currentVersion) {
    const url =
      this.pin === "latest"
        ? `${this.apiBase}/repos/${this.repo}/releases/latest`
        : `${this.apiBase}/repos/${this.repo}/releases/tags/v${this.pin}`;
    const res = await fetch(url, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "ai-bridge" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      this.writeState({ lastCheck: Date.now() });
      throw new Error(`GitHub 릴리스 확인 실패 (${res.status}): ${url}`);
    }
    const release = await res.json();
    const version = String(release.tag_name ?? "").replace(/^v/i, "");
    const state = this.writeState({ lastCheck: Date.now(), latest: version, latestUrl: release.html_url });
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`릴리스 이름에서 버전을 읽지 못했습니다: ${release.tag_name}`);

    if (this.pin === "latest" ? compareVersions(version, currentVersion) <= 0 : version === currentVersion) {
      return { status: "up_to_date", version };
    }
    if ((state.bad ?? []).includes(version)) return { status: "skipped", version };
    if (version === this.bundledVersion) return { status: "use_bundled", version, dir: this.bundledDir };

    const zipName = `ai-bridge-core-${version}.zip`;
    const zipAsset = release.assets?.find((a) => a.name === zipName);
    const shaAsset = release.assets?.find((a) => a.name === `${zipName}.sha256`);
    if (!zipAsset || !shaAsset) throw new Error(`릴리스 v${version}에 ${zipName}과 .sha256 파일이 없습니다.`);

    const zip = Buffer.from(await download(zipAsset.browser_download_url));
    const expected = Buffer.from(await download(shaAsset.browser_download_url)).toString("utf8").trim().split(/\s+/)[0].toLowerCase();
    const actual = crypto.createHash("sha256").update(zip).digest("hex");
    if (actual !== expected) throw new Error(`받은 파일의 확인값이 맞지 않아 적용하지 않았습니다 (v${version}).`);

    fs.mkdirSync(this.dir, { recursive: true });
    const zipPath = path.join(this.dir, zipName);
    const tmp = path.join(this.dir, `${version}.tmp`);
    const target = path.join(this.dir, version);
    removeCoreDir(tmp);
    fs.mkdirSync(tmp, { recursive: true });
    fs.writeFileSync(zipPath, zip);
    try {
      await extractZip(zipPath, tmp);
    } finally {
      fs.rmSync(zipPath, { force: true });
    }

    const info = readCoreInfo(tmp);
    if (!info || info.version !== version) {
      removeCoreDir(tmp);
      throw new Error(`받은 core의 내용이 올바르지 않습니다 (v${version}).`);
    }
    if (info.runtime !== RUNTIME) {
      removeCoreDir(tmp);
      return { status: "incompatible", version, url: release.html_url };
    }
    // core는 패키지(zod·sharp 등)를 껍데기의 node_modules에서 빌려 쓴다. 폴더 위치와 상관없이 찾도록 연결한다.
    fs.symlinkSync(path.join(this.bundledDir, "node_modules"), path.join(tmp, "node_modules"), "junction");
    removeCoreDir(target);
    await renameWithRetry(tmp, target);
    return { status: "downloaded", version, dir: target };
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
      `- 자동 업데이트: ${this.enabled ? "켜짐 (하루 한 번 확인, 받으면 작업이 없을 때 바로 적용)" : "꺼짐"}`,
      `- 마지막 확인: ${when(st.lastCheck)}${st.latest ? ` · GitHub 최신 ${st.latest}` : ""}`,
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

async function download(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "ai-bridge", Accept: "application/octet-stream" },
    signal: AbortSignal.timeout(60000),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`내려받기 실패 (${res.status}): ${url}`);
  return res.arrayBuffer();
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
