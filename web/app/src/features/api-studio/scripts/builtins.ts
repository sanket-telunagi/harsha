/**
 * Zero-dependency, CSP-safe built-in modules and helpers exposed via `require(...)`
 * and `pm.visualizer` inside the script sandbox worker.
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, "");
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const cleaned = hex.replace(/[^0-9a-fA-F]/g, "");
  const len = Math.floor(cleaned.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

function toBytes(input: string | Uint8Array | ArrayBuffer, encoding = "utf8"): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  const enc = encoding.toLowerCase();
  if (enc === "base64") return base64ToBytes(input);
  if (enc === "hex") return hexToBytes(input);
  if (enc === "latin1" || enc === "binary") return latin1ToBytes(input);
  return textEncoder.encode(input);
}

/* -------------------------------------------------------------------------- */
/*                                   Buffer                                   */
/* -------------------------------------------------------------------------- */

class BufferBytes extends Uint8Array {
  override toString(encoding = "utf8", start = 0, end = this.length): string {
    const view = this.subarray(Math.max(0, start), Math.min(this.length, end));
    const enc = encoding.toLowerCase();
    if (enc === "base64") return bytesToBase64(view);
    if (enc === "hex") return bytesToHex(view);
    if (enc === "latin1" || enc === "binary") return bytesToLatin1(view);
    return textDecoder.decode(view);
  }

  equals(other: Uint8Array): boolean {
    if (other.length !== this.length) return false;
    for (let i = 0; i < this.length; i++) {
      if (this[i] !== other[i]) return false;
    }
    return true;
  }

  toJSON(): { type: "Buffer"; data: number[] } {
    return { type: "Buffer", data: Array.from(this) };
  }
}

export const ScriptBuffer = {
  from(
    value: string | Uint8Array | ArrayBuffer | ArrayLike<number>,
    encoding = "utf8",
  ): BufferBytes {
    if (typeof value === "string") {
      return new BufferBytes(toBytes(value, encoding));
    }
    if (value instanceof ArrayBuffer) {
      return new BufferBytes(new Uint8Array(value));
    }
    if (value instanceof Uint8Array) {
      return new BufferBytes(value);
    }
    return new BufferBytes(Uint8Array.from(value));
  },

  alloc(size: number, fill: number | string = 0, encoding = "utf8"): BufferBytes {
    const n = Math.max(0, Math.min(16 * 1024 * 1024, Math.floor(size)));
    const buf = new BufferBytes(n);
    if (typeof fill === "number") {
      buf.fill(fill & 0xff);
    } else if (fill.length > 0) {
      const pattern = toBytes(fill, encoding);
      if (pattern.length > 0) {
        for (let i = 0; i < n; i++) {
          buf[i] = pattern[i % pattern.length]!;
        }
      }
    }
    return buf;
  },

  concat(list: Array<Uint8Array | ArrayLike<number>>, totalLength?: number): BufferBytes {
    const arrays = list.map((item) => (item instanceof Uint8Array ? item : Uint8Array.from(item)));
    const calcLen = arrays.reduce((acc, a) => acc + a.length, 0);
    const len = typeof totalLength === "number" ? Math.min(totalLength, calcLen) : calcLen;
    const out = new BufferBytes(len);
    let offset = 0;
    for (const arr of arrays) {
      const copyLen = Math.min(arr.length, len - offset);
      if (copyLen <= 0) break;
      out.set(arr.subarray(0, copyLen), offset);
      offset += copyLen;
    }
    return out;
  },

  isBuffer(obj: unknown): obj is Uint8Array {
    return obj instanceof BufferBytes || obj instanceof Uint8Array;
  },

  byteLength(str: string | Uint8Array | ArrayBuffer, encoding = "utf8"): number {
    return toBytes(str, encoding).length;
  },
};

/* -------------------------------------------------------------------------- */
/*                           Synchronous Hash / HMAC                          */
/* -------------------------------------------------------------------------- */

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function rotl32(x: number, n: number): number {
  return (x << n) | (x >>> (32 - n));
}

function md5Bytes(msg: Uint8Array): Uint8Array {
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }
  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(offset + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const tmp = D;
      D = C;
      C = B;
      B = (B + rotl32((A + F + K[i]! + M[g]!) >>> 0, S[i]!)) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

function sha1Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 80; i++) w[i] = rotl32(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl32(a, 5) + f + e + k + w[i]!) >>> 0;
      e = d;
      d = c;
      c = rotl32(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15]!, 7) ^ rotr32(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr32(w[i - 2]!, 17) ^ rotr32(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = H[0]!, b = H[1]!, c = H[2]!, d = H[3]!;
    let e = H[4]!, f = H[5]!, g = H[6]!, h = H[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0]! + a) >>> 0; H[1] = (H[1]! + b) >>> 0;
    H[2] = (H[2]! + c) >>> 0; H[3] = (H[3]! + d) >>> 0;
    H[4] = (H[4]! + e) >>> 0; H[5] = (H[5]! + f) >>> 0;
    H[6] = (H[6]! + g) >>> 0; H[7] = (H[7]! + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i]!, false);
  return out;
}

const SHA512_K = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

const MASK64 = 0xffffffffffffffffn;
function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | (x << (64n - n))) & MASK64;
}

function sha512Bytes(msg: Uint8Array): Uint8Array {
  const bitLen = BigInt(msg.length) * 8n;
  const paddedLen = Math.ceil((msg.length + 17) / 128) * 128;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(paddedLen - 16, 0n, false);
  view.setBigUint64(paddedLen - 8, bitLen, false);

  const H = [
    0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
    0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
  ];
  const w = new Array<bigint>(80).fill(0n);

  for (let offset = 0; offset < paddedLen; offset += 128) {
    for (let i = 0; i < 16; i++) w[i] = view.getBigUint64(offset + i * 8, false);
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(w[i - 15]!, 1n) ^ rotr64(w[i - 15]!, 8n) ^ (w[i - 15]! >> 7n);
      const s1 = rotr64(w[i - 2]!, 19n) ^ rotr64(w[i - 2]!, 61n) ^ (w[i - 2]! >> 6n);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) & MASK64;
    }
    let a = H[0]!, b = H[1]!, c = H[2]!, d = H[3]!;
    let e = H[4]!, f = H[5]!, g = H[6]!, h = H[7]!;
    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[i]! + w[i]!) & MASK64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & MASK64;
      h = g; g = f; f = e; e = (d + temp1) & MASK64;
      d = c; c = b; b = a; a = (temp1 + temp2) & MASK64;
    }
    H[0] = (H[0]! + a) & MASK64; H[1] = (H[1]! + b) & MASK64;
    H[2] = (H[2]! + c) & MASK64; H[3] = (H[3]! + d) & MASK64;
    H[4] = (H[4]! + e) & MASK64; H[5] = (H[5]! + f) & MASK64;
    H[6] = (H[6]! + g) & MASK64; H[7] = (H[7]! + h) & MASK64;
  }

  const out = new Uint8Array(64);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setBigUint64(i * 8, H[i]!, false);
  return out;
}

type HashFn = (msg: Uint8Array) => Uint8Array;

function hmacBytes(hashFn: HashFn, blockSize: number, key: Uint8Array, msg: Uint8Array): Uint8Array {
  const k = key.length > blockSize ? hashFn(key) : key;
  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  ipad.fill(0x36);
  opad.fill(0x5c);
  for (let i = 0; i < k.length; i++) {
    ipad[i] = ipad[i]! ^ k[i]!;
    opad[i] = opad[i]! ^ k[i]!;
  }
  const innerInput = new Uint8Array(blockSize + msg.length);
  innerInput.set(ipad);
  innerInput.set(msg, blockSize);
  const inner = hashFn(innerInput);

  const outerInput = new Uint8Array(blockSize + inner.length);
  outerInput.set(opad);
  outerInput.set(inner, blockSize);
  return hashFn(outerInput);
}

interface CryptoWordArray {
  __bytes: Uint8Array;
  toString(encoder?: { stringify: (w: CryptoWordArray) => string }): string;
}

function wrapWordArray(bytes: Uint8Array): CryptoWordArray {
  return {
    __bytes: bytes,
    toString(encoder) {
      if (encoder && typeof encoder.stringify === "function") {
        return encoder.stringify(this);
      }
      return bytesToHex(bytes);
    },
  };
}

function unwrapWordInput(val: string | CryptoWordArray | Uint8Array): Uint8Array {
  if (typeof val === "string") return textEncoder.encode(val);
  if (val instanceof Uint8Array) return val;
  if (val && val.__bytes instanceof Uint8Array) return val.__bytes;
  return textEncoder.encode(String(val));
}

const encHex = {
  stringify: (w: CryptoWordArray) => bytesToHex(unwrapWordInput(w)),
  parse: (hex: string) => wrapWordArray(hexToBytes(hex)),
};
const encBase64 = {
  stringify: (w: CryptoWordArray) => bytesToBase64(unwrapWordInput(w)),
  parse: (b64: string) => wrapWordArray(base64ToBytes(b64)),
};
const encUtf8 = {
  stringify: (w: CryptoWordArray) => textDecoder.decode(unwrapWordInput(w)),
  parse: (str: string) => wrapWordArray(textEncoder.encode(str)),
};
const encLatin1 = {
  stringify: (w: CryptoWordArray) => bytesToLatin1(unwrapWordInput(w)),
  parse: (str: string) => wrapWordArray(latin1ToBytes(str)),
};

export const CryptoJS = {
  enc: {
    Hex: encHex,
    Base64: encBase64,
    Utf8: encUtf8,
    Latin1: encLatin1,
  },
  MD5: (msg: string | CryptoWordArray | Uint8Array) => wrapWordArray(md5Bytes(unwrapWordInput(msg))),
  SHA1: (msg: string | CryptoWordArray | Uint8Array) => wrapWordArray(sha1Bytes(unwrapWordInput(msg))),
  SHA256: (msg: string | CryptoWordArray | Uint8Array) => wrapWordArray(sha256Bytes(unwrapWordInput(msg))),
  SHA512: (msg: string | CryptoWordArray | Uint8Array) => wrapWordArray(sha512Bytes(unwrapWordInput(msg))),
  HmacMD5: (msg: string | CryptoWordArray | Uint8Array, key: string | CryptoWordArray | Uint8Array) =>
    wrapWordArray(hmacBytes(md5Bytes, 64, unwrapWordInput(key), unwrapWordInput(msg))),
  HmacSHA1: (msg: string | CryptoWordArray | Uint8Array, key: string | CryptoWordArray | Uint8Array) =>
    wrapWordArray(hmacBytes(sha1Bytes, 64, unwrapWordInput(key), unwrapWordInput(msg))),
  HmacSHA256: (msg: string | CryptoWordArray | Uint8Array, key: string | CryptoWordArray | Uint8Array) =>
    wrapWordArray(hmacBytes(sha256Bytes, 64, unwrapWordInput(key), unwrapWordInput(msg))),
  HmacSHA512: (msg: string | CryptoWordArray | Uint8Array, key: string | CryptoWordArray | Uint8Array) =>
    wrapWordArray(hmacBytes(sha512Bytes, 128, unwrapWordInput(key), unwrapWordInput(msg))),
  lib: {
    WordArray: {
      random: (nBytes: number) => {
        const bytes = new Uint8Array(Math.max(0, Math.min(4096, Math.floor(nBytes))));
        globalThis.crypto.getRandomValues(bytes);
        return wrapWordArray(bytes);
      },
      create: (words: number[] = []) => {
        const out = new Uint8Array(words.length * 4);
        const view = new DataView(out.buffer);
        words.forEach((w, idx) => view.setInt32(idx * 4, w, false));
        return wrapWordArray(out);
      },
    },
  },
};

const HASH_SPECS: Record<string, { fn: HashFn; block: number }> = {
  md5: { fn: md5Bytes, block: 64 },
  sha1: { fn: sha1Bytes, block: 64 },
  sha256: { fn: sha256Bytes, block: 64 },
  sha512: { fn: sha512Bytes, block: 128 },
};

function makeNodeDigest(chunks: Uint8Array[], compute: (full: Uint8Array) => Uint8Array) {
  return {
    update(data: string | Uint8Array, encoding = "utf8") {
      chunks.push(toBytes(data, encoding));
      return this;
    },
    digest(encoding?: string): string | BufferBytes {
      const total = chunks.reduce((acc, c) => acc + c.length, 0);
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      const res = new BufferBytes(compute(merged));
      if (!encoding) return res;
      return res.toString(encoding);
    },
  };
}

const nodeCrypto = {
  createHash(algorithm: string) {
    const spec = HASH_SPECS[algorithm.toLowerCase().replace(/[^a-z0-9]/g, "")];
    if (!spec) throw new Error(`Unsupported hash algorithm '${algorithm}'`);
    return makeNodeDigest([], spec.fn);
  },
  createHmac(algorithm: string, key: string | Uint8Array) {
    const spec = HASH_SPECS[algorithm.toLowerCase().replace(/[^a-z0-9]/g, "")];
    if (!spec) throw new Error(`Unsupported hmac algorithm '${algorithm}'`);
    const keyBytes = toBytes(key);
    return makeNodeDigest([], (full) => hmacBytes(spec.fn, spec.block, keyBytes, full));
  },
  randomBytes(size: number): BufferBytes {
    const bytes = new BufferBytes(Math.max(0, Math.min(65536, Math.floor(size))));
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  },
  randomUUID(): string {
    return uuidV4();
  },
};

function uuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const h = bytesToHex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* -------------------------------------------------------------------------- */
/*                                   Lodash                                   */
/* -------------------------------------------------------------------------- */

function toPath(path: string | Array<string | number>): string[] {
  if (Array.isArray(path)) return path.map(String);
  return String(path)
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter(Boolean);
}

function safeProp(key: string): boolean {
  return !DANGEROUS_KEYS.has(key);
}

function getPath(obj: unknown, path: string | Array<string | number>, defaultValue?: unknown): unknown {
  let cur: unknown = obj;
  for (const key of toPath(path)) {
    if (!safeProp(key) || cur === null || cur === undefined) return defaultValue;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur === undefined ? defaultValue : cur;
}

function setPath<T extends Record<string, unknown>>(obj: T, path: string | Array<string | number>, val: unknown): T {
  const parts = toPath(path);
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length; i++) {
    const key = parts[i]!;
    if (!safeProp(key)) return obj;
    if (i === parts.length - 1) {
      cur[key] = val;
    } else {
      const next = cur[key];
      if (typeof next !== "object" || next === null) {
        cur[key] = /^\d+$/.test(parts[i + 1]!) ? [] : {};
      }
      cur = cur[key] as Record<string, unknown>;
    }
  }
  return obj;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cloneDeep<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneDeep) as unknown as T;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (value instanceof Uint8Array) return new Uint8Array(value) as unknown as T;
  if (isPlainObject(value)) {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (safeProp(k)) copy[k] = cloneDeep(v);
    }
    return copy as T;
  }
  return value;
}

function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => isEqual(item, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && isEqual(a[k], b[k]));
  }
  return false;
}

function wordsOf(str: string): string[] {
  return String(str)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export const lodash = {
  get: getPath,
  set: setPath,
  has: (obj: unknown, path: string | Array<string | number>) => getPath(obj, path, Symbol.for("missing")) !== Symbol.for("missing"),
  cloneDeep,
  isEqual,
  isEmpty: (val: unknown) => {
    if (val === null || val === undefined) return true;
    if (typeof val === "string" || Array.isArray(val)) return val.length === 0;
    if (isPlainObject(val)) return Object.keys(val).length === 0;
    return false;
  },
  merge: (target: Record<string, unknown>, ...sources: Array<Record<string, unknown>>) => {
    for (const src of sources) {
      if (!isPlainObject(src)) continue;
      for (const [k, v] of Object.entries(src)) {
        if (!safeProp(k)) continue;
        if (isPlainObject(v) && isPlainObject(target[k])) {
          lodash.merge(target[k] as Record<string, unknown>, v);
        } else {
          target[k] = cloneDeep(v);
        }
      }
    }
    return target;
  },
  pick: (obj: Record<string, unknown>, keys: string[]) => {
    const out: Record<string, unknown> = {};
    for (const k of keys) if (safeProp(k) && k in obj) out[k] = obj[k];
    return out;
  },
  omit: (obj: Record<string, unknown>, keys: string[]) => {
    const blocked = new Set(keys);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) if (safeProp(k) && !blocked.has(k)) out[k] = v;
    return out;
  },
  uniq: <T>(arr: T[]) => Array.from(new Set(arr)),
  uniqBy: <T>(arr: T[], iteratee: string | ((item: T) => unknown)) => {
    const seen = new Set<unknown>();
    const fn = typeof iteratee === "string" ? (item: T) => getPath(item, iteratee) : iteratee;
    return arr.filter((item) => {
      const k = fn(item);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  },
  groupBy: <T>(arr: T[], iteratee: string | ((item: T) => unknown)) => {
    const fn = typeof iteratee === "string" ? (item: T) => getPath(item, iteratee) : iteratee;
    const out: Record<string, T[]> = {};
    for (const item of arr) {
      const k = String(fn(item));
      if (!safeProp(k)) continue;
      (out[k] ??= []).push(item);
    }
    return out;
  },
  keyBy: <T>(arr: T[], iteratee: string | ((item: T) => unknown)) => {
    const fn = typeof iteratee === "string" ? (item: T) => getPath(item, iteratee) : iteratee;
    const out: Record<string, T> = {};
    for (const item of arr) {
      const k = String(fn(item));
      if (safeProp(k)) out[k] = item;
    }
    return out;
  },
  chunk: <T>(arr: T[], size = 1) => {
    const step = Math.max(1, Math.floor(size));
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += step) out.push(arr.slice(i, i + step));
    return out;
  },
  flatten: <T>(arr: Array<T | T[]>): T[] => arr.flat(1) as T[],
  flattenDeep: (arr: unknown[]): unknown[] => arr.flat(Infinity),
  compact: <T>(arr: T[]) => arr.filter(Boolean),
  difference: <T>(arr: T[], values: T[]) => {
    const s = new Set(values);
    return arr.filter((x) => !s.has(x));
  },
  intersection: <T>(a: T[], b: T[]) => {
    const s = new Set(b);
    return lodash.uniq(a.filter((x) => s.has(x)));
  },
  sortBy: <T>(arr: T[], iteratee: string | ((item: T) => unknown)) => {
    const fn = typeof iteratee === "string" ? (item: T) => getPath(item, iteratee) : iteratee;
    return [...arr].sort((a, b) => {
      const va = fn(a) as string | number;
      const vb = fn(b) as string | number;
      return va < vb ? -1 : va > vb ? 1 : 0;
    });
  },
  camelCase: (s: string) =>
    wordsOf(s)
      .map((w, i) => (i === 0 ? w.toLowerCase() : w[0]!.toUpperCase() + w.slice(1).toLowerCase()))
      .join(""),
  snakeCase: (s: string) => wordsOf(s).map((w) => w.toLowerCase()).join("_"),
  kebabCase: (s: string) => wordsOf(s).map((w) => w.toLowerCase()).join("-"),
  capitalize: (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1).toLowerCase() : ""),
  sum: (arr: number[]) => arr.reduce((a, b) => a + Number(b), 0),
  sumBy: <T>(arr: T[], iteratee: string | ((item: T) => number)) => {
    const fn = typeof iteratee === "string" ? (item: T) => Number(getPath(item, iteratee, 0)) : iteratee;
    return arr.reduce((acc, item) => acc + fn(item), 0);
  },
  range: (start: number, end?: number, step = 1) => {
    const [from, to] = end === undefined ? [0, start] : [start, end];
    const out: number[] = [];
    if (step === 0) return out;
    for (let i = from; step > 0 ? i < to : i > to; i += step) out.push(i);
    return out;
  },
};

/* -------------------------------------------------------------------------- */
/*                                   xml2js                                   */
/* -------------------------------------------------------------------------- */

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(attrText)) !== null) {
    const key = m[1]!;
    if (safeProp(key)) attrs[key] = decodeXmlEntities(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function parseXmlTree(xml: string): XmlNode {
  const cleaned = xml
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "");

  const root: XmlNode = { tag: "__root__", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const tokenRegex = /<!\[CDATA\[([\s\S]*?)\]\]>|<\/([a-zA-Z_:][\w:.-]*)\s*>|<([a-zA-Z_:][\w:.-]*)(\s[^<>]*?)?\s*(\/?)>/g;

  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(cleaned)) !== null) {
    const current = stack[stack.length - 1]!;
    if (match.index > cursor) {
      current.text += decodeXmlEntities(cleaned.slice(cursor, match.index));
    }
    cursor = tokenRegex.lastIndex;

    if (match[1] !== undefined) {
      current.text += match[1];
    } else if (match[2] !== undefined) {
      if (stack.length > 1) stack.pop();
    } else if (match[3] !== undefined) {
      const node: XmlNode = {
        tag: match[3],
        attrs: match[4] ? parseAttributes(match[4]) : {},
        children: [],
        text: "",
      };
      current.children.push(node);
      if (!match[5]) {
        stack.push(node);
      }
    }
  }

  function convert(node: XmlNode, explicitArray: boolean): unknown {
    const hasAttrs = Object.keys(node.attrs).length > 0;
    const trimmed = node.text.trim();
    if (node.children.length === 0) {
      if (!hasAttrs) return trimmed;
      return { $: node.attrs, ...(trimmed ? { _: trimmed } : {}) };
    }
    const obj: Record<string, unknown> = {};
    if (hasAttrs) obj.$ = node.attrs;
    for (const child of node.children) {
      if (!safeProp(child.tag)) continue;
      const converted = convert(child, explicitArray);
      const existing = obj[child.tag];
      if (existing === undefined) {
        obj[child.tag] = explicitArray ? [converted] : converted;
      } else if (Array.isArray(existing)) {
        existing.push(converted);
      } else {
        obj[child.tag] = [existing, converted];
      }
    }
    if (trimmed) obj._ = trimmed;
    return obj;
  }

  const out: Record<string, unknown> = {};
  for (const child of root.children) {
    if (safeProp(child.tag)) {
      out[child.tag] = convert(child, false);
    }
  }
  return { tag: "__root__", attrs: {}, children: root.children, text: JSON.stringify(out) };
}

export function parseXmlString(
  xml: string,
  optionsOrCb?: Record<string, unknown> | ((err: Error | null, res?: unknown) => void),
  maybeCb?: (err: Error | null, res?: unknown) => void,
): void {
  const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb;
  try {
    const explicitArray = typeof optionsOrCb === "object" && optionsOrCb?.explicitArray === true;
    const tree = parseXmlTree(String(xml));
    const parsed = JSON.parse(tree.text) as Record<string, unknown>;
    if (explicitArray) {
      // Wrap direct scalar/object children in arrays when explicitArray: true
      const wrap = (v: unknown): unknown => {
        if (typeof v !== "object" || v === null || Array.isArray(v)) return v;
        const next: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v)) {
          if (k === "$" || k === "_") {
            next[k] = val;
          } else if (Array.isArray(val)) {
            next[k] = val.map(wrap);
          } else {
            next[k] = [wrap(val)];
          }
        }
        return next;
      };
      for (const [k, v] of Object.entries(parsed)) {
        parsed[k] = wrap(v);
      }
    }
    cb?.(null, parsed);
  } catch (err) {
    cb?.(err instanceof Error ? err : new Error(String(err)));
  }
}

const xml2js = {
  parseString: parseXmlString,
  parseStringPromise: (xml: string, options?: Record<string, unknown>) =>
    new Promise((resolve, reject) => {
      parseXmlString(xml, options ?? {}, (err, res) => (err ? reject(err) : resolve(res)));
    }),
};

/* -------------------------------------------------------------------------- */
/*                                Cheerio-lite                                */
/* -------------------------------------------------------------------------- */

interface HtmlElement {
  tag: string;
  attrs: Record<string, string>;
  children: HtmlElement[];
  textNodes: string[];
  rawInner: string;
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

function parseHtmlElements(html: string): HtmlElement {
  const cleaned = html.replace(/<!--[\s\S]*?-->/g, "");
  const root: HtmlElement = { tag: "__root__", attrs: {}, children: [], textNodes: [], rawInner: cleaned };
  const stack: Array<{ el: HtmlElement; startInner: number }> = [{ el: root, startInner: 0 }];
  const tagRegex = /<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)(\s[^<>]*?)?\s*(\/?)>/g;

  let cursor = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRegex.exec(cleaned)) !== null) {
    const top = stack[stack.length - 1]!;
    if (m.index > cursor) {
      top.el.textNodes.push(decodeXmlEntities(cleaned.slice(cursor, m.index)));
    }
    cursor = tagRegex.lastIndex;

    if (m[1] !== undefined) {
      const closing = m[1].toLowerCase();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i]!.el.tag === closing) {
          const popped = stack.splice(i);
          for (const frame of popped) {
            frame.el.rawInner = cleaned.slice(frame.startInner, m.index);
          }
          break;
        }
      }
    } else if (m[2] !== undefined) {
      const tag = m[2].toLowerCase();
      const el: HtmlElement = {
        tag,
        attrs: m[3] ? parseAttributes(m[3]) : {},
        children: [],
        textNodes: [],
        rawInner: "",
      };
      top.el.children.push(el);
      if (!m[4] && !VOID_TAGS.has(tag)) {
        stack.push({ el, startInner: cursor });
      }
    }
  }
  if (cursor < cleaned.length) {
    stack[stack.length - 1]!.el.textNodes.push(decodeXmlEntities(cleaned.slice(cursor)));
  }
  return root;
}

function elementText(el: HtmlElement): string {
  return [...el.textNodes, ...el.children.map(elementText)].join("");
}

function matchesSimpleSelector(el: HtmlElement, selector: string): boolean {
  let rest = selector.trim();
  if (!rest || el.tag === "__root__") return false;
  if (rest === "*") return true;

  const tagMatch = /^[a-zA-Z][\w-]*/.exec(rest);
  if (tagMatch) {
    if (el.tag !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length > 0) {
    if (rest.startsWith("#")) {
      const idMatch = /^#([a-zA-Z0-9_-]+)/.exec(rest);
      if (!idMatch || el.attrs.id !== idMatch[1]) return false;
      rest = rest.slice(idMatch[0].length);
    } else if (rest.startsWith(".")) {
      const clsMatch = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
      if (!clsMatch) return false;
      const classes = (el.attrs.class ?? "").split(/\s+/);
      if (!classes.includes(clsMatch[1]!)) return false;
      rest = rest.slice(clsMatch[0].length);
    } else if (rest.startsWith("[")) {
      const attrMatch = /^\[([a-zA-Z_:][\w:.-]*)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(rest);
      if (!attrMatch) return false;
      const name = attrMatch[1]!;
      const expected = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4];
      if (!(name in el.attrs)) return false;
      if (expected !== undefined && el.attrs[name] !== expected) return false;
      rest = rest.slice(attrMatch[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function queryElements(roots: HtmlElement[], selector: string): HtmlElement[] {
  const results: HtmlElement[] = [];
  const seen = new Set<HtmlElement>();

  for (const part of selector.split(",")) {
    const chain = part.trim().split(/\s+/).filter(Boolean);
    if (chain.length === 0) continue;

    const walk = (node: HtmlElement, sel: string, acc: HtmlElement[]) => {
      for (const child of node.children) {
        if (matchesSimpleSelector(child, sel)) acc.push(child);
        walk(child, sel, acc);
      }
    };

    let current: HtmlElement[] = roots;
    for (const step of chain) {
      if (step === ">") continue;
      const next: HtmlElement[] = [];
      for (const r of current) walk(r, step, next);
      current = next;
    }
    for (const el of current) {
      if (!seen.has(el)) {
        seen.add(el);
        results.push(el);
      }
    }
  }
  return results;
}

function cheerioLoad(html: string) {
  const root = parseHtmlElements(String(html));

  const wrap = (elements: HtmlElement[]) => {
    const collection = {
      length: elements.length,
      text: () => elements.map(elementText).join(""),
      html: () => elements[0]?.rawInner ?? null,
      attr: (name: string) => elements[0]?.attrs[name],
      val: () => elements[0]?.attrs.value ?? elementText(elements[0] ?? root),
      find: (sel: string) => wrap(queryElements(elements, sel)),
      first: () => wrap(elements.length > 0 ? [elements[0]!] : []),
      last: () => wrap(elements.length > 0 ? [elements[elements.length - 1]!] : []),
      eq: (index: number) => wrap(elements[index] ? [elements[index]!] : []),
      toArray: () => elements.map((el) => wrap([el])),
      each: (fn: (idx: number, el: HtmlElement) => void) => {
        elements.forEach((el, idx) => fn(idx, el));
        return collection;
      },
      map: <T>(fn: (idx: number, el: HtmlElement) => T) => ({
        get: () => elements.map((el, idx) => fn(idx, el)),
      }),
    };
    return collection;
  };

  const $ = (selector: string | HtmlElement) => {
    if (typeof selector !== "string") return wrap([selector]);
    return wrap(queryElements([root], selector));
  };
  $.html = () => html;
  $.text = () => elementText(root);
  return $;
}

const cheerio = { load: cheerioLoad };

/* -------------------------------------------------------------------------- */
/*                           Visualizer Template Render                       */
/* -------------------------------------------------------------------------- */

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function lookupTemplateValue(scopeStack: unknown[], rawKey: string): unknown {
  const key = rawKey.trim();
  if (key === "this" || key === ".") return scopeStack[scopeStack.length - 1];
  for (let i = scopeStack.length - 1; i >= 0; i--) {
    const scope = scopeStack[i];
    if (isPlainObject(scope) || Array.isArray(scope)) {
      const val = getPath(scope, key, Symbol.for("missing"));
      if (val !== Symbol.for("missing")) return val;
    }
  }
  return "";
}

function isTruthy(val: unknown): boolean {
  if (Array.isArray(val)) return val.length > 0;
  return Boolean(val);
}

/**
 * Renders a Handlebars/Mustache-lite template for `pm.visualizer.set(template, data)`.
 * Supports `{{escaped}}`, `{{{raw}}}`, `{{#each items}}...{{/each}}`, and
 * `{{#if cond}}...{{else}}...{{/if}}`.
 */
export function renderVisualizerTemplate(template: string, data: unknown): string {
  const renderSection = (tpl: string, scopes: unknown[]): string => {
    // Handle {{#each path}}...{{/each}}
    let out = tpl.replace(/\{\{#each\s+([^}]+)\}\}([\s\S]*?)\{\{\/each\}\}/g, (_, expr, body) => {
      const list = lookupTemplateValue(scopes, expr);
      if (!Array.isArray(list) || list.length === 0) return "";
      return list
        .map((item, index) => {
          const frame = isPlainObject(item) ? { ...item, "@index": index } : item;
          return renderSection(body, [...scopes, { "@index": index }, frame]);
        })
        .join("");
    });

    // Handle {{#if path}}...{{else}}...{{/if}}
    out = out.replace(
      /\{\{#if\s+([^}]+)\}\}([\s\S]*?)(?:\{\{else\}\}([\s\S]*?))?\{\{\/if\}\}/g,
      (_, expr, truthyTpl, falsyTpl = "") => {
        const val = lookupTemplateValue(scopes, expr);
        return renderSection(isTruthy(val) ? truthyTpl : falsyTpl, scopes);
      },
    );

    // Handle triple-stache raw interpolation {{{key}}}
    out = out.replace(/\{\{\{([^}]+)\}\}\}/g, (_, expr) => String(lookupTemplateValue(scopes, expr) ?? ""));

    // Handle HTML-escaped double-stache {{key}}
    out = out.replace(/\{\{([^#\/!>][^}]*)\}\}/g, (_, expr) => escapeHtml(lookupTemplateValue(scopes, expr)));

    return out;
  };

  return renderSection(template, [data ?? {}]);
}

/* -------------------------------------------------------------------------- */
/*                                Module Resolver                             */
/* -------------------------------------------------------------------------- */

const BUILTIN_MODULES: Record<string, unknown> = {
  buffer: { Buffer: ScriptBuffer },
  "crypto-js": CryptoJS,
  crypto: nodeCrypto,
  lodash,
  xml2js,
  cheerio,
  uuid: { v4: uuidV4 },
};

export function resolveBuiltinModule(name: string): unknown {
  const normalized = String(name).trim();
  if (normalized in BUILTIN_MODULES) {
    return BUILTIN_MODULES[normalized];
  }
  const available = Object.keys(BUILTIN_MODULES).join(", ");
  throw new Error(`Module '${normalized}' is not available in script sandbox. Supported built-ins: ${available}`);
}
