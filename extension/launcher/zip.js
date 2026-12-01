// zip에서 필요한 파일만 직접 읽는다 (바깥 압축 도구를 쓰지 않는다).
// GitHub 소스 묶음에는 한글 이름 파일이 들어 있는데, Windows의 tar.exe는 시스템 언어에 따라 그런 이름에서 죽는다.
// 여기서는 이름을 UTF-8 글자로만 다루고, 고른 파일의 내용만 풀어 돌려준다.
import zlib from "node:zlib";

const EOCD = 0x06054b50; // 끝에 있는 목록 위치 기록
const CENTRAL = 0x02014b50; // 목록의 항목 하나
const LOCAL = 0x04034b50; // 파일 내용 앞의 머리

/**
 * zip(Buffer)에서 pick(name)이 참인 파일들을 [{ name, data }]로 돌려준다. 폴더 항목은 건너뛴다.
 * 저장(0)·deflate(8)만 다룬다. 4GB를 넘는 zip(zip64)이나 암호가 걸린 zip은 다루지 않는다.
 */
export function unzipEntries(buf, pick) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("zip 파일이 아닙니다");
  const count = buf.readUInt16LE(end + 10);
  let pos = buf.readUInt32LE(end + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CENTRAL) throw new Error("zip 목록이 깨졌습니다");
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const packed = buf.readUInt32LE(pos + 20);
    const size = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const local = buf.readUInt32LE(pos + 42);
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || !pick(name)) continue;

    if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL) throw new Error(`zip 안의 ${name} 위치가 잘못됐습니다`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + packed > buf.length) throw new Error(`zip 안의 ${name}이(가) 잘렸습니다`);
    const raw = buf.subarray(start, start + packed);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`zip 안의 ${name}은(는) 풀 수 없는 방식(${method})입니다`);
    if (data.length !== size) throw new Error(`zip 안의 ${name} 크기가 맞지 않습니다`);
    // 내용 확인값. 오래된 Node에는 zlib.crc32가 없어서, 있을 때만 본다.
    if (typeof zlib.crc32 === "function" && zlib.crc32(data) >>> 0 !== crc) throw new Error(`zip 안의 ${name} 내용이 깨졌습니다`);
    out.push({ name, data });
  }
  return out;
}
