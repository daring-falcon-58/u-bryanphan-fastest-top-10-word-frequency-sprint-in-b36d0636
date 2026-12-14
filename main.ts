// Fastest Top-10 Word Frequency Sprint in Node.
//
// Method: one pass over the raw input bytes. Words of up to 12 letters are
// packed into two 32-bit integers (5 bits per letter, a=1..z=26) and counted
// in a custom open-addressing hash table held in typed arrays, so a repeated
// word costs a table probe instead of a string allocation plus a Map lookup.
// Longer words go to a second table keyed by a sampled hash (length plus the
// first, middle and last four bytes); a hash match is always verified by a
// full byte comparison, so hash collisions can never merge distinct words.
// Each table remembers the slots it filled, and the top 10 are selected by
// scanning only those slots, keeping a bounded list ordered by count
// descending and then word ascending in byte order. Word text is materialised
// only for the (at most) ten answer lines.
//
// The input is lowercase a-z words separated by whitespace (spaces, tabs, LFs
// and CRs), read from the only file in /input; the answer is written to the
// matching file in /output.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const name = readdirSync('/input')[0];
const buf = readFileSync('/input/' + name);
const n = buf.length;

// Fallback for inputs too large for the packed position field below
// (start offset in 24 bits): plain Map counting, still exact.
if (n >= 16777216) {
  const text = buf.toString('latin1');
  const counts = new Map();
  let i = 0;
  while (i < n) {
    let c = text.charCodeAt(i);
    if (c < 97 || c > 122) { i++; continue; }
    const start = i;
    do { i++; c = text.charCodeAt(i); } while (c >= 97 && c <= 122);
    const w = text.slice(start, i);
    counts.set(w, (counts.get(w) | 0) + 1);
  }
  const best = [];
  for (const [w, c] of counts) {
    if (best.length === 10) {
      const last = best[9];
      if (c < last[1] || (c === last[1] && w > last[0])) continue;
    }
    let j = best.length;
    while (j > 0 && (best[j - 1][1] < c || (best[j - 1][1] === c && best[j - 1][0] > w))) j--;
    best.splice(j, 0, [w, c]);
    if (best.length > 10) best.length = 10;
  }
  writeFileSync('/output/' + name.slice(0, -3) + '.out',
    best.map(([w, c]) => w + ' ' + c).join('\n') + (best.length ? '\n' : ''));
  process.exit(0);
}

// Short-word table (1..12 letters). ka === 0 marks an empty slot; a packed
// first half is never 0 because every letter packs to 1..26.
let bits = 13;
while ((1 << bits) < n / 10 && bits < 19) bits++;
let size = 1 << bits;
let ka = new Int32Array(size);
let kb = new Int32Array(size);
let counts = new Int32Array(size);
let pos = new Int32Array(size); // start offset, with word length in the top byte
let occupied = new Int32Array(size);
let occupiedCount = 0;
let mask = size - 1;

// Long-word table (13+ letters), keyed by sampled hash, verified in full.
// Allocated lazily on the first long word, so inputs without any word over
// 12 letters never pay for these five arrays.
let longBits = 13;
let longSize = 1 << longBits;
let longMask = longSize - 1;
let longHash, longCounts, longPos, longLen, longOccupied;
let longOccupiedCount = 0;

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97 || c > 122) { i++; continue; }
  const start = i;

  // Pack the first six letters, then the next six if the word continues.
  let a = 0;
  let k = 0;
  do { a = (a << 5) | (c & 31); k++; i++; c = buf[i]; } while (k < 6 && c >= 97 && c <= 122);
  let b = 0;
  let len = k;
  if (c >= 97 && c <= 122) {
    k = 0;
    do { b = (b << 5) | (c & 31); k++; i++; c = buf[i]; } while (k < 6 && c >= 97 && c <= 122);
    len = 6 + k;
    if (c >= 97 && c <= 122) {
      // Long word: scan to its end, then count it in the long table.
      do { i++; c = buf[i]; } while (c >= 97 && c <= 122);
      len = i - start;
      const mid = start + (len >> 1);
      const end = start + len;
      let h = len * 0x9e3779b1;
      h = Math.imul(h ^ (buf[start] | (buf[start + 1] << 8) | (buf[start + 2] << 16) | (buf[start + 3] << 24)), 2654435761);
      h = Math.imul(h ^ (buf[mid - 2] | (buf[mid - 1] << 8) | (buf[mid] << 16) | (buf[mid + 1] << 24)), 2654435761);
      h = Math.imul(h ^ (buf[end - 4] | (buf[end - 3] << 8) | (buf[end - 2] << 16) | (buf[end - 1] << 24)), 2654435761);
      if (h === 0) h = 1;
      if (longHash === undefined) {
        longHash = new Int32Array(longSize);
        longCounts = new Int32Array(longSize);
        longPos = new Int32Array(longSize);
        longLen = new Int32Array(longSize);
        longOccupied = new Int32Array(longSize);
      }
      let idx = h >>> (32 - longBits);
      while (true) {
        const slotHash = longHash[idx];
        if (slotHash === h && longLen[idx] === len &&
            buf.compare(buf, start, end, longPos[idx], longPos[idx] + len) === 0) {
          longCounts[idx]++;
          break;
        }
        if (slotHash === 0) {
          longHash[idx] = h;
          longCounts[idx] = 1;
          longPos[idx] = start;
          longLen[idx] = len;
          longOccupied[longOccupiedCount++] = idx;
          if (longOccupiedCount > longSize * 0.7 && longBits < 21) {
            const oldHash = longHash, oldCounts = longCounts, oldPos = longPos;
            const oldLen = longLen, oldOccupied = longOccupied, oldCount = longOccupiedCount;
            longBits++;
            longSize = 1 << longBits;
            longMask = longSize - 1;
            longHash = new Int32Array(longSize);
            longCounts = new Int32Array(longSize);
            longPos = new Int32Array(longSize);
            longLen = new Int32Array(longSize);
            longOccupied = new Int32Array(longSize);
            longOccupiedCount = 0;
            for (let q = 0; q < oldCount; q++) {
              const o = oldOccupied[q];
              let j = oldHash[o] >>> (32 - longBits);
              while (longHash[j] !== 0) j = (j + 1) & longMask;
              longHash[j] = oldHash[o];
              longCounts[j] = oldCounts[o];
              longPos[j] = oldPos[o];
              longLen[j] = oldLen[o];
              longOccupied[longOccupiedCount++] = j;
            }
          }
          break;
        }
        idx = (idx + 1) & longMask;
      }
      continue;
    }
  }

  // Short word: probe the packed-key table. The packed halves already
  // encode the word length (each half's value range is length-disjoint),
  // so the hash needs no separate length term.
  let idx = Math.imul(a ^ b, 2654435761) >>> (32 - bits);
  while (true) {
    const slotKey = ka[idx];
    if (slotKey === a && kb[idx] === b && (pos[idx] >>> 24) === len) {
      counts[idx]++;
      break;
    }
    if (slotKey === 0) {
      ka[idx] = a;
      kb[idx] = b;
      counts[idx] = 1;
      pos[idx] = start | (len << 24);
      occupied[occupiedCount++] = idx;
      if (occupiedCount > size * 0.7 && bits < 21) {
        const oldKa = ka, oldKb = kb, oldCounts = counts, oldPos = pos;
        const oldOccupied = occupied, oldCount = occupiedCount;
        bits++;
        size = 1 << bits;
        mask = size - 1;
        ka = new Int32Array(size);
        kb = new Int32Array(size);
        counts = new Int32Array(size);
        pos = new Int32Array(size);
        occupied = new Int32Array(size);
        occupiedCount = 0;
        for (let q = 0; q < oldCount; q++) {
          const o = oldOccupied[q];
          let j = Math.imul(oldKa[o] ^ oldKb[o], 2654435761) >>> (32 - bits);
          while (ka[j] !== 0) j = (j + 1) & mask;
          ka[j] = oldKa[o];
          kb[j] = oldKb[o];
          counts[j] = oldCounts[o];
          pos[j] = oldPos[o];
          occupied[occupiedCount++] = j;
        }
      }
      break;
    }
    idx = (idx + 1) & mask;
  }
}

// Select the top 10: count descending, then word ascending in byte order.
// Entries are [start, length, count] into the input buffer.
const best = [];
function consider(start, len, count) {
  if (best.length === 10) {
    const last = best[9];
    if (count < last[2]) return;
    if (count === last[2]) {
      const m = Math.min(len, last[1]);
      let d = 0;
      for (let k = 0; k < m; k++) { d = buf[start + k] - buf[last[0] + k]; if (d) break; }
      if (d > 0 || (d === 0 && len > last[1])) return;
    }
  }
  let j = best.length;
  while (j > 0) {
    const e = best[j - 1];
    if (e[2] > count) break;
    if (e[2] === count) {
      const m = Math.min(len, e[1]);
      let d = 0;
      for (let k = 0; k < m; k++) { d = buf[start + k] - buf[e[0] + k]; if (d) break; }
      if (d > 0 || (d === 0 && len > e[1])) break;
    }
    j--;
  }
  best.splice(j, 0, [start, len, count]);
  if (best.length > 10) best.length = 10;
}
for (let k = 0; k < occupiedCount; k++) {
  const idx = occupied[k];
  if (best.length === 10 && counts[idx] < best[9][2]) continue;
  consider(pos[idx] & 0xffffff, pos[idx] >>> 24, counts[idx]);
}
for (let k = 0; k < longOccupiedCount; k++) {
  const idx = longOccupied[k];
  if (best.length === 10 && longCounts[idx] < best[9][2]) continue;
  consider(longPos[idx], longLen[idx], longCounts[idx]);
}

let out = '';
for (const [start, len, count] of best) {
  out += buf.toString('latin1', start, start + len) + ' ' + count + '\n';
}
writeFileSync('/output/' + name.slice(0, -3) + '.out', out);
