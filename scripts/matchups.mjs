// OP.GG 카운터 페이지로 챔피언 1:1 맞대결 데이터를 모읍니다. (Node 20+, 외부 패키지 없음)
// - opgg.mjs 가 만든 data/tiers.json 의 협곡 포지션 목록(챔피언 key)을 사용합니다.
// - 챔피언·포지션마다: 상대 전체 목록(게임 수, 승률) + 가장 많이 만난 상대 DETAIL명의 상세 비교(라인킬·KDA·킬관여·피해량·첫 타워)
// - 결과: data/matchups.json  (실패한 챔피언은 지난주 데이터를 그대로 둡니다)
import fs from "node:fs/promises";

const DATA = new URL("../data/", import.meta.url);
const DETAIL = 5;          // 상세 비교를 저장할 상대 수 (게임 수 많은 순)
const GAP = 400;           // 요청 사이 간격(ms) — OP.GG에 부담을 주지 않도록 천천히
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", "accept-language": "ko-KR,ko;q=0.9" };
const POS = { top: "top", jungle: "jungle", mid: "mid", bot: "adc", support: "support" };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const kstToday = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
const readJSON = async (f, fb) => { try { return JSON.parse(await fs.readFile(new URL(f, DATA), "utf8")); } catch { return fb; } };

const tiers = await readJSON("tiers.json", null);
if (!tiers || tiers.tierScale !== "opgg") { console.log("OP.GG 티어 데이터가 없어 맞대결 수집을 건너뜁니다."); process.exit(0); }
const auto = await readJSON("auto.json", {});
const byKey = new Map((auto.champions || []).map(c => [c.id.toLowerCase(), c.name]));
const nameOf = (key, name) => byKey.get(String(key).toLowerCase()) || name;

async function page(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, redirect: "follow" });
      if (r.ok) return await r.text();
      if (r.status === 404) return null;
    } catch {}
    await sleep(2000 * (i + 1));
  }
  return null;
}

// 상대 목록: "data":[{"play":..,"win":..,"win_rate":..,"champion":{..,"name":..,"key":..}}, ...]
function opponents(html) {
  const u = html.replaceAll('\\"', '"');
  const i = u.indexOf('"data":[{"play":');
  if (i < 0) return [];
  let d = 0, j = i + 7;
  for (; j < u.length; j++) { const c = u[j]; if (c === "[") d++; else if (c === "]" && --d === 0) break; }
  try {
    return JSON.parse(u.slice(i + 7, j + 1)).filter(o => o.play > 0).map(o => [nameOf(o.champion.key, o.champion.name), o.play, Math.round(o.win / o.play * 1000) / 10, o.champion.key, o.champion.name]);
  } catch { return []; }
}

// 상세 비교: 왼쪽 값 | 항목 | 오른쪽 값
const num = s => {
  s = String(s).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').trim();
  let m = s.match(/^(\d+)'(\d+)"?$/); if (m) return +m[1] * 60 + +m[2];
  m = s.match(/^([\d.]+)\s*:\s*1$/); if (m) return +m[1];
  const v = parseFloat(s.replace(/[,%]/g, "")); return Number.isFinite(v) ? v : null;
};
const LABEL = { "라인킬 확률": "lk", "KDA": "kda", "킬 관여율": "kp", "챔피언에게 가한 피해량": "dmg", "라인 첫번째 타워를 파괴한 시간": "tw" };
function detail(html) {
  const re = /<span class="absolute bottom-3 left-0[^"]*">([^<]+)<\/span><span class="absolute bottom-3 left-1\/2[^"]*">([^<]+)<\/span><span class="absolute bottom-3 right-0[^"]*">([^<]+)<\/span>/g;
  const out = {};
  for (const m of html.matchAll(re)) { const k = LABEL[m[2].trim()]; if (k) out[k] = [num(m[1]), num(m[3])]; }
  return Object.keys(out).length >= 3 ? out : null;
}

const old = await readJSON("matchups.json", { lanes: {} });
const lanes = {};
let ok = 0, fail = 0, req = 0;
const t0 = Date.now();
for (const [lane, pos] of Object.entries(POS)) {
  lanes[lane] = {};
  for (const x of tiers.roles[lane] || []) {
    if (!x.key) continue;
    const base = `https://op.gg/ko/lol/champions/${x.key}/counters/${pos}`;
    const html = await page(base); req++; await sleep(GAP);
    const vs = html ? opponents(html) : [];
    if (!vs.length) { fail++; if (old.lanes?.[lane]?.[x.name]) lanes[lane][x.name] = old.lanes[lane][x.name]; continue; }
    const top = [...vs].sort((a, b) => b[1] - a[1]).slice(0, DETAIL);
    // 기본 페이지에 이미 나와 있는 상대(보라색 테두리 사진)는 다시 받지 않습니다
    const shown = (html.replaceAll('\\"', '"').match(/"alt":"([^"]+)","className":"h-16 w-16 rounded-full border-4 border-purple-500/) || [])[1];
    const d = {};
    for (const [n, , , key, raw] of top) {
      let h = html;
      if (shown !== raw) { h = await page(`${base}?target_champion=${key}`); req++; await sleep(GAP); }
      const det = h && detail(h);
      if (det) d[n] = det;
    }
    lanes[lane][x.name] = { vs: vs.map(v => v.slice(0, 3)), d };
    ok++;
  }
  console.log(`${lane}: ${Object.keys(lanes[lane]).length}명`);
}

if (ok < 100) { console.log(`맞대결 데이터가 너무 적어요 (성공 ${ok}, 실패 ${fail}) → 기존 파일 유지`); process.exit(0); }
await fs.writeFile(new URL("matchups.json", DATA), JSON.stringify({ patch: tiers.patch, updated: kstToday(), source: "OP.GG", detailTop: DETAIL, lanes }) + "\n");
console.log(`맞대결 저장: 성공 ${ok}, 실패 ${fail}, 요청 ${req}회, ${Math.round((Date.now() - t0) / 1000)}초`);
