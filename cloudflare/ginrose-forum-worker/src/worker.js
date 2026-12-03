// Forum do Ginrose e do Ginrose Studio, em daeese.me/api/forum/*.
//
// A pagina (apps.daeese.me/ginrose/forum/) e estatica e fala com esta API por
// fetch. Tres tipos de cliente:
//
//   navegador  -> cookie de sessao __Host-gf, criado pelo login do Discord com
//                 o app do Sollarety (scope identify), que passa pelo
//                 daeese-fun-oauth (ver login e ForumAuth). O token do Discord
//                 e revogado logo depois de ler quem e a pessoa.
//   Sollarety  -> Bearer FORUM_BOT_SECRET em /bot/*. E o supervisor: le a fila
//                 de posts nao revisados, olha cada um com as regras e a IA
//                 local dele e esconde o que for spam ou abuso; tambem serve o
//                 /forum do Discord.
//   GitHub     -> webhooks assinados (GITHUB_WEBHOOK_SECRET) em /github, que
//                 alimentam a aba Activity com commits, releases e issues.
//
// Os posts aparecem na hora. Antes de gravar, o proprio Worker barra o obvio
// (conta nova demais, ritmo, convite de Discord, links demais de quem acabou
// de chegar, texto repetido); o resto fica para o Sollarety, que revisa em
// cerca de um minuto quando esta no ar.
//
// CSRF: toda escrita do navegador exige Origin na lista e corpo JSON. O cookie
// e SameSite=Lax, entao um POST de outro site nem leva a sessao.

import { WorkerEntrypoint } from "cloudflare:workers";

const PREFIX = "/api/forum";
const DISCORD_API = "https://discord.com/api/v10";
const SESSION_COOKIE = "__Host-gf";
const STATE_COOKIE = "__Host-gf_state";
const SESSION_MS = 30 * 24 * 3600 * 1000;
const STATE_SECONDS = 600;

const CATEGORIES = ["ginrose", "studio"];
const KINDS = ["discussion", "question", "bug", "idea"];
const BUG_STATUS = ["open", "confirmed", "fixed", "wontfix"];
const TITLE = [8, 120];
const BODY = [10, 8000];
const REASON = [3, 300];
const TOPICS_PAGE = 30;
const POSTS_PAGE = 50;
const REPORTS_TO_HIDE = 3;
const DISCORD_ID = /^\d{17,20}$/;
const DISCORD_EPOCH = 1420070400000n;

const encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function limiterKey(request) {
	const ip = request.headers.get("CF-Connecting-IP") || "";
	if (!ip.includes(":") || ip.includes(".")) {
		return ip || "unknown";
	}
	const [head, tail] = ip.toLowerCase().split("::");
	const headGroups = head ? head.split(":") : [];
	const tailGroups = tail ? tail.split(":") : [];
	const groups = tail === undefined
		? headGroups
		: [...headGroups, ...Array(8 - headGroups.length - tailGroups.length).fill("0"), ...tailGroups];
	return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

function base64url(bytes) {
	let text = "";
	for (const b of bytes) text += String.fromCharCode(b);
	return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(size = 32) {
	const buffer = new Uint8Array(size);
	crypto.getRandomValues(buffer);
	return base64url(buffer);
}

async function sha256(text) {
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
	return base64url(new Uint8Array(digest));
}

async function safeEqual(a, b) {
	const [ha, hb] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(a)),
		crypto.subtle.digest("SHA-256", encoder.encode(b))
	]);
	return crypto.subtle.timingSafeEqual(ha, hb);
}

function readCookie(request, name) {
	return readCookieHeader(request.headers.get("Cookie") || "", name);
}

function readCookieHeader(header, name) {
	for (const part of header.split(";")) {
		const [key, ...rest] = part.trim().split("=");
		if (key === name) return rest.join("=");
	}
	return "";
}

function cookie(name, value, maxAge) {
	return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function allowedOrigins(env) {
	return (env.ALLOWED_ORIGINS || "https://apps.daeese.me").split(",").map((o) => o.trim()).filter(Boolean);
}

function modIds(env) {
	return new Set((env.MOD_IDS || "").split(",").map((id) => id.trim()).filter((id) => DISCORD_ID.test(id)));
}

function isMod(env, userId) {
	return Boolean(userId) && modIds(env).has(userId);
}

// Quando a conta do Discord foi criada, tirado do proprio id (snowflake).
export function accountCreatedAt(id) {
	return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}

function json(data, status = 200, headers = {}) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
	});
}

function fail(status, code, extra = {}) {
	return json({ error: code, ...extra }, status);
}

function withCors(response, request, env) {
	const origin = request.headers.get("Origin");
	if (origin && allowedOrigins(env).includes(origin)) {
		response.headers.set("Access-Control-Allow-Origin", origin);
		response.headers.set("Access-Control-Allow-Credentials", "true");
		response.headers.append("Vary", "Origin");
	}
	return response;
}

function clean(text) {
	return String(text ?? "")
		.replace(/\r\n?/g, "\n")
		// Controles invisiveis e caracteres de direcao (truque de spam e de
		// disfarce de link), mantendo quebra de linha e tab.
		.replace(/[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "")
		.trim();
}

function inRange(text, [min, max]) {
	return text.length >= min && text.length <= max;
}

function userView(row, prefix = "") {
	if (!row || !row[`${prefix}id`]) return null;
	return {
		id: row[`${prefix}id`],
		name: row[`${prefix}name`],
		handle: row[`${prefix}handle`],
		avatar: row[`${prefix}avatar`] || null
	};
}

// ---------------------------------------------------------------------------
// Moderacao automatica do proprio Worker (o que nao precisa de IA)
// ---------------------------------------------------------------------------

const INVITE = /(discord\.gg|discord(?:app)?\.com\/invite|dsc\.gg)\//i;
const SHORTENERS = /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|shorturl\.at|tiny\.cc|ow\.ly)\//i;

// Devolve o codigo do motivo, ou null quando passa. `trusted` = a pessoa ja
// tem posts revisados e visiveis; quem acabou de chegar posta menos links.
export function automod(text, { trusted = false, mod = false } = {}) {
	if (mod) return null;
	if (INVITE.test(text)) return "invite";
	if (SHORTENERS.test(text)) return "shortener";
	const links = (text.match(/https?:\/\//gi) || []).length;
	if (links > (trusted ? 8 : 2)) return "links";
	if (/(.)\1{29,}/su.test(text)) return "spam";
	const letters = text.replace(/[^\p{L}]/gu, "");
	if (letters.length >= 40 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return "caps";
	return null;
}

// Ritmo e repeticao, lidos do banco. Vale para quem nao e mod.
async function pacing(env, userId, body, isTopic) {
	const now = Date.now();
	const row = await env.DB.prepare(
		`SELECT
			(SELECT MAX(created_at) FROM posts WHERE author_id = ?1) AS last_at,
			(SELECT COUNT(*) FROM posts WHERE author_id = ?1 AND created_at > ?2) AS posts_hour,
			(SELECT COUNT(*) FROM topics WHERE author_id = ?1 AND created_at > ?2) AS topics_hour,
			(SELECT COUNT(*) FROM posts WHERE author_id = ?1 AND created_at > ?2 AND body = ?3) AS same_body,
			(SELECT COUNT(*) FROM posts WHERE author_id = ?1 AND hidden = 0 AND reviewed = 1) AS good_posts`
	).bind(userId, now - 3600 * 1000, body).first();

	if (row.last_at && now - row.last_at < 20 * 1000) return { code: "slow" };
	if (row.same_body > 0) return { code: "duplicate" };
	if (row.posts_hour >= 30) return { code: "post_limit" };
	if (isTopic && row.topics_hour >= 3) return { code: "topic_limit" };
	return { code: null, trusted: row.good_posts >= 3 };
}

// ---------------------------------------------------------------------------
// Sessao
// ---------------------------------------------------------------------------

async function currentUser(request, env) {
	const token = readCookie(request, SESSION_COOKIE);
	if (!token || token.length > 100) return null;
	const row = await env.DB.prepare(
		`SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
		 WHERE s.token_hash = ? AND s.expires_at > ?`
	).bind(await sha256(token), Date.now()).first();
	return row || null;
}

function postBlock(env, user) {
	if (!user) return "login";
	if (user.banned_until !== null && user.banned_until !== undefined
		&& (user.banned_until === 0 || user.banned_until > Date.now())) {
		return "banned";
	}
	const days = Number(env.MIN_ACCOUNT_DAYS || 7);
	if (!isMod(env, user.id) && Date.now() - accountCreatedAt(user.id) < days * 86400 * 1000) {
		return "young";
	}
	return null;
}

function returnPath(raw) {
	// So caminhos dentro da propria pagina do forum: ?t=12, #new... Nada de
	// URL absoluta (redirect aberto).
	const value = String(raw || "");
	return /^[?#][\w=&%.#-]{0,200}$/.test(value) ? value : "";
}

// O login do Discord passa pelo daeese-fun-oauth: o redirect dele
// (daeese.me/oauth/fun/callback) ja esta cadastrado no app do Sollarety e ele
// ja tem o client secret. Este Worker so gera o state; o fun-oauth troca o
// code, le quem e a pessoa e chama ForumAuth.completeLogin (service binding,
// sem rota HTTP) para criar a sessao. O prefixo "gf." no state e como o
// fun-oauth sabe que o login e do forum.
const STATE_PREFIX = "gf.";

async function login(request, env, url) {
	const nonce = randomToken(24);
	const back = returnPath(url.searchParams.get("r"));
	const params = new URLSearchParams({
		client_id: env.DISCORD_CLIENT_ID,
		redirect_uri: env.DISCORD_REDIRECT_URI,
		response_type: "code",
		scope: "identify",
		state: `${STATE_PREFIX}${nonce}`,
		prompt: "none"
	});
	return new Response(null, {
		status: 302,
		headers: {
			Location: `https://discord.com/oauth2/authorize?${params}`,
			"Set-Cookie": cookie(STATE_COOKIE, `${nonce}.${encodeURIComponent(back)}`, STATE_SECONDS),
			"Cache-Control": "no-store"
		}
	});
}

// Confere o state contra o cookie e, com a pessoa ja lida do Discord, cria a
// sessao. Devolve para onde mandar o navegador e os Set-Cookie.
async function completeLogin(env, { cookieHeader, state, user }) {
	const forum = env.FORUM_URL;
	const clearState = cookie(STATE_COOKIE, "", 0);
	const bounce = (reason) => ({ location: `${forum}?login=${reason}`, cookies: [clearState] });

	const raw = readCookieHeader(cookieHeader || "", STATE_COOKIE);
	const dot = raw.indexOf(".");
	const expected = dot < 0 ? raw : raw.slice(0, dot);
	let back = "";
	try {
		back = returnPath(decodeURIComponent(dot < 0 ? "" : raw.slice(dot + 1)));
	} catch {
		back = "";
	}
	const nonce = String(state || "").startsWith(STATE_PREFIX) ? String(state).slice(STATE_PREFIX.length) : "";
	if (!expected || !nonce || !(await safeEqual(nonce, expected))) return bounce("expired");
	if (!user || !DISCORD_ID.test(String(user.id || ""))) return bounce("failed");

	const now = Date.now();
	const name = clean(user.global_name || user.username).slice(0, 64) || "user";
	const handle = clean(user.username).slice(0, 64);
	const avatar = /^(a_)?[0-9a-f]{32}$/.test(user.avatar || "") ? user.avatar : null;
	const token = randomToken();

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO users (id, name, handle, avatar, created_at, last_seen) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
			 ON CONFLICT(id) DO UPDATE SET name = excluded.name, handle = excluded.handle,
			 avatar = excluded.avatar, last_seen = excluded.last_seen`
		).bind(user.id, name, handle, avatar, now),
		env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
		env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
			.bind(await sha256(token), user.id, now + SESSION_MS)
	]);
	return { location: `${forum}${back}`, cookies: [clearState, cookie(SESSION_COOKIE, token, SESSION_MS / 1000)] };
}

export class ForumAuth extends WorkerEntrypoint {
	async completeLogin(input) {
		return completeLogin(this.env, input);
	}
}

async function logout(request, env) {
	const token = readCookie(request, SESSION_COOKIE);
	if (token) {
		await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
	}
	return json({ ok: true }, 200, { "Set-Cookie": cookie(SESSION_COOKIE, "", 0) });
}

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

async function me(env, user) {
	if (!user) return json({ user: null, mod: false, block: "login" });
	return json({
		user: userView(user),
		mod: isMod(env, user.id),
		block: postBlock(env, user),
		bannedUntil: user.banned_until ?? null,
		banReason: user.ban_reason ?? null
	});
}

const TOPIC_COLUMNS = `t.id, t.category, t.kind, t.title, t.created_at, t.last_post_at, t.pinned, t.locked,
	t.hidden, t.status, t.solved_post_id,
	(SELECT COUNT(*) FROM posts p WHERE p.topic_id = t.id AND p.hidden = 0) - 1 AS replies,
	a.id AS a_id, a.name AS a_name, a.handle AS a_handle, a.avatar AS a_avatar,
	l.id AS l_id, l.name AS l_name, l.handle AS l_handle, l.avatar AS l_avatar`;

function topicView(row) {
	return {
		id: row.id,
		category: row.category,
		kind: row.kind,
		title: row.title,
		createdAt: row.created_at,
		lastPostAt: row.last_post_at,
		pinned: Boolean(row.pinned),
		locked: Boolean(row.locked),
		hidden: Boolean(row.hidden),
		status: row.status,
		solvedPostId: row.solved_post_id,
		replies: Math.max(0, row.replies ?? 0),
		author: userView(row, "a_"),
		lastAuthor: userView(row, "l_")
	};
}

async function listTopics(env, url, viewer) {
	const category = url.searchParams.get("cat");
	const kind = url.searchParams.get("kind");
	const query = clean(url.searchParams.get("q")).slice(0, 80);
	const page = Math.max(1, Math.min(1000, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1));
	const mod = viewer && isMod(env, viewer.id);

	const where = [];
	const binds = [];
	if (!mod) where.push("t.hidden = 0");
	if (CATEGORIES.includes(category)) { where.push("t.category = ?"); binds.push(category); }
	if (KINDS.includes(kind)) { where.push("t.kind = ?"); binds.push(kind); }
	if (query) {
		where.push("t.title LIKE ? ESCAPE '\\'");
		binds.push(`%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
	}
	const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";

	const [rows, count] = await env.DB.batch([
		env.DB.prepare(
			`SELECT ${TOPIC_COLUMNS} FROM topics t
			 JOIN users a ON a.id = t.author_id LEFT JOIN users l ON l.id = t.last_author_id
			 ${filter} ORDER BY t.pinned DESC, t.last_post_at DESC LIMIT ? OFFSET ?`
		).bind(...binds, TOPICS_PAGE, (page - 1) * TOPICS_PAGE),
		env.DB.prepare(`SELECT COUNT(*) AS n FROM topics t ${filter}`).bind(...binds)
	]);

	return json({
		topics: rows.results.map(topicView),
		page,
		pages: Math.max(1, Math.ceil(count.results[0].n / TOPICS_PAGE))
	});
}

async function loadTopic(env, id) {
	return env.DB.prepare(
		`SELECT ${TOPIC_COLUMNS}, t.author_id FROM topics t
		 JOIN users a ON a.id = t.author_id LEFT JOIN users l ON l.id = t.last_author_id WHERE t.id = ?`
	).bind(id).first();
}

async function showTopic(env, url, viewer, id) {
	const row = await loadTopic(env, id);
	const mod = viewer && isMod(env, viewer.id);
	if (!row || (row.hidden && !mod && row.author_id !== viewer?.id)) return fail(404, "not_found");

	const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
	const [posts, count] = await env.DB.batch([
		env.DB.prepare(
			`SELECT p.*, u.id AS a_id, u.name AS a_name, u.handle AS a_handle, u.avatar AS a_avatar
			 FROM posts p JOIN users u ON u.id = p.author_id
			 WHERE p.topic_id = ? ORDER BY p.id LIMIT ? OFFSET ?`
		).bind(id, POSTS_PAGE, (page - 1) * POSTS_PAGE),
		env.DB.prepare("SELECT COUNT(*) AS n FROM posts WHERE topic_id = ?").bind(id)
	]);

	const block = postBlock(env, viewer);
	return json({
		topic: topicView(row),
		posts: posts.results.map((p) => {
			const mine = viewer && p.author_id === viewer.id;
			const visible = !p.hidden || mod || mine;
			return {
				id: p.id,
				author: userView(p, "a_"),
				body: visible ? p.body : null,
				createdAt: p.created_at,
				editedAt: p.edited_at,
				first: Boolean(p.first),
				hidden: Boolean(p.hidden),
				hiddenBy: p.hidden ? (p.hidden_by === "author" ? "author" : (mod ? p.hidden_by : "moderation")) : null,
				hiddenReason: p.hidden && (mod || mine) ? p.hidden_reason : null,
				reviewed: mod ? Boolean(p.reviewed) : undefined,
				mine: Boolean(mine)
			};
		}),
		page,
		pages: Math.max(1, Math.ceil(count.results[0].n / POSTS_PAGE)),
		canReply: !block && (!row.locked || mod),
		canSolve: Boolean(viewer) && (mod || row.author_id === viewer.id) && row.kind === "question"
	});
}

async function listActivity(env, url) {
	const repo = url.searchParams.get("repo");
	const repos = Object.keys(githubRepos(env));
	const filtered = repos.includes(repo);
	const rows = await env.DB.prepare(
		`SELECT * FROM activity ${filtered ? "WHERE repo = ?" : ""} ORDER BY at DESC LIMIT 60`
	).bind(...(filtered ? [repo] : [])).all();
	return json({
		repos,
		items: rows.results.map((r) => ({
			id: r.id, repo: r.repo, kind: r.kind, actor: r.actor, actorAvatar: r.actor_avatar,
			title: r.title, url: r.url, detail: r.detail, ref: r.ref, at: r.at
		}))
	}, 200, { "Cache-Control": "public, max-age=30" });
}

// ---------------------------------------------------------------------------
// Escrita
// ---------------------------------------------------------------------------

async function readJson(request) {
	const type = request.headers.get("Content-Type") || "";
	if (!type.startsWith("application/json")) return null;
	const text = await request.text();
	if (text.length > 20000) return null;
	try {
		const value = JSON.parse(text);
		return value && typeof value === "object" ? value : null;
	} catch {
		return null;
	}
}

async function guardWrite(env, request, user, body, isTopic) {
	const block = postBlock(env, user);
	if (block) return fail(403, block);
	const mod = isMod(env, user.id);
	if (env.WRITE_LIMITER) {
		const { success } = await env.WRITE_LIMITER.limit({ key: `u:${user.id}` });
		if (!success) return fail(429, "slow");
	}
	if (mod) return null;
	const pace = await pacing(env, user.id, body, isTopic);
	if (pace.code) return fail(429, pace.code);
	const auto = automod(body, { trusted: pace.trusted });
	if (auto) return fail(422, auto);
	return null;
}

async function createTopic(env, request, user) {
	const input = await readJson(request);
	if (!input) return fail(400, "bad_request");
	const category = String(input.category || "");
	const kind = String(input.kind || "");
	const title = clean(input.title).replace(/\s+/g, " ");
	const body = clean(input.body);
	if (!CATEGORIES.includes(category) || !KINDS.includes(kind)) return fail(400, "bad_request");
	if (!inRange(title, TITLE)) return fail(422, "title_length");
	if (!inRange(body, BODY)) return fail(422, "body_length");

	const blocked = await guardWrite(env, request, user, `${title}\n${body}`, true);
	if (blocked) return blocked;
	const titleAuto = isMod(env, user.id) ? null : automod(title);
	if (titleAuto) return fail(422, titleAuto);

	const now = Date.now();
	const [topic] = await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO topics (category, kind, title, author_id, created_at, last_post_at, last_author_id, status)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?4, ?6)`
		).bind(category, kind, title, user.id, now, kind === "bug" ? "open" : null),
		env.DB.prepare(
			`INSERT INTO posts (topic_id, author_id, body, created_at, first, reviewed)
			 VALUES (last_insert_rowid(), ?, ?, ?, 1, ?)`
		).bind(user.id, body, now, isMod(env, user.id) ? 1 : 0)
	]);
	return json({ id: topic.meta.last_row_id }, 201);
}

async function reply(env, request, user, topicId) {
	const input = await readJson(request);
	if (!input) return fail(400, "bad_request");
	const body = clean(input.body);
	if (!inRange(body, BODY)) return fail(422, "body_length");

	const topic = await env.DB.prepare("SELECT id, locked, hidden FROM topics WHERE id = ?").bind(topicId).first();
	const mod = isMod(env, user.id);
	if (!topic || (topic.hidden && !mod)) return fail(404, "not_found");
	if (topic.locked && !mod) return fail(403, "locked");

	const blocked = await guardWrite(env, request, user, body, false);
	if (blocked) return blocked;

	const now = Date.now();
	const [post] = await env.DB.batch([
		env.DB.prepare(
			"INSERT INTO posts (topic_id, author_id, body, created_at, reviewed) VALUES (?, ?, ?, ?, ?)"
		).bind(topicId, user.id, body, now, mod ? 1 : 0),
		env.DB.prepare("UPDATE topics SET last_post_at = ?, last_author_id = ? WHERE id = ?").bind(now, user.id, topicId)
	]);
	return json({ id: post.meta.last_row_id }, 201);
}

async function loadPost(env, id) {
	return env.DB.prepare(
		`SELECT p.*, t.locked, t.author_id AS topic_author, t.kind, t.hidden AS topic_hidden
		 FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id = ?`
	).bind(id).first();
}

async function editPost(env, request, user, postId) {
	const input = await readJson(request);
	if (!input) return fail(400, "bad_request");
	const post = await loadPost(env, postId);
	const mod = isMod(env, user.id);
	if (!post || post.author_id !== user.id) return fail(404, "not_found");
	if (post.hidden && post.hidden_by !== "author" && !mod) return fail(403, "hidden");
	if (post.locked && !mod) return fail(403, "locked");

	const body = clean(input.body);
	if (!inRange(body, BODY)) return fail(422, "body_length");
	const block = postBlock(env, user);
	if (block) return fail(403, block);
	if (!mod) {
		const auto = automod(body, {});
		if (auto) return fail(422, auto);
	}

	const statements = [
		// Texto novo, revisao nova: o Sollarety olha de novo.
		env.DB.prepare("UPDATE posts SET body = ?, edited_at = ?, reviewed = ? WHERE id = ?")
			.bind(body, Date.now(), mod ? 1 : 0, postId)
	];
	if (post.first && input.title !== undefined) {
		const title = clean(input.title).replace(/\s+/g, " ");
		if (!inRange(title, TITLE)) return fail(422, "title_length");
		if (!mod && automod(title)) return fail(422, automod(title));
		statements.push(env.DB.prepare("UPDATE topics SET title = ? WHERE id = ?").bind(title, post.topic_id));
	}
	await env.DB.batch(statements);
	return json({ ok: true });
}

// Esconder e mostrar de novo: o post, e o topico junto quando e o primeiro.
function setHidden(env, post, hidden, by, reason) {
	const statements = [
		env.DB.prepare("UPDATE posts SET hidden = ?, hidden_by = ?, hidden_reason = ? WHERE id = ?")
			.bind(hidden ? 1 : 0, hidden ? by : null, hidden ? reason : null, post.id)
	];
	if (post.first) {
		statements.push(env.DB.prepare("UPDATE topics SET hidden = ? WHERE id = ?").bind(hidden ? 1 : 0, post.topic_id));
	} else if (hidden) {
		// Resposta aceita escondida deixa de ser a resposta aceita.
		statements.push(env.DB.prepare("UPDATE topics SET solved_post_id = NULL WHERE solved_post_id = ?").bind(post.id));
	}
	return statements;
}

function logAction(env, actor, action, target, reason) {
	return env.DB.prepare("INSERT INTO modlog (actor, action, target, reason, at) VALUES (?, ?, ?, ?, ?)")
		.bind(actor, action, String(target), reason || null, Date.now());
}

async function deletePost(env, user, postId) {
	const post = await loadPost(env, postId);
	if (!post || post.author_id !== user.id) return fail(404, "not_found");
	if (post.hidden) return json({ ok: true });
	await env.DB.batch(setHidden(env, post, true, "author", null));
	return json({ ok: true });
}

async function reportPost(env, request, user, postId) {
	const input = await readJson(request);
	if (!input) return fail(400, "bad_request");
	const reason = clean(input.reason).slice(0, REASON[1]);
	if (!inRange(reason, REASON)) return fail(422, "reason_length");
	const block = postBlock(env, user);
	if (block) return fail(403, block);
	const post = await loadPost(env, postId);
	if (!post || post.hidden || post.author_id === user.id) return fail(404, "not_found");

	await env.DB.prepare(
		`INSERT INTO reports (post_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT(post_id, reporter_id) DO NOTHING`
	).bind(postId, user.id, reason, Date.now()).run();

	const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE post_id = ? AND resolved = 0")
		.bind(postId).first();
	if (n >= REPORTS_TO_HIDE && !isMod(env, post.author_id)) {
		await env.DB.batch([
			...setHidden(env, post, true, "reports", `${n} reports`),
			logAction(env, "reports", "hide_post", postId, `${n} reports`)
		]);
	}
	return json({ ok: true });
}

async function solve(env, request, user, topicId) {
	const input = await readJson(request);
	if (!input) return fail(400, "bad_request");
	const topic = await env.DB.prepare("SELECT author_id, kind FROM topics WHERE id = ?").bind(topicId).first();
	if (!topic || topic.kind !== "question") return fail(404, "not_found");
	if (topic.author_id !== user.id && !isMod(env, user.id)) return fail(403, "forbidden");
	const postId = input.postId === null ? null : Number(input.postId);
	if (postId !== null) {
		const post = await env.DB.prepare("SELECT id FROM posts WHERE id = ? AND topic_id = ? AND first = 0 AND hidden = 0")
			.bind(postId, topicId).first();
		if (!post) return fail(404, "not_found");
	}
	await env.DB.prepare("UPDATE topics SET solved_post_id = ? WHERE id = ?").bind(postId, topicId).run();
	return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Moderacao (mods pelo site, ou o Sollarety em nome de um mod)
// ---------------------------------------------------------------------------

// Uma acao de moderacao. `actor` e o id do mod, ou "sollarety". Devolve
// { ok } ou { error, status }.
async function moderate(env, actor, input) {
	const target = String(input.target || "");
	const action = String(input.action || "");
	const reason = clean(input.reason).slice(0, REASON[1]) || null;
	const id = Number.parseInt(String(input.id || ""), 10);

	if (target === "post") {
		const post = await loadPost(env, id);
		if (!post) return { status: 404, error: "not_found" };
		if (action === "hide") {
			await env.DB.batch([...setHidden(env, post, true, actor, reason), logAction(env, actor, "hide_post", id, reason)]);
		} else if (action === "restore") {
			await env.DB.batch([
				...setHidden(env, post, false, null, null),
				env.DB.prepare("UPDATE posts SET reviewed = 1 WHERE id = ?").bind(id),
				env.DB.prepare("UPDATE reports SET resolved = 1 WHERE post_id = ?").bind(id),
				logAction(env, actor, "restore_post", id, reason)
			]);
		} else if (action === "dismiss") {
			await env.DB.batch([
				env.DB.prepare("UPDATE reports SET resolved = 1 WHERE post_id = ?").bind(id),
				logAction(env, actor, "dismiss_reports", id, reason)
			]);
		} else {
			return { status: 400, error: "bad_request" };
		}
		return { ok: true };
	}

	if (target === "topic") {
		const topic = await env.DB.prepare("SELECT id, kind FROM topics WHERE id = ?").bind(id).first();
		if (!topic) return { status: 404, error: "not_found" };
		const updates = {
			pin: "pinned = 1", unpin: "pinned = 0", lock: "locked = 1", unlock: "locked = 0"
		};
		if (updates[action]) {
			await env.DB.batch([
				env.DB.prepare(`UPDATE topics SET ${updates[action]} WHERE id = ?`).bind(id),
				logAction(env, actor, `${action}_topic`, id, reason)
			]);
			return { ok: true };
		}
		if (action === "status" && topic.kind === "bug" && BUG_STATUS.includes(input.status)) {
			await env.DB.batch([
				env.DB.prepare("UPDATE topics SET status = ? WHERE id = ?").bind(input.status, id),
				logAction(env, actor, `bug_${input.status}`, id, reason)
			]);
			return { ok: true };
		}
		if (action === "move" && CATEGORIES.includes(input.category)) {
			await env.DB.batch([
				env.DB.prepare("UPDATE topics SET category = ? WHERE id = ?").bind(input.category, id),
				logAction(env, actor, `move_${input.category}`, id, reason)
			]);
			return { ok: true };
		}
		return { status: 400, error: "bad_request" };
	}

	if (target === "user") {
		const userId = String(input.id || "");
		if (!DISCORD_ID.test(userId)) return { status: 400, error: "bad_request" };
		if (isMod(env, userId)) return { status: 403, error: "forbidden" };
		if (action === "ban") {
			const days = Number(input.days || 0);
			const until = days > 0 ? Date.now() + Math.min(days, 3650) * 86400 * 1000 : 0;
			// A conta pode nunca ter entrado no forum; o ban vale do mesmo jeito.
			await env.DB.batch([
				env.DB.prepare(
					`INSERT INTO users (id, name, handle, created_at, last_seen, banned_until, ban_reason)
					 VALUES (?1, 'user', '', ?2, ?2, ?3, ?4)
					 ON CONFLICT(id) DO UPDATE SET banned_until = excluded.banned_until, ban_reason = excluded.ban_reason`
				).bind(userId, Date.now(), until, reason),
				env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
				logAction(env, actor, days > 0 ? `ban_${days}d` : "ban", userId, reason)
			]);
			return { ok: true };
		}
		if (action === "unban") {
			await env.DB.batch([
				env.DB.prepare("UPDATE users SET banned_until = NULL, ban_reason = NULL WHERE id = ?").bind(userId),
				logAction(env, actor, "unban", userId, reason)
			]);
			return { ok: true };
		}
		return { status: 400, error: "bad_request" };
	}

	return { status: 400, error: "bad_request" };
}

async function modQueue(env) {
	const [reports, hidden] = await env.DB.batch([
		env.DB.prepare(
			`SELECT r.post_id, COUNT(*) AS n, GROUP_CONCAT(r.reason, ' | ') AS reasons, MAX(r.created_at) AS at,
				p.body, p.topic_id, p.hidden, t.title, u.id AS a_id, u.name AS a_name, u.handle AS a_handle, u.avatar AS a_avatar
			 FROM reports r JOIN posts p ON p.id = r.post_id JOIN topics t ON t.id = p.topic_id
			 JOIN users u ON u.id = p.author_id
			 WHERE r.resolved = 0 GROUP BY r.post_id ORDER BY at DESC LIMIT 50`
		),
		env.DB.prepare(
			`SELECT p.id, p.body, p.topic_id, p.hidden_by, p.hidden_reason, p.created_at, t.title,
				u.id AS a_id, u.name AS a_name, u.handle AS a_handle, u.avatar AS a_avatar
			 FROM posts p JOIN topics t ON t.id = p.topic_id JOIN users u ON u.id = p.author_id
			 WHERE p.hidden = 1 AND p.hidden_by <> 'author' ORDER BY p.id DESC LIMIT 50`
		)
	]);
	return {
		reports: reports.results.map((r) => ({
			postId: r.post_id, topicId: r.topic_id, title: r.title, body: r.body.slice(0, 500),
			count: r.n, reasons: r.reasons, at: r.at, hidden: Boolean(r.hidden), author: userView(r, "a_")
		})),
		hidden: hidden.results.map((p) => ({
			postId: p.id, topicId: p.topic_id, title: p.title, body: p.body.slice(0, 500),
			hiddenBy: p.hidden_by, reason: p.hidden_reason, at: p.created_at, author: userView(p, "a_")
		}))
	};
}

// ---------------------------------------------------------------------------
// Sollarety (Bearer FORUM_BOT_SECRET)
// ---------------------------------------------------------------------------

async function botAuthorized(request, env) {
	if (!env.FORUM_BOT_SECRET) return false;
	const header = request.headers.get("Authorization") || "";
	const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
	return Boolean(presented) && safeEqual(presented, env.FORUM_BOT_SECRET);
}

async function botQueue(env) {
	const rows = await env.DB.prepare(
		`SELECT p.id, p.topic_id, p.body, p.first, p.created_at, t.title, t.category, t.kind,
			u.id AS a_id, u.name AS a_name, u.handle AS a_handle, u.avatar AS a_avatar,
			(SELECT COUNT(*) FROM posts q WHERE q.author_id = p.author_id AND q.hidden = 0 AND q.reviewed = 1) AS author_good
		 FROM posts p JOIN topics t ON t.id = p.topic_id JOIN users u ON u.id = p.author_id
		 WHERE p.reviewed = 0 AND p.hidden = 0 ORDER BY p.id LIMIT 20`
	).all();
	return json({
		posts: rows.results.map((p) => ({
			id: p.id, topicId: p.topic_id, title: p.title, category: p.category, kind: p.kind,
			first: Boolean(p.first), body: p.body, createdAt: p.created_at,
			author: userView(p, "a_"), authorGoodPosts: p.author_good,
			authorAccountCreatedAt: accountCreatedAt(p.a_id)
		}))
	});
}

async function botReview(env, request) {
	const input = await readJson(request);
	if (!input || !Array.isArray(input.reviews)) return fail(400, "bad_request");
	const statements = [];
	for (const review of input.reviews.slice(0, 50)) {
		const id = Number.parseInt(String(review.id), 10);
		const post = await loadPost(env, id);
		if (!post) continue;
		const reason = clean(review.reason).slice(0, REASON[1]) || null;
		statements.push(env.DB.prepare("UPDATE posts SET reviewed = 1 WHERE id = ?").bind(id));
		if (review.verdict === "hide" && !post.hidden && !isMod(env, post.author_id)) {
			statements.push(...setHidden(env, post, true, "sollarety", reason));
			statements.push(logAction(env, "sollarety", "hide_post", id, reason));
		}
	}
	if (statements.length) await env.DB.batch(statements);
	return json({ ok: true });
}

async function botRecent(env, url) {
	const limit = Math.max(1, Math.min(25, Number.parseInt(url.searchParams.get("limit") || "10", 10) || 10));
	const [topics, posts] = await env.DB.batch([
		env.DB.prepare(
			`SELECT ${TOPIC_COLUMNS} FROM topics t JOIN users a ON a.id = t.author_id
			 LEFT JOIN users l ON l.id = t.last_author_id
			 WHERE t.hidden = 0 ORDER BY t.created_at DESC LIMIT ?`
		).bind(limit),
		env.DB.prepare(
			`SELECT p.id, p.topic_id, p.body, p.created_at, t.title,
				u.id AS a_id, u.name AS a_name, u.handle AS a_handle, u.avatar AS a_avatar
			 FROM posts p JOIN topics t ON t.id = p.topic_id JOIN users u ON u.id = p.author_id
			 WHERE p.hidden = 0 AND p.first = 0 AND t.hidden = 0 ORDER BY p.id DESC LIMIT ?`
		).bind(limit)
	]);
	return json({
		forumUrl: env.FORUM_URL,
		topics: topics.results.map(topicView),
		replies: posts.results.map((p) => ({
			id: p.id, topicId: p.topic_id, title: p.title, body: p.body.slice(0, 300),
			createdAt: p.created_at, author: userView(p, "a_")
		}))
	});
}

async function botModerate(env, request) {
	const input = await readJson(request);
	if (!input) return fail(400, "bad_request");
	const actor = String(input.actor || "");
	// O bot so age em nome de quem e mod aqui. A lista vale para os dois lados.
	if (!isMod(env, actor)) return fail(403, "forbidden");
	const result = await moderate(env, actor, input);
	return result.ok ? json({ ok: true }) : fail(result.status, result.error);
}

// ---------------------------------------------------------------------------
// GitHub (webhooks assinados)
// ---------------------------------------------------------------------------

function githubRepos(env) {
	try {
		const value = JSON.parse(env.GITHUB_REPOS || "{}");
		return value && typeof value === "object" ? value : {};
	} catch {
		return {};
	}
}

async function githubSignatureOk(env, body, header) {
	if (!env.GITHUB_WEBHOOK_SECRET || !header.startsWith("sha256=")) return false;
	const key = await crypto.subtle.importKey(
		"raw", encoder.encode(env.GITHUB_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
	);
	const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
	const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
	return safeEqual(hex, header.slice(7));
}

function short(text, max) {
	const value = String(text || "").replace(/\s+/g, " ").trim();
	return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function githubUrl(value) {
	return typeof value === "string" && value.startsWith("https://github.com/") ? value : null;
}

// Transforma um evento do GitHub nas linhas da aba Activity. Exportado para
// os testes.
export function githubItems(event, payload, branches) {
	const repo = payload.repository?.full_name;
	const sender = payload.sender || {};
	const actor = short(sender.login || "github", 40);
	const avatar = typeof sender.avatar_url === "string" && sender.avatar_url.startsWith("https://avatars.githubusercontent.com/")
		? sender.avatar_url : null;
	const items = [];
	const add = (item) => {
		if (item.url) items.push({ repo, actor, actor_avatar: avatar, detail: null, ref: null, ...item });
	};

	if (event === "push") {
		const branch = String(payload.ref || "").replace(/^refs\/heads\//, "");
		if (!payload.ref?.startsWith("refs/heads/") || !branches.includes(branch)) return [];
		for (const commit of (payload.commits || []).slice(-20)) {
			if (!commit.distinct) continue;
			const [headline, ...rest] = String(commit.message || "").split("\n");
			add({
				id: `${repo}:commit:${commit.id}`,
				kind: "commit",
				actor: short(commit.author?.username || commit.author?.name || actor, 40),
				title: short(headline, 160),
				detail: short(rest.join(" "), 280) || null,
				url: githubUrl(commit.url),
				ref: branch,
				at: Date.parse(commit.timestamp) || Date.now()
			});
		}
	} else if (event === "release" && payload.action === "published") {
		const release = payload.release || {};
		add({
			id: `${repo}:release:${release.id}`,
			kind: "release",
			title: short(release.name || release.tag_name, 160),
			detail: short(release.body, 280) || null,
			url: githubUrl(release.html_url),
			ref: short(release.tag_name, 60),
			at: Date.parse(release.published_at) || Date.now()
		});
	} else if (event === "issues" && ["opened", "closed", "reopened"].includes(payload.action)) {
		const issue = payload.issue || {};
		add({
			id: `${repo}:issue:${issue.id}:${payload.action}:${Date.parse(issue.updated_at) || 0}`,
			kind: `issue_${payload.action}`,
			title: short(issue.title, 160),
			detail: payload.action === "opened" ? (short(issue.body, 280) || null) : null,
			url: githubUrl(issue.html_url),
			ref: `#${issue.number}`,
			at: Date.parse(issue.updated_at) || Date.now()
		});
	} else if (event === "issue_comment" && payload.action === "created") {
		const issue = payload.issue || {};
		const comment = payload.comment || {};
		add({
			id: `${repo}:comment:${comment.id}`,
			kind: "comment",
			title: short(issue.title, 160),
			detail: short(comment.body, 280) || null,
			url: githubUrl(comment.html_url),
			ref: `#${issue.number}`,
			at: Date.parse(comment.created_at) || Date.now()
		});
	} else if (event === "pull_request" && ["opened", "closed"].includes(payload.action)) {
		const pr = payload.pull_request || {};
		const action = payload.action === "closed" ? (pr.merged ? "merged" : "closed") : "opened";
		add({
			id: `${repo}:pr:${pr.id}:${action}`,
			kind: `pr_${action}`,
			title: short(pr.title, 160),
			url: githubUrl(pr.html_url),
			ref: `#${pr.number}`,
			at: Date.parse(pr.updated_at) || Date.now()
		});
	} else if (event === "watch" && payload.action === "started") {
		add({
			id: `${repo}:star:${sender.id}`,
			kind: "star",
			title: repo,
			url: githubUrl(payload.repository?.html_url),
			at: Date.now()
		});
	} else if (event === "fork") {
		add({
			id: `${repo}:fork:${payload.forkee?.id}`,
			kind: "fork",
			title: short(payload.forkee?.full_name, 120),
			url: githubUrl(payload.forkee?.html_url),
			at: Date.now()
		});
	}
	return items;
}

async function githubWebhook(env, request) {
	const body = await request.text();
	if (body.length > 1024 * 1024) return fail(413, "too_large");
	if (!(await githubSignatureOk(env, body, request.headers.get("X-Hub-Signature-256") || ""))) {
		return fail(401, "bad_signature");
	}
	const event = request.headers.get("X-GitHub-Event") || "";
	if (event === "ping") return json({ ok: true });

	let payload;
	try {
		payload = JSON.parse(body);
	} catch {
		return fail(400, "bad_request");
	}
	const repos = githubRepos(env);
	const repo = payload.repository?.full_name;
	if (!repo || !(repo in repos)) return json({ ok: true, ignored: "repo" });

	const items = githubItems(event, payload, repos[repo] || []);
	if (!items.length) return json({ ok: true, ignored: "event" });

	await env.DB.batch([
		...items.map((i) => env.DB.prepare(
			`INSERT INTO activity (id, repo, kind, actor, actor_avatar, title, url, detail, ref, at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`
		).bind(i.id, i.repo, i.kind, i.actor, i.actor_avatar, i.title, i.url, i.detail, i.ref, i.at)),
		env.DB.prepare("DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY at DESC LIMIT 1000)")
	]);
	return json({ ok: true, stored: items.length });
}

// ---------------------------------------------------------------------------
// Roteamento
// ---------------------------------------------------------------------------

async function route(request, env, url) {
	const path = url.pathname.slice(PREFIX.length) || "/";
	const method = request.method;
	let match;

	// Caminhos sem navegador: nada de CORS nem cookie.
	if (path === "/github") {
		return method === "POST" ? githubWebhook(env, request) : fail(405, "method");
	}
	if (path.startsWith("/bot/")) {
		if (!(await botAuthorized(request, env))) return fail(401, "unauthorized");
		if (path === "/bot/queue" && method === "GET") return botQueue(env);
		if (path === "/bot/review" && method === "POST") return botReview(env, request);
		if (path === "/bot/recent" && method === "GET") return botRecent(env, url);
		if (path === "/bot/reports" && method === "GET") return json(await modQueue(env));
		if (path === "/bot/moderate" && method === "POST") return botModerate(env, request);
		return fail(404, "not_found");
	}

	if (path === "/auth/login" && method === "GET") return login(request, env, url);

	if (env.READ_LIMITER) {
		const { success } = await env.READ_LIMITER.limit({ key: limiterKey(request) });
		if (!success) return fail(429, "slow");
	}

	if (method === "POST") {
		// CSRF: so a pagina do forum escreve.
		const origin = request.headers.get("Origin") || "";
		if (!allowedOrigins(env).includes(origin)) return fail(403, "origin");
	}

	const user = await currentUser(request, env);

	if (method === "GET") {
		if (path === "/me") return me(env, user);
		if (path === "/topics") return listTopics(env, url, user);
		if ((match = path.match(/^\/topics\/(\d{1,10})$/))) return showTopic(env, url, user, Number(match[1]));
		if (path === "/activity") return listActivity(env, url);
		if (path === "/mod/queue") {
			if (!user || !isMod(env, user.id)) return fail(403, "forbidden");
			return json(await modQueue(env));
		}
		return fail(404, "not_found");
	}

	if (method !== "POST") return fail(405, "method");
	if (path === "/auth/logout") return logout(request, env);
	if (!user) return fail(401, "login");

	if (path === "/topics") return createTopic(env, request, user);
	if ((match = path.match(/^\/topics\/(\d{1,10})\/posts$/))) return reply(env, request, user, Number(match[1]));
	if ((match = path.match(/^\/topics\/(\d{1,10})\/solve$/))) return solve(env, request, user, Number(match[1]));
	if ((match = path.match(/^\/posts\/(\d{1,10})\/edit$/))) return editPost(env, request, user, Number(match[1]));
	if ((match = path.match(/^\/posts\/(\d{1,10})\/delete$/))) return deletePost(env, user, Number(match[1]));
	if ((match = path.match(/^\/posts\/(\d{1,10})\/report$/))) return reportPost(env, request, user, Number(match[1]));
	if (path === "/mod") {
		if (!isMod(env, user.id)) return fail(403, "forbidden");
		const input = await readJson(request);
		if (!input) return fail(400, "bad_request");
		const result = await moderate(env, user.id, input);
		return result.ok ? json({ ok: true }) : fail(result.status, result.error);
	}
	return fail(404, "not_found");
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		if (!url.pathname.startsWith(`${PREFIX}/`) && url.pathname !== PREFIX) {
			return fail(404, "not_found");
		}

		if (request.method === "OPTIONS") {
			const origin = request.headers.get("Origin") || "";
			if (!allowedOrigins(env).includes(origin)) return new Response(null, { status: 403 });
			return new Response(null, {
				status: 204,
				headers: {
					"Access-Control-Allow-Origin": origin,
					"Access-Control-Allow-Credentials": "true",
					"Access-Control-Allow-Methods": "GET, POST",
					"Access-Control-Allow-Headers": "Content-Type",
					"Access-Control-Max-Age": "600",
					Vary: "Origin"
				}
			});
		}

		let response;
		try {
			response = await route(request, env, url);
		} catch (error) {
			console.error("forum:", error && error.stack ? error.stack : error);
			response = fail(500, "server");
		}
		return withCors(response, request, env);
	}
};
