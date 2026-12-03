-- Forum do Ginrose: contas, sessoes, topicos, posts, denuncias, registro de
-- moderacao e a atividade dos repos no GitHub.

CREATE TABLE users (
	id TEXT PRIMARY KEY,            -- id do Discord
	name TEXT NOT NULL,             -- nome de exibicao
	handle TEXT NOT NULL,           -- @ do Discord
	avatar TEXT,                    -- hash do avatar, ou NULL
	created_at INTEGER NOT NULL,
	last_seen INTEGER NOT NULL,
	banned_until INTEGER,           -- ms; NULL = sem ban, 0 = para sempre
	ban_reason TEXT
);

-- So o hash do token: um vazamento do banco nao vira sessao valida.
CREATE TABLE sessions (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE topics (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	category TEXT NOT NULL,         -- ginrose | studio
	kind TEXT NOT NULL,             -- discussion | question | bug | idea
	title TEXT NOT NULL,
	author_id TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	last_post_at INTEGER NOT NULL,
	last_author_id TEXT NOT NULL,
	pinned INTEGER NOT NULL DEFAULT 0,
	locked INTEGER NOT NULL DEFAULT 0,
	hidden INTEGER NOT NULL DEFAULT 0,
	status TEXT,                    -- bug: open | confirmed | fixed | wontfix
	solved_post_id INTEGER          -- pergunta: a resposta aceita
);
CREATE INDEX topics_list ON topics(hidden, pinned DESC, last_post_at DESC);
CREATE INDEX topics_category ON topics(category, hidden, last_post_at DESC);

CREATE TABLE posts (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	topic_id INTEGER NOT NULL,
	author_id TEXT NOT NULL,
	body TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	edited_at INTEGER,
	first INTEGER NOT NULL DEFAULT 0,
	hidden INTEGER NOT NULL DEFAULT 0,
	hidden_by TEXT,                 -- author | sollarety | reports | id de mod
	hidden_reason TEXT,
	reviewed INTEGER NOT NULL DEFAULT 0  -- 1 depois que o Sollarety olhou
);
CREATE INDEX posts_topic ON posts(topic_id, id);
CREATE INDEX posts_queue ON posts(reviewed, id);
CREATE INDEX posts_author ON posts(author_id, created_at);

CREATE TABLE reports (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	post_id INTEGER NOT NULL,
	reporter_id TEXT NOT NULL,
	reason TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	resolved INTEGER NOT NULL DEFAULT 0,
	UNIQUE (post_id, reporter_id)
);
CREATE INDEX reports_open ON reports(resolved, id);

CREATE TABLE modlog (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	actor TEXT NOT NULL,            -- id de mod ou "sollarety"
	action TEXT NOT NULL,
	target TEXT NOT NULL,
	reason TEXT,
	at INTEGER NOT NULL
);

CREATE TABLE activity (
	id TEXT PRIMARY KEY,            -- repo:tipo:id do GitHub, contra entrega repetida
	repo TEXT NOT NULL,
	kind TEXT NOT NULL,             -- commit | release | issue | comment | pr | star | fork
	actor TEXT NOT NULL,
	actor_avatar TEXT,
	title TEXT NOT NULL,
	url TEXT NOT NULL,
	detail TEXT,
	ref TEXT,                       -- branch do commit, numero da issue...
	at INTEGER NOT NULL
);
CREATE INDEX activity_at ON activity(at DESC);
