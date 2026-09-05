/*
  public/app.js

  Este arquivo controla a lógica de renderização e atualização do dashboard.
  Principais responsabilidades:
    1. Estado global e seleção de elementos HTML
    2. Carregamento e salvamento de cards da plataforma
    3. Renderização dos cards de plataforma e lista de jogos
    4. Filtros de ordenação e atualização automática
    5. Modal de administrador para editar cards
*/

// === CONFIGURAÇÕES E SELETORES PRINCIPAIS ===
// Tempo de atualização automática em milissegundos (30 segundos).
const SNAPSHOT_HISTORY_KEY = "fbr-data-snapshots";
const LAST_RESULT_KEY = "fbr-last-result";
// Manter apenas a última atualização por minuto para os últimos 5 minutos
const SNAPSHOT_RETENTION_MS = 5 * 60 * 1000; // 5 minutos
const COLLECTION_OFFSET_SECONDS = 20; // coletar 20s após atualização dos sites

let snapshotHistory = loadSnapshots();
let currentData = loadLastResult();
let scheduledFetchTimeout = null;

// Elementos de interface usados para atualizar texto e estado.
const statusEl = document.querySelector("#status");
const refreshBtn = document.querySelector("#refresh");
const scrollTopBtn = document.querySelector("#scrollTopBtn");

// Referências para a lista combinada de jogos.
const combinedList = document.querySelector("#combinedList");
const analysisTitle = document.querySelector("#analysisTitle");

const providerSelect = document.querySelector("#providerSelect");
const providerButtons = document.querySelector("#providerButtons");
const sourceButtons = document.querySelector("#sourceButtons");
const nextRainhaEl = document.querySelector('#nextRainha');
const nextFpEl = document.querySelector('#nextFp');
const localTimeEl = document.querySelector('#localTime');
const todayDateEl = document.querySelector('#todayDate');
const lastAnalysisEl = document.querySelector('#lastAnalysis');
const featuredTickerEl = document.querySelector('#featuredTicker');
const nextRainhaTopEl = document.querySelector('#nextRainhaTop');
const nextFpTopEl = document.querySelector('#nextFpTop');
const fpPlatformsGrid = document.querySelector('#fpPlatformsGrid');

// Chaves de armazenamento
const PLATFORM_STORAGE_KEY = "fbr-platform-cards";

// Estado global do aplicativo.
let loading = false; // impede atualizações concorrentes.
let nextRefreshAt = null; // próximo tempo de atualização automática.
let adminMode = false; // flag para exibir editor de cards.
let currentFilter = "distribuicao"; // filtro de ordenação ativo - FIXO em distribuição depois mínima.
let currentProvider = "all"; // filtro de fabricante para os jogos.
let currentSource = "all"; // filtro de origem da análise: all, rainha ou fp.
let siteUpdateTimes = { rainha: null, fp: null };
let fpPlatforms = [];
let lastUpdateTimestamp = null; // timestamp da última atualização bem-sucedida
// platformCards removed - platforms section is no longer shown on the site.
let sortOrder = []; // rastreia a ordem de cliques dos botões de ordenação (ex: ['distribuicao', 'aposta_minima'])

// --- Painel de destaques: melhor PG, Pragmatic, WG (Rainha) e FP ---
function getFlatGames(sourceFilter) {
  const allGames = [];
  if (!currentData || !currentData.porSite) return allGames;

  for (const [site, jogosSiteData] of Object.entries(currentData.porSite)) {
    const siteNorm = normalizeSourceName(site);
    if (sourceFilter && siteNorm !== sourceFilter) continue;

    if (Array.isArray(jogosSiteData)) {
      allGames.push(...(jogosSiteData || []));
    } else {
      for (const jogosArray of Object.values(jogosSiteData || {})) {
        allGames.push(...(jogosArray || []));
      }
    }
  }

  return allGames;
}

function loadSnapshots() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSnapshots() {
  try {
    localStorage.setItem(SNAPSHOT_HISTORY_KEY, JSON.stringify(snapshotHistory));
  } catch {}
}

function loadLastResult() {
  try {
    const raw = localStorage.getItem(LAST_RESULT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveLastResult(data) {
  try {
    localStorage.setItem(LAST_RESULT_KEY, JSON.stringify(data));
  } catch (error) {
    console.warn("Não foi possível salvar o último resultado localmente:", error);
  }
}

function pushSnapshot(data) {
  const now = Date.now();
  const entry = { timestamp: now, data };

  // Build map of minuteKey -> latest entry within that minute
  const combined = [...snapshotHistory, entry];
  const byMinute = new Map();
  for (const e of combined) {
    const minuteKey = Math.floor(e.timestamp / 60000);
    const existing = byMinute.get(minuteKey);
    if (!existing || e.timestamp > existing.timestamp) {
      byMinute.set(minuteKey, e);
    }
  }

  // Keep only the last N minute keys that fall inside retention window
  const minuteKeys = Array.from(byMinute.keys()).sort((a, b) => b - a);
  const maxMinutes = Math.ceil(SNAPSHOT_RETENTION_MS / 60000);
  const keptKeys = minuteKeys.slice(0, maxMinutes).sort((a, b) => a - b);
  snapshotHistory = keptKeys.map((k) => byMinute.get(k));
  saveSnapshots();
}

function escapeCsv(value) {
  if (value === undefined || value === null) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// Gera CSV com as últimas N snapshots (padrão 5) e inicia download no navegador
function exportSnapshotsToCsv(maxSnapshots = 5) {
  try {
    let snaps = snapshotHistory.slice(-maxSnapshots).slice().reverse(); // do mais antigo ao mais novo
    if (!snaps.length && currentData) {
      const timestamp = Date.parse(currentData.atualizado_em) || Date.now();
      snaps = [{ timestamp, data: currentData }];
    }
    if (!snaps.length) {
      if (statusEl) statusEl.textContent = "Ainda não há resultados salvos para baixar.";
      return;
    }

    const rows = [];
    // Header
    rows.push([
      'snapshot_time',
      'rank',
      'nome',
      'fabricante',
      'distribuicao',
      'aposta_minima',
      'aposta_padrao',
      'aposta_maxima',
    ].join(','));

    for (const snap of snaps) {
      const time = new Date(snap.timestamp).toLocaleString('pt-BR');
      const games = getGamesFromSnapshot(snap.data).slice().sort((a, b) => (Number(b.distribuicao ?? b.distribution ?? 0) - Number(a.distribuicao ?? a.distribution ?? 0))).slice(0, 5);
      let rank = 1;
      for (const g of games) {
        rows.push([
          escapeCsv(time),
          escapeCsv(rank),
          escapeCsv(g.nome || ''),
          escapeCsv(g.fabricante || ''),
          escapeCsv(g.distribuicao ?? g.distribution ?? ''),
          escapeCsv(g.aposta_minima ?? ''),
          escapeCsv(g.aposta_padrao ?? g.aposta ?? ''),
          escapeCsv(g.aposta_maxima ?? g.maximo ?? ''),
        ].join(','));
        rank += 1;
      }
    }

    const csv = '\ufeff' + rows.join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const now = new Date();
    const fname = `fbr-snapshots-${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}-${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}.csv`;
    a.href = url;
    a.download = fname;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (e) {
    console.error('Erro ao exportar CSV:', e);
  }
}

function getNextAlignedTime(intervalMin, fromDate = new Date()) {
  const now = new Date(fromDate);
  const next = new Date(now);
  next.setSeconds(COLLECTION_OFFSET_SECONDS, 0);
  // advance minute until divisible by interval and strictly in future
  while (next <= now || next.getMinutes() % intervalMin !== 0) {
    next.setMinutes(next.getMinutes() + 1);
  }
  return next;
}

const PROVIDER_INTERVALS = {
  rainha: 5,
  pg: 5,
  pragmatic: 10,
  fp: 5,
  wg: 5,
};

function getNextAlignedTimeForProvider(providerKey) {
  const interval = PROVIDER_INTERVALS[providerKey] || 5;
  return getNextAlignedTime(interval);
}

function updateTopTimers() {
  try {
    const now = new Date();
    const nextR = getNextAlignedTimeForProvider('rainha');
    const nextF = getNextAlignedTimeForProvider('fp');
    if (nextRainhaEl) nextRainhaEl.textContent = nextR.toLocaleTimeString();
    if (nextFpEl) nextFpEl.textContent = nextF.toLocaleTimeString();
    if (nextRainhaTopEl) nextRainhaTopEl.textContent = siteUpdateTimes.rainha || "Não informado pelo site";
    if (nextFpTopEl) nextFpTopEl.textContent = siteUpdateTimes.fp || "Não informado pelo site";
    if (localTimeEl) localTimeEl.textContent = `${now.toLocaleTimeString("pt-BR")} (GMT-3)`;
    if (todayDateEl) todayDateEl.textContent = now.toLocaleDateString("pt-BR");
  } catch (e) {}
}

function formatCountdown(targetDate) {
  const totalSeconds = Math.max(0, Math.floor((targetDate.getTime() - Date.now()) / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function scheduleNextFetch() {
  if (scheduledFetchTimeout) clearTimeout(scheduledFetchTimeout);

  const now = new Date();
  const snapshotTarget = getNextSnapshotTarget(now);
  const fetchAt = new Date(snapshotTarget.getTime() - 10_000);
  const delay = Math.max(0, fetchAt.getTime() - now.getTime());

  scheduledFetchTimeout = setTimeout(() => {
    if (!loading) {
      atualizar().catch(() => {});
    }
    scheduleNextFetch();
  }, delay);
}

function getNextSnapshotTarget(fromDate = new Date()) {
  const target = new Date(fromDate);
  target.setSeconds(40, 0);
  while (target <= fromDate || target.getMinutes() % 5 !== 0) {
    target.setMinutes(target.getMinutes() + 1);
  }
  return target;
}

function getNextSnapshotFetchTime(fromDate = new Date()) {
  return new Date(getNextSnapshotTarget(fromDate).getTime() - 10_000);
}

// Create a floating button to show recent snapshots (historical bests)
function createHistoryButton() {
  if (document.querySelector('#historyBtn')) return;
  const btn = document.createElement('button');
  btn.id = 'historyBtn';
  btn.textContent = 'Histórico';
  Object.assign(btn.style, {
    position: 'fixed',
    right: '12px',
    bottom: '80px',
    zIndex: 9999,
    padding: '8px 12px',
    borderRadius: '6px',
    background: '#1f2937',
    color: '#fff',
    border: 'none',
    cursor: 'pointer',
    boxShadow: '0 6px 18px rgba(0,0,0,0.3)'
  });
  btn.addEventListener('click', showHistoryModal);
  document.body.appendChild(btn);
}

function showHistoryModal() {
  const overlay = document.createElement('div');
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.6)',
    zIndex: 10000,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
  });

  const panel = document.createElement('div');
  Object.assign(panel.style, {
    width: 'min(920px, 96%)',
    maxHeight: '80vh',
    overflow: 'auto',
    background: '#fff',
    borderRadius: '8px',
    padding: '16px',
    color: '#111',
  });

  const title = document.createElement('h3');
  title.textContent = 'Últimas atualizações (histórico)';
  panel.appendChild(title);

  // show last snapshots (most recent first)
  const recent = snapshotHistory.slice(-12).reverse();
  if (!recent.length) {
    const p = document.createElement('p');
    p.textContent = 'Nenhum histórico disponível.';
    panel.appendChild(p);
  } else {
    recent.forEach((entry) => {
      const time = new Date(entry.timestamp).toLocaleTimeString('pt-BR');
      const hdr = document.createElement('div');
      hdr.style.margin = '8px 0 4px';
      hdr.innerHTML = `<strong>${time}</strong>`;
      panel.appendChild(hdr);

      const games = getGamesFromSnapshot(entry.data, currentSource).slice().sort((a, b) => (Number(b.distribuicao||0) - Number(a.distribuicao||0)) || 0).slice(0,6);
      const list = document.createElement('div');
      list.style.display = 'grid';
      list.style.gridTemplateColumns = 'repeat(auto-fill,minmax(200px,1fr))';
      list.style.gap = '8px';
      games.forEach((g) => {
        const card = document.createElement('div');
        Object.assign(card.style, { padding: '8px', border: '1px solid #eee', borderRadius: '6px', background:'#fafafa' });
        const name = document.createElement('div');
        name.textContent = g.nome || '-';
        name.style.fontWeight = '600';
        const meta = document.createElement('div');
        meta.textContent = `Dist: ${g.distribuicao ?? g.distribution ?? '-'} | Min: ${g.aposta_minima ?? '-'}`;
        meta.style.fontSize = '12px';
        meta.style.marginTop = '6px';
        card.appendChild(name);
        card.appendChild(meta);
        list.appendChild(card);
      });
      panel.appendChild(list);
    });
  }

  const close = document.createElement('button');
  close.textContent = 'Fechar';
  Object.assign(close.style, { marginTop: '12px', padding: '8px 12px' });
  close.addEventListener('click', () => document.body.removeChild(overlay));
  panel.appendChild(close);

  overlay.appendChild(panel);
  document.body.appendChild(overlay);
}

// Create a small elapsed-timer element (stopwatch style) to show time since last update
function createElapsedDisplay() {
  if (document.querySelector('#elapsedTimer')) return;
  const el = document.createElement('div');
  el.id = 'elapsedTimer';
  Object.assign(el.style, {
    position: 'fixed',
    left: '12px',
    bottom: '80px',
    zIndex: 9999,
    padding: '6px 10px',
    borderRadius: '6px',
    background: '#111827',
    color: '#fff',
    fontWeight: '600',
    fontFamily: 'monospace',
    boxShadow: '0 6px 18px rgba(0,0,0,0.3)'
  });
  el.textContent = '--:--';
  document.body.appendChild(el);
}

function getGamesFromSnapshot(snapshot, sourceFilter) {
  const result = [];
  if (!snapshot || !snapshot.porSite) return result;
  for (const [site, jogosSiteData] of Object.entries(snapshot.porSite || {})) {
    if (sourceFilter && normalizeSourceName(site) !== sourceFilter) continue;
    if (Array.isArray(jogosSiteData)) {
      result.push(...(jogosSiteData || []));
    } else {
      for (const jogosArray of Object.values(jogosSiteData || {})) {
        result.push(...(jogosArray || []));
      }
    }
  }
  return result;
}

function getSnapshotWindow(providerKey) {
  const interval = PROVIDER_INTERVALS[providerKey] || 5;
  const now = new Date();
  const aligned = new Date(now);
  aligned.setSeconds(COLLECTION_OFFSET_SECONDS, 0);
  while (aligned >= now || aligned.getMinutes() % interval !== 0) {
    aligned.setMinutes(aligned.getMinutes() - 1);
  }

  const start = new Date(aligned);
  start.setMinutes(start.getMinutes() - interval);
  return { start: start.getTime(), end: aligned.getTime() };
}

function aggregateBestFromHistory(providerKey, sourceFilter) {
  const { start, end } = getSnapshotWindow(providerKey);
  const intervalSnapshots = snapshotHistory.filter((s) => s.timestamp > start && s.timestamp <= end);
  if (!intervalSnapshots.length) return null;

  const map = new Map();
  for (const entry of intervalSnapshots) {
    const games = getGamesFromSnapshot(entry.data, sourceFilter);
    for (const g of games) {
      const key = (g.nome || "").trim();
      if (!key) continue;
      if (providerKey && normalizeProviderName(g.fabricante) !== providerKey) continue;

      const dist = Number(g.distribuicao ?? g.distribution ?? 0) || 0;
      const minValue = Number(g.aposta_minima ?? 0) || 0;

      const item = map.get(key) || {
        nome: key,
        distSum: 0,
        minSum: 0,
        count: 0,
        latestTimestamp: 0,
        sample: g,
      };

      item.distSum += dist;
      item.minSum += minValue;
      item.count += 1;

      if (entry.timestamp > item.latestTimestamp) {
        item.latestTimestamp = entry.timestamp;
        item.sample = g;
      }

      map.set(key, item);
    }
  }

  const aggregated = Array.from(map.values()).map((it) => ({
    nome: it.nome,
    avgDist: it.count ? it.distSum / it.count : 0,
    avgMin: it.count ? it.minSum / it.count : 0,
    latestTimestamp: it.latestTimestamp,
    sample: it.sample,
  }));

  if (!aggregated.length) return null;
  aggregated.sort((a, b) => {
    const diff = b.avgDist - a.avgDist;
    if (Math.abs(diff) > 0.001) return diff;
    const tie = b.avgMin - a.avgMin;
    if (Math.abs(tie) > 0.001) return tie;
    return b.latestTimestamp - a.latestTimestamp;
  });

  const top = aggregated[0];
  const sample = top.sample || {};
  const distValue = Math.round(top.avgDist);
  const minValue = Math.round(top.avgMin);
  const maxValue = Math.round(Number(sample.aposta_maxima ?? sample.maximo ?? 0) || 0);
  const imageUrl = sample.imagem_url || sample.imageUrl || sample.image || sample.thumb || sample.thumb_url || sample.cover_url || null;

  return {
    nome: top.nome,
    distribucao: distValue,
    aposta_padrao: minValue,
    aposta_maxima: maxValue,
    imagem_url: imageUrl,
    sample,
  };
}

function findBestForProvider(providerKey, sourceFilter) {
  const games = getFlatGames(sourceFilter).filter((g) => normalizeProviderName(g.fabricante) === providerKey);
  if (!games.length) return null;
  return sortGamesByFilter(games)[0] || null;
}

function findBestForFP() {
  const games = getFlatGames('fp');
  if (!games.length) return null;
  return sortGamesByFilter(games)[0] || null;
}

function renderHighlights() {
  const bestPgName = document.querySelector('#bestPgName');
  const bestPgMeta = document.querySelector('#bestPgMeta');
  const bestPragName = document.querySelector('#bestPragName');
  const bestPragMeta = document.querySelector('#bestPragMeta');
  const bestWgName = document.querySelector('#bestWgName');
  const bestWgMeta = document.querySelector('#bestWgMeta');
  const bestFpName = document.querySelector('#bestFpName');
  const bestFpMeta = document.querySelector('#bestFpMeta');

  // Use last 5 minutes of snapshots (window) to pick current bests
  const bestPg = aggregateBestFromHistory('pg') || findBestForProvider('pg') || null;
  const bestPrag = aggregateBestFromHistory('pragmatic') || findBestForProvider('pragmatic') || null;
  const bestWg = aggregateBestFromHistory('wg', 'rainha') || findBestForProvider('wg', 'rainha') || null;
  const bestFp = aggregateBestFromHistory(null, 'fp') || findBestForFP() || null;
  renderFeaturedTicker([bestPg, bestPrag, bestWg, bestFp]);

  function renderCard(prefix, jogo) {
    const nameEl = document.querySelector(`#${prefix}Name`);
    const imageEl = document.querySelector(`#${prefix}Image`);
    const hasGame = jogo && jogo.nome;
    if (!nameEl) return;
    nameEl.textContent = hasGame ? jogo.nome : '-';

    const imgUrl = hasGame ? jogo.imagem_url || jogo.imageUrl || jogo.image || jogo.thumb || jogo.thumb_url || jogo.cover_url || '' : '';
    if (imageEl) {
      imageEl.style.backgroundImage = imgUrl ? `url('${proxyImageUrl(imgUrl)}')` : 'none';
      imageEl.style.opacity = imgUrl ? '1' : '0.35';
    }
  }

  renderCard('bestPg', bestPg);
  renderCard('bestPrag', bestPrag);
  renderCard('bestWg', bestWg);
  renderCard('bestFp', bestFp);
}

function renderFeaturedTicker(highlightGames = []) {
  if (!featuredTickerEl) return;

  const tickerGames = highlightGames
    .filter((game) => game && game.nome);

  if (tickerGames.length < 6) {
    const fallbackGames = sortGamesByFilter(getFlatGames())
      .slice(0, 10)
      .filter((game) => game && game.nome);
    tickerGames.push(...fallbackGames);
  }

  const seen = new Set();
  const uniqueGames = tickerGames.filter((game) => {
    const key = String(game.nome || "").trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);

  featuredTickerEl.innerHTML = uniqueGames.length
    ? uniqueGames.map(renderTickerItem).join("")
    : "<span>Carregando jogos destaque...</span>";
}

function renderTickerItem(game) {
  const sample = game.sample || game;
  const provider = getProviderLabel(normalizeProviderName(sample.fabricante), sample.fabricante || game.fabricante || "Fornecedor");
  const minimum = formatPercent(sample.aposta_minima ?? game.aposta_minima ?? game.aposta_padrao ?? 0);
  const distribution = formatPercent(sample.distribuicao ?? game.distribucao ?? game.distribuicao ?? 0);
  const source = getTickerSourceLabel(sample.site || game.site);
  const imageUrl = sample.imagem_url || sample.imageUrl || sample.image || sample.thumb || sample.thumb_url || sample.cover_url || "";
  const proxiedImageUrl = proxyImageUrl(imageUrl);
  const imageMarkup = proxiedImageUrl
    ? `<img class="ticker-game-thumb" src="${escapeHtml(proxiedImageUrl)}" alt="" loading="lazy">`
    : `<span class="ticker-game-thumb ticker-game-thumb--empty"></span>`;

  return `
    <span>
      ${imageMarkup}
      <strong class="ticker-game-name">${escapeHtml(game.nome)}</strong>
      <em>${escapeHtml(provider)}</em>
      <b class="ticker-percent ticker-percent--min">Min ${minimum}</b>
      <b class="ticker-percent ticker-percent--dist">Dist ${distribution}</b>
      <em>${source}</em>
    </span>`;
}

function getTickerSourceLabel(value) {
  const source = normalizeSourceName(value);
  if (source === "rainha") return "Rainha";
  if (source === "fp") return "FP";
  return "Origem combinada";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatPercent(value) {
  return `${Math.round(Number(value || 0))}%`;
}

function formatBetValue(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) return "0";
  return number.toString().replace(/\.0$/, "");
}

function normalizeProviderName(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return "unknown";
  if (normalized.includes("pragmatic")) return "pragmatic";
  if (/\bpg\b/.test(normalized)) return "pg";
  if (/\bwg\b/.test(normalized)) return "wg";
  if (normalized.includes("tada")) return "tada";
  if (normalized.includes("cp")) return "cp";
  return normalized.replace(/\s+/g, "-");
}

function normalizeSourceName(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return "unknown";
  if (normalized.includes("rainha")) return "rainha";
  if (normalized.includes("grupofp") || normalized.includes("grupofpsinais") || normalized.includes("fp")) return "fp";
  if (normalized.includes("pragmatic")) return "pragmatic";
  if (normalized.includes("pg-soft") || normalized.includes("pg ") || /\bpg\b/.test(normalized)) return "pg";
  return "unknown";
}

function getSourceLabel(source) {
  const labels = {
    all: "Sinais Combinados",
    rainha: "Análise Rainha do Slot",
    fp: "Análise Grupo FP Sinais",
  };
  return labels[source] || labels.all;
}

function getStatGradient(value) {
  const normalized = Math.min(100, Math.max(0, Number(value) || 0));

  if (normalized >= 95) {
    const lightness = 48 + ((normalized - 95) / 5) * 8;
    return `linear-gradient(90deg, hsl(145, 92%, ${lightness}%), hsl(160, 95%, ${Math.max(42, lightness - 8)}%))`;
  }

  if (normalized >= 75) {
    const hue = 45 + ((normalized - 75) / 20) * 14;
    return `linear-gradient(90deg, hsl(${hue}, 95%, 55%), hsl(${Math.max(32, hue - 9)}, 88%, 46%))`;
  }

  const lightness = 46 + (normalized / 75) * 8;
  return `linear-gradient(90deg, hsl(1, 93%, ${Math.min(62, lightness + 6)}%), hsl(10, 85%, ${Math.max(35, lightness - 8)}%))`;
}

// Função para envolver URLs de imagens em um proxy CORS-amigável
// Nota: As imagens originais têm bloqueio CORS rigoroso.
// Os cards aparecem com gradiente bonito como fallback.
function proxyImageUrl(url) {
  if (!url) return null;
  // Graceful degradation - retornar null e deixar apenas o gradiente
  // (Em produção, seria necessário um proxy server-side para contornar CORS)
  try {
    // Corrige URLs sem protocolo (//example.com/path)
    if (url.startsWith("//")) url = window.location.protocol + url;
    // Se for URL relativa, converte para absoluta baseada na origem atual
    if (!/^https?:\/\//i.test(url)) {
      url = new URL(url, window.location.href).toString();
    }
    // Usar proxy serverless para evitar problemas de hotlink/CORS
    return `/.netlify/functions/image?u=${encodeURIComponent(url)}`;
  } catch (e) {
    return null;
  }
}

// Renderiza um único card de jogo, incluindo imagem de fundo, distribuição e barras de valor.
// Agora com indicação da origem (Rainha/FP).
function renderRow(jogo, index) {
  const distributionValue = Number(jogo.distribuicao || 0);
  const minValue = Number(jogo.aposta_minima || 0);
  const padraoValue = Number(jogo.aposta_padrao || 0);
  const maxValue = Number(jogo.aposta_maxima || 0);

  // Determinar a origem (Rainha ou FP)
  const origem = jogo.site === "Rainha do Slot" ? "análise de Rainha" : "análise de FP";

  // Garantir que a largura da barra fique entre 8% e 100%.
  const minWidth = Math.min(100, Math.max(8, minValue));
  const padraoWidth = Math.min(100, Math.max(8, padraoValue));
  const maxWidth = Math.min(100, Math.max(8, maxValue));
  const proxiedImageUrl = proxyImageUrl(jogo.imagem_url);
  const backgroundImage = proxiedImageUrl ? `url('${proxiedImageUrl}')` : "none";

  return `
    <div class="row" style="--row-image: ${backgroundImage}">
      <div class="row-content">
        <div class="rank">
          <span>Dist.</span>
          <strong>${formatPercent(distributionValue)}</strong>
        </div>
        <div class="name">${jogo.nome}</div>
        ${jogo.fabricante ? `<div class="provider-badge">${jogo.fabricante}</div>` : ""}
        <div class="stats-card">
          <div class="stat-row">
            <span>Mínima</span>
            <strong>${formatPercent(minValue)}</strong>
          </div>
          <div class="stat-bar"><span class="stat-fill min" style="width:${minWidth}%; background:${getStatGradient(minValue)}"></span></div>
          <div class="stat-row">
            <span>Padrão</span>
            <strong>${formatPercent(padraoValue)}</strong>
          </div>
          <div class="stat-bar"><span class="stat-fill padrao" style="width:${padraoWidth}%; background:${getStatGradient(padraoValue)}"></span></div>
          <div class="stat-row">
            <span>Máxima</span>
            <strong>${formatPercent(maxValue)}</strong>
          </div>
          <div class="stat-bar"><span class="stat-fill max" style="width:${maxWidth}%; background:${getStatGradient(maxValue)}"></span></div>
        </div>
        <div class="source-line">${origem}</div>
      </div>
    </div>`;
}

// Função auxiliar para aplicar classe extra em métricas muito altas.
// Atualmente não usada diretamente, mas pode servir para destacar valores > 97.
function getMetricClass(value) {
  return Number(value) > 97 ? "high" : "";
}

// Atualiza os textos e listas principais após receber dados da API.
function render(data) {
  currentData = data;
  siteUpdateTimes = {
    rainha: data?.tempos_atualizacao?.rainha || null,
    fp: data?.tempos_atualizacao?.fp || null,
  };
  fpPlatforms = Array.isArray(data?.plataformas_fp) ? data.plataformas_fp : [];
  updateTopTimers();
  renderFpPlatforms();

  // Computa os melhores jogos combinados usando o filtro atual.
  buildProviderSelectOptions();
  renderGames();
  // Atualiza o painel de destaques (PG, Pragmatic, WG da Rainha, FP)
  renderHighlights();
}

// Retorna o jogo de maior valor com base no filtro atual.
function getTopByFilter(jogos) {
  return sortGamesByFilter(jogos)[0] || null;
}

// Renderiza uma lista única com todos os jogos combinados de ambos sites.
function renderGames() {
  if (!currentData || !combinedList) return;
  if (analysisTitle) analysisTitle.textContent = getSourceLabel(currentSource);

  // Combinar todos os jogos de ambos os sites
  const allGames = [];
  for (const [site, jogosSiteData] of Object.entries(currentData.porSite || {})) {
    if (currentSource !== "all" && normalizeSourceName(site) !== currentSource) continue;

    // Handle nested structure (FP Sinais) or flat array (Rainha do Slot)
    if (Array.isArray(jogosSiteData)) {
      allGames.push(...(jogosSiteData || []));
    } else {
      // For object structures (manufacturer subcategories), flatten them
      for (const [fab, jogosArray] of Object.entries(jogosSiteData || {})) {
        allGames.push(...(jogosArray || []));
      }
    }
  }

  // Filtrar por fabricante
  const filteredGames = allGames.filter(
    (jogo) => currentProvider === "all" || normalizeProviderName(jogo.fabricante) === currentProvider
  );

  // Ordenar usando a sequência personalizada de sortOrder, ou padrão se vazio
  const defaultOrder = ["distribuicao", "aposta_minima"];
  const orderToUse = sortOrder.length > 0 ? [...sortOrder, ...defaultOrder.filter((field) => !sortOrder.includes(field))] : defaultOrder;

  const sortedGames = filteredGames.sort((a, b) => {
    for (const field of orderToUse) {
      const aVal = Number(a[field] ?? 0) || 0;
      const bVal = Number(b[field] ?? 0) || 0;
      if (aVal !== bVal) {
        return bVal - aVal; // maior valor primeiro (DESC)
      }
    }
    return 0; // são iguais em todos os critérios
  });

  combinedList.innerHTML = sortedGames.length
    ? sortedGames.map(renderRow).join("")
    : `<div class="empty">Nenhum jogo encontrado.</div>`;
}

// Ordena os jogos de forma decrescente por distribuição, depois por aposta_minima.
function sortGamesByFilter(jogos) {
  return [...jogos].sort((a, b) => {
    const aDist = Number(a.distribuicao ?? 0) || 0;
    const bDist = Number(b.distribuicao ?? 0) || 0;
    if (aDist !== bDist) return bDist - aDist; // distribuição maior primeiro
    const aMin = Number(a.aposta_minima ?? 0) || 0;
    const bMin = Number(b.aposta_minima ?? 0) || 0;
    return bMin - aMin; // aposta_minima maior primeiro
  });
}


function getProviderLabel(normalized, rawName) {
  const mapping = {
    pg: "PG",
    pragmatic: "Pragmatic",
    wg: "WG",
    tada: "TaDa",
    cp: "CP",
  };
  if (mapping[normalized]) return mapping[normalized];
  if (rawName) return String(rawName).trim();
  return normalized.replace(/[-_]/g, " ");
}

function getProviderIcon(normalized) {
  if (normalized == "all") {
    return "★";
  }

  const iconFiles = {
    pg: "/PG_ICON.png",
    pragmatic: "/PROGRAMACTIC_ICON.png",
    wg: "/wg_ICON.png",
    tada: "/TADA_ICON.png",
  };

  const src = iconFiles[normalized];
  if (src) {
    const alt = getProviderLabel(normalized);
    return `<img class="provider-icon-img" src="${src}" alt="${alt}" loading="lazy">`;
  }

  return String(normalized || "?").slice(0, 2).toUpperCase();
}

function renderProviderButtons(providers, orderedKeys) {
  if (!providerButtons) return;

  const items = [
    { key: "all", label: "Todos" },
    ...orderedKeys.map((key) => ({ key, label: providers.get(key) })),
  ];

  providerButtons.innerHTML = items
    .map(
      ({ key, label }) => `
        <button class="provider-menu-btn${currentProvider === key ? " active" : ""}" type="button" data-provider="${key}" aria-label="${label}">
          <span class="provider-icon">${getProviderIcon(key)}</span>
          <span>${label}</span>
        </button>`
    )
    .join("");
}

function renderSourceButtons() {
  if (!sourceButtons) return;
  sourceButtons.querySelectorAll(".source-menu-btn").forEach((button) => {
    button.classList.toggle("active", (button.dataset.source || "all") === currentSource);
  });
}

function buildProviderSelectOptions() {
  if (!currentData) return;

  // Coletar todos os provedores de ambos os sites
  const providers = new Map();
  for (const [site, jogosSiteData] of Object.entries(currentData.porSite || {})) {
    if (currentSource !== "all" && normalizeSourceName(site) !== currentSource) continue;

    let jogosArray = [];
    // Handle nested structure (FP Sinais) or flat array (Rainha do Slot)
    if (Array.isArray(jogosSiteData)) {
      jogosArray = jogosSiteData;
    } else {
      // For object structures (manufacturer subcategories), flatten them
      for (const [fab, jogos] of Object.entries(jogosSiteData || {})) {
        jogosArray.push(...(jogos || []));
      }
    }
    
    jogosArray.forEach((jogo) => {
      const key = normalizeProviderName(jogo.fabricante);
      if (!key || key === "unknown") return;
      if (!providers.has(key)) providers.set(key, getProviderLabel(key, jogo.fabricante));
    });
  }

  const order = ["pg", "pragmatic", "wg", "tada", "cp"];
  const orderedKeys = [...new Set(order.filter((key) => providers.has(key)).concat([...providers.keys()].filter((key) => !order.includes(key))))];

  if (currentProvider !== "all" && !orderedKeys.includes(currentProvider)) {
    currentProvider = "all";
  }

  if (providerSelect) {
    providerSelect.innerHTML = [
      `<option value="all">Todos</option>`,
      ...orderedKeys.map((key) => `<option value="${key}">${providers.get(key)}</option>`),
    ].join("");
    providerSelect.value = currentProvider;
  }

  renderProviderButtons(providers, orderedKeys);
  renderSourceButtons();
}

// Requisição de atualização de dados para o endpoint Netlify.
// Controle de estado garante que não haja duas atualizações ao mesmo tempo.
async function atualizar({ persistSnapshot = false, snapshotTarget = null } = {}) {
  if (loading) return;
  loading = true;
  refreshBtn.disabled = true;
  statusEl.textContent = "Atualizando dados dos dois sites...";

  try {
    const endpoint = new URL("/.netlify/functions/jogos", window.location.origin);
    if (persistSnapshot && snapshotTarget) {
      endpoint.searchParams.set("persist", "1");
      endpoint.searchParams.set("snapshot_at", snapshotTarget.toISOString());
    }
    const response = await fetch(endpoint, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    render(data);
    saveLastResult(data);
    // salvar snapshot para histórico e agregações
    try { pushSnapshot(data); } catch {}
    nextRefreshAt = getNextSnapshotFetchTime().getTime();
    // marcar timestamp da última atualização para o cronômetro
    lastUpdateTimestamp = Date.now();
    if (lastAnalysisEl) lastAnalysisEl.textContent = new Date(data.atualizado_em).toLocaleTimeString("pt-BR");
    statusEl.textContent = `Ultima atualizacao: ${new Date(data.atualizado_em).toLocaleTimeString("pt-BR")} | ${
      data.total
    } jogos analisados | proxima em 02:00`;
  } catch (error) {
    statusEl.textContent = `Erro ao atualizar: ${error.message}`;
  } finally {
    loading = false;
    refreshBtn.disabled = false;
  }
}

// Atualiza o contador exibido no status para mostrar o tempo restante até a próxima atualização.
function tick() {
  if (nextRefreshAt && !loading) {
    const rest = Math.max(0, Math.floor((nextRefreshAt - Date.now()) / 1000));
    const min = String(Math.floor(rest / 60)).padStart(2, "0");
    const sec = String(rest % 60).padStart(2, "0");
    const prefix = statusEl.textContent.split("| proxima")[0].trim();
    statusEl.textContent = `${prefix} | proxima em ${min}:${sec}`;
  }

  // Atualiza cronômetro estilo "cronômetro" com o tempo desde a última atualização
  try {
    const el = document.querySelector('#elapsedTimer');
    if (el) {
      if (!lastUpdateTimestamp) {
        el.textContent = '--:--';
      } else {
        const diff = Math.max(0, Math.floor((Date.now() - lastUpdateTimestamp) / 1000));
        const mm = String(Math.floor(diff / 60)).padStart(2, '0');
        const ss = String(diff % 60).padStart(2, '0');
        el.textContent = `${mm}:${ss}`;
      }
    }
  } catch (e) {}
}

// Event listeners que ligam ações do usuário às funções.
// Admin editor removed; no related event listeners.

if (providerSelect) providerSelect.addEventListener("change", () => {
  currentProvider = providerSelect.value;
  buildProviderSelectOptions();
  renderGames();
});

if (providerButtons) providerButtons.addEventListener("click", (event) => {
  const button = event.target.closest(".provider-menu-btn");
  if (!button) return;
  currentProvider = button.dataset.provider || "all";
  if (providerSelect) providerSelect.value = currentProvider;
  buildProviderSelectOptions();
  renderGames();
});

if (sourceButtons) sourceButtons.addEventListener("click", (event) => {
  const button = event.target.closest(".source-menu-btn");
  if (!button) return;
  currentSource = button.dataset.source || "all";
  buildProviderSelectOptions();
  renderGames();
});

// Atualização manual por clique e atualização automática periódica.
// === GERENCIAMENTO DE ORDENAÇÃO CUSTOMIZÁVEL ===

// Função para rastrear a ordem de cliques e atualizar UI dos botões
function handleSortButtonClick(e) {
  const btn = e.currentTarget;
  const sortField = btn.dataset.sort;

  if (!sortField) return;

  // Se o botão já está na lista, remove (toogle)
  const idx = sortOrder.indexOf(sortField);
  if (idx !== -1) {
    sortOrder.splice(idx, 1);
  } else {
    // Adiciona à lista de ordenação
    sortOrder.push(sortField);
  }

  updateSortButtonsUI();
  renderGames(); // re-renderiza com nova ordem
}

// Função para atualizar a UI dos botões (mostrar ordem numérica)
function updateSortButtonsUI() {
  const buttons = document.querySelectorAll(".sort-btn");
  buttons.forEach((btn) => {
    const sortField = btn.dataset.sort;
    const orderSpan = btn.querySelector(".sort-order");
    const idx = sortOrder.indexOf(sortField);

    if (idx !== -1) {
      // Botão está ativo
      btn.classList.add("active");
      orderSpan.classList.remove("hidden");
      orderSpan.textContent = idx + 1; // mostrar 1, 2, 3, 4...
    } else {
      // Botão não está ativo
      btn.classList.remove("active");
      orderSpan.classList.add("hidden");
      orderSpan.textContent = "";
    }
  });
}

// Função para limpar a ordenação e voltar ao padrão (distribuição + mínima)
function resetSortOrder() {
  sortOrder = [];
  updateSortButtonsUI();
  renderGames();
}

// Attach event listeners aos botões de ordenação
const sortButtons = document.querySelectorAll(".sort-btn");
const resetSortBtn = document.querySelector("#resetSort");
sortButtons.forEach((btn) => btn.addEventListener("click", handleSortButtonClick));
if (resetSortBtn) resetSortBtn.addEventListener("click", resetSortOrder);

// === FIM GERENCIAMENTO DE ORDENAÇÃO ===

refreshBtn.addEventListener("click", atualizar);

const sidebarToggle = document.querySelector("#sidebarToggle");
const sidebarClose = document.querySelector("#sidebarClose");
const sidebarBackdrop = document.querySelector("#sidebarBackdrop");
const appSidebar = document.querySelector("#appSidebar");
const controlModal = document.querySelector("#controlModal");
const controlModalTitle = document.querySelector("#controlModalTitle");
const controlModalClose = document.querySelector("#controlModalClose");
const sidebarPanelButtons = document.querySelectorAll("[data-panel]");
const controlPanels = document.querySelectorAll("[data-panel-content]");

const controlPanelLabels = {
  filters: "Filtros",
  providers: "Fornecedores",
  platforms: "Plataformas",
  sort: "Ordenação",
  status: "Status",
};

function openControlPanel(panelName = "filters") {
  if (!controlModal) return;
  const activePanel = controlPanelLabels[panelName] ? panelName : "filters";

  sidebarPanelButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.panel === activePanel);
  });

  controlPanels.forEach((panel) => {
    panel.classList.toggle("hidden", panel.dataset.panelContent !== activePanel);
  });

  if (controlModalTitle) controlModalTitle.textContent = controlPanelLabels[activePanel];
  controlModal.classList.remove("hidden");
  controlModal.setAttribute("aria-hidden", "false");
}

function closeControlModal() {
  if (!controlModal) return;
  controlModal.classList.add("hidden");
  controlModal.setAttribute("aria-hidden", "true");
}

function renderFpPlatforms() {
  if (!fpPlatformsGrid) return;

  if (!fpPlatforms.length) {
    fpPlatformsGrid.innerHTML = `<div class="empty">Nenhuma plataforma encontrada agora.</div>`;
    return;
  }

  fpPlatformsGrid.innerHTML = fpPlatforms
    .map((platform) => {
      const imageUrl = proxyImageUrl(platform.imagem_url);
      const name = escapeHtml(platform.nome || "Plataforma");
      const url = escapeHtml(platform.url || "#");
      const image = imageUrl
        ? `<img src="${escapeHtml(imageUrl)}" alt="${name}" loading="lazy">`
        : `<span class="fp-platform-fallback">${name}</span>`;

      return `
        <a class="fp-platform-card" href="${url}" target="_blank" rel="noopener noreferrer">
          ${image}
        </a>`;
    })
    .join("");
}

sidebarPanelButtons.forEach((button) => {
  button.addEventListener("click", () => openControlPanel(button.dataset.panel));
});

controlModalClose?.addEventListener("click", closeControlModal);
controlModal?.addEventListener("click", (event) => {
  if (event.target.closest("[data-close-modal]")) closeControlModal();
});

function openSidebar() {
  appSidebar?.classList.remove("hidden");
  sidebarBackdrop?.classList.remove("hidden");
  appSidebar?.classList.add("open");
  sidebarBackdrop?.classList.add("visible");
  sidebarToggle?.setAttribute("aria-expanded", "true");
  if (appSidebar) appSidebar.removeAttribute("aria-hidden");
}

function closeSidebar() {
  appSidebar?.classList.remove("open");
  sidebarBackdrop?.classList.remove("visible");
  sidebarBackdrop?.classList.add("hidden");
  sidebarToggle?.setAttribute("aria-expanded", "false");
}

function toggleSidebarDesktop() {
  if (!appSidebar) return;
  appSidebar.classList.toggle('collapsed');
}

function handleSidebarToggleClick() {
  // On small screens, open as overlay. On larger, collapse/expand.
  if (window.innerWidth <= 820) {
    openSidebar();
  } else {
    toggleSidebarDesktop();
  }
}

if (sidebarToggle) sidebarToggle.addEventListener("click", handleSidebarToggleClick);
if (sidebarClose) sidebarClose.addEventListener("click", closeSidebar);
if (sidebarBackdrop) sidebarBackdrop.addEventListener("click", closeSidebar);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeControlModal();
  }
});

// Sidebar refresh button mirrors topbar refresh
const sidebarRefresh = document.querySelector('#sidebarRefresh');
if (sidebarRefresh) sidebarRefresh.addEventListener('click', atualizar);
const exportCsvButton = document.querySelector('#exportCsv');
if (exportCsvButton) exportCsvButton.addEventListener('click', () => exportSnapshotsToCsv(5));

scrollTopBtn?.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
window.addEventListener("scroll", () => {
  if (!scrollTopBtn) return;
  scrollTopBtn.classList.toggle("hidden", window.pageYOffset < 280);
});

setInterval(tick, 1000);
// iniciar timers do topo (Próx. Rainha / Próx. FP)
updateTopTimers();
setInterval(updateTopTimers, 1000);

buildProviderSelectOptions();
renderSourceButtons();
if (currentData) {
  render(currentData);
  if (lastAnalysisEl && currentData.atualizado_em) {
    lastAnalysisEl.textContent = new Date(currentData.atualizado_em).toLocaleTimeString("pt-BR");
  }
  if (statusEl) statusEl.textContent = "Último resultado salvo localmente. Atualizando...";
} else {
  renderHighlights();
}
// Buscar dados pela primeira vez ao abrir a página
atualizar().catch(() => {});
// iniciar agendador alinhado aos sites (coleta +20s após atualização)
scheduleNextFetch();

// UI helpers for testing: history button and elapsed timer
createHistoryButton();
createElapsedDisplay();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // O app continua funcionando normalmente sem cache offline.
    });
  });
}
