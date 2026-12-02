// OP.GG 챔피언 통계(https://op.gg/ko/lol/champions)로 협곡 포지션별 티어를 갱신합니다. (Node 20+, 외부 패키지 없음)
// - 매주 목요일 GitHub Actions에서 실행 (수동 실행도 가능)
// - data/tiers.json 의 roles.top/jungle/mid/bot/support 만 바꾸고, 칼바람·증바람·템트리는 그대로 둡니다.
// - 읽기에 실패하거나 데이터가 너무 적으면 기존 파일을 건드리지 않습니다.
import fs from "node:fs/promises";

const DATA = new URL("../data/", import.meta.url);
const SRC = "https://op.gg/ko/lol/champions";
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", "accept-language": "ko-KR,ko;q=0.9" };
const LANE = { TOP: "top", JUNGLE: "jungle", MID: "mid", ADC: "bot", SUPPORT: "support" };
const r1 = v => Math.round(v * 10) / 10;
const kstToday = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
const readJSON = async (f, fb) => { try { return JSON.parse(await fs.readFile(new URL(f, DATA), "utf8")); } catch { return fb; } };

let html;
try {
  const r = await fetch(SRC, { headers: UA, redirect: "follow" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  html = await r.text();
} catch (e) {
  console.log(`OP.GG 읽기 실패 (${e.message}) → 기존 티어 유지`);
  process.exit(0);
}

const u = html.replaceAll('\\"', '"');
const re = /"key":"([^"]+)","name":"([^"]+)","image_url":"[^"]*","positionName":"(\w+)","positionWinRate":([\d.]+),"positionPickRate":([\d.]+),"positionBanRate":([\d.]+),"positionRoleRate":([\d.]+),"positionTierData":\{[^}]*\},"positionTier":(\d+),"positionRank":(\d+),"positionCounters":(\[[^\]]*\])/g;

// 챔피언 이름은 Data Dragon 한국어 이름으로 맞춥니다 (사이트의 다른 데이터와 일치하도록)
const auto = await readJSON("auto.json", {});
const byKey = new Map(), byName = new Map();
for (const c of auto.champions || []) { byKey.set(c.id.toLowerCase(), c.name); byName.set(c.name.replace(/\s/g, ""), c.name); }
const fix = (key, name) => byName.get(String(name).replace(/\s/g, "")) || byKey.get(String(key).toLowerCase()) || name;

const roles = { top: [], jungle: [], mid: [], bot: [], support: [] };
const seen = new Set();
for (const m of u.matchAll(re)) {
  const [, key, name, pos, wr, pick, ban, roleRate, tier, rank, ctr] = m;
  const lane = LANE[pos];
  if (!lane || seen.has(lane + key)) continue;
  seen.add(lane + key);
  let weak = [];
  try {
    weak = JSON.parse(ctr).filter(c => c.play > 0).slice(0, 3).map(c => ({ name: fix(c.key, c.name), wr: r1(c.win / c.play * 100) }));
  } catch {}
  roles[lane].push({ name: fix(key, name), key, tier: String(tier), rank: +rank, wr: r1(+wr), pick: r1(+pick), ban: r1(+ban), rr: Math.round(+roleRate * 100), counters: { weak } });
}

const total = Object.values(roles).reduce((n, a) => n + a.length, 0);
const thin = Object.entries(roles).filter(([, a]) => a.length < 15).map(([k]) => k);
if (total < 150 || thin.length) {
  console.log(`OP.GG 데이터가 예상보다 적어요 (총 ${total}개, 부족: ${thin.join(",") || "-"}) → 기존 티어 유지`);
  process.exit(0);
}
for (const a of Object.values(roles)) a.sort((x, y) => x.rank - y.rank);

const pm = html.match(/\\?"patch\\?":\\?"(\d+)\.(\d+)\\?"/);
const patch = pm ? `${+pm[1] + 10}.${pm[2].padStart(2, "0")}` : (auto.current && auto.current.num) || "";

const tiers = await readJSON("tiers.json", {});
Object.assign(tiers, {
  patch, elo: "에메랄드 이상", updated: kstToday(), tierScale: "opgg",
  source: "OP.GG", sourceUrl: SRC,
  counterSource: "OP.GG", counterSourceUrl: SRC
});
tiers.roles = { ...(tiers.roles || {}), ...roles };
await fs.writeFile(new URL("tiers.json", DATA), JSON.stringify(tiers) + "\n");
console.log(`OP.GG ${patch} 패치 티어 저장: ` + Object.entries(roles).map(([k, a]) => `${k} ${a.length}`).join(", "));
