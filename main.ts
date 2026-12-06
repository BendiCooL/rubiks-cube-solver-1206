// Two-phase Rubik's Cube solver, written from scratch in this session.
// Kociemba two-phase algorithm: phase 1 reaches the G1 subgroup (all corners
// and edges oriented, UD-slice edges inside the slice); phase 2 solves inside
// G1. IDA* with pruning tables. Deterministic: fixed move order, no clock,
// no randomness, node-count budgets only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cubie model ----------
// Faces: U=0 R=1 F=2 D=3 L=4 B=5.
// Corners: URF=0 UFL=1 ULB=2 UBR=3 DFR=4 DLF=5 DBL=6 DRB=7.
// Edges: UR=0 UF=1 UL=2 UB=3 DR=4 DF=5 DL=6 DB=7 FR=8 FL=9 BL=10 BR=11.
// A move cube lists, for each position, which cubie sits there after a
// clockwise quarter turn of that face (Kociemba convention), plus the
// orientation change of the cubie arriving at each position.
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
const POW = ['', '2', "'"];
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + POW[p]);
// Opposite face of each face (for the search move-pruning rule).
const OPP = [3, 4, 5, 0, 1, 2];

// multiply(a, b) = apply b first, then a. Returns a fresh cubie object.
function mult(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = a.cp[b.cp[i]];
    co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = a.ep[b.ep[i]];
    eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}
const ID_CUBIE = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};
// The 18 move cubes: move m = face*3 + power (0 quarter, 1 half, 2 counter).
const MCP = [], MCO = [], MEP = [], MEO = [];
for (let f = 0; f < 6; f++) {
  const base = { cp: CP[f], co: CO[f], ep: EP[f], eo: EO[f] };
  let cur = ID_CUBIE;
  for (let p = 0; p < 3; p++) {
    cur = mult(cur, base);
    MCP.push(cur.cp.slice());
    MCO.push(cur.co.slice());
    MEP.push(cur.ep.slice());
    MEO.push(cur.eo.slice());
  }
}
// Apply move m to a cubie state in place (state is {cp,co,ep,eo} arrays).
function applyMove(c, m) {
  const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  const mc = MCP[m], mo = MCO[m], me = MEP[m], mf = MEO[m];
  for (let i = 0; i < 8; i++) { ncp[i] = cp[mc[i]]; nco[i] = (co[mc[i]] + mo[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[me[i]]; neo[i] = (eo[me[i]] + mf[i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

// ---------- facelet string -> cubie ----------
// Facelet string order: U(0-8) R(9-17) F(18-26) D(27-35) L(36-44) B(45-53).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const EDGE_COLOR = [
  [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
  [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1],
];
const COLOR_OF = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
function faceletToCubie(s) {
  const f = new Array(54);
  for (let i = 0; i < 54; i++) f[i] = COLOR_OF[s[i]];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    const c0 = f[fl[0]], c1 = f[fl[1]], c2 = f[fl[2]];
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLOR[j];
      if (c0 + c1 + c2 === cc[0] + cc[1] + cc[2] &&
          c0 !== c1 && c1 !== c2 && c0 !== c2 &&
          (c0 === cc[0] || c0 === cc[1] || c0 === cc[2]) &&
          (c1 === cc[0] || c1 === cc[1] || c1 === cc[2]) &&
          (c2 === cc[0] || c2 === cc[1] || c2 === cc[2])) {
        cp[i] = j;
        // Orientation: 0 when the U/D colour sits on the U/D facelet.
        co[i] = c0 === cc[0] ? 0 : (c1 === cc[0] ? 1 : 2);
        break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const c0 = f[fl[0]], c1 = f[fl[1]];
    for (let j = 0; j < 12; j++) {
      const ec = EDGE_COLOR[j];
      if ((c0 === ec[0] && c1 === ec[1]) || (c0 === ec[1] && c1 === ec[0])) {
        ep[i] = j;
        eo[i] = c0 === ec[0] ? 0 : 1;
        break;
      }
    }
  }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
// twist: base-3 number of co[0..6] (co[7] fixed by the sum). flip: bits eo[0..10].
// slice: combination index of the 4 UD-slice edges (ep values 8..11) among 12.
// cornerPerm / edgePerm / slicePerm: Lehmer (factorial) codes.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array(5).fill(0));
  for (let k = 0; k <= 4; k++) {
    if (k === 0) BINOM[n][k] = 1;
    else if (k > n) BINOM[n][k] = 0;
    else BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = (v << 1) | eo[i];
  return v;
}
function sliceOf(ep) {
  let idx = 0, k = 4;
  for (let i = 11; i >= 0; i--) {
    if (ep[i] >= 8) { idx += BINOM[i][k]; k--; if (k === 0) break; }
  }
  return idx;
}
function permCode(arr) {
  const n = arr.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function cornerPermOf(cp) { return permCode(cp); }
function edgePermOf(ep) { return permCode(ep.slice(0, 8)); }
function slicePermOf(ep) { return permCode([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]); }
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipToEo(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = (v >> (10 - i)) & 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
function sliceToEp(s) {
  const ep = new Array(12).fill(-1);
  let k = 4, idx = s;
  for (let i = 11; i >= 0; i--) {
    if (k > 0 && BINOM[i][k] <= idx) { ep[i] = 8 + (4 - k); idx -= BINOM[i][k]; k--; }
  }
  let u = 0;
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = u++;
  return ep;
}
function codeToPerm(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail[q];
    avail.splice(q, 1);
  }
  return out;
}

// ---------- move tables ----------
// Each table maps (coordinate, move) -> new coordinate, as a flat Int32Array.
// twistMove[2187*18], flipMove[2048*18], sliceMove[495*18],
// cornerMove[40320*18], edgeMove[40320*18], slicePermMove[24*18].
// edgeMove / slicePermMove entries for non-G1 moves are 0 (unused): those
// moves move slice edges out of the slice, so the UD permutation is undefined
// there; phase 2 only ever uses the 10 G1 moves.
function buildMoveTables() {
  const twistMove = new Int32Array(2187 * 18);
  const flipMove = new Int32Array(2048 * 18);
  const sliceMove = new Int32Array(495 * 18);
  const cornerMove = new Int32Array(40320 * 18);
  const edgeMove = new Int32Array(40320 * 18);
  const slicePermMove = new Int32Array(24 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      const mc = MCP[m], mo = MCO[m];
      const nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = (co[mc[i]] + mo[i]) % 3;
      twistMove[t * 18 + m] = twistOf(nc);
    }
  }
  for (let v = 0; v < 2048; v++) {
    const eo = flipToEo(v);
    for (let m = 0; m < 18; m++) {
      const me = MEP[m], mf = MEO[m];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = (eo[me[i]] + mf[i]) % 2;
      flipMove[v * 18 + m] = flipOf(ne);
    }
  }
  for (let s = 0; s < 495; s++) {
    const ep = sliceToEp(s);
    for (let m = 0; m < 18; m++) {
      const me = MEP[m];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[me[i]];
      sliceMove[s * 18 + m] = sliceOf(ne);
    }
  }
  for (let c = 0; c < 40320; c++) {
    const cp = codeToPerm(c, 8);
    for (let m = 0; m < 18; m++) {
      const mc = MCP[m];
      const nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = cp[mc[i]];
      cornerMove[c * 18 + m] = permCode(nc);
    }
  }
  for (let e = 0; e < 40320; e++) {
    const ud = codeToPerm(e, 8);
    const ep = ud.concat([8, 9, 10, 11]);
    for (let m = 0; m < 18; m++) {
      const me = MEP[m];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[me[i]];
      let ok = true;
      for (let i = 0; i < 8; i++) if (ne[i] >= 8) { ok = false; break; }
      if (!ok) { edgeMove[e * 18 + m] = 0; continue; }
      edgeMove[e * 18 + m] = permCode(ne.slice(0, 8));
    }
  }
  // slicePermMove is indexed by slice-perm (24), not by edge perm: rebuild it
  // properly from the 24 slice permutations.
  for (let s = 0; s < 24; s++) {
    const sp = codeToPerm(s, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, sp[0] + 8, sp[1] + 8, sp[2] + 8, sp[3] + 8];
    for (let m = 0; m < 18; m++) {
      const me = MEP[m];
      const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = ep[me[i]];
      let ok = true;
      for (let i = 8; i < 12; i++) if (ne[i] < 8) { ok = false; break; }
      slicePermMove[s * 18 + m] = ok
        ? permCode([ne[8] - 8, ne[9] - 8, ne[10] - 8, ne[11] - 8])
        : 0;
    }
  }
  return { twistMove, flipMove, sliceMove, cornerMove, edgeMove, slicePermMove };
}

// ---------- pruning tables ----------
// BFS distances to the solved coordinate, Int8Array, -1 = unreached.
// pTF: twist x flip (2187*2048), pST: slice x twist (495*2187),
// pSF: slice x flip (495*2048), pSC: slicePerm x cornerPerm (24*40320),
// pSE: slicePerm x edgePerm (24*40320). Phase-2 tables use G1 moves only.
// NOTE: the solved slice coordinate is 494 (slice edges home at positions
// 8..11), NOT 0, so the pST/pSF BFS must start from the solved index.
const SLICE_HOME = 494;
function bfsPrune(size, moves, nextFn, start = 0) {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    for (let k = 0; k < moves.length; k++) {
      const nxt = nextFn(cur, moves[k]);
      if (dist[nxt] < 0) { dist[nxt] = d + 1; queue[tail++] = nxt; }
    }
  }
  return dist;
}
const ALL_MOVES = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
function buildPruneTables(T) {
  const pTF = bfsPrune(2187 * 2048, ALL_MOVES, (cur, m) => {
    const tw = (cur / 2048) | 0, fl = cur % 2048;
    return T.twistMove[tw * 18 + m] * 2048 + T.flipMove[fl * 18 + m];
  });
  const pST = bfsPrune(495 * 2187, ALL_MOVES, (cur, m) => {
    const sl = (cur / 2187) | 0, tw = cur % 2187;
    return T.sliceMove[sl * 18 + m] * 2187 + T.twistMove[tw * 18 + m];
  }, SLICE_HOME * 2187);
  const pSF = bfsPrune(495 * 2048, ALL_MOVES, (cur, m) => {
    const sl = (cur / 2048) | 0, fl = cur % 2048;
    return T.sliceMove[sl * 18 + m] * 2048 + T.flipMove[fl * 18 + m];
  }, SLICE_HOME * 2048);
  const pSC = bfsPrune(24 * 40320, P2_MOVES, (cur, m) => {
    const sp = (cur / 40320) | 0, cp = cur % 40320;
    return T.slicePermMove[sp * 18 + m] * 40320 + T.cornerMove[cp * 18 + m];
  });
  const pSE = bfsPrune(24 * 40320, P2_MOVES, (cur, m) => {
    const sp = (cur / 40320) | 0, ep = cur % 40320;
    return T.slicePermMove[sp * 18 + m] * 40320 + T.edgeMove[ep * 18 + m];
  });
  return { pTF, pST, pSF, pSC, pSE };
}

// ---------- search ----------
// Node budget per cube (deterministic: counts, never the clock).
let nodes = 0;
const NODE_CAP = 20000000;
// Per-phase-2 node budget: abandon one phase-1 solution's phase-2 search
// instead of burning the whole cube budget on it.
let p2Nodes = 0;
const P2_CAP = 600000;

function h1(tw, fl, sl, P) {
  const a = P.pTF[tw * 2048 + fl];
  const b = P.pST[sl * 2187 + tw];
  const c = P.pSF[sl * 2048 + fl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function h2(cp, ep, sp, P) {
  const a = P.pSC[sp * 40320 + cp];
  const b = P.pSE[sp * 40320 + ep];
  return a > b ? a : b;
}

// Phase-1 IDA* enumerating solutions at maxDepth; onSol(moves) returns true
// to stop enumerating. Returns true when enumeration was stopped early.
function dfs1(T, P, tw, fl, sl, depth, maxDepth, lastFace, path, onSol) {
  if (++nodes > NODE_CAP) return false;
  if (tw === 0 && fl === 0 && sl === SLICE_HOME) return onSol(path.slice());
  if (depth === maxDepth) return false;
  if (h1(tw, fl, sl, P) > maxDepth - depth) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && f < lastFace) continue;
    path.push(m);
    const stop = dfs1(T, P,
      T.twistMove[tw * 18 + m], T.flipMove[fl * 18 + m], T.sliceMove[sl * 18 + m],
      depth + 1, maxDepth, f, path, onSol);
    path.pop();
    if (stop) return true;
    if (nodes > NODE_CAP) return false;
  }
  return false;
}

// Phase-2 IDA*: first solution at minimal depth, or null.
function dfs2(T, P, cp, ep, sp, depth, maxDepth, lastFace, path) {
  if (++nodes > NODE_CAP || ++p2Nodes > P2_CAP) return null;
  if (cp === 0 && ep === 0 && sp === 0) return path.slice();
  if (depth === maxDepth) return null;
  if (h2(cp, ep, sp, P) > maxDepth - depth) return null;
  for (let k = 0; k < P2_MOVES.length; k++) {
    const m = P2_MOVES[k];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && f === OPP[lastFace] && f < lastFace) continue;
    path.push(m);
    const r = dfs2(T, P,
      T.cornerMove[cp * 18 + m], T.edgeMove[ep * 18 + m], T.slicePermMove[sp * 18 + m],
      depth + 1, maxDepth, f, path);
    path.pop();
    if (r) return r;
    if (nodes > NODE_CAP) return null;
  }
  return null;
}

// Phase 2 for one phase-1 solution, with its own node budget.
function phase2(T, P, cp, ep, sp) {
  p2Nodes = 0;
  for (let d2 = 0; d2 <= 18; d2++) {
    if (h2(cp, ep, sp, P) > d2) continue;
    const p2 = dfs2(T, P, cp, ep, sp, 0, d2, -1, []);
    if (p2) return p2;
    if (nodes > NODE_CAP || p2Nodes > P2_CAP) return null;
  }
  return null;
}

// Solve one cube. par is the target length to stop early at (15 = typical).
// Strategy: collect phase-1 solutions at the minimal depth, try the most
// promising first (lowest phase-2 lower bound), then go one depth deeper
// if the best total is still poor. Returns { moves: [...], total } or null.
function solveCube(cube, par, T, P) {
  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);
  let best = null;
  let levelsTried = 0;
  for (let d1 = 0; d1 <= 12; d1++) {
    if (h1(tw0, fl0, sl0, P) > d1) continue;
    const sols = [];
    let count = 0;
    dfs1(T, P, tw0, fl0, sl0, 0, d1, -1, [], (p1) => {
      count++;
      const g = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
      for (const m of p1) applyMove(g, m);
      const cp = cornerPermOf(g.cp), ep = edgePermOf(g.ep), sp = slicePermOf(g.ep);
      sols.push({ p1: p1.slice(), cp, ep, sp, h2: h2(cp, ep, sp, P) });
      return count >= 100;
    });
    if (sols.length === 0) continue;
    levelsTried++;
    sols.sort((a, b) => a.h2 - b.h2);
    let evaluated = 0;
    for (const s of sols) {
      const p2 = phase2(T, P, s.cp, s.ep, s.sp);
      evaluated++;
      if (p2) {
        const total = s.p1.length + p2.length;
        if (!best || total < best.total) best = { moves: s.p1.concat(p2), total };
      }
      if (best && best.total <= par) return best;
      if (evaluated >= 50) break;
      if (nodes > NODE_CAP) return best;
    }
    if (best && best.total <= 19) break;
    if (levelsTried >= 3) break;
  }
  return best;
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const T = buildMoveTables();
const P = buildPruneTables(T);
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = faceletToCubie(s);
  nodes = 0;
  const sol = solveCube(cube, 15, T, P);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'),
    sol ? sol.moves.map((m) => MOVE_NAME[m]).join(' ') + '\n' : '\n');
}
