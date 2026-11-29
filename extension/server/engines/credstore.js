// Windows 자격 증명 관리자 다루기 (credstore.ps1 호출). 로그인 값 자체는 PowerShell 밖으로 나오지 않는다.
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "credstore.ps1");

function run(action, ...args) {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT, action, ...args],
      { encoding: "utf8", windowsHide: true, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`자격 증명 관리자 작업 실패(${action}): ${(stderr || err.message).trim().split("\n")[0]}`));
        resolve(stdout.trim());
      },
    );
  });
}

export const credExists = async (target) => (await run("exists", target)) === "yes";
export const credCopy = (from, to) => run("copy", from, to);
export const credDelete = async (target) => (await run("delete", target)) === "deleted";
export const credList = async (prefix) => (await run("list", prefix)).split(/\r?\n/).filter(Boolean);

/** main을 saveTo에 보관하고(있으면) loadFrom을 main에 넣는다 — PowerShell 한 번. */
export const credSwap = (main, saveTo, loadFrom) => run("swap", main, saveTo, loadFrom);

/** 영문 이름 항목이 있는지 빠르게 확인 (cmdkey, PowerShell 없이). 값은 읽지 않는다. */
export function credExistsFast(asciiTarget) {
  return new Promise((resolve) => {
    execFile("cmdkey.exe", [`/list:${asciiTarget}`], { encoding: "utf8", windowsHide: true, timeout: 10000 }, (err, stdout) =>
      resolve(!err && String(stdout).toLowerCase().includes(asciiTarget.toLowerCase())),
    );
  });
}
