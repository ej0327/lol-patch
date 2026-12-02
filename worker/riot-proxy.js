// 롤 패치 알리미 전적·랭킹 서버 (Cloudflare Workers용, 무료 요금제로 충분)
// - 라이엇 API 키를 브라우저에 노출하지 않고 대신 요청해 줍니다.
// - 설정: Workers 설정 → 변수 및 비밀(Variables and Secrets)에 RIOT_KEY 를 "비밀(Secret)"로 추가
// - 허용 사이트: ALLOW 목록의 주소에서 온 요청만 받습니다.
//
// 주소
//   /summoner?name=이름&tag=KR1&region=kr   → 계정, 레벨, 솔로·자유 랭크, 최근 10게임 요약
//   /ranking?region=kr&queue=solo           → 챌린저 상위 30명 (1시간 캐시)

const ALLOW = ["https://ej0327.github.io"];
// 지역 코드 → [플랫폼 서버, 지역 묶음 서버]
const REG = {
  kr: ["kr", "asia"], jp: ["jp1", "asia"],
  na: ["na1", "americas"], br: ["br1", "americas"], lan: ["la1", "americas"], las: ["la2", "americas"],
  euw: ["euw1", "europe"], eune: ["eun1", "europe"], tr: ["tr1", "europe"], ru: ["ru", "europe"], me: ["me1", "europe"],
  oce: ["oc1", "sea"], sg: ["sg2", "sea"], tw: ["tw2", "sea"], vn: ["vn2", "sea"],
};
const ACCOUNT_HOST = { asia: "asia", americas: "americas", europe: "europe", sea: "asia" };

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get("origin") || "";
    const cors = {
      "access-control-allow-origin": ALLOW.includes(origin) ? origin : ALLOW[0],
      "access-control-allow-methods": "GET, OPTIONS",
      "vary": "origin",
    };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    const json = (body, status = 200, maxAge = 60) => new Response(JSON.stringify(body), {
      status, headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${maxAge}` },
    });
    if (!env.RIOT_KEY) return json({ error: "서버에 라이엇 API 키(RIOT_KEY)가 설정되지 않았어요." }, 500, 0);

    const url = new URL(req.url);
    const cache = caches.default;
    const cacheKey = new Request(url.toString(), { method: "GET" });
    const hit = await cache.match(cacheKey);
    if (hit) { const r = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors)) r.headers.set(k, v); return r; }

    const riot = async (host, path) => {
      const r = await fetch(`https://${host}.api.riotgames.com${path}`, { headers: { "X-Riot-Token": env.RIOT_KEY } });
      if (r.status === 404) return null;
      if (r.status === 429) throw Object.assign(new Error("요청이 많아 잠시 막혔어요. 1~2분 뒤에 다시 시도해 주세요."), { status: 429 });
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error("라이엇 API 키가 만료됐거나 잘못됐어요."), { status: 502 });
      if (!r.ok) throw Object.assign(new Error(`라이엇 서버 오류 (${r.status})`), { status: 502 });
      return r.json();
    };

    try {
      const region = (url.searchParams.get("region") || "kr").toLowerCase();
      const R = REG[region];
      if (!R) return json({ error: "지원하지 않는 지역이에요." }, 400, 0);
      const [platform, cluster] = R;
      let res, maxAge = 60;

      if (url.pathname === "/summoner") {
        const name = (url.searchParams.get("name") || "").trim(), tag = (url.searchParams.get("tag") || "").trim();
        if (!name || !tag) return json({ error: "이름과 태그를 모두 넣어 주세요." }, 400, 0);
        const acc = await riot(ACCOUNT_HOST[cluster], `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`);
        if (!acc) return json({ error: "플레이어를 찾지 못했어요. 이름과 태그를 확인해 주세요." }, 404, 30);
        const [sum, leagues, ids] = await Promise.all([
          riot(platform, `/lol/summoner/v4/summoners/by-puuid/${acc.puuid}`),
          riot(platform, `/lol/league/v4/entries/by-puuid/${acc.puuid}`),
          riot(cluster, `/lol/match/v5/matches/by-puuid/${acc.puuid}/ids?start=0&count=10`),
        ]);
        const matches = (await Promise.all((ids || []).map(id => riot(cluster, `/lol/match/v5/matches/${id}`).catch(() => null)))).filter(Boolean).map(m => {
          const i = m.info, p = i.participants.find(x => x.puuid === acc.puuid) || {};
          const team = i.participants.filter(x => x.teamId === p.teamId);
          const teamKills = team.reduce((a, x) => a + (x.kills || 0), 0);
          return {
            id: m.metadata.matchId, queue: i.queueId, mode: i.gameMode, start: i.gameStartTimestamp, duration: i.gameDuration,
            remake: (i.gameDuration || 0) < 300, win: !!p.win, champion: p.championName, champLevel: p.champLevel, position: p.teamPosition,
            k: p.kills, d: p.deaths, a: p.assists, cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0),
            damage: p.totalDamageDealtToChampions, vision: p.visionScore, gold: p.goldEarned,
            kp: teamKills ? Math.round(((p.kills || 0) + (p.assists || 0)) / teamKills * 100) : 0,
            items: [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6], spells: [p.summoner1Id, p.summoner2Id],
            keystone: p.perks?.styles?.[0]?.selections?.[0]?.perk, subStyle: p.perks?.styles?.[1]?.style,
            team: i.participants.map(x => ({ name: x.riotIdGameName, tag: x.riotIdTagline, champion: x.championName, teamId: x.teamId, me: x.puuid === acc.puuid })),
          };
        });
        res = {
          name: acc.gameName, tag: acc.tagLine, region, level: sum?.summonerLevel, icon: sum?.profileIconId,
          leagues: (leagues || []).map(l => ({ queue: l.queueType, tier: l.tier, rank: l.rank, lp: l.leaguePoints, wins: l.wins, losses: l.losses })),
          matches, fetchedAt: Date.now(),
        };
      } else if (url.pathname === "/ranking") {
        const q = url.searchParams.get("queue") === "flex" ? "RANKED_FLEX_SR" : "RANKED_SOLO_5x5";
        const lg = await riot(platform, `/lol/league/v4/challengerleagues/by-queue/${q}`);
        const top = (lg?.entries || []).sort((a, b) => b.leaguePoints - a.leaguePoints).slice(0, 30);
        const names = await Promise.all(top.map(e => e.puuid ? riot(ACCOUNT_HOST[cluster], `/riot/account/v1/accounts/by-puuid/${e.puuid}`).catch(() => null) : null));
        res = { region, queue: q, entries: top.map((e, i) => ({ rank: i + 1, name: names[i]?.gameName || "", tag: names[i]?.tagLine || "", lp: e.leaguePoints, wins: e.wins, losses: e.losses })), fetchedAt: Date.now() };
        maxAge = 3600;
      } else {
        return json({ ok: true, routes: ["/summoner", "/ranking"] }, 200, 0);
      }
      const out = json(res, 200, maxAge);
      ctx.waitUntil(cache.put(cacheKey, out.clone()));
      return out;
    } catch (e) {
      return json({ error: e.message || "알 수 없는 오류" }, e.status || 500, 0);
    }
  },
};
