// Puts Maia's net (the human-move predictor, shown in the Engine tab) in public/maia, so Vite serves it as a static file.
// Runs before `npm run dev` and `npm run build`, like copy-engine.mjs for Stockfish: the file isn't in the repository.
//
// The weights are Maia-3 5M's (CSSLab, University of Toronto, GPL-3.0; public/maia/README.txt), downloaded from the
// authors' own page on Hugging Face (21 MB) and made smaller here: only the parts that predict the move, the matrices
// as 8-bit numbers (5 MB). Both files are checked against the hashes below, so a build either gets exactly this net
// or none. Without it (no network) the app works all the same, and the Engine tab says Maia couldn't be downloaded.
//
//   node scripts/fetch-maia.mjs [a maia3-5m.pt you already have]
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = 'https://huggingface.co/UofTCSSLab/Maia3-5M/resolve/b6559de2398d7140b985f28fd2c19fb5e47ddabe/maia3-5m.pt';
const SOURCE_SHA256 = 'ba14208b2992d85502f5fb501934abf6aaaeb355e9f3fdf90e326911f562524f';
/** What src/services/maia.ts asks for: a new net or format gets a new name (it's kept on devices by its address). */
const NAME = 'maia3-5m-q8-1.bin';
const RESULT_SHA256 = 'e005807459932eebdc9e211d2eaef18e28083b736528b4442d78555becba919e';

const dest = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'maia', NAME);
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/** The checkpoint's tensors, by number: a PyTorch file is a zip whose entries are stored uncompressed. */
function tensors(pt) {
  let end = pt.length - 22;
  while (pt.readUInt32LE(end) !== 0x06054b50) end--;
  const out = new Map();
  let p = pt.readUInt32LE(end + 16);
  for (let i = pt.readUInt16LE(end + 10); i > 0; i--) {
    const size = pt.readUInt32LE(p + 24);
    const [nameLen, extraLen, commentLen] = [28, 30, 32].map((o) => pt.readUInt16LE(p + o));
    const local = pt.readUInt32LE(p + 42);
    const name = pt.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + pt.readUInt16LE(local + 26) + pt.readUInt16LE(local + 28);
    const number = /\/data\/(\d+)$/.exec(name)?.[1];
    if (number) out.set(Number(number), new Float32Array(Uint8Array.prototype.slice.call(pt, start, start + size).buffer));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The file scripts/maia/maia.c reads: the tensors in the order it uses them (their numbers are the checkpoint's). */
function pack(pt) {
  const t = tensors(pt);
  const parts = [];
  const floats = (n, size) => {
    if (t.get(n)?.length !== size) throw new Error(`tensor ${n}: ${t.get(n)?.length} numbers, not ${size}`);
    parts.push(Buffer.from(t.get(n).buffer));
  };
  // A matrix of `outs` rows: a scale for each row, then its numbers as 8-bit ones, eight rows at a time.
  const matrix = (n, outs, ins) => {
    const v = t.get(n);
    if (v?.length !== outs * ins) throw new Error(`tensor ${n}: ${v?.length} numbers, not ${outs} x ${ins}`);
    const scale = new Float32Array(outs);
    const q = new Int8Array(outs * ins);
    for (let r = 0; r < outs; r++) {
      let top = 0;
      for (let k = 0; k < ins; k++) top = Math.max(top, Math.abs(v[r * ins + k]));
      scale[r] = top / 127 || 1;
      const block = r - (r % 8);
      for (let k = 0; k < ins; k++) q[block * ins + k * 8 + (r % 8)] = Math.round(v[r * ins + k] / scale[r]);
    }
    parts.push(Buffer.from(scale.buffer), Buffer.from(q.buffer));
  };
  matrix(0, 4096, 64); // the attention-bias templates
  matrix(3, 256, 352), floats(4, 256); // squares and ratings to tokens
  floats(1, 128), floats(2, 128); // the ratings 0 and 5000
  for (let l = 0; l < 8; l++) {
    const at = 5 + 16 * l;
    matrix(at + 2, 64, 256), floats(at + 3, 64), floats(at + 4, 64), floats(at + 5, 64);
    matrix(at + 6, 512, 64), floats(at + 7, 512), floats(at + 8, 512), floats(at + 9, 512);
    matrix(at, 768, 256), matrix(at + 1, 256, 256), floats(at + 14, 256);
    matrix(at + 10, 512, 256), floats(at + 11, 512), matrix(at + 12, 256, 512), floats(at + 13, 256), floats(at + 15, 256);
  }
  floats(133, 256), floats(134, 256);
  matrix(145, 256, 256), matrix(146, 256, 256), floats(147, 1024); // from, to, and what a promotion piece adds
  return Buffer.concat(parts);
}

async function checkpoint() {
  if (process.argv[2]) return readFileSync(process.argv[2]);
  for (let tries = 3; ; tries--) {
    try {
      const res = await fetch(SOURCE, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (tries <= 1) throw e;
    }
  }
}

if (existsSync(dest) && sha256(readFileSync(dest)) === RESULT_SHA256) {
  console.log("Maia's net is in public/maia");
} else {
  try {
    const pt = await checkpoint();
    if (sha256(pt) !== SOURCE_SHA256) throw new Error("the download isn't the net this expects (its hash differs)");
    const file = pack(pt);
    if (sha256(file) !== RESULT_SHA256) throw new Error(`the packed net isn't the one expected: ${sha256(file)}`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(`${dest}.part`, file);
    renameSync(`${dest}.part`, dest);
    console.log(`Maia's net made in public/maia (${(file.length / 1e6).toFixed(1)} MB)`);
  } catch (e) {
    console.warn(`Maia's net isn't in this build: ${e.cause?.message ?? e.message}. The Engine tab will say it couldn't be downloaded.`);
  }
}
