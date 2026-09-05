import * as cheerio from "cheerio";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36";

const RAINHA_LOGIN_EMAIL = process.env.RAINHA_LOGIN_EMAIL || "fabriciomdasilva8@gmail.com";
const RAINHA_LOGIN_PASSWORD = process.env.RAINHA_LOGIN_PASSWORD || "Carol2018*";
const RAINHA_BASE_URL = "https://rainhadoslot.bet";
const FP_BASE_URL = "https://www.grupofpsinais.io";
const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const SNAPSHOT_RETENTION_MS = 48 * 60 * 60 * 1000;

let rainhaCookies = null;
let rainhaLoginPromise = null;

const SITES = [
  {
    nome: "Rainha PG Soft",
    url: `${RAINHA_BASE_URL}/api/signals/pg-soft`,
    parser: extrairRainhaApi,
    group: "Rainha do Slot",
    defaultProvider: "PG Soft",
    requiresLogin: true,
  },
  {
    nome: "Rainha Pragmatic",
    url: `${RAINHA_BASE_URL}/api/signals/pragmatic-play`,
    parser: extrairRainhaApi,
    group: "Rainha do Slot",
    defaultProvider: "Pragmatic Play",
    requiresLogin: true,
  },
  {
    nome: "Rainha TaDa",
    url: `${RAINHA_BASE_URL}/api/signals/tada-gaming`,
    parser: extrairRainhaApi,
    group: "Rainha do Slot",
    defaultProvider: "TaDa Games",
    requiresLogin: true,
  },
  {
    nome: "Rainha WG",
    url: `${RAINHA_BASE_URL}/api/signals/wg`,
    parser: extrairRainhaApi,
    group: "Rainha do Slot",
    defaultProvider: "WG Games",
    requiresLogin: true,
  },
  {
    nome: "Rainha CP Games",
    url: `${RAINHA_BASE_URL}/api/signals/cp-games`,
    parser: extrairRainhaApi,
    group: "Rainha do Slot",
    defaultProvider: "CP Games",
    requiresLogin: true,
  },
  {
    nome: "FP PG Soft",
    url: `${FP_BASE_URL}/pg-soft`,
    parser: extrairFp,
    group: "Grupo FP Sinais",
    defaultProvider: "PG Soft",
  },
  {
    nome: "FP Pragmatic",
    url: `${FP_BASE_URL}/pragmatic`,
    parser: extrairFp,
    group: "Grupo FP Sinais",
    defaultProvider: "Pragmatic Play",
  },
  {
    nome: "FP WG",
    url: `${FP_BASE_URL}/wg-games`,
    parser: extrairFp,
    group: "Grupo FP Sinais",
    defaultProvider: "WG Games",
  },
  {
    nome: "FP TaDa",
    url: `${FP_BASE_URL}/tada-gaming`,
    parser: extrairFp,
    group: "Grupo FP Sinais",
    defaultProvider: "TaDa Games",
  },
];

export default async function handler(request) {
  try {
    const requestUrl = request?.url ? new URL(request.url) : null;
    const persistSnapshot = requestUrl?.searchParams.get("persist") === "1";
    const snapshotTarget = requestUrl?.searchParams.get("snapshot_at") || null;
    const resultados = await Promise.all(
      SITES.map(async (site) => {
        try {
          const cookie = site.requiresLogin ? await getRainhaCookie() : null;
          const payload = site.url.includes("/api/") ? await baixarJson(site.url, cookie) : await baixar(site.url, cookie);
          const jogos = await site.parser(payload, site);
          const tempoAtualizacao = extrairTempoAtualizacao(payload, site);
          return { site, jogos, tempoAtualizacao };
        } catch (error) {
          console.error(`Erro ao processar ${site.nome}:`, error.message);
          return { site, jogos: [], tempoAtualizacao: null };
        }
      })
    );

    const jogos = resultados.flatMap((resultado) => resultado.jogos);
    await salvarSnapshotsSupabase(jogos, persistSnapshot ? snapshotTarget : null);
    const analise = await analisarJogos(jogos);
    const temposAtualizacao = consolidarTemposAtualizacao(resultados);
    const plataformasFp = await buscarPlataformasFp();
    const grupos = [...new Set(SITES.map((site) => site.group))];
    
    // Group by site and manufacturer for better categorization
    const porSite = Object.fromEntries(
      grupos.map((group) => {
        const jogosPorGrupo = jogos.filter((jogo) => jogo.site === group);
        
        // Group providers inside each source so every manufacturer can appear in the UI.
        if (group === "Grupo FP Sinais" || group === "Rainha do Slot") {
          const subgrupos = new Map();
          jogosPorGrupo.forEach(jogo => {
            const fab = jogo.fabricante || "Outros";
            if (!subgrupos.has(fab)) {
              subgrupos.set(fab, []);
            }
            subgrupos.get(fab).push(jogo);
          });
          
          // Return top 25 per manufacturer
          const resultado = {};
          subgrupos.forEach((jogosSubgrupo, fab) => {
            resultado[fab] = melhores(jogosSubgrupo, 25);
          });
          
          return [group, resultado];
        } else {
          return [group, melhores(jogosPorGrupo, 25)];
        }
      })
    );

    return Response.json({
      atualizado_em: new Date().toISOString(),
      tempos_atualizacao: temposAtualizacao,
      plataformas_fp: plataformasFp,
      total: jogos.length,
      melhor: prepararSaida(melhorJogo(jogos)),
      analise,
      porSite: Object.fromEntries(
        Object.entries(porSite).map(([site, jogosSite]) => {
          if (typeof jogosSite === "object" && !Array.isArray(jogosSite)) {
            // Handle manufacturer subcategories
            return [site, Object.fromEntries(
              Object.entries(jogosSite).map(([fab, jogos]) => [fab, jogos.map(prepararSaida)])
            )];
          } else {
            // Handle regular arrays
            return [site, Array.isArray(jogosSite) ? jogosSite.map(prepararSaida) : []];
          }
        })
      ),
    });
  } catch (error) {
    console.error("Erro geral:", error);
    return Response.json({ error: error.message }, { status: 500 });
  }
}

async function analisarJogos(jogos) {
  const current = jogos.filter(
    (jogo) => /pg/i.test(jogo.fabricante || "") && Number(jogo.distribuicao || 0) > 0
  );
  let storedRows = [];

  if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const response = await fetch(
        `${SUPABASE_URL}/rest/v1/game_snapshots?provider=eq.PG%20Soft&select=source,provider,game_name,history`,
        {
          headers: {
            apikey: SUPABASE_SERVICE_ROLE_KEY,
            authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
        }
      );
      if (response.ok) storedRows = await response.json();
    } catch (error) {
      console.error("Erro ao consultar histórico para análise:", error.message);
    }
  }

  const historyByKey = new Map();
  for (const row of storedRows) {
    historyByKey.set(snapshotKey(row.source, row.provider, row.game_name), Array.isArray(row.history) ? row.history : []);
  }

  const grouped = new Map();
  for (const jogo of current) {
    const provider = jogo.fabricante || "Outros";
    const key = `${provider}|${String(jogo.nome || "").trim().toLowerCase()}`;
    const existing = grouped.get(key);
    if (!existing || currentStrength(jogo) > currentStrength(existing)) {
      grouped.set(key, { ...jogo, provider });
    }
  }

  const candidates = Array.from(grouped.values()).map((jogo) => {
    const provider = jogo.fabricante || "Outros";
    const matchingRows = storedRows.filter(
      (row) => snapshotKey(row.provider, "", row.game_name) === snapshotKey(provider, "", jogo.nome)
    );
    const history = matchingRows.flatMap((row) => Array.isArray(row.history) ? row.history : [])
      .sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at));
    const recent = history.slice(-24);
    const today = history.filter((item) => isTodayInSaoPaulo(item.captured_at));
    const averageDistribution = average(recent.map((item) => item.distribuicao));
    const averageMinimum = average(recent.map((item) => item.minima));
    const averageMaximum = average(recent.map((item) => item.maxima));
    const volatility = standardDeviation(recent.map((item) => item.distribuicao));
    const stability = recent.length ? clamp(100 - volatility * 5) : 50;
    const trend = recent.length > 1 ? number(jogo.distribuicao) - number(recent[0].distribuicao) : 0;
    const trendScore = clamp(50 + trend * 2);
    const persistence = clamp((recent.length / 24) * 100);
    const corroboration = new Set(matchingRows.map((row) => row.source)).size > 1 ? 100 : 0;
    const distribution = number(jogo.distribuicao);
    const minimum = number(jogo.aposta_minima);
    const maximum = number(jogo.aposta_maxima);
    const betStrength = Math.max(minimum, maximum);
    const score = Math.round(
      distribution * 0.35 +
      betStrength * 0.2 +
      (averageDistribution || distribution) * 0.18 +
      stability * 0.12 +
      trendScore * 0.08 +
      corroboration * 0.07
    );

    return {
      ...jogo,
      source: "Negão AI",
      sourceCode: /rainha/i.test(jogo.site) ? "R" : "F",
      provider,
      distribution,
      minimum,
      maximum,
      score: clamp(Math.round(score)),
      confidence: calculateConfidence({ recentCount: recent.length, todayCount: today.length, corroboration, volatility }),
      appearances: recent.length,
      todayAppearances: today.length,
      averageDistribution: Math.round(averageDistribution),
      stability: Math.round(stability),
      trend: Math.round(trend),
      reason: buildAnalysisReason({ distribution, minimum, maximum, averageDistribution, appearances: recent.length, sourceCount: matchingRows.length, stability, trend }),
      history,
    };
  });

  const eligible = candidates.filter(
    (game) =>
      /pg/i.test(game.provider) &&
      game.distribution > 90 &&
      (game.minimum > 85 || game.maximum > 85)
  );
  const now = [...eligible].sort(compareAnalysis).slice(0, 5);
  const today = [...eligible]
    .sort((a, b) => (b.todayAppearances - a.todayAppearances) || compareAnalysis(a, b))
    .slice(0, 5);

  return {
    now,
    day: today,
    nowNote: storedRows.length ? "PG Soft atual + últimas 24 medições · índice e confiança" : "Dados atuais; histórico ainda iniciando",
    dayNote: storedRows.length ? "PG Soft · medições do dia, estabilidade e recorrência" : "O ranking diário aparece após as primeiras medições",
  };
}

function compareAnalysis(a, b) {
  return b.score - a.score || b.distribution - a.distribution || b.minimum - a.minimum;
}

function buildAnalysisReason({ distribution, minimum, maximum, averageDistribution, appearances, sourceCount, stability, trend }) {
  const reasons = [`distribuição atual ${distribution}%`];
  if (minimum > 85) reasons.push(`mínima forte ${minimum}%`);
  if (maximum > 85) reasons.push(`máxima forte ${maximum}%`);
  if (averageDistribution) reasons.push(`média histórica ${averageDistribution}%`);
  if (stability >= 75) reasons.push(`estabilidade ${Math.round(stability)}%`);
  if (trend >= 3) reasons.push(`tendência +${Math.round(trend)} pontos`);
  if (appearances >= 3) reasons.push(`${appearances} medições acumuladas`);
  if (sourceCount > 1) reasons.push("confirmação cruzada");
  return reasons.join(" · ");
}

function currentStrength(jogo) {
  return number(jogo.distribuicao) * 0.55 + Math.max(number(jogo.aposta_minima), number(jogo.aposta_maxima)) * 0.45;
}

function calculateConfidence({ recentCount, todayCount, corroboration, volatility }) {
  return clamp(Math.round(
    Math.min(55, recentCount * 3) +
    Math.min(25, todayCount * 4) +
    corroboration * 0.15 +
    Math.max(0, 20 - volatility * 2)
  ));
}

function standardDeviation(values) {
  const valid = values.map(Number).filter(Number.isFinite);
  if (valid.length < 2) return 0;
  const mean = valid.reduce((sum, value) => sum + value, 0) / valid.length;
  return Math.sqrt(valid.reduce((sum, value) => sum + (value - mean) ** 2, 0) / valid.length);
}

function isTodayInSaoPaulo(value) {
  if (!value) return false;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const itemDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(value));
  return today === itemDay;
}

function clamp(value) {
  return Math.max(0, Math.min(100, Number(value) || 0));
}

function average(values) {
  const valid = values.map(Number).filter(Number.isFinite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 0;
}

function number(value) {
  return Number(value || 0) || 0;
}

async function salvarSnapshotsSupabase(jogos, snapshotTarget) {
  const jogosComAltaDistribuicao = jogos.filter(
    (jogo) =>
      /pg/i.test(jogo.fabricante || "") &&
      Number(jogo.distribuicao || 0) > 90 &&
      (Number(jogo.aposta_minima || 0) > 85 || Number(jogo.aposta_maxima || 0) > 85)
  );

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !jogosComAltaDistribuicao.length || !snapshotTarget) return;

  try {
    const existingResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/game_snapshots?select=source,provider,game_name,captured_at,history`,
      {
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
      }
    );
    if (!existingResponse.ok) {
      throw new Error(`Supabase respondeu HTTP ${existingResponse.status} ao consultar histórico`);
    }

    const existingRows = await existingResponse.json();
    const existingByKey = new Map(
      existingRows.map((row) => [snapshotKey(row.source, row.provider, row.game_name), row])
    );
    const grouped = new Map();
    for (const jogo of jogosComAltaDistribuicao) {
      const groupKey = `${jogo.site}:${jogo.fabricante || "Outros"}`;
      if (!grouped.has(groupKey)) grouped.set(groupKey, []);
      grouped.get(groupKey).push(jogo);
    }

    const rows = [];
    const targetMs = Date.parse(snapshotTarget);
    if (!Number.isFinite(targetMs)) return;
    if (targetMs > Date.now()) await esperar(targetMs - Date.now());
    const capturedAt = new Date(Math.max(targetMs, Date.now())).toISOString();
    const capturedAtMs = Date.parse(capturedAt);
    for (const group of grouped.values()) {
      const ordered = [...group].sort((a, b) =>
        Number(b.distribuicao || 0) - Number(a.distribuicao || 0) ||
        Number(b.aposta_minima || 0) - Number(a.aposta_minima || 0)
      );

      ordered.forEach((jogo, index) => {
        const provider = jogo.fabricante || "Outros";
        const key = snapshotKey(jogo.site, provider, jogo.nome);
        const previous = existingByKey.get(key);
        const previousHistory = Array.isArray(previous?.history) ? previous.history : [];
        const previousAt = previousHistory.length
          ? Date.parse(previousHistory[previousHistory.length - 1]?.captured_at)
          : Date.parse(previous?.captured_at);

        if (Number.isFinite(previousAt) && capturedAtMs - previousAt < SNAPSHOT_INTERVAL_MS) return;

        const intervalStart = Number.isFinite(previousAt)
          ? new Date(previousAt).toISOString()
          : capturedAt;
        const history = [
          ...previousHistory,
          {
            captured_at: capturedAt,
            data: new Date(capturedAt).toLocaleDateString("pt-BR"),
            intervalo: `${formatSnapshotTime(intervalStart)} a ${formatSnapshotTime(capturedAt)}`,
            distribuicao: jogo.distribuicao ?? null,
            minima: jogo.aposta_minima ?? null,
            padrao: jogo.aposta_padrao ?? null,
            maxima: jogo.aposta_maxima ?? null,
            ranking: index + 1,
          },
        ].filter((item) => capturedAtMs - Date.parse(item.captured_at) <= SNAPSHOT_RETENTION_MS);

        rows.push({
          captured_at: capturedAt,
          source: jogo.site,
          provider,
          game_name: jogo.nome,
          distribution: jogo.distribuicao ?? null,
          minimum_bet: jogo.aposta_minima ?? null,
          standard_bet: jogo.aposta_padrao ?? null,
          maximum_bet: jogo.aposta_maxima ?? null,
          ranking: index + 1,
          history,
          raw_data: jogo,
        });
      });
    }

    if (!rows.length) return;

    const response = await fetch(
      `${SUPABASE_URL}/rest/v1/game_snapshots?on_conflict=source,provider,game_name`,
      {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "content-type": "application/json",
        prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(rows),
      }
    );

    if (!response.ok) {
      throw new Error(`Supabase respondeu HTTP ${response.status}: ${await response.text()}`);
    }
  } catch (error) {
    console.error("Erro ao salvar snapshots no Supabase:", error.message);
  }
}

function snapshotKey(source, provider, gameName) {
  return `${source}|${provider || "Outros"}|${String(gameName || "").trim().toLowerCase()}`;
}

function formatSnapshotTime(value) {
  return new Date(value).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function esperar(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, durationMs)));
}

async function buscarPlataformasFp() {
  try {
    const html = await baixar(`${FP_BASE_URL}/`);
    return extrairPlataformasFp(html);
  } catch (error) {
    console.error("Erro ao buscar plataformas FP:", error.message);
    return [];
  }
}

function extrairPlataformasFp(html) {
  const $ = cheerio.load(html);
  const plataformas = [];
  const vistos = new Set();

  $("a").each((_, link) => {
    const $link = $(link);
    const href = $link.attr("href") || "";
    const text = limparTexto($link.text());
    const img = $link.find("img").first();
    const src = img.attr("src") || img.attr("srcset") || "";
    const imageUrl = normalizarNextImageUrl(src, FP_BASE_URL);
    const alt = limparTexto(img.attr("alt") || "");
    const isPlatformCard = $link.attr("class")?.includes("transition-transform") && imageUrl.includes("imagedelivery.net");

    if (!isPlatformCard || !href || !imageUrl || text.includes("Aposta Mínima")) return;
    const key = `${href}:${imageUrl}`;
    if (vistos.has(key)) return;
    vistos.add(key);

    plataformas.push({
      nome: alt || extrairNomePlataforma(href),
      url: new URL(href, FP_BASE_URL).toString(),
      imagem_url: imageUrl,
    });
  });

  return plataformas.slice(0, 16);
}

function normalizarNextImageUrl(value, baseUrl) {
  if (!value) return "";
  const first = String(value).split(",")[0].trim().split(" ")[0];

  try {
    const absolute = new URL(first, baseUrl);
    const nestedUrl = absolute.searchParams.get("url");
    if (nestedUrl) return new URL(decodeURIComponent(nestedUrl), baseUrl).toString();
    return absolute.toString();
  } catch {
    return "";
  }
}

function extrairNomePlataforma(href) {
  try {
    const host = new URL(href).hostname.replace(/^www\./, "");
    return host.split(".")[0].replace(/[-_]/g, " ");
  } catch {
    return "Plataforma";
  }
}

function consolidarTemposAtualizacao(resultados) {
  const tempos = {
    rainha: null,
    fp: null,
  };

  for (const resultado of resultados) {
    if (!resultado?.tempoAtualizacao) continue;
    if (resultado.site?.group === "Rainha do Slot" && !tempos.rainha) {
      tempos.rainha = resultado.tempoAtualizacao;
    }
    if (resultado.site?.group === "Grupo FP Sinais" && !tempos.fp) {
      tempos.fp = resultado.tempoAtualizacao;
    }
  }

  return tempos;
}

function extrairTempoAtualizacao(payload, site) {
  if (!payload) return null;

  const tempoPorMetadados = extrairTempoPorMetadados(payload, site);
  if (tempoPorMetadados) return tempoPorMetadados;

  const textos = typeof payload === "string"
    ? [payload]
    : coletarTextos(payload);

  for (const texto of textos) {
    const tempo = buscarTempoAtualizacao(texto);
    if (tempo) return tempo;
  }

  return null;
}

function extrairTempoPorMetadados(payload, site) {
  if (!payload || typeof payload !== "object") return null;

  const nextUpdate = Number(payload.next_update);
  const serverTime = Number(payload.server_time);
  if (!Number.isFinite(nextUpdate) || !Number.isFinite(serverTime)) return null;

  const remaining = Math.max(0, Math.floor(nextUpdate - serverTime));
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  const provider = site?.defaultProvider ? getProviderShortLabel(site.defaultProvider) : "";
  const tempo = minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds} segundos`;
  return provider ? `${provider} - Atualização em ${tempo}` : `Atualização em ${tempo}`;
}

function getProviderShortLabel(provider) {
  const text = String(provider || "");
  if (/pg/i.test(text)) return "PG Soft";
  if (/pragmatic/i.test(text)) return "Pragmatic";
  if (/tada/i.test(text)) return "TaDa";
  if (/\bwg\b/i.test(text)) return "WG";
  if (/\bcp\b/i.test(text)) return "CP Games";
  return text;
}

function coletarTextos(value, textos = []) {
  if (textos.length > 80) return textos;
  if (value == null) return textos;

  if (typeof value === "string" || typeof value === "number") {
    textos.push(String(value));
    return textos;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => coletarTextos(item, textos));
    return textos;
  }

  if (typeof value === "object") {
    Object.entries(value).forEach(([key, item]) => {
      if (/tempo|time|timer|atual|update|refresh|next|prox/i.test(key)) textos.push(String(item ?? ""));
      coletarTextos(item, textos);
    });
  }

  return textos;
}

function buscarTempoAtualizacao(texto) {
  const clean = limparTexto(String(texto || "").replace(/<[^>]+>/g, " "));
  if (!clean) return null;

  const labelled = clean.match(/Pr[oó]xima\s+Atualiza(?:ç[aã]o|cao)[^:]*:\s*(?<time>\d{1,2}:\d{2}\s*m?|\d{1,2}\s*min(?:uto)?s?)/i);
  if (labelled?.groups?.time) return normalizarTempoSite(labelled.groups.time);

  const rainhaFormat = clean.match(/Atualiza(?:ç[aã]o|cao)\s+em\s+(?<time>\d{1,2}\s*m(?:in)?(?:\s*\d{1,2}\s*s)?|\d{1,2}:\d{2}\s*m?)/i);
  if (rainhaFormat?.groups?.time) return normalizarTempoSite(rainhaFormat.groups.time);

  const nearby = clean.match(/(?:sinais|atualiza(?:ç[aã]o|cao)|update|refresh).{0,80}?(?<time>\d{1,2}:\d{2}\s*m?)/i);
  if (nearby?.groups?.time) return normalizarTempoSite(nearby.groups.time);

  return null;
}

function normalizarTempoSite(value) {
  return limparTexto(String(value || "").replace(/\s+/g, " "));
}

async function baixar(url, cookie) {
  const headers = {
    "user-agent": USER_AGENT,
    "accept-language": "pt-BR,pt;q=0.9",
  };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`Falha ao baixar ${url}: ${response.status}`);
  return response.text();
}

async function baixarJson(url, cookie) {
  const headers = {
    "user-agent": USER_AGENT,
    "accept": "application/json",
    "accept-language": "pt-BR,pt;q=0.9",
    "referer": RAINHA_BASE_URL + "/",
  };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`Falha ao baixar ${url}: ${response.status}`);
  return response.json();
}

async function getRainhaCookie() {
  if (rainhaCookies) return rainhaCookies;
  if (rainhaLoginPromise) return rainhaLoginPromise;
  rainhaLoginPromise = loginRainha().finally(() => {
    rainhaLoginPromise = null;
  });
  return rainhaLoginPromise;
}

function parseSetCookie(raw) {
  if (!raw) return null;
  const entries = Array.isArray(raw) ? raw : String(raw).split(/,(?=[^\s][^=]+=)/g);
  return entries
    .map((entry) => entry.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
}

async function loginRainha() {
  if (!RAINHA_LOGIN_EMAIL || !RAINHA_LOGIN_PASSWORD) {
    throw new Error("Credenciais Rainha não fornecidas em RAINHA_LOGIN_EMAIL/RAINHA_LOGIN_PASSWORD");
  }

  const response = await fetch(`${RAINHA_BASE_URL}/api/login`, {
    method: "POST",
    headers: {
      "user-agent": USER_AGENT,
      "accept": "application/json, text/plain, */*",
      "accept-language": "pt-BR,pt;q=0.9",
      "content-type": "application/json",
      "referer": RAINHA_BASE_URL + "/",
    },
    body: JSON.stringify({
      email: RAINHA_LOGIN_EMAIL,
      password: RAINHA_LOGIN_PASSWORD,
      turnstile_token: "",
    }),
  });

  if (!response.ok) throw new Error(`Falha no login Rainha: ${response.status}`);
  const data = await response.json();
  if (!data.user && !data.success) {
    throw new Error(`Login Rainha falhou: ${data.error?.message || data.message || "erro desconhecido"}`);
  }

  let cookies = null;
  if (typeof response.headers.get === "function") {
    const rawHeader = response.headers.get("set-cookie");
    cookies = parseSetCookie(rawHeader);
  }

  if ((!cookies || !cookies.length) && typeof response.headers.raw === "function") {
    const rawHeaders = response.headers.raw();
    cookies = parseSetCookie(rawHeaders["set-cookie"] || []);
  }

  if (!cookies) throw new Error("Não foi possível obter cookies de login Rainha");
  rainhaCookies = cookies;
  return cookies;
}

function normalizeProviderName(value) {
  const text = String(value || "").trim();
  const lower = text.toLowerCase();
  if (!lower) return null;
  if (lower.includes("pg")) return "PG Soft";
  if (lower.includes("pragmatic")) return "Pragmatic Play";
  if (lower.includes("wg")) return "WG Games";
  if (lower.includes("tada")) return "TaDa Games";
  if (lower.includes("cp")) return "CP Games";
  return text;
}

function extrairRainhaApi(data, site) {
  const provider = site.defaultProvider;
  const jogos = [...(data?.gamesNormal || []), ...(data?.gamesVip || [])]
    .map((jogo) => {
      const nome = limparTexto(jogo.nome || jogo.name);
      if (!nome) return null;
      const imagem = jogo.cover_url || jogo.thumb_url || null;
      return {
        site: site.group,
        nome,
        fabricante: provider || normalizeProviderName(jogo.provider),
        aposta_minima: parseFloatTexto(jogo.min),
        aposta_padrao: parseFloatTexto(jogo.default),
        aposta_maxima: parseFloatTexto(jogo.max),
        distribuicao: parseFloatTexto(jogo.distribution),
        imagem_url: imagem ? new URL(imagem, RAINHA_BASE_URL).toString() : null,
      };
    })
    .filter(Boolean);

  return removerDuplicados(jogos);
}

function buscarProvider(fragment) {
  if (!fragment) return null;
  const patterns = [
    /\\"(?:fabricante|provedor|provider|fornecedor|brand)\\"\s*:\s*\\"(?<value>.*?)\\"/i,
    /"(?:fabricante|provedor|provider|fornecedor|brand)"\s*:\s*"(?<value>.*?)"/i,
    /"categoriaJogo"\s*:\s*"(?<value>.*?)"/i,
    /"categoria"\s*:\s*"(?<value>.*?)"/i,
    /(?:fabricante|provedor|provider|fornecedor|brand)[^>]*>\s*(?<value>PG Soft|Pragmatic Play|Pragmatic|WG Games|TaDa Games|Tada Games|WG|TaDa|PG)\s*</i,
    /(?<value>PG Soft|Pragmatic Play|Pragmatic|WG Games|TaDa Games|Tada Games)\s*[-–—]\s*Atualiza/i,
  ];

  for (const pattern of patterns) {
    const match = fragment.match(pattern);
    if (match?.groups?.value) return normalizeProviderName(match.groups.value);
  }

  return null;
}

function extrairProviderRainha($, html) {
  const activeText = $('[class*=active], .selected').text();
  return buscarProvider(activeText) || buscarProvider(html);
}

function extrairRainha(html, site) {
  const $ = cheerio.load(html);
  const provider = site.defaultProvider || extrairProviderRainha($, html);
  const jogos = [];

  $("h3[data-name], h3.game-title, h3").each((_, titulo) => {
    const $titulo = $(titulo);
    const nome = limparTexto($titulo.attr("data-name") || $titulo.text());
    if (!nome) return;

    let card = $titulo;
    for (let i = 0; i < 6; i += 1) {
      card = card.parent();
      const texto = limparTexto(card.text());
      if (texto.includes("Aposta Mínima") || texto.includes("Aposta Minima")) break;
    }

    const texto = limparTexto(card.text());
    const apostaMinima = parseFloatTexto(buscarRotulo(texto, ["Aposta Mínima", "Aposta Minima"]));
    if (apostaMinima == null) return;

    // Tentar extrair imagem por vários locais: <img>, srcset, <source>, style background, data-attrs
    let src = null;
    const img = card.find("img").first();
    if (img && img.length) {
      src = img.attr("src") || img.attr("data-src") || img.attr("data-original") || img.attr("data-lazy") || null;
      if (!src) {
        const srcset = img.attr("srcset") || img.attr("data-srcset") || img.attr("data-srcset-mobile");
        if (srcset) {
          // pegar primeira URL do srcset
          const first = String(srcset).split(",")[0].trim().split(" ")[0];
          if (first) src = first;
        }
      }
    }
    if (!src) {
      const source = card.find("source").first();
      if (source && source.length) {
        src = source.attr("src") || source.attr("srcset") || null;
        if (src && src.includes(",")) src = String(src).split(",")[0].trim().split(" ")[0];
      }
    }
    if (!src) {
      // procurar style="background-image: url('...')"
      const styled = card.find("[style*='url(']").first();
      if (styled && styled.length) {
        const styleVal = styled.attr("style") || "";
        const m = styleVal.match(/url\((?:'|\")?([^)'\"\s]+)(?:'|\")?\)/);
        if (m) src = m[1];
      }
    }
    if (!src) {
      // atributos customizados
      const dataBg = card.find("[data-bg]").first();
      if (dataBg && dataBg.length) src = dataBg.attr("data-bg") || null;
      if (!src) {
        const dataImage = card.find("[data-image]").first();
        if (dataImage && dataImage.length) src = dataImage.attr("data-image") || null;
      }
    }

    // Fallback: procurar no HTML por URLs de thumbs próximas ao nome do jogo
    if (!src) {
      try {
        const idx = html.indexOf(nome);
        if (idx !== -1) {
          const start = Math.max(0, idx - 500);
          const end = Math.min(html.length, idx + 500);
          const window = html.slice(start, end);
          const regex = /(https?:\/\/[^"'\s]*\/sinais\/static\/image\/[^"'\s]+)|(\/sinais\/static\/image\/[^"'\s]+)/i;
          const m = window.match(regex);
          if (m) {
            src = m[1] || (m[2] ? new URL(m[2], site.url).toString() : null);
          }
        }
      } catch (e) {
        // ignorar
      }
    }

    jogos.push({
      site: site.group,
      nome,
      fabricante: provider,
      aposta_minima: apostaMinima,
      aposta_padrao: parseFloatTexto(buscarRotulo(texto, ["Aposta Padrão", "Aposta Padrao"])),
      aposta_maxima: parseFloatTexto(buscarRotulo(texto, ["Aposta Máxima", "Aposta Maxima"])),
      distribuicao: parseFloatTexto(buscarRotulo(texto, ["Distribuição", "Distribuicao"])),
      imagem_url: src ? new URL(src, site.url).toString() : null,
    });
  });

  return removerDuplicados(jogos);
}

async function extrairFp(html, site) {
  const pageProvider = site.defaultProvider || buscarProvider(html);
  const jogos = [];
  const regex =
    /\\"id\\":(?<id>\d+).{0,300}?\\"nomeJogo\\":\\"(?<nome>(?:\\\\.|[^"\\])*)\\".{0,300}?\\"categoriaJogo\\":\\"(?<categoria>(?:\\\\.|[^"\\])*)\\".{0,500}?\\"imageUrl\\":\\"(?<imagem>(?:\\\\.|[^"\\])*)\\".{0,600}?\\"porcentagem\\":(?<porcentagem>\d+).{0,300}?\\"minima\\":(?<minima>\d+).{0,300}?\\"padrao\\":(?<padrao>\d+).{0,300}?\\"maxima\\":(?<maxima>\d+)/gs;

  for (const match of html.matchAll(regex)) {
    const nome = decodificarJson(match.groups.nome);
    const categoria = decodificarJson(match.groups.categoria);
    const imagem = decodificarJson(match.groups.imagem);
    const fragment = html.slice(Math.max(0, match.index - 200), match.index + 600);
    const fabricante = site.defaultProvider || normalizeProviderName(categoria) || buscarProvider(fragment) || pageProvider;
    jogos.push({
      site: site.group,
      nome,
      fabricante,
      aposta_minima: Number(match.groups.minima),
      aposta_padrao: Number(match.groups.padrao),
      aposta_maxima: Number(match.groups.maxima),
      distribuicao: Number(match.groups.porcentagem),
      imagem_url: imagem ? new URL(imagem, FP_BASE_URL).toString() : null,
    });
  }

  return removerDuplicados(jogos);
}

function decodificarJson(texto) {
  try {
    return JSON.parse(`"${texto.replaceAll("\\/", "/")}"`);
  } catch {
    return texto.replaceAll('\\"', '"');
  }
}

function limparTexto(texto = "") {
  return texto.replace(/\s+/g, " ").trim();
}

function parseFloatTexto(texto) {
  if (!texto) return null;
  const match = String(texto).match(/\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(",", ".")) : null;
}

function buscarRotulo(texto, rotulos) {
  for (const rotulo of rotulos) {
    const escaped = rotulo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = texto.match(new RegExp(`${escaped}\\s*:?\\s*(\\d+(?:[.,]\\d+)?)\\s*%?`, "i"));
    if (match) return match[1];
  }
  return null;
}

function distancia100(jogo) {
  return Math.abs(100 - Number(jogo.aposta_minima || 0)) + Math.abs(100 - Number(jogo.distribuicao || 0));
}

function media(jogo) {
  return (Number(jogo.aposta_minima || 0) + Number(jogo.distribuicao || 0)) / 2;
}

function melhores(jogos, limite) {
  return [...jogos].sort((a, b) => distancia100(a) - distancia100(b)).slice(0, limite);
}

function melhorJogo(jogos) {
  return melhores(jogos, 1)[0] || null;
}

function prepararSaida(jogo) {
  if (!jogo) return null;
  return {
    ...jogo,
    media: media(jogo),
    pontuacao: distancia100(jogo),
  };
}

function removerDuplicados(jogos) {
  const vistos = new Set();
  return jogos.filter((jogo) => {
    const chave = `${jogo.site}:${jogo.nome.toLowerCase()}`;
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}
