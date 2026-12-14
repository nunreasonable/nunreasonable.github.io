const DEFAULT_LOCAL_API_BASE = "http://127.0.0.1:5056";
// O proxy da API mora no dominio raiz. O dashboard agora e servido em
// dashboard.daeese.me, que nao tem rota /api propria, entao as chamadas saem
// cross-origin para ca - o Worker da API libera essa origem por CORS.
const PROXY_API_ORIGIN = "https://daeese.me";
const PERMISSION_LABELS = {
  4: "Developer",
  3: "Superior",
  2: "Oficial",
  1: "NCO"
};

function isLocalHost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function getDefaultApiBase() {
  const { protocol, hostname } = window.location;

  // Desenvolvimento local: a pagina roda em http://localhost e fala direto com
  // o bot, sem passar pelo proxy.
  if (protocol !== "https:" && isLocalHost(hostname)) {
    return DEFAULT_LOCAL_API_BASE;
  }

  // Em daeese.me o proxy e same-origin. Em dashboard.daeese.me nao existe rota
  // /api, entao apontamos para o proxy no dominio raiz.
  return hostname === "daeese.me" ? "/api" : `${PROXY_API_ORIGIN}/api`;
}

function normalizeApiBase(value) {
  const input = (value || "").trim();
  if (!input) {
    return getDefaultApiBase();
  }

  if (input === "/") {
    return "";
  }

  try {
    const parsedUrl = new URL(input, window.location.origin);
    if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
      return parsedUrl.pathname.startsWith("/api") ? `${parsedUrl.origin}/api` : parsedUrl.origin;
    }
    // Esquema resolvido mas NAO http(s) (ex.: "javascript:foo"): nao e uma base
    // valida. Cai no default em vez de devolver o lixo cru - fetch() rejeitaria
    // de qualquer forma, mas a funcao promete uma base normalizada.
    return getDefaultApiBase();
  } catch {
  }

  if (input.startsWith("/api")) {
    return "/api";
  }

  // So caminhos relativos chegam aqui (o new URL acima resolveu qualquer coisa
  // com esquema). Um valor que nao comeca com "/" nao e um caminho de API valido.
  if (!input.startsWith("/")) {
    return getDefaultApiBase();
  }

  return input.replace(/\/$/, "");
}

function shouldForceProxyBase(value) {
  if (window.location.protocol !== "https:") {
    return false;
  }

  if (!/^https?:\/\//i.test(value)) {
    return false;
  }

  // Descarta valor guardado que nao vai funcionar numa pagina https: http://
  // e bloqueado como conteudo misto, e qualquer origem que nao seja a do proxy
  // oficial seria barrada no CORS. A origem da propria pagina tambem vale,
  // para o caso de o dashboard estar sendo servido em daeese.me.
  const acceptable = [PROXY_API_ORIGIN, window.location.origin];
  return !acceptable.some((origin) => value === origin || value.startsWith(`${origin}/`));
}

const storedApiBase = localStorage.getItem("dashboardApiBase") || "";
// Normalizar ANTES de validar. shouldForceProxyBase so reprova o que casa
// /^https?:\/\//, entao um valor guardado como "//evil.com" (sem esquema)
// passava cru pela checagem e, so entao, normalizeApiBase o resolvia contra a
// origem da pagina virando "https://evil.com" - e o token Bearer ia para o host
// do atacante. Validar o valor JA normalizado (a mesma ordem do submitLogin)
// fecha isso. So a CSP connect-src segurava esse caso antes.
const normalizedStored = normalizeApiBase(storedApiBase);
const initialApiBase = shouldForceProxyBase(normalizedStored) ? getDefaultApiBase() : normalizedStored;

const state = {
  apiBase: normalizeApiBase(initialApiBase),
  token: sessionStorage.getItem("dashboardToken") || "",
  user: null
};

const els = {
  loginView: document.getElementById("loginView"),
  dashboardView: document.getElementById("dashboardView"),
  apiBase: document.getElementById("apiBase"),
  linkCode: document.getElementById("linkCode"),
  loginBtn: document.getElementById("loginBtn"),
  loginMessage: document.getElementById("loginMessage"),
  profileAvatar: document.getElementById("profileAvatar"),
  profileName: document.getElementById("profileName"),
  profilePermission: document.getElementById("profilePermission"),
  refreshAuditBtn: document.getElementById("refreshAuditBtn"),
  logoutBtn: document.getElementById("logoutBtn"),
  roleUserId: document.getElementById("roleUserId"),
  roleId: document.getElementById("roleId"),
  roleCategory: document.getElementById("roleCategory"),
  roleChoice: document.getElementById("roleChoice"),
  roleReason: document.getElementById("roleReason"),
  addRoleBtn: document.getElementById("addRoleBtn"),
  removeRoleBtn: document.getElementById("removeRoleBtn"),
  roleMsg: document.getElementById("roleMsg"),
  msgChannelId: document.getElementById("msgChannelId"),
  channelOptions: document.getElementById("channelOptions"),
  discordLoginBtn: document.getElementById("discordLoginBtn"),
  loginDivider: document.getElementById("loginDivider"),
  msgContent: document.getElementById("msgContent"),
  sendMsgBtn: document.getElementById("sendMsgBtn"),
  msgSendStatus: document.getElementById("msgSendStatus"),
  punishUserId: document.getElementById("punishUserId"),
  punishReason: document.getElementById("punishReason"),
  timeoutMinutes: document.getElementById("timeoutMinutes"),
  timeoutBtn: document.getElementById("timeoutBtn"),
  removeRegimentBtn: document.getElementById("removeRegimentBtn"),
  punishMsg: document.getElementById("punishMsg"),
  auditList: document.getElementById("auditList"),
  auditEmpty: document.getElementById("auditEmpty"),

  tabs: Array.from(document.querySelectorAll(".tab")),
  tabPanels: Array.from(document.querySelectorAll(".tab-panel")),

  rosterSearch: document.getElementById("rosterSearch"),
  rosterRefreshBtn: document.getElementById("rosterRefreshBtn"),
  rosterTotals: document.getElementById("rosterTotals"),
  rosterBody: document.getElementById("rosterBody"),
  rosterMsg: document.getElementById("rosterMsg"),

  editUsername: document.getElementById("editUsername"),
  editNewUsername: document.getElementById("editNewUsername"),
  editKills: document.getElementById("editKills"),
  editDeaths: document.getElementById("editDeaths"),
  editAssists: document.getElementById("editAssists"),
  editBattles: document.getElementById("editBattles"),
  editScope: document.getElementById("editScope"),
  editSaveBtn: document.getElementById("editSaveBtn"),
  editRemoveBtn: document.getElementById("editRemoveBtn"),
  editMsg: document.getElementById("editMsg"),

  rankUsername: document.getElementById("rankUsername"),
  rankValue: document.getElementById("rankValue"),
  rankSaveBtn: document.getElementById("rankSaveBtn"),
  rankMsg: document.getElementById("rankMsg"),

  pushPending: document.getElementById("pushPending"),
  pushDryBtn: document.getElementById("pushDryBtn"),
  pushBtn: document.getElementById("pushBtn"),
  pushToSheet: document.getElementById("pushToSheet"),
  pushResult: document.getElementById("pushResult"),
  pushMsg: document.getElementById("pushMsg"),

  auditHistoryList: document.getElementById("auditHistoryList"),
  auditHistoryEmpty: document.getElementById("auditHistoryEmpty"),

  deployCode: document.getElementById("deployCode"),
  deployBtn: document.getElementById("deployBtn"),
  deployMsg: document.getElementById("deployMsg"),

  dmRoleId: document.getElementById("dmRoleId"),
  roleOptions: document.getElementById("roleOptions"),
  dmUserId: document.getElementById("dmUserId"),
  dmCode: document.getElementById("dmCode"),
  dmMessage: document.getElementById("dmMessage"),
  dmBtn: document.getElementById("dmBtn"),
  dmProgressWrap: document.getElementById("dmProgressWrap"),
  dmProgressBar: document.getElementById("dmProgressBar"),
  dmProgressText: document.getElementById("dmProgressText"),
  dmMsg: document.getElementById("dmMsg"),

  enlistUserId: document.getElementById("enlistUserId"),
  enlistRoblox: document.getElementById("enlistRoblox"),
  enlistSocial: document.getElementById("enlistSocial"),
  enlistBtn: document.getElementById("enlistBtn"),
  enlistResult: document.getElementById("enlistResult"),
  enlistMsg: document.getElementById("enlistMsg"),

  promotionsRefreshBtn: document.getElementById("promotionsRefreshBtn"),
  promotionsBody: document.getElementById("promotionsBody"),
  promoSummary: document.getElementById("promoSummary"),
  promoTotal: document.getElementById("promoTotal"),
  promoReady: document.getElementById("promoReady"),
  promotionsMsg: document.getElementById("promotionsMsg"),

  logLevel: document.getElementById("logLevel"),
  logQuery: document.getElementById("logQuery"),
  logRefreshBtn: document.getElementById("logRefreshBtn"),
  logAuto: document.getElementById("logAuto"),
  logCounts: document.getElementById("logCounts"),
  logOutput: document.getElementById("logOutput"),
  logMsg: document.getElementById("logMsg")
};

els.apiBase.value = state.apiBase;

function apiUrl(path) {
  const base = normalizeApiBase(state.apiBase);
  if (!base) {
    return path;
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  if (base.endsWith("/api") && normalizedPath.startsWith("/api/")) {
    return `${base}${normalizedPath.substring(4)}`;
  }

  if (base.startsWith("http://") || base.startsWith("https://")) {
    return `${base}${normalizedPath}`;
  }

  return `${base.startsWith("/") ? base : `/${base}`}${normalizedPath}`;
}

async function apiRequest(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };

  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  const requestUrl = apiUrl(path);
  let res;

  try {
    res = await fetch(requestUrl, {
      ...options,
      headers
    });
  } catch (err) {
    const usingInsecureApi = state.apiBase.startsWith("http://");
    const inHttpsPage = window.location.protocol === "https:";
    const remotePage = !isLocalHost(window.location.hostname);

    if (usingInsecureApi && inHttpsPage) {
      throw new Error("Conexao bloqueada pelo navegador: pagina HTTPS nao pode chamar API HTTP. Use /api ou HTTPS na API.");
    }

    if (state.apiBase.includes("127.0.0.1") && remotePage) {
      throw new Error("API em localhost nao funciona para acesso remoto. Use /api com proxy no servidor.");
    }

    throw new Error("Falha de rede ao conectar na API. Confira URL da API e se o bot esta online.");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      state.token = "";
      sessionStorage.removeItem("dashboardToken");
      state.user = null;
      showLogin();
    }

    throw new Error(data.error || fallbackApiError(res.status));
  }

  return data;
}

// Resposta sem a mensagem do bot: veio da Cloudflare, quase sempre com o bot
// reiniciando ou fora do ar (o tunel devolve uma pagina HTML de erro).
function fallbackApiError(status) {
  if ([502, 503, 504, 520, 521, 522, 523, 524, 530].includes(status)) {
    return "O bot está fora do ar ou reiniciando. Tente de novo em alguns segundos.";
  }
  if (status === 429) {
    return "Muitas requisições. Espere um pouco e tente de novo.";
  }
  return `A API respondeu com erro ${status}.`;
}

function parseDiscordSnowflake(value, label) {
  const raw = (value || "").trim();
  if (!/^\d{10,20}$/.test(raw)) {
    throw new Error(`${label} invalido. Informe um ID numerico do Discord.`);
  }

  return raw;
}

const FALLBACK_AVATAR = "https://cdn.discordapp.com/embed/avatars/0.png";

// Avatares vem da API do bot, que os repassa do Discord. So aceitamos http(s)
// para que um valor tipo "javascript:" nunca chegue a um atributo src.
function safeAvatarUrl(value) {
  const candidate = String(value || "").trim();
  if (/^https?:\/\//i.test(candidate)) {
    return candidate;
  }

  return FALLBACK_AVATAR;
}

/**
 * Escreve uma mensagem de status.
 *
 * O tom vira classe CSS em vez de cor inline: antes o vermelho de erro estava
 * escrito em hexadecimal aqui dentro, fora do sistema de cores da folha de
 * estilo, entao mudar a paleta nao alcancava esta mensagem.
 *
 * Aceita `true` como segundo argumento por compatibilidade com as chamadas
 * antigas, que passavam um booleano de "isError".
 */
function setMessage(el, text, tone = "") {
  const resolved = tone === true ? "error" : (tone || "");

  el.textContent = text;
  el.classList.remove("is-error", "is-success");

  if (!text) {
    return;
  }

  if (resolved === "error") {
    el.classList.add("is-error");
  } else if (resolved === "success") {
    el.classList.add("is-success");
  }
}

/**
 * Nome do nivel de permissao.
 *
 * A API ja devolve `permissionName`; PERMISSION_LABELS existe so como reserva
 * para o caso de uma resposta antiga sem esse campo. Preferir o valor do
 * servidor evita que os dois lados divirjam silenciosamente quando os niveis
 * mudarem no bot.
 */
function getPermissionLabel(level, serverName) {
  if (typeof serverName === "string" && serverName.trim()) {
    return serverName.trim();
  }

  return PERMISSION_LABELS[level] || "Desconhecido";
}

function showDashboard() {
  els.loginView.classList.add("hidden");
  els.dashboardView.classList.remove("hidden");

  // Reafirma o invariante em vez de confiar nas classes escritas a mao no
  // HTML: ao abrir o painel, exatamente uma aba esta visivel e as outras nao.
  // Roda depois de applyUser(), entao o loader da aba ja enxerga os botoes com
  // a permissao do usuario que acabou de entrar.
  selectTab(activeTabName());
}

// Aba marcada como ativa no HTML; cai na primeira se nenhuma estiver.
function activeTabName() {
  const marked = els.tabs.find((tab) => tab.classList.contains("is-active"));
  return (marked || els.tabs[0])?.dataset.tab;
}

function showLogin() {
  els.dashboardView.classList.add("hidden");
  els.loginView.classList.remove("hidden");

  // Sem isto, entrar com outra conta sem recarregar a pagina reaproveitaria os
  // dados carregados pela conta anterior.
  loadedTabs.clear();
}

function applyUser(user) {
  state.user = user;
  els.profileAvatar.src = safeAvatarUrl(user.avatarUrl);
  els.profileName.textContent = user.username;
  // "Patente - Permissão"; quem entra por ID (Developer) nao tem patente.
  const permission = getPermissionLabel(user.permissionLevel, user.permissionName);
  els.profilePermission.textContent = user.rank ? `${user.rank} - ${permission}` : permission;

  const level = Number(user.permissionLevel) || 0;

  /*
   * Os dois degraus de permissao do painel.
   *
   * NIVEL 1 (NCO/Officer) - administracao do dia a dia: mandar mensagem por
   * canal, consultar o efetivo, definir patente, corrigir numeros de um
   * jogador e anunciar deployment. Nada aqui remove ninguem nem sai falando
   * com servico de terceiro.
   *
   * NIVEL 2 (Regimental Command) - o que REMOVE gente, o que fala com API
   * EXTERNA e o que age em VOLUME: expulsar do regimento, timeout, cargo
   * (conceder tambem, porque dar cargo pode escalar privilegio), apagar
   * registro da auditoria, publicar no GitHub, alistar via ROBLOX, DM em massa
   * e os logs do bot - que carregam id de usuario e caminho da maquina.
   *
   * Estes numeros PRECISAM acompanhar o DashboardHttpService: aqui o botao so
   * fica cinza, quem de fato recusa e o servidor. Divergir faz a interface
   * mentir - botao aceso que devolve 403, ou apagado que funcionaria.
   */
  const canBasic = level >= 1;
  const canCommand = level >= 2;
  // Superior (Captain ou acima): o que tira gente ou da privilegio.
  const canFull = level >= 3;

  // Sempre reatribuido (nao so desabilitado) para que trocar de conta sem
  // recarregar a pagina reflita a permissao do usuario atual.
  function gate(elementos, permitido, alvoMsg, recusa) {
    elementos.forEach((el) => {
      if (el) {
        el.disabled = !permitido;
      }
    });

    if (alvoMsg) {
      setMessage(alvoMsg, permitido ? "" : recusa, !permitido);
    }
  }

  // --- Nivel 1: administracao basica ---------------------------------------
  gate([els.sendMsgBtn], canBasic, els.msgSendStatus,
    "Sua permissão não permite enviar mensagens pelo bot.");

  gate([els.rankSaveBtn], canBasic, els.rankMsg,
    "Sua permissão não permite definir patentes.");

  gate([els.deployBtn], canBasic, els.deployMsg,
    "Sua permissão não permite enviar deployments.");

  // --- Nivel 2: remove gente, API externa, ou volume -----------------------
  // Qualquer nivel mexe em cargos, mas so abaixo da propria patente: quem
  // decide e o bot, e os cargos acima aparecem bloqueados no menu.
  gate([els.addRoleBtn, els.removeRoleBtn], canBasic, els.roleMsg,
    "Sua permissão não permite gerenciar cargos.");

  gate([els.timeoutBtn], canCommand, els.punishMsg,
    "Punições administrativas exigem oficial (Serjeant Major ou acima).");
  gate([els.removeRegimentBtn], canFull, null, "");

  gate([els.pushBtn, els.pushDryBtn], canCommand, els.pushMsg,
    "Publicar a auditoria no GitHub exige permissão 2+.");

  gate([els.dmBtn], canCommand, els.dmMsg,
    "DM em massa exige permissão 2+.");

  gate([els.enlistBtn], canCommand, els.enlistMsg,
    "Alistar usuários exige permissão 2+.");

  /*
   * O painel de editar jogador tem os dois pesos no mesmo lugar: Salvar corrige
   * numeros e e nivel 1, Remover apaga o historico e e nivel 2. O backend
   * decide pela flag `remove` no corpo, e aqui os botoes seguem separados para
   * a tela contar a mesma historia.
   */
  gate([els.editSaveBtn], canBasic, null, "");
  gate([els.editRemoveBtn], canFull, null, "");
  setMessage(
    els.editMsg,
    canBasic
      ? (canFull ? "" : "Você pode editar; remover registros exige Captain ou acima.")
      : "Sua permissão não permite editar a auditoria.",
    !canBasic
  );

  gate([els.logRefreshBtn, els.logAuto], canCommand, els.logMsg,
    "Ver os logs do bot exige permissão 2+.");

  if (!canCommand) {
    stopLogAutoRefresh();
    els.logAuto.checked = false;
  }
}

/* ------------------------------------------------------------------ *
 * Abas
 * ------------------------------------------------------------------ */

/*
 * Cada aba carrega os proprios dados na primeira vez que e aberta, em vez de o
 * login puxar tudo de uma vez: quem entra para aplicar um timeout nao precisa
 * esperar o efetivo, o historico e as promocoes chegarem antes.
 *
 * Moderacao e Comunicacoes nao aparecem aqui porque nao leem nada - sao so
 * formularios de escrita.
 */
const TAB_LOADERS = {
  auditoria: async () => {
    await loadRoster();
    await loadAuditHistory();
  },
  alistamento: () => loadPromotions(),
  logs: async () => {
    // O painel de audit log do dashboard so exige sessao; o buffer de log do
    // bot exige nivel 2. Pedir o segundo sem permissao so renderia um 403
    // previsivel, entao seguimos o mesmo botao que applyUser() ja desabilitou.
    await loadAudit();
    if (!els.logRefreshBtn.disabled) {
      await loadLogs();
    }
  }
};

// Mensagem em que o erro de carga de cada aba aparece - dentro da propria aba,
// nunca derrubando o painel inteiro.
const TAB_ERROR_TARGETS = {
  auditoria: () => els.rosterMsg,
  alistamento: () => els.promotionsMsg,
  logs: () => els.logMsg
};

const loadedTabs = new Set();

async function ensureTabLoaded(name) {
  const loader = TAB_LOADERS[name];
  // state.user, nao state.token: o token vem do sessionStorage antes de
  // qualquer validacao, e buscar dados de aba antes de o /api/auth/me responder
  // so renderia um 401 na cara de quem esta com sessao expirada.
  if (!loader || loadedTabs.has(name) || !state.user) {
    return;
  }

  // Marcado antes de rodar: dois cliques rapidos na mesma aba nao disparam a
  // mesma carga duas vezes.
  loadedTabs.add(name);

  try {
    await loader();
    return true;
  } catch (err) {
    loadedTabs.delete(name);
    const target = TAB_ERROR_TARGETS[name]?.();
    if (target) {
      setMessage(target, err.message, true);
    }
    // Devolve false em vez de propagar: a troca de aba chama isto e nao tem o
    // que fazer com uma excecao - a mensagem de erro ja foi escrita acima.
    //
    // Quem CHAMA de proposito (o botao de atualizar) precisa saber que falhou,
    // porque antes essa informacao se perdia: o botao seguia direto para o
    // setMessage de sucesso e pintava "Efetivo atualizado." por cima do erro
    // que esta funcao acabara de escrever no MESMO elemento.
    return false;
  }
}

/*
 * Um dado que a aba mostra acabou de mudar. Se ela esta a vista, recarrega
 * agora; se nao, so descarta o cache para a proxima abertura buscar de novo.
 */
function invalidateTab(name) {
  loadedTabs.delete(name);
  if (activeTabName() === name) {
    ensureTabLoaded(name);
  }
}

function selectTab(name) {
  els.tabs.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
    // Roving tabindex: a fileira de abas e uma parada so no Tab, e as setas
    // andam entre elas. E o que o role="tablist" promete ao leitor de tela.
    tab.tabIndex = active ? 0 : -1;
  });

  els.tabPanels.forEach((panel) => {
    const active = panel.dataset.panel === name;
    panel.classList.toggle("hidden", !active);
    panel.hidden = !active;
    /*
     * O display inline e o que garante a troca.
     *
     * Esconder painel dependia de `.hidden { display: none }` vencer o
     * `.grid { display: grid }` da folha de estilo. Num navegador que ainda
     * segurava a versao antiga do CSS em cache - o Pages serve asset com
     * max-age de quatro horas - a regra perdida fazia os cinco paineis
     * aparecerem juntos e as abas pareciam nao fazer nada. Estilo inline ganha
     * de qualquer folha de autor, entao a troca deixa de depender de qual
     * versao do CSS o navegador tem em maos.
     */
    panel.style.display = active ? "" : "none";
  });

  // Sair da aba de logs desliga o auto-refresh: manter um timer batendo na
  // API por uma aba que ninguem esta vendo e so gasto.
  if (name !== "logs") {
    stopLogAutoRefresh();
  } else if (els.logAuto.checked) {
    startLogAutoRefresh();
  }

  ensureTabLoaded(name);
}

els.tabs.forEach((tab) => {
  tab.addEventListener("click", () => selectTab(tab.dataset.tab));
});

// Setas, Home e End movem a aba ativa, como manda o padrao de tablist.
els.tabs.forEach((tab, index) => {
  tab.addEventListener("keydown", (event) => {
    const last = els.tabs.length - 1;
    let target = null;

    if (event.key === "ArrowRight") {
      target = index === last ? 0 : index + 1;
    } else if (event.key === "ArrowLeft") {
      target = index === 0 ? last : index - 1;
    } else if (event.key === "Home") {
      target = 0;
    } else if (event.key === "End") {
      target = last;
    } else {
      return;
    }

    event.preventDefault();
    selectTab(els.tabs[target].dataset.tab);
    els.tabs[target].focus();
  });
});

/* ------------------------------------------------------------------ *
 * Helpers de renderizacao
 *
 * Toda a montagem de tabela e lista usa nos de texto, nunca innerHTML: nome
 * de jogador, patente e texto de excecao sao conteudo de terceiros. E a mesma
 * regra que loadAudit() ja seguia.
 * ------------------------------------------------------------------ */

function cell(text, className) {
  const td = document.createElement("td");
  td.textContent = text ?? "";
  if (className) {
    td.className = className;
  }
  return td;
}

function emptyRow(tbody, colspan, text) {
  const tr = document.createElement("tr");
  const td = document.createElement("td");
  td.colSpan = colspan;
  td.className = "empty-cell";
  td.textContent = text;
  tr.appendChild(td);
  tbody.appendChild(tr);
}

function formatDateTime(value) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleString("pt-BR");
}

function readCount(input, label) {
  const raw = (input.value || "").trim();
  if (raw === "") {
    // undefined, e nao 0: o campo omitido sai do JSON e o servidor mantem o
    // valor atual. Devolver 0 aqui zerava o contador de quem so limpasse a
    // caixa -- e, no caso de "Batalhas", isso apagava a elegibilidade do
    // jogador na escada de promocoes, sem aviso e sem confirmacao.
    return undefined;
  }

  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} precisa ser um número inteiro não negativo.`);
  }

  return value;
}

/*
 * O login busca so quem esta entrando. Efetivo, historico, promocoes e logs
 * ficam por conta de ensureTabLoaded(), na primeira vez que a aba for aberta -
 * assim uma falha em qualquer um deles aparece dentro da propria aba em vez de
 * derrubar o login de volta para a tela de codigo.
 */
async function loadMe() {
  const me = await apiRequest("/api/auth/me");
  applyUser(me.user);
  showDashboard();
  // Os menus sao conforto: se a lista falhar, os campos de ID continuam la.
  loadGuildOptions().catch(() => {});
}

/*
 * Canal da mensagem e cargo da DM: campos em que da para digitar o nome ou o
 * ID, com a lista do servidor como sugestao (datalist). Na hora de enviar o
 * nome vira ID. A gestao de cargos fica com um <select>: ali so vale o que o
 * bot aceita mexer.
 */
const pickMaps = { channel: new Map(), role: new Map() };

function normalizeName(value) {
  return String(value || "").trim().replace(/^[#@]/, "").toLowerCase();
}

function fillSuggestions(datalist, map, items) {
  datalist.replaceChildren();
  map.clear();
  const counts = new Map();
  for (const item of items) {
    const key = normalizeName(item.name);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const item of items) {
    const unique = counts.get(normalizeName(item.name)) === 1;
    // Nome repetido (canal homonimo em outra categoria) leva a categoria junto.
    const text = unique || !item.group ? `${item.prefix}${item.name}` : `${item.prefix}${item.name} (${item.group})`;
    const option = document.createElement("option");
    option.value = text;
    if (item.group) {
      option.label = item.group;
    }
    datalist.appendChild(option);
    map.set(normalizeName(text), item.id);
    if (unique) {
      map.set(normalizeName(item.name), item.id);
    }
  }
}

// Nome da lista, ID cru, ou erro dizendo o que faltou.
function resolvePick(value, map, label) {
  const raw = String(value || "").trim();
  if (/^\d{10,20}$/.test(raw)) {
    return raw;
  }
  const id = map.get(normalizeName(raw));
  if (id) {
    return id;
  }
  throw new Error(`${label} "${raw}" não encontrado. Escolha da lista ou informe o ID.`);
}

/*
 * Cargos: primeiro a categoria (as mesmas do servidor, com as patentes no
 * topo), depois o cargo dela. O que o bot recusa aparece desabilitado com o
 * motivo, em vez de sumir. O campo de ID fica escondido e recebe a escolha;
 * so aparece se a lista nao carregar.
 */
let roleGroups = new Map();

function option(value, text, disabled = false) {
  const el = document.createElement("option");
  el.value = value;
  el.textContent = text;
  el.disabled = disabled;
  return el;
}

function renderRoleChoices() {
  const roles = roleGroups.get(els.roleCategory.value) || [];
  els.roleChoice.replaceChildren(option("", "Escolha um cargo"));
  for (const role of roles) {
    // Nome vem do Discord: textContent, nunca innerHTML.
    const label = role.grantable ? `@${role.name}` : `@${role.name} (bloqueado)`;
    const el = option(role.id, label, !role.grantable);
    if (!role.grantable && role.refusal) {
      el.title = role.refusal;
    }
    els.roleChoice.appendChild(el);
  }
  els.roleId.value = "";
}

function fillRoleCategories(roles) {
  roleGroups = new Map();
  for (const role of roles) {
    const group = role.category || "Outros";
    if (!roleGroups.has(group)) {
      roleGroups.set(group, []);
    }
    roleGroups.get(group).push(role);
  }
  if (!roleGroups.size) {
    els.roleCategory.classList.add("hidden");
    els.roleChoice.classList.add("hidden");
    els.roleId.classList.remove("hidden");
    return;
  }
  els.roleCategory.replaceChildren(
    ...[...roleGroups.keys()].map((name) => option(name, name))
  );
  els.roleCategory.classList.remove("hidden");
  els.roleChoice.classList.remove("hidden");
  els.roleId.classList.add("hidden");
  renderRoleChoices();
}

els.roleCategory.addEventListener("change", renderRoleChoices);
els.roleChoice.addEventListener("change", () => {
  els.roleId.value = els.roleChoice.value;
});

async function loadGuildOptions() {
  const { channels = [], roles = [] } = await apiRequest("/api/guild/options");

  fillSuggestions(
    els.channelOptions,
    pickMaps.channel,
    channels.map((c) => ({ id: c.id, name: c.name, prefix: "#", group: c.category || "" }))
  );
  fillSuggestions(
    els.roleOptions,
    pickMaps.role,
    roles.map((r) => ({ id: r.id, name: r.name, prefix: "@", group: r.category || "" }))
  );

  fillRoleCategories(roles);
}

async function loadAudit() {
  const { logs } = await apiRequest("/api/audit", { method: "GET" });
  els.auditList.innerHTML = "";

  // Sem isto a lista simplesmente ficava em branco, sem dizer se estava vazia
  // ou se a carga tinha falhado.
  const hasLogs = Array.isArray(logs) && logs.length > 0;
  els.auditEmpty.classList.toggle("hidden", hasLogs);

  for (const log of Array.isArray(logs) ? logs : []) {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.src = safeAvatarUrl(log.actorAvatarUrl);
    img.alt = `Avatar de ${log.actorUsername}`;

    const main = document.createElement("div");
    main.className = "audit-main";

    // actorUsername/action/details sao controlados por qualquer membro do
    // Discord: montamos nos de texto em vez de interpolar em innerHTML.
    const actor = document.createElement("strong");
    actor.textContent = log.actorUsername ?? "";
    main.appendChild(actor);
    main.appendChild(document.createTextNode(` - ${log.action ?? ""}`));
    main.appendChild(document.createElement("br"));
    main.appendChild(document.createTextNode(log.details ?? ""));

    const time = document.createElement("span");
    time.className = "audit-time";
    const parsedTime = new Date(log.timestampUtc);
    time.textContent = Number.isNaN(parsedTime.getTime())
      ? ""
      : parsedTime.toLocaleString("pt-BR");

    main.appendChild(time);
    li.appendChild(img);
    li.appendChild(main);
    els.auditList.appendChild(li);
  }
}

async function submitLogin() {
  if (els.loginBtn.disabled) {
    return;
  }

  els.loginBtn.disabled = true;
  setMessage(els.loginMessage, "Autenticando...");
  state.apiBase = normalizeApiBase(els.apiBase.value);
  els.apiBase.value = state.apiBase;

  if (shouldForceProxyBase(state.apiBase)) {
    state.apiBase = getDefaultApiBase();
    els.apiBase.value = state.apiBase;
  }

  localStorage.setItem("dashboardApiBase", state.apiBase);

  if (state.apiBase.includes("127.0.0.1") && !isLocalHost(window.location.hostname)) {
    setMessage(els.loginMessage, "URL localhost so funciona na mesma maquina do bot. Use /api para acesso remoto.", true);
    els.loginBtn.disabled = false;
    return;
  }

  try {
    const data = await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ linkCode: els.linkCode.value.trim() })
    });

    state.token = data.token;
    sessionStorage.setItem("dashboardToken", state.token);
    setMessage(els.loginMessage, "Login realizado com sucesso.", "success");
    await loadMe();
  } catch (err) {
    setMessage(els.loginMessage, err.message, true);
  } finally {
    els.loginBtn.disabled = false;
  }
}

els.loginBtn.addEventListener("click", submitLogin);

/*
 * Login com o Discord. O botao so aparece se o bot tiver o client secret
 * configurado. O `state` vem do bot (uso unico, 10 min), fica no sessionStorage e precisa voltar
 * igual: sem isso, um link forjado logaria a pessoa na sessao de outro.
 */
const OAUTH_STATE_KEY = "dashboardOauthState";

async function setupDiscordLogin() {
  try {
    const config = await apiRequest("/api/auth/discord");
    if (!config.enabled) {
      return;
    }
    state.discordOauth = config;
    els.discordLoginBtn.classList.remove("hidden");
    els.loginDivider.classList.remove("hidden");
  } catch {
    // Sem o botao, o login por codigo continua ali.
  }
}

async function startDiscordLogin() {
  const config = state.discordOauth;
  if (!config) {
    return;
  }
  let oauthState;
  try {
    ({ state: oauthState } = await apiRequest("/api/auth/discord/state", { method: "POST", body: "{}" }));
  } catch (err) {
    setMessage(els.loginMessage, err.message, true);
    return;
  }
  sessionStorage.setItem(OAUTH_STATE_KEY, oauthState);
  const url = new URL("https://discord.com/oauth2/authorize");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: "code",
    redirect_uri: config.redirectUri,
    scope: "identify",
    state: oauthState,
    prompt: "none"
  }).toString();
  window.location.assign(url.toString());
}

els.discordLoginBtn.addEventListener("click", startDiscordLogin);

// Volta do discord.com com ?code=...&state=... (ou ?error=...).
async function finishDiscordLogin() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  const error = params.get("error");
  if (!code && !error) {
    return false;
  }

  // Tira o code da barra: nao vai para o historico nem para um print.
  history.replaceState(null, "", window.location.pathname + window.location.hash);
  const expected = sessionStorage.getItem(OAUTH_STATE_KEY);
  sessionStorage.removeItem(OAUTH_STATE_KEY);

  if (error) {
    setMessage(els.loginMessage, "Login com o Discord cancelado.", true);
    return true;
  }
  if (!expected || params.get("state") !== expected) {
    setMessage(els.loginMessage, "O retorno do Discord não confere. Tente entrar de novo.", true);
    return true;
  }

  setMessage(els.loginMessage, "Autenticando com o Discord...");
  try {
    const data = await apiRequest("/api/auth/discord", {
      method: "POST",
      body: JSON.stringify({ code, state: expected })
    });
    state.token = data.token;
    sessionStorage.setItem("dashboardToken", state.token);
    setMessage(els.loginMessage, "Login realizado com sucesso.", "success");
    await loadMe();
  } catch (err) {
    setMessage(els.loginMessage, err.message, true);
  }
  return true;
}

// Enter em qualquer um dos campos envia o login.
[els.apiBase, els.linkCode].forEach((input) => {
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitLogin();
    }
  });
});

els.logoutBtn.addEventListener("click", async () => {
  try {
    await apiRequest("/api/auth/logout", { method: "POST" });
  } catch {
  }

  // Sem isto os timers continuariam batendo na API depois do logout, com o
  // token ja invalidado, e cada tick devolveria 401.
  stopLogAutoRefresh();
  stopDmPolling();

  state.token = "";
  sessionStorage.removeItem("dashboardToken");
  state.user = null;
  showLogin();
});

els.refreshAuditBtn.addEventListener("click", async () => {
  els.refreshAuditBtn.disabled = true;
  try {
    // Pedido explicito: recarrega esteja a aba de Logs a vista ou nao.
    loadedTabs.delete("logs");
    // els.logMsg, e nao els.loginMessage: o #loginMessage vive dentro do
    // #loginView, que esta .hidden sempre que o painel esta a vista - qualquer
    // erro deste botao era escrito num elemento invisivel.
    if (await ensureTabLoaded("logs")) {
      setMessage(els.logMsg, "Audit log atualizado.", "success");
    }
  } finally {
    els.refreshAuditBtn.disabled = false;
  }
});

els.sendMsgBtn.addEventListener("click", async () => {
  try {
    await apiRequest("/api/messages/send", {
      method: "POST",
      body: JSON.stringify({
        channelId: resolvePick(els.msgChannelId.value, pickMaps.channel, "Canal"),
        message: els.msgContent.value
      })
    });

    setMessage(els.msgSendStatus, "Mensagem enviada com sucesso.", "success");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.msgSendStatus, err.message, true);
  }
});

els.addRoleBtn.addEventListener("click", async () => {
  try {
    await apiRequest("/api/roles/add", {
      method: "POST",
      body: JSON.stringify({
        userId: parseDiscordSnowflake(els.roleUserId.value, "Usuario"),
        roleId: parseDiscordSnowflake(els.roleId.value, "Cargo"),
        reason: els.roleReason.value.trim()
      })
    });

    setMessage(els.roleMsg, "Cargo adicionado.", "success");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.roleMsg, err.message, true);
  }
});

els.removeRoleBtn.addEventListener("click", async () => {
  try {
    await apiRequest("/api/roles/remove", {
      method: "POST",
      body: JSON.stringify({
        userId: parseDiscordSnowflake(els.roleUserId.value, "Usuario"),
        roleId: parseDiscordSnowflake(els.roleId.value, "Cargo"),
        reason: els.roleReason.value.trim()
      })
    });

    setMessage(els.roleMsg, "Cargo removido.", "success");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.roleMsg, err.message, true);
  }
});

els.timeoutBtn.addEventListener("click", async () => {
  try {
    const duration = Number(els.timeoutMinutes.value.trim());
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("Timeout invalido. Informe minutos maiores que zero.");
    }

    await apiRequest("/api/punishments/timeout", {
      method: "POST",
      body: JSON.stringify({
        userId: parseDiscordSnowflake(els.punishUserId.value, "Usuario"),
        durationMinutes: duration,
        reason: els.punishReason.value.trim()
      })
    });

    setMessage(els.punishMsg, "Timeout aplicado.", "success");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.punishMsg, err.message, true);
  }
});

els.removeRegimentBtn.addEventListener("click", async () => {
  try {
    await apiRequest("/api/punishments/remove-from-regiment", {
      method: "POST",
      body: JSON.stringify({
        userId: parseDiscordSnowflake(els.punishUserId.value, "Usuario"),
        reason: els.punishReason.value.trim()
      })
    });

    setMessage(els.punishMsg, "Usuário removido do regimento.", "success");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.punishMsg, err.message, true);
  }
});

/* ------------------------------------------------------------------ *
 * Auditoria
 * ------------------------------------------------------------------ */

let rosterCache = [];

function renderRoster() {
  const filter = (els.rosterSearch.value || "").trim().toLowerCase();
  const rows = filter
    ? rosterCache.filter((e) => (e.username || "").toLowerCase().includes(filter))
    : rosterCache;

  els.rosterBody.innerHTML = "";

  if (rows.length === 0) {
    emptyRow(els.rosterBody, 7, rosterCache.length === 0
      ? "Nenhum jogador registrado ainda."
      : "Nenhum jogador corresponde à busca.");
    return;
  }

  for (const entry of rows) {
    const tr = document.createElement("tr");
    tr.className = "clickable";
    tr.tabIndex = 0;
    tr.appendChild(cell(entry.username));
    tr.appendChild(cell(entry.kills));
    tr.appendChild(cell(entry.deaths));
    tr.appendChild(cell(entry.assists));
    tr.appendChild(cell(entry.kd));
    tr.appendChild(cell(entry.battles));
    tr.appendChild(cell(entry.rank || "—"));

    const fill = () => fillEditForm(entry);
    tr.addEventListener("click", fill);
    tr.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        fill();
      }
    });

    els.rosterBody.appendChild(tr);
  }
}

// Clicar numa linha preenche o formulario de edicao: sem isso seria preciso
// redigitar nome e numeros a mao, e um erro de digitacao criaria um jogador
// novo em vez de editar o existente.
function fillEditForm(entry) {
  els.editUsername.value = entry.username;
  els.editNewUsername.value = "";
  els.editKills.value = entry.kills;
  els.editDeaths.value = entry.deaths;
  els.editAssists.value = entry.assists;
  els.editBattles.value = entry.battles;
  els.rankUsername.value = entry.username;
  els.rankValue.value = entry.rank || "";
  setMessage(els.editMsg, `Carregado: ${entry.username}.`);
}

async function loadRoster() {
  const data = await apiRequest("/api/audit/roster");
  rosterCache = Array.isArray(data.entries) ? data.entries : [];

  const totals = data.totals || {};
  els.rosterTotals.textContent =
    `${totals.players ?? 0} jogadores · ${totals.battles ?? 0} batalhas · ${totals.kills ?? 0} kills` +
    (data.lastUpdatedUtc ? ` · atualizado em ${formatDateTime(data.lastUpdatedUtc)}` : "");

  const pending = Array.isArray(data.pending) ? data.pending : [];
  els.pushPending.textContent = pending.length === 0
    ? "Nenhum lote pendente. Publicar envia as mudanças feitas direto no arquivo."
    : `${pending.length} lote(s) pendente(s) na fila.`;

  renderRoster();
}

async function loadAuditHistory() {
  const { logs } = await apiRequest("/api/audit/history");
  els.auditHistoryList.innerHTML = "";

  const hasLogs = Array.isArray(logs) && logs.length > 0;
  els.auditHistoryEmpty.classList.toggle("hidden", hasLogs);

  for (const log of hasLogs ? logs : []) {
    const li = document.createElement("li");
    const main = document.createElement("div");
    main.className = "audit-main";

    const actor = document.createElement("strong");
    actor.textContent = log.username ?? "";
    main.appendChild(actor);
    main.appendChild(document.createTextNode(` — ${log.action ?? ""}`));
    main.appendChild(document.createElement("br"));
    main.appendChild(document.createTextNode(log.details ?? ""));

    const time = document.createElement("span");
    time.className = "audit-time";
    time.textContent = formatDateTime(log.timestampUtc);
    main.appendChild(time);

    li.appendChild(main);
    els.auditHistoryList.appendChild(li);
  }
}

els.rosterSearch.addEventListener("input", renderRoster);

els.rosterRefreshBtn.addEventListener("click", async () => {
  els.rosterRefreshBtn.disabled = true;
  try {
    loadedTabs.delete("auditoria");
    // So anuncia sucesso quando houve sucesso. O ensureTabLoaded ja escreveu o
    // erro em els.rosterMsg quando falhou.
    if (await ensureTabLoaded("auditoria")) {
      setMessage(els.rosterMsg, "Efetivo atualizado.", "success");
    }
  } finally {
    els.rosterRefreshBtn.disabled = false;
  }
});

els.editSaveBtn.addEventListener("click", async () => {
  try {
    const username = (els.editUsername.value || "").trim();
    if (!username) {
      throw new Error("Informe o jogador a editar.");
    }

    await apiRequest("/api/audit/entry", {
      method: "POST",
      body: JSON.stringify({
        username,
        newUsername: (els.editNewUsername.value || "").trim(),
        kills: readCount(els.editKills, "Kills"),
        deaths: readCount(els.editDeaths, "Deaths"),
        assists: readCount(els.editAssists, "Assists"),
        battles: readCount(els.editBattles, "Batalhas"),
        scope: els.editScope.value
      })
    });

    setMessage(els.editMsg, "Registro atualizado.", "success");
    invalidateTab("auditoria");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.editMsg, err.message, true);
  }
});

els.editRemoveBtn.addEventListener("click", async () => {
  const username = (els.editUsername.value || "").trim();
  if (!username) {
    setMessage(els.editMsg, "Informe o jogador a remover.", true);
    return;
  }

  // Remocao apaga historico acumulado de batalhas: vale uma confirmacao.
  if (!window.confirm(`Remover "${username}" de ${els.editScope.value}? Isso não pode ser desfeito pelo painel.`)) {
    return;
  }

  try {
    const result = await apiRequest("/api/audit/entry", {
      method: "POST",
      body: JSON.stringify({ username, scope: els.editScope.value, remove: true })
    });

    setMessage(els.editMsg, `Removido (${result.removed} registro(s)).`, "success");
    invalidateTab("auditoria");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.editMsg, err.message, true);
  }
});

els.rankSaveBtn.addEventListener("click", async () => {
  try {
    const username = (els.rankUsername.value || "").trim();
    if (!username) {
      throw new Error("Informe o jogador.");
    }

    const result = await apiRequest("/api/audit/ranks", {
      method: "POST",
      body: JSON.stringify({ ranks: [{ username, rank: (els.rankValue.value || "").trim() }] })
    });

    if (Array.isArray(result.missing) && result.missing.length > 0) {
      throw new Error(`Jogador não encontrado na auditoria: ${result.missing.join(", ")}`);
    }

    setMessage(els.rankMsg, result.changed > 0 ? "Patente definida." : "Nada mudou: a patente já era essa.", "success");
    invalidateTab("auditoria");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.rankMsg, err.message, true);
  }
});

async function runPush(dryRun) {
  const button = dryRun ? els.pushDryBtn : els.pushBtn;
  button.disabled = true;
  setMessage(els.pushMsg, dryRun ? "Simulando..." : "Publicando...");

  try {
    const result = await apiRequest("/api/audit/push", {
      method: "POST",
      body: JSON.stringify({ dryRun, sheet: els.pushToSheet.checked })
    });

    const lines = [
      result.nothingToDo
        ? "Nada a publicar: o GitHub já está igual ao arquivo local."
        : (dryRun ? "Prévia — nada foi gravado nem enviado." : "Publicado no GitHub."),
      `Lotes pendentes: ${result.pendingBatches ?? 0}`,
      `Lotes consolidados: ${result.batchesApplied ?? 0}`,
      `Jogadores atualizados: ${result.playersUpdated ?? 0}`,
      `Batalhas somadas: ${result.battlesAdded ?? 0}`,
      `Total no efetivo: ${result.totalEntries ?? 0}`
    ];

    if (Array.isArray(result.newPlayers) && result.newPlayers.length > 0) {
      lines.push(`Novos jogadores: ${result.newPlayers.join(", ")}`);
    }
    // A planilha so entra quando o bot tem o app da web configurado e havia
    // lote pendente: sem isso o push vai so ao GitHub.
    if (result.sheetEnabled && result.hasPending) {
      lines.push(dryRun
        ? `Planilha: ${result.sheetRows ?? 0} linha(s) iriam para a EventLogs`
        : `Planilha: ${result.sheetRows ?? 0} linha(s) gravada(s) na EventLogs`);
      if (Array.isArray(result.sheetAddedToRoster) && result.sheetAddedToRoster.length > 0) {
        lines.push(`Novos na Roster: ${result.sheetAddedToRoster.join(", ")}`);
      }
    }
    if (result.auditCommitUrl) {
      lines.push(`Commit: ${result.auditCommitUrl}`);
    }

    els.pushResult.textContent = lines.join("\n");
    els.pushResult.classList.remove("hidden");
    setMessage(els.pushMsg, dryRun ? "Prévia concluída." : "Publicação concluída.", "success");

    invalidateTab("auditoria");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.pushMsg, err.message, true);
  } finally {
    button.disabled = false;
  }
}

els.pushDryBtn.addEventListener("click", () => runPush(true));

els.pushBtn.addEventListener("click", () => {
  if (window.confirm("Publicar a auditoria? A fila pendente será consolidada, gravada na planilha e enviada ao GitHub.")) {
    runPush(false);
  }
});

/* ------------------------------------------------------------------ *
 * Comunicacoes
 * ------------------------------------------------------------------ */

els.deployBtn.addEventListener("click", async () => {
  try {
    const codigo = (els.deployCode.value || "").trim();
    if (!codigo) {
      throw new Error("Informe o código do jogo.");
    }

    const result = await apiRequest("/api/deployment", {
      method: "POST",
      body: JSON.stringify({ codigo })
    });

    const extra = result.warning ? ` ${result.warning}` : "";
    setMessage(els.deployMsg, `Deployment enviado (${result.rolesPinged} cargo(s) pingado(s)).${extra}`, "success");
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.deployMsg, err.message, true);
  }
});

let dmPollTimer = null;

function renderDmJob(job) {
  els.dmProgressWrap.classList.remove("hidden");

  const sent = job.sent ?? 0;
  const failed = job.failed ?? 0;
  const total = job.total ?? 0;
  const targetName = job.targetName ?? "—";
  const done = sent + failed;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  els.dmProgressBar.style.width = `${percent}%`;

  const stateLabel = {
    enviando: "Enviando",
    concluido: "Concluído",
    falhou: "Falhou",
    abortado: "Abortado",
    cancelado: "Cancelado"
  }[job.state] || job.state;
  els.dmProgressText.textContent =
    `${stateLabel} — ${sent} enviada(s), ${failed} falha(s) de ${total} para ${targetName}.`;

  if (job.state !== "enviando") {
    stopDmPolling();
    const failures = Array.isArray(job.failureSamples) && job.failureSamples.length > 0
      ? ` Exemplos de falha: ${job.failureSamples.slice(0, 5).join(", ")}.`
      : "";
    setMessage(
      els.dmMsg,
      job.state === "falhou" ? `Envio interrompido: ${job.error || "erro desconhecido"}` : `Envio concluído.${failures}`,
      job.state === "falhou" ? "error" : "success"
    );
  }
}

function stopDmPolling() {
  if (dmPollTimer !== null) {
    window.clearInterval(dmPollTimer);
    dmPollTimer = null;
  }
}

function startDmPolling(jobId) {
  stopDmPolling();
  dmPollTimer = window.setInterval(async () => {
    try {
      const { job } = await apiRequest(`/api/dm/status?jobId=${encodeURIComponent(jobId)}`);
      renderDmJob(job);
    } catch (err) {
      stopDmPolling();
      setMessage(els.dmMsg, `Perdi o acompanhamento do envio: ${err.message}`, true);
    }
  }, 4000);
}

els.dmBtn.addEventListener("click", async () => {
  try {
    const roleRaw = (els.dmRoleId.value || "").trim();
    const userRaw = (els.dmUserId.value || "").trim();

    if (!roleRaw && !userRaw) {
      throw new Error("Escolha um cargo ou informe o ID de um usuário.");
    }

    const payload = {
      code: (els.dmCode.value || "").trim(),
      message: els.dmMessage.value
    };

    if (roleRaw) {
      payload.roleId = resolvePick(roleRaw, pickMaps.role, "Cargo");
    }
    if (userRaw) {
      payload.userId = parseDiscordSnowflake(userRaw, "Usuario");
    }

    const result = await apiRequest("/api/dm", { method: "POST", body: JSON.stringify(payload) });

    // O envio continua no bot mesmo que esta aba seja fechada: o job vive no
    // servidor e pode ser reencontrado pelo jobId.
    setMessage(els.dmMsg, `Envio iniciado para ${result.job.total} destinatário(s). Isso pode levar bastante tempo.`, "success");
    renderDmJob(result.job);
    startDmPolling(result.job.jobId);
    invalidateTab("logs");
  } catch (err) {
    setMessage(els.dmMsg, err.message, true);
  }
});

/* ------------------------------------------------------------------ *
 * Alistamento e promocoes
 * ------------------------------------------------------------------ */

els.enlistBtn.addEventListener("click", async () => {
  els.enlistBtn.disabled = true;
  setMessage(els.enlistMsg, "Verificando a conta no ROBLOX...");

  try {
    const result = await apiRequest("/api/enlist", {
      method: "POST",
      body: JSON.stringify({
        userId: parseDiscordSnowflake(els.enlistUserId.value, "Usuario"),
        robloxUsername: (els.enlistRoblox.value || "").trim(),
        socialRole: els.enlistSocial.checked
      })
    });

    const lines = [
      `Idade da conta: ${result.accountAgeDays} dias`,
      `Amigos: ${result.friends}`,
      `Badges: ${result.badges}`
    ];

    if (result.approved) {
      lines.push(`Cargos adicionados: ${(result.rolesAdded || []).join(", ") || "nenhum"}`);
      lines.push(`Apelido alterado: ${result.nicknameChanged ? "sim" : "não"}`);
      if (Array.isArray(result.warnings) && result.warnings.length > 0) {
        lines.push("", "Avisos:", ...result.warnings.map((w) => `- ${w}`));
      }
    }

    els.enlistResult.textContent = lines.join("\n");
    els.enlistResult.classList.remove("hidden");

    // Reprovado nao e erro de rede: a consulta funcionou e a resposta foi
    // "negado". Por isso a API devolve 200 e o tom aqui e de erro, com os
    // numeros que motivaram a recusa a vista.
    setMessage(
      els.enlistMsg,
      result.approved ? "Usuário alistado." : (result.reason || "Alistamento negado."),
      result.approved ? "success" : "error"
    );

    invalidateTab("logs");
  } catch (err) {
    setMessage(els.enlistMsg, err.message, true);
  } finally {
    els.enlistBtn.disabled = false;
  }
});

// Extraido do handler do botao para que abrir a aba Alistamento tambem carregue
// a tabela; o botao continua existindo como recarga explicita.
async function loadPromotions() {
  const data = await apiRequest("/api/promotions");
  els.promotionsBody.innerHTML = "";

  const players = Array.isArray(data.players) ? data.players : [];
  if (players.length === 0) {
    emptyRow(els.promotionsBody, 6, "Nenhum jogador na auditoria ainda.");
  }

  for (const p of players) {
    const tr = document.createElement("tr");
    tr.appendChild(cell(p.username));
    tr.appendChild(cell(p.currentRank || "—"));
    tr.appendChild(cell(p.battles));
    tr.appendChild(cell(p.targetRank || p.nextRank || "—"));
    tr.appendChild(ladderCell(p));

    const situacao = p.promotable
      ? (p.needsApproval ? "Elegível (exige avaliação)" : "Elegível")
      : (p.status === "OutsideLadder" ? "Fora da escada" : "Em dia");
    tr.appendChild(cell(situacao, p.promotable ? "is-eligible" : ""));

    els.promotionsBody.appendChild(tr);
  }

  els.promoTotal.textContent = String(data.total ?? 0);
  els.promoReady.textContent = String(data.promotable ?? 0);
  els.promoSummary.classList.remove("hidden");
  // Um quadro depois, para a transicao enxergar o 0 antes do valor real.
  requestAnimationFrame(() => {
    for (const bar of els.promotionsBody.querySelectorAll(".ladder-fill")) {
      bar.style.setProperty("--share", bar.dataset.share);
    }
  });
  setMessage(els.promotionsMsg, `${data.promotable ?? 0} elegível(is) de ${data.total ?? 0} jogador(es).`, "success");
}

// Barra de batalhas ate a proxima patente. Quem ja pode subir fica cheio.
function ladderCell(p) {
  const td = document.createElement("td");
  const battles = Number(p.battles) || 0;
  const missing = Number(p.battlesToNext) || 0;
  const outside = p.status === "OutsideLadder";
  const share = p.promotable ? 1 : missing > 0 ? battles / (battles + missing) : 0;

  const wrap = document.createElement("div");
  wrap.className = "ladder-cell";
  const bar = document.createElement("div");
  bar.className = "ladder-bar";
  const fill = document.createElement("div");
  fill.className = p.promotable ? "ladder-fill is-ready" : "ladder-fill";
  fill.dataset.share = String(Math.min(1, share));
  bar.appendChild(fill);
  const label = document.createElement("span");
  label.textContent = outside ? "—" : p.promotable ? "pronto" : missing > 0 ? `faltam ${missing}` : "—";
  wrap.append(bar, label);
  td.appendChild(wrap);
  return td;
}

els.promotionsRefreshBtn.addEventListener("click", async () => {
  els.promotionsRefreshBtn.disabled = true;
  try {
    loadedTabs.delete("alistamento");
    await ensureTabLoaded("alistamento");
  } finally {
    els.promotionsRefreshBtn.disabled = false;
  }
});

/* ------------------------------------------------------------------ *
 * Logs
 * ------------------------------------------------------------------ */

let logAutoTimer = null;

function stopLogAutoRefresh() {
  if (logAutoTimer !== null) {
    window.clearInterval(logAutoTimer);
    logAutoTimer = null;
  }
}

function startLogAutoRefresh() {
  stopLogAutoRefresh();
  logAutoTimer = window.setInterval(() => {
    loadLogs().catch((err) => {
      // Nao morrer em silencio: antes o timer parava mas o checkbox seguia
      // marcado e o operador achava que acompanhava os logs ao vivo. Desmarca e
      // avisa, como o startDmPolling ja faz.
      stopLogAutoRefresh();
      els.logAuto.checked = false;
      setMessage(els.logMsg, `Atualização automática interrompida: ${err.message}`, true);
    });
  }, 10000);
}

async function loadLogs() {
  const params = new URLSearchParams({ take: "200" });
  if (els.logLevel.value) {
    params.set("level", els.logLevel.value);
  }
  if ((els.logQuery.value || "").trim()) {
    params.set("q", els.logQuery.value.trim());
  }

  const data = await apiRequest(`/api/logs?${params.toString()}`);
  const logs = Array.isArray(data.logs) ? data.logs : [];

  const counts = data.counts || {};
  els.logCounts.textContent =
    `Buffer: ${counts.info ?? 0} info · ${counts.aviso ?? 0} aviso · ${counts.erro ?? 0} erro · ${counts.totalSeen ?? 0} linha(s) desde o último reinício.`;

  // textContent, nao innerHTML: uma linha de log pode conter qualquer coisa,
  // inclusive o conteudo de uma mensagem do Discord vindo numa excecao.
  els.logOutput.textContent = logs.length === 0
    ? "Nenhuma linha corresponde ao filtro."
    : logs
        .map((l) => `[${new Date(l.timestampUtc).toLocaleTimeString("pt-BR")}] ${String(l.level).padEnd(5)} ${l.text}`)
        .join("\n");

  setMessage(els.logMsg, `${logs.length} linha(s).`);
}

els.logRefreshBtn.addEventListener("click", async () => {
  els.logRefreshBtn.disabled = true;
  try {
    await loadLogs();
  } catch (err) {
    setMessage(els.logMsg, err.message, true);
  } finally {
    els.logRefreshBtn.disabled = false;
  }
});

els.logLevel.addEventListener("change", () => {
  loadLogs().catch((err) => setMessage(els.logMsg, err.message, true));
});

els.logAuto.addEventListener("change", () => {
  if (els.logAuto.checked) {
    startLogAutoRefresh();
    loadLogs().catch((err) => setMessage(els.logMsg, err.message, true));
  } else {
    stopLogAutoRefresh();
  }
});

(async function bootstrap() {
  /*
   * Aplica o invariante das abas ja no carregamento, e nao so depois do login:
   * exatamente uma aba visivel desde o primeiro frame, aconteca o que acontecer
   * com a folha de estilo.
   *
   * Aqui embaixo, e nao logo apos os listeners das abas: selectTab() chama
   * stopLogAutoRefresh(), que le um `let` declarado no fim do arquivo. Chamada
   * antes disso, ela morre em temporal dead zone e leva junto todo o resto do
   * modulo - os proprios handlers de login incluidos.
   */
  selectTab(activeTabName());

  showLogin();
  setupDiscordLogin();
  if (await finishDiscordLogin()) {
    return;
  }
  if (!state.token) {
    return;
  }

  try {
    await loadMe();
  } catch {
    state.token = "";
    sessionStorage.removeItem("dashboardToken");
    showLogin();
  }
})();
