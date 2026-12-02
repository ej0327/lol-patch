// 라이엇 공식 데이터로 사이트 데이터를 갱신합니다. (Node 20+, 외부 패키지 없음)
// - Data Dragon: 최신 게임 버전 → 현재 패치 번호, 챔피언 목록(한국어)
// - 공식 패치 노트 페이지: 새 패치 링크와 변경된 챔피언 이름
// - 공식 패치 일정 페이지: 다음 패치 날짜
import fs from "node:fs/promises";

const DATA = new URL("../data/", import.meta.url);
const UA = { "user-agent": "lol-patch-site updater (GitHub Actions)" };
const readJSON = async (f, fallback) => {
  try { return JSON.parse(await fs.readFile(new URL(f, DATA), "utf8")); } catch { return fallback; }
};
const writeJSON = (f, v) => fs.writeFile(new URL(f, DATA), JSON.stringify(v, null, 1) + "\n");
async function get(url, type = "json") {
  const r = await fetch(url, { headers: UA, redirect: "follow" });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return type === "json" ? r.json() : r.text();
}
const kstToday = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);

// 1) 현재 버전과 패치 번호 (게임 버전 16.23.x → 패치 26.23)
const versions = await get("https://ddragon.leagueoflegends.com/api/versions.json");
const version = versions[0];
const [maj, min] = version.split(".").map(Number);
const year = maj + 10;
const num = `${year}.${String(min).padStart(2, "0")}`;
const seq = year * 100 + min;
console.log(`Data Dragon ${version} → 패치 ${num}`);

// 2) 챔피언 목록 (검색용)
const champJson = await get(`https://ddragon.leagueoflegends.com/cdn/${version}/data/ko_KR/champion.json`);
const champions = Object.values(champJson.data)
  .map(c => ({ id: c.id, name: c.name, tags: c.tags }))
  .sort((a, b) => a.name.localeCompare(b.name, "ko"));

// 2-1) 아이템·룬·소환사 주문 영어→한국어 이름표 (빌드 표시용)
try {
  const G = (l, f) => get(`https://ddragon.leagueoflegends.com/cdn/${version}/data/${l}/${f}`);
  const [ie, ik, re, rk, se, sk] = await Promise.all([G("en_US", "item.json"), G("ko_KR", "item.json"), G("en_US", "runesReforged.json"), G("ko_KR", "runesReforged.json"), G("en_US", "summoner.json"), G("ko_KR", "summoner.json")]);
  const names = {}, tree = {};
  for (const id in ie.data) if (ik.data[id]) names[ie.data[id].name.toLowerCase()] = ik.data[id].name;
  re.forEach((t, i) => {
    names[t.name.toLowerCase()] = rk[i].name;
    t.slots.forEach((s, j) => s.runes.forEach((r, k) => { names[r.name.toLowerCase()] = rk[i].slots[j].runes[k].name; tree[r.name.toLowerCase()] = rk[i].name; }));
  });
  for (const id in se.data) names[se.data[id].name.toLowerCase()] = sk.data[id].name;
  await writeJSON("names.json", { version, names, tree });
  console.log(`이름표 ${Object.keys(names).length}개 저장`);
} catch (e) { console.log("이름표 만들기 실패:", e.message); }

// 2-2) 백과·사전용 데이터 (챔피언 스킬·능력치, 아이템, 룬, 소환사 주문) → data/dd/
try {
  const G = f => get(`https://ddragon.leagueoflegends.com/cdn/${version}/data/ko_KR/${f}`);
  const clean = h => String(h || "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<li>/gi, "\n· ").replace(/<\/(p|li|mainText|stats|passive|active|rules)>/gi, "\n")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  await fs.mkdir(new URL("dd/", DATA), { recursive: true });
  const DD = new URL("dd/", DATA);
  const put = (f, v) => fs.writeFile(new URL(f, DD), JSON.stringify(v) + "\n");

  const full = await G("championFull.json");
  const S = ["hp", "hpperlevel", "mp", "mpperlevel", "armor", "armorperlevel", "spellblock", "spellblockperlevel", "attackdamage", "attackdamageperlevel", "attackspeed", "attackspeedperlevel", "attackrange", "movespeed", "hpregen", "mpregen"];
  const champs = Object.values(full.data).map(c => ({
    id: c.id, name: c.name, title: c.title, tags: c.tags, partype: c.partype, info: c.info,
    stats: Object.fromEntries(S.map(k => [k, c.stats[k]])),
    passive: { name: c.passive.name, desc: clean(c.passive.description) },
    spells: c.spells.map((sp, i) => ({ key: "QWER"[i], name: sp.name, desc: clean(sp.description), cooldown: sp.cooldownBurn, cost: sp.costBurn, range: sp.rangeBurn, maxrank: sp.maxrank }))
  })).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  await put("champions.json", { version, champions: champs });

  const it = await G("item.json"), seenName = new Set(), items = [];
  for (const [id, x] of Object.entries(it.data).sort((a, b) => +a[0] - +b[0])) {
    if (!x.maps?.["11"] || x.gold?.purchasable === false || x.inStore === false || x.requiredChampion || x.requiredAlly || seenName.has(x.name) || +id >= 10000) continue;
    seenName.add(x.name);
    items.push({ id, name: x.name, plain: x.plaintext || "", desc: clean(x.description), gold: x.gold.total, sell: x.gold.sell, from: x.from || [], into: (x.into || []).filter(i => it.data[i]?.maps?.["11"]), tags: x.tags || [], depth: x.depth || 1 });
  }
  await put("items.json", { version, items });

  const rr = await G("runesReforged.json");
  await put("runes.json", { version, trees: rr.map(t => ({ id: t.id, key: t.key, name: t.name, slots: t.slots.map(s => s.runes.map(r => ({ id: r.id, name: r.name, desc: clean(r.shortDesc) }))) })) });

  const sm = await G("summoner.json");
  const spells = Object.values(sm.data).filter(s => s.modes?.includes("CLASSIC") || s.modes?.includes("ARAM")).map(s => ({ id: s.id, name: s.name, desc: clean(s.description), cooldown: s.cooldownBurn, level: s.summonerLevel, modes: s.modes })).sort((a, b) => a.level - b.level);
  await put("spells.json", { version, spells });
  console.log(`백과 데이터: 챔피언 ${champs.length}, 아이템 ${items.length}, 룬 계열 ${rr.length}, 주문 ${spells.length}`);
} catch (e) { console.log("백과 데이터 만들기 실패:", e.message); }

// 3) 패치 일정 갱신 (실패하면 기존 일정 유지)
const schedule = await readJSON("schedule.json", { patches: [] });
try {
  const html = await get(schedule.source || "https://support.riotgames.com/ko-kr/league-of-legends/gameplay/patch-schedule-league-of-legends", "text");
  const text = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
  const re = /(\d{2})\.(\d{2})\s+(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/g;
  const found = [];
  for (const m of text.matchAll(re)) {
    found.push({ num: `${m[1]}.${m[2]}`, date: `${m[3]}-${m[4].padStart(2, "0")}-${m[5].padStart(2, "0")}` });
  }
  const uniq = [...new Map(found.map(p => [p.num, p])).values()];
  if (uniq.length >= 5) {
    const merged = new Map(schedule.patches.map(p => [p.num, p]));
    for (const p of uniq) merged.set(p.num, p);
    schedule.patches = [...merged.values()].sort((a, b) => a.num.localeCompare(b.num, "en", { numeric: true }));
    console.log(`일정 ${uniq.length}건 확인`);
  } else console.log("일정 페이지에서 표를 찾지 못해 기존 일정을 유지합니다.");
} catch (e) { console.log("일정 페이지 읽기 실패:", e.message); }

// 4) 새 패치 감지
const manual = await readJSON("patches.json", []);
const auto = await readJSON("auto.json", {});
auto.patches ||= [];
const known = new Set([...manual, ...auto.patches].map(p => p.seq));
let newPatch = null;
if (!known.has(seq)) {
  const base = "https://www.leagueoflegends.com/ko-kr/news/game-updates/";
  const slugs = [`league-of-legends-patch-${year}-${min}-notes/`, `league-of-legends-patch-${year}-${String(min).padStart(2, "0")}-notes/`, `patch-${year}-${min}-notes/`];
  let url = null, html = "";
  for (const s of slugs) { try { html = await get(base + s, "text"); url = base + s; break; } catch {} }
  // 패치 노트 제목(h2~h4)에 나오는 챔피언 이름만 뽑습니다 (본문은 복사하지 않음)
  const heads = [...html.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/g)].map(m => m[1].replace(/<[^>]+>/g, "").trim());
  const names = new Set(champions.map(c => c.name));
  const changed = [...new Set(heads.filter(h => names.has(h)))];
  const sch = schedule.patches.find(p => p.num === num);
  newPatch = {
    num, seq, date: sch?.date || kstToday(),
    headline: changed.length ? `챔피언 ${changed.length}명 변경` : `${num} 패치 적용`,
    summary: url ? "자동으로 감지된 패치예요. 자세한 변경 수치는 공식 패치 노트에서 확인하세요." : "새 버전이 감지됐어요. 공식 패치 노트가 올라오면 링크가 추가돼요.",
    changed, url: url || base, auto: true
  };
  auto.patches.unshift(newPatch);
  console.log(`새 패치 ${num} 추가 (변경 챔피언 ${changed.length}명)`);
} else {
  // 링크를 못 찾았던 자동 패치는 다시 시도
  for (const p of auto.patches.filter(p => p.url?.endsWith("/game-updates/"))) {
    const [y, n] = p.num.split(".").map(Number);
    try { const u = `https://www.leagueoflegends.com/ko-kr/news/game-updates/league-of-legends-patch-${y}-${n}-notes/`; await get(u, "text"); p.url = u; p.summary = "자동으로 감지된 패치예요. 자세한 변경 수치는 공식 패치 노트에서 확인하세요."; } catch {}
  }
}
auto.patches = auto.patches.slice(0, 40);

// 5) 저장
Object.assign(auto, { version, current: { num, seq }, champions, checkedAt: new Date().toISOString() });
await writeJSON("auto.json", auto);
await writeJSON("schedule.json", schedule);

if (newPatch && process.env.GITHUB_OUTPUT) {
  const title = `롤 ${newPatch.num} 패치 적용`;
  const body = [`${newPatch.num} 패치가 감지됐어요.`, newPatch.changed.length ? `변경된 챔피언: ${newPatch.changed.join(", ")}` : "", `공식 패치 노트: ${newPatch.url}`, "", "협곡 티어는 매주 목요일 OP.GG 기준으로 자동 갱신돼요. 칼바람·증바람 티어와 템트리는 직접 갱신해야 해요."].filter(Boolean).join("\n");
  await fs.appendFile(process.env.GITHUB_OUTPUT, `new_patch=${newPatch.num}\ntitle=${title}\nbody<<EOF\n${body}\nEOF\n`);
}
