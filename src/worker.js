// SFGB web-only earning system: Cloudflare Worker + D1
const DEF = { reward_typing: 0.10, reward_quiz: 0.10, daily_typing: 10, daily_quiz: 10,
  daily_budget: 100, min_wd: 100, wd_fee: 6, ref_bonus: 1 };

const TEXTS = [
  "সততা ও পরিশ্রমই সফলতার প্রধান চাবিকাঠি।",
  "সময়ের কাজ সময়ে করলে জীবনে অনেক দূর এগোনো যায়।",
  "ধৈর্য ধরে চেষ্টা চালিয়ে গেলে একদিন সাফল্য আসবেই।",
  "প্রতিদিন অল্প অল্প করে শিখলে বড় জ্ঞান অর্জন করা যায়।",
  "নিজের কাজকে ভালোবাসলে কাজ কখনো কষ্টের মনে হয় না।",
  "সত্য কথা বলা ও কথা রাখা একজন ভালো মানুষের পরিচয়।",
];
const QUIZ = [
  ["বাংলাদেশের রাজধানী কোনটি?", ["ঢাকা", "চট্টগ্রাম", "খুলনা", "সিলেট"], 0],
  ["বাংলাদেশের জাতীয় ফল কোনটি?", ["আম", "কাঁঠাল", "লিচু", "জাম"], 1],
  ["বাংলাদেশের জাতীয় ফুল কোনটি?", ["গোলাপ", "শাপলা", "বেলি", "রজনীগন্ধা"], 1],
  ["বাংলাদেশের স্বাধীনতা দিবস কবে?", ["২৬ মার্চ", "১৬ ডিসেম্বর", "২১ ফেব্রুয়ারি", "১৫ আগস্ট"], 0],
  ["বিজয় দিবস কবে?", ["২৬ মার্চ", "১৬ ডিসেম্বর", "১৪ এপ্রিল", "২১ ফেব্রুয়ারি"], 1],
  ["বাংলাদেশের জাতীয় পশু কোনটি?", ["বাঘ", "হাতি", "হরিণ", "ভালুক"], 0],
  ["বাংলাদেশের মুদ্রার নাম কী?", ["রুপি", "টাকা", "ডলার", "রিয়াল"], 1],
  ["সপ্তাহে কয়দিন?", ["৫", "৬", "৭", "৮"], 2],
  ["বছরে কয়টি মাস?", ["১০", "১১", "১২", "১৩"], 2],
  ["পৃথিবীর বৃহত্তম মহাসাগর কোনটি?", ["আটলান্টিক", "প্রশান্ত", "ভারত", "উত্তর"], 1],
  ["সূর্য কোন দিকে ওঠে?", ["পূর্ব", "পশ্চিম", "উত্তর", "দক্ষিণ"], 0],
  ["বাংলাদেশের জাতীয় পাখি কোনটি?", ["দোয়েল", "কোকিল", "ময়না", "শালিক"], 0],
  ["পানির রাসায়নিক সংকেত কী?", ["CO2", "H2O", "O2", "NaCl"], 1],
  ["মানুষের শরীরে কয়টি হাড় (প্রাপ্তবয়স্ক)?", ["১০৬", "২০৬", "৩০৬", "৪০৬"], 1],
  ["বিশ্বের দীর্ঘতম নদী কোনটি?", ["নীল", "পদ্মা", "গঙ্গা", "মেঘনা"], 0],
];

const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const err = (m, s = 400) => J({ ok: false, error: m }, s);
const day = () => Math.floor((Date.now() + 6 * 3600e3) / 864e5);
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const rnd = (n = 24) => hex(crypto.getRandomValues(new Uint8Array(n)));

async function hash(pw, salt) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 100000 }, k, 256));
}

let ready = false;
async function init(db) {
  if (ready) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, uname TEXT UNIQUE, name TEXT, salt TEXT, pw TEXT, bal REAL DEFAULT 0, earned REAL DEFAULT 0, ref_by INTEGER, banned INTEGER DEFAULT 0, created INTEGER, fails INTEGER DEFAULT 0, lock_until INTEGER DEFAULT 0, ip TEXT, ref_earn REAL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS sess(tok TEXT PRIMARY KEY, uid INTEGER, exp INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, uid INTEGER, kind TEXT, ans TEXT, started INTEGER, done INTEGER DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS daily(uid INTEGER, d INTEGER, kind TEXT, n INTEGER DEFAULT 0, PRIMARY KEY(uid,d,kind))"),
    db.prepare("CREATE TABLE IF NOT EXISTS spend(d INTEGER PRIMARY KEY, amt REAL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS wd(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, amt REAL, fee REAL, method TEXT, num TEXT, st TEXT DEFAULT 'pending', created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, mime TEXT, data TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS banners(id INTEGER PRIMARY KEY AUTOINCREMENT, img TEXT, link TEXT, title TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY AUTOINCREMENT, txt TEXT, created INTEGER)"),
  ]);
  try { await db.prepare("ALTER TABLE users ADD COLUMN ref_paid INTEGER DEFAULT 0").run(); } catch (e) {}
  ready = true;
}
async function settings(db) {
  const s = { ...DEF };
  const r = await db.prepare("SELECT k,v FROM settings").all();
  for (const x of r.results) if (x.k in s) s[x.k] = parseFloat(x.v);
  return s;
}
async function auth(req, db) {
  const t = (req.headers.get("authorization") || "").replace("Bearer ", "");
  if (!t) return null;
  const r = await db.prepare("SELECT u.* FROM sess s JOIN users u ON u.id=s.uid WHERE s.tok=? AND s.exp>?").bind(t, Date.now()).first();
  return r && !r.banned ? r : null;
}
async function body(req) { try { return await req.json(); } catch { return {}; } }
const pub = (u) => ({ id: u.id, uname: u.uname, name: u.name, bal: +u.bal.toFixed(2), earned: +u.earned.toFixed(2) });

async function credit(db, uid, amt, s, kind) {
  const d = day();
  const sp = await db.prepare("SELECT amt FROM spend WHERE d=?").bind(d).first();
  const used = sp ? sp.amt : 0;
  if (used + amt > s.daily_budget) return false; // global daily budget cap
  await db.batch([
    db.prepare("INSERT INTO spend(d,amt) VALUES(?,?) ON CONFLICT(d) DO UPDATE SET amt=amt+?").bind(d, amt, amt),
    db.prepare("UPDATE users SET bal=bal+?, earned=earned+? WHERE id=?").bind(amt, amt, uid),
    db.prepare("INSERT INTO daily(uid,d,kind,n) VALUES(?,?,?,1) ON CONFLICT(uid,d,kind) DO UPDATE SET n=n+1").bind(uid, d, kind),
  ]);
  const u = await db.prepare("SELECT ref_by, ref_paid FROM users WHERE id=?").bind(uid).first();
  if (u && u.ref_by && !u.ref_paid && s.ref_bonus > 0) {
    await db.batch([
      db.prepare("UPDATE users SET ref_paid=1 WHERE id=?").bind(uid),
      db.prepare("UPDATE users SET bal=bal+?, earned=earned+?, ref_earn=COALESCE(ref_earn,0)+? WHERE id=?").bind(s.ref_bonus, s.ref_bonus, s.ref_bonus, u.ref_by),
    ]);
  }
  return true;
}
async function count(db, uid, kind) {
  const r = await db.prepare("SELECT n FROM daily WHERE uid=? AND d=? AND kind=?").bind(uid, day(), kind).first();
  return r ? r.n : 0;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const db = env.DB;
    try {
      await init(db);
      const p = url.pathname.slice(5), m = req.method;
      const s = await settings(db);

      if (p === "register" && m === "POST") {
        const b = await body(req);
        const uname = String(b.uname || "").trim().toLowerCase();
        const name = String(b.name || "").trim().slice(0, 30);
        const pw = String(b.pw || "");
        if (!/^[a-z0-9_]{4,20}$/.test(uname)) return err("ইউজারনেম ৪-২০ অক্ষর, শুধু a-z, 0-9, _ ব্যবহার করুন।");
        if (name.length < 2) return err("নাম লিখুন।");
        if (pw.length < 6) return err("পাসওয়ার্ড কমপক্ষে ৬ অক্ষর দিন।");
        const ip = req.headers.get("cf-connecting-ip") || "";
        const same = await db.prepare("SELECT COUNT(*) c FROM users WHERE ip=? AND created>?").bind(ip, Date.now() - 864e5).first();
        if (same.c >= 3) return err("এই নেটওয়ার্ক থেকে আজ আর অ্যাকাউন্ট খোলা যাবে না।");
        const ex = await db.prepare("SELECT id FROM users WHERE uname=?").bind(uname).first();
        if (ex) return err("এই ইউজারনেম আগে থেকেই আছে।");
        let ref = null;
        if (b.ref) { const r = await db.prepare("SELECT id FROM users WHERE uname=?").bind(String(b.ref).toLowerCase()).first(); if (r) ref = r.id; }
        const salt = rnd(8);
        await db.prepare("INSERT INTO users(uname,name,salt,pw,ref_by,created,ip) VALUES(?,?,?,?,?,?,?)").bind(uname, name, salt, await hash(pw, salt), ref, Date.now(), ip).run();
        return J({ ok: true });
      }
      if (p === "login" && m === "POST") {
        const b = await body(req);
        const u = await db.prepare("SELECT * FROM users WHERE uname=?").bind(String(b.uname || "").trim().toLowerCase()).first();
        if (!u) return err("ইউজারনেম বা পাসওয়ার্ড ভুল।", 401);
        if (u.banned) return err("অ্যাকাউন্ট বন্ধ আছে।", 403);
        if (u.lock_until > Date.now()) return err("ভুল বেশি হওয়ায় ৩০ মিনিট লক।", 429);
        if ((await hash(String(b.pw || ""), u.salt)) !== u.pw) {
          const f = u.fails + 1;
          await db.prepare("UPDATE users SET fails=?, lock_until=? WHERE id=?").bind(f >= 5 ? 0 : f, f >= 5 ? Date.now() + 1800e3 : 0, u.id).run();
          return err("ইউজারনেম বা পাসওয়ার্ড ভুল।", 401);
        }
        await db.prepare("UPDATE users SET fails=0 WHERE id=?").bind(u.id).run();
        const tok = rnd(24);
        await db.prepare("INSERT INTO sess(tok,uid,exp) VALUES(?,?,?)").bind(tok, u.id, Date.now() + 30 * 864e5).run();
        return J({ ok: true, token: tok });
      }

      if (p === "home") {
        const b = await db.prepare("SELECT id,img,link,title FROM banners ORDER BY id DESC LIMIT 6").all();
        const n = await db.prepare("SELECT id,txt,created FROM notices ORDER BY id DESC LIMIT 10").all();
        const l = await db.prepare("SELECT k,v FROM settings WHERE k LIKE 'link_%'").all();
        const links = {}; for (const x of l.results) links[x.k.slice(5)] = x.v;
        return J({ ok: true, banners: b.results.map((x) => ({ ...x, img: "/api/img/" + x.img })), notices: n.results, links });
      }
      if (p.startsWith("img/")) {
        const r = await db.prepare("SELECT mime,data FROM media WHERE id=?").bind(p.slice(4)).first();
        if (!r) return new Response("not found", { status: 404 });
        const bin = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
        return new Response(bin, { headers: { "content-type": r.mime, "cache-control": "public, max-age=86400" } });
      }
      if (p.startsWith("admin/")) {
        if (!env.ADMIN_KEY || req.headers.get("x-admin-key") !== env.ADMIN_KEY) return err("অনুমতি নেই।", 403);
        const a = p.slice(6);
        if (a === "stats") {
          const u = await db.prepare("SELECT COUNT(*) c, COALESCE(SUM(bal),0) b FROM users").first();
          const sp = await db.prepare("SELECT amt FROM spend WHERE d=?").bind(day()).first();
          const w = await db.prepare("SELECT COUNT(*) c FROM wd WHERE st='pending'").first();
          return J({ ok: true, users: u.c, owed: +u.b.toFixed(2), today_spent: sp ? sp.amt : 0, pending_wd: w.c, settings: s });
        }
        if (a === "wd") {
          const r = await db.prepare("SELECT w.*, u.uname FROM wd w JOIN users u ON u.id=w.uid WHERE st='pending' ORDER BY w.id LIMIT 50").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "wdact" && m === "POST") {
          const b = await body(req);
          const w = await db.prepare("SELECT * FROM wd WHERE id=? AND st='pending'").bind(b.id).first();
          if (!w) return err("পাওয়া যায়নি।");
          if (b.act === "pay") await db.prepare("UPDATE wd SET st='paid' WHERE id=?").bind(w.id).run();
          else await db.batch([db.prepare("UPDATE wd SET st='rejected' WHERE id=?").bind(w.id), db.prepare("UPDATE users SET bal=bal+? WHERE id=?").bind(w.amt, w.uid)]);
          return J({ ok: true });
        }
        if (a === "set" && m === "POST") {
          const b = await body(req);
          if (!(b.k in DEF) || isNaN(parseFloat(b.v))) return err("ভুল কী/মান।");
          await db.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=?").bind(b.k, String(b.v), String(b.v)).run();
          return J({ ok: true });
        }
        if (a === "addbal" && m === "POST") {
          const b = await body(req);
          await db.prepare("UPDATE users SET bal=MAX(0,bal+?) WHERE uname=?").bind(parseFloat(b.amt) || 0, String(b.uname || "").toLowerCase()).run();
          return J({ ok: true });
        }
        if (a === "ban" && m === "POST") {
          const b = await body(req);
          await db.prepare("UPDATE users SET banned=? WHERE uname=?").bind(b.on ? 1 : 0, String(b.uname || "").toLowerCase()).run();
          return J({ ok: true });
        }
        if (a === "banner" && m === "POST") {
          const b = await body(req);
          if (!/^image\/(jpeg|png|webp)$/.test(b.mime || "") || !b.data || b.data.length > 900000) return err("ছবি ঠিক নেই বা বেশি বড়।");
          const id = rnd(8);
          await db.batch([
            db.prepare("INSERT INTO media(id,mime,data) VALUES(?,?,?)").bind(id, b.mime, b.data),
            db.prepare("INSERT INTO banners(img,link,title) VALUES(?,?,?)").bind(id, String(b.link || "").slice(0, 300), String(b.title || "").slice(0, 80)),
          ]);
          return J({ ok: true });
        }
        if (a === "bannerdel" && m === "POST") {
          const b = await body(req);
          const r = await db.prepare("SELECT img FROM banners WHERE id=?").bind(b.id).first();
          if (r) await db.batch([db.prepare("DELETE FROM banners WHERE id=?").bind(b.id), db.prepare("DELETE FROM media WHERE id=?").bind(r.img)]);
          return J({ ok: true });
        }
        if (a === "notice" && m === "POST") {
          const b = await body(req);
          const t = String(b.txt || "").trim().slice(0, 400);
          if (t.length < 3) return err("নোটিশ লিখুন।");
          await db.prepare("INSERT INTO notices(txt,created) VALUES(?,?)").bind(t, Date.now()).run();
          return J({ ok: true });
        }
        if (a === "noticedel" && m === "POST") {
          const b = await body(req);
          await db.prepare("DELETE FROM notices WHERE id=?").bind(b.id).run();
          return J({ ok: true });
        }
        if (a === "link" && m === "POST") {
          const b = await body(req);
          if (!["tg", "fb", "yt", "wa"].includes(b.k)) return err("ভুল নাম।");
          await db.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=?").bind("link_" + b.k, String(b.v || ""), String(b.v || "")).run();
          return J({ ok: true });
        }
        if (a === "content") {
          const bn = await db.prepare("SELECT id,img,title FROM banners ORDER BY id DESC").all();
          const nt = await db.prepare("SELECT id,txt FROM notices ORDER BY id DESC LIMIT 20").all();
          return J({ ok: true, banners: bn.results, notices: nt.results });
        }
        return err("অজানা", 404);
      }

      const u = await auth(req, db);
      if (!u) return err("আবার লগইন করুন।", 401);

      if (p === "me") {
        const t = await count(db, u.id, "typing"), q = await count(db, u.id, "quiz");
        const sp = await db.prepare("SELECT amt FROM spend WHERE d=?").bind(day()).first();
        const rc = await db.prepare("SELECT COUNT(*) c FROM users WHERE ref_by=?").bind(u.id).first();
        return J({ ok: true, user: pub(u), refs: rc.c, ref_earn: +(u.ref_earn || 0).toFixed(2), s, left: { typing: Math.max(0, s.daily_typing - t), quiz: Math.max(0, s.daily_quiz - q) }, budget_open: (sp ? sp.amt : 0) + 0.01 <= s.daily_budget });
      }
      if (p === "top") {
        const r = await db.prepare("SELECT name, earned FROM users WHERE banned=0 ORDER BY earned DESC LIMIT 10").all();
        return J({ ok: true, list: r.results });
      }
      if (p === "task/typing" && m === "GET") {
        if ((await count(db, u.id, "typing")) >= s.daily_typing) return err("আজকের টাইপিং সীমা শেষ।");
        const id = rnd(8), text = TEXTS[Math.floor(Math.random() * TEXTS.length)];
        await db.prepare("INSERT INTO tasks(id,uid,kind,ans,started) VALUES(?,?,?,?,?)").bind(id, u.id, "typing", text, Date.now()).run();
        return J({ ok: true, id, text, reward: s.reward_typing });
      }
      if (p === "task/typing" && m === "POST") {
        const b = await body(req);
        const t = await db.prepare("SELECT * FROM tasks WHERE id=? AND uid=? AND kind='typing' AND done=0").bind(String(b.id), u.id).first();
        if (!t) return err("টাস্ক পাওয়া যায়নি।");
        await db.prepare("UPDATE tasks SET done=1 WHERE id=?").bind(t.id).run();
        const secs = (Date.now() - t.started) / 1000, typed = String(b.text || "").trim();
        if (secs < Math.max(4, t.ans.length / 9)) return err("খুব দ্রুত জমা — রিওয়ার্ড নেই।");
        if (typed !== t.ans) return err("লেখা হুবহু মেলেনি। আবার চেষ্টা করুন।");
        if ((await count(db, u.id, "typing")) >= s.daily_typing) return err("আজকের সীমা শেষ।");
        if (!(await credit(db, u.id, s.reward_typing, s, "typing"))) return err("আজকের মোট বাজেট শেষ। কাল আসুন।");
        return J({ ok: true, got: s.reward_typing });
      }
      if (p === "task/quiz" && m === "GET") {
        if ((await count(db, u.id, "quiz")) >= s.daily_quiz) return err("আজকের কুইজ সীমা শেষ।");
        const i = Math.floor(Math.random() * QUIZ.length), id = rnd(8);
        await db.prepare("INSERT INTO tasks(id,uid,kind,ans,started) VALUES(?,?,?,?,?)").bind(id, u.id, "quiz", String(QUIZ[i][2]), Date.now()).run();
        return J({ ok: true, id, q: QUIZ[i][0], opts: QUIZ[i][1], reward: s.reward_quiz });
      }
      if (p === "task/quiz" && m === "POST") {
        const b = await body(req);
        const t = await db.prepare("SELECT * FROM tasks WHERE id=? AND uid=? AND kind='quiz' AND done=0").bind(String(b.id), u.id).first();
        if (!t) return err("টাস্ক পাওয়া যায়নি।");
        await db.prepare("UPDATE tasks SET done=1 WHERE id=?").bind(t.id).run();
        if ((Date.now() - t.started) < 2000) return err("খুব দ্রুত উত্তর।");
        if (String(b.a) !== t.ans) return J({ ok: true, correct: false });
        if ((await count(db, u.id, "quiz")) >= s.daily_quiz) return err("আজকের সীমা শেষ।");
        if (!(await credit(db, u.id, s.reward_quiz, s, "quiz"))) return err("আজকের মোট বাজেট শেষ। কাল আসুন।");
        return J({ ok: true, correct: true, got: s.reward_quiz });
      }
      if (p === "withdraw" && m === "POST") {
        const b = await body(req);
        const amt = parseFloat(b.amt), num = String(b.num || "").trim();
        if (!["bKash", "Nagad", "Rocket"].includes(b.method)) return err("পদ্ধতি বেছে নিন।");
        if (!/^01\d{9}$/.test(num)) return err("সঠিক ১১ সংখ্যার নম্বর দিন।");
        if (!(amt >= s.min_wd)) return err("সর্বনিম্ন উইথড্র ৳" + s.min_wd);
        const fee = +(amt * s.wd_fee / 100).toFixed(2);
        const r = await db.prepare("UPDATE users SET bal=bal-? WHERE id=? AND bal>=?").bind(amt, u.id, amt).run();
        if (!r.meta.changes) return err("ব্যালেন্স যথেষ্ট নয়।");
        await db.prepare("INSERT INTO wd(uid,amt,fee,method,num,created) VALUES(?,?,?,?,?,?)").bind(u.id, amt, fee, b.method, num, Date.now()).run();
        return J({ ok: true, msg: "আবেদন জমা হয়েছে। ফি ৳" + fee + ", পাবেন ৳" + (amt - fee).toFixed(2) });
      }
      if (p === "wd/list") {
        const r = await db.prepare("SELECT amt,fee,method,num,st,created FROM wd WHERE uid=? ORDER BY id DESC LIMIT 20").bind(u.id).all();
        return J({ ok: true, list: r.results });
      }
      return err("অজানা", 404);
    } catch (e) {
      return err("সার্ভার ত্রুটি: " + e.message, 500);
    }
  },
};
