import * as cheerio from "cheerio";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36";

const RAINHA_LOGIN_EMAIL = process.env.RAINHA_LOGIN_EMAIL || "fabriciomdasilva8@gmail.com";
const RAINHA_LOGIN_PASSWORD = process.env.RAINHA_LOGIN_PASSWORD || "Carol2018*";
const RAINHA_BASE_URL = "https://rainhadoslot.bet";
const FP_BASE_URL = "https://grupofpsinais.bet";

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

export default async function handler() {
  try {
    const resultados = await Promise.all(
      SITES.map(async (site) => {
        try {
          const cookie = site.requiresLogin ? await getRainhaCookie() : null;
          const payload = site.url.includes("/api/") ? await baixarJson(site.url, cookie) : await baixar(site.url, cookie);
          return await site.parser(payload, site);
        } catch (error) {
          console.error(`Erro ao processar ${site.nome}:`, error.message);
          return [];
        }
      })
    );

    const jogos = resultados.flat();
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
      total: jogos.length,
      melhor: prepararSaida(melhorJogo(jogos)),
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
