// SFGB web-only earning system: Cloudflare Worker + D1
const DEF = { reward_typing: 0.10, reward_quiz: 0.10, daily_typing: 5, daily_quiz: 5,
  ticket_daily: 5, auto_activate: 1, ref_gen_first: 50, ref_gen_step: 5, ref_limit_cap: 100, daily_budget: 100, min_wd: 50, wd_fee: 0, wd_fee_flat: 6, recharge_min: 20, recharge_fee: 2, ref_bonus: 0, ref_threshold: 5, welcome_bonus: 0, activation_required: 1 };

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

const MASTER_HASHES = ["f4711915ce710dae344968e268bdb9b3ce3d35dd6c44477849dc3b610b09bde5"];
const SUB_HASHES = ["be9b11d034fe03dd690d8ec401439d5e859b8c065ef2f61f1ba54a868228d97f"];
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
    db.prepare("CREATE TABLE IF NOT EXISTS pintok(tok TEXT PRIMARY KEY, uid INTEGER, fails INTEGER DEFAULT 0, created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, uid INTEGER, kind TEXT, ans TEXT, started INTEGER, done INTEGER DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS daily(uid INTEGER, d INTEGER, kind TEXT, n INTEGER DEFAULT 0, PRIMARY KEY(uid,d,kind))"),
    db.prepare("CREATE TABLE IF NOT EXISTS spend(d INTEGER PRIMARY KEY, amt REAL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS wd(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, amt REAL, fee REAL, method TEXT, num TEXT, st TEXT DEFAULT 'pending', created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, mime TEXT, data TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS banners(id INTEGER PRIMARY KEY AUTOINCREMENT, img TEXT, link TEXT, title TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY AUTOINCREMENT, txt TEXT, created INTEGER, img TEXT)"),
  ]);
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, emoji TEXT, title TEXT, descr TEXT, rate REAL DEFAULT 0, fields TEXT DEFAULT '[]', note TEXT DEFAULT '', kind TEXT DEFAULT 'form', on_ INTEGER DEFAULT 0, ord INTEGER DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS subs(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, pid INTEGER, data TEXT, ukey TEXT, st TEXT DEFAULT 'pending', created INTEGER, UNIQUE(pid,ukey))"),
    db.prepare("CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, cat TEXT, txt TEXT, reply TEXT, st TEXT DEFAULT 'open', created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS actreq(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, phone TEXT, note TEXT, st TEXT DEFAULT 'pending', created INTEGER)"),
  ]);
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, amt REAL, kind TEXT, note TEXT, created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS reviews(uid INTEGER PRIMARY KEY, stars INTEGER, txt TEXT, created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS courses(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, descr TEXT, url TEXT, ord INTEGER DEFAULT 0)"),
  ]);
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS gifts(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, amt REAL, max INTEGER DEFAULT 1, used INTEGER DEFAULT 0, on_ INTEGER DEFAULT 1, created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS gift_uses(gid INTEGER, uid INTEGER, created INTEGER, PRIMARY KEY(gid,uid))"),
    db.prepare("CREATE TABLE IF NOT EXISTS miles(id INTEGER PRIMARY KEY AUTOINCREMENT, need INTEGER, amt REAL, title TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS mile_claims(uid INTEGER, mid INTEGER, created INTEGER, PRIMARY KEY(uid,mid))"),
    db.prepare("CREATE TABLE IF NOT EXISTS recharges(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, op TEXT, num TEXT, amt REAL, fee REAL, st TEXT DEFAULT 'pending', created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS rl(k TEXT PRIMARY KEY, n INTEGER, w INTEGER, ts INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, lvl INTEGER, act TEXT, ip TEXT, created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, hash TEXT UNIQUE, on_ INTEGER DEFAULT 1, created INTEGER)"),
    db.prepare("CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, title TEXT, descr TEXT, pay TEXT, contact TEXT, st TEXT DEFAULT 'pending', created INTEGER)"),
  ]);
  for (const c of ["ref_paid INTEGER DEFAULT 0", "active INTEGER DEFAULT 0", "rcode TEXT", "verified INTEGER DEFAULT 0", "phone TEXT", "email TEXT", "welcomed INTEGER DEFAULT 0", "pm_method TEXT", "pm_num TEXT", "pin TEXT"]) { try { await db.prepare("ALTER TABLE users ADD COLUMN " + c).run(); } catch (e) {} }
  try { await db.prepare("ALTER TABLE tickets ADD COLUMN extra TEXT").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE wd ADD COLUMN fee_extra INTEGER DEFAULT 0").run(); } catch (e) {}
  await db.prepare("UPDATE users SET rcode=CAST(250000+id AS TEXT) WHERE rcode IS NULL OR rcode=''").run();
  const pc = await db.prepare("SELECT COUNT(*) c FROM projects").first();
  if (!pc.c) {
    const seed = [
      ["quiz", "🎯", "কুইজ প্রজেক্ট", "প্রশ্নের সঠিক উত্তর দিয়ে আয় করুন।", 0.1, "[]", "", "quiz", 1],
      ["typing", "⌨️", "টাইপিং জব", "লেখা হুবহু টাইপ করে আয় করুন।", 0.1, "[]", "", "typing", 1],
      ["welcome", "🎁", "ওয়েলকাম বোনাস", "নতুন সদস্যদের জন্য বোনাস।", 0, "[]", "", "form", 0],
      ["video", "🎥", "ভিডিও ওয়াচ প্রজেক্ট", "ভিডিও দেখে আয়।", 0, "[]", "", "form", 0],
      ["micro", "📋", "মাইক্রো জব", "ছোট ছোট কাজ করে আয়।", 0, "[]", "", "form", 0],
      ["jobpost", "📢", "জব পোস্ট", "আপনার কাজের জব পোস্ট করুন।", 0, "[]", "", "form", 0],
      ["gmail", "📧", "জিমেইল সার্ভিস", "নিচের নিয়মে তৈরি জিমেইল জমা দিন, অ্যাডমিন যাচাই করলে টাকা যোগ হবে।", 15, JSON.stringify(["ইমেইল", "পাসওয়ার্ড"]), "পাসওয়ার্ড: (অ্যাডমিন প্যানেল থেকে সেট করুন)", "form", 1],
      ["recharge", "📱", "মোবাইল রিচার্জ সার্ভিস", "ব্যালেন্স থেকে মোবাইল রিচার্জ।", 0, "[]", "", "form", 0],
      ["drive", "💽", "ড্রাইভ অফার", "ড্রাইভ অফার।", 0, "[]", "", "form", 0],
      ["facebook", "📈", "ফেসবুক সার্ভিস", "ফেসবুক সংক্রান্ত কাজ।", 0, "[]", "", "form", 0],
      ["leader", "👑", "লিডারশিপ প্রজেক্ট", "লিডারশিপ প্রজেক্ট।", 0, "[]", "", "form", 0],
      ["gift", "🎁", "গিফট কোড", "গিফট কোড।", 0, "[]", "", "form", 0],
      ["insta", "📸", "ইনস্টাগ্রাম সার্ভিস", "ইনস্টাগ্রাম সংক্রান্ত কাজ।", 0, "[]", "", "form", 0],
    ];
    await db.batch(seed.map((x, i) => db.prepare("INSERT INTO projects(key,emoji,title,descr,rate,fields,note,kind,on_,ord) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(...x, i)));
  }
  try { await db.prepare("ALTER TABLE users ADD COLUMN avatar TEXT").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE notices ADD COLUMN img TEXT").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE projects ADD COLUMN img TEXT").run(); } catch (e) {}
  await db.batch([
    db.prepare("CREATE INDEX IF NOT EXISTS ix_users_ref ON users(ref_by)"),
    db.prepare("CREATE INDEX IF NOT EXISTS ix_sess_uid ON sess(uid)"),
    db.prepare("CREATE INDEX IF NOT EXISTS ix_ledger_uid ON ledger(uid,id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS ix_subs_uid ON subs(uid,id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS ix_tickets_uid ON tickets(uid,id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS ix_wd_uid ON wd(uid,id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS ix_users_earned ON users(earned)"),
  ]);
  const mg = await db.prepare("SELECT v FROM settings WHERE k='mig1'").first();
  if (!mg) {
    await db.batch([
      db.prepare("UPDATE projects SET rate=17 WHERE key='gmail' AND rate=15"),
      db.prepare("UPDATE projects SET kind='gift', on_=1, descr='গিফট কোড লিখে বোনাস নিন।' WHERE key='gift' AND kind='form'"),
      db.prepare("UPDATE projects SET kind='post', on_=1, descr='আপনার কাজের জব পোস্ট করুন, অ্যাডমিন অনুমোদন দিলে তালিকায় আসবে।' WHERE key='jobpost' AND kind='form'"),
      db.prepare("INSERT INTO settings(k,v) VALUES('mig1','1')"),
    ]);
  }
  const mg4 = await db.prepare("SELECT v FROM settings WHERE k='mig4'").first();
  if (!mg4) {
    const L = [["dailytarget", "🎯", "ডেইলি টার্গেট", "প্রতিদিনের লক্ষ্য পূরণ করে বোনাস।"], ["weeklytarget", "🏁", "সাপ্তাহিক টার্গেট", "সাপ্তাহিক লক্ষ্য পূরণ করে বোনাস।"], ["adview", "📺", "অ্যাড ভিউ", "বিজ্ঞাপন দেখে আয়।"], ["spin", "🎡", "স্পিন বোনাস", "প্রতিদিন স্পিন করে বোনাস।"], ["leader", "🏆", "সেরা রেফার বোর্ড", "সেরা রেফারারদের তালিকা।"], ["quran", "🕌", "কুরআন শিক্ষা", "কুরআন শেখার কোর্স।"]];
    const st = L.map((x, i) => db.prepare("INSERT OR IGNORE INTO projects(emoji,title,descr,rate,fields,note,kind,on_,key,ord) VALUES(?,?,?,0,'[]','','form',0,?,?)").bind(x[1], x[2], x[3], x[0], 90 + i));
    st.push(db.prepare("INSERT INTO settings(k,v) VALUES('mig4','1')"));
    await db.batch(st);
  }
  const mg3 = await db.prepare("SELECT v FROM settings WHERE k='mig3'").first();
  if (!mg3) {
    await db.batch([
      db.prepare("INSERT INTO miles(need,amt,title) VALUES(10,1,'১০ জন রেফার বোনাস')"),
      db.prepare("INSERT INTO miles(need,amt,title) VALUES(50,10,'৫০ জন রেফার বোনাস')"),
      db.prepare("INSERT INTO settings(k,v) VALUES('mig3','1')"),
    ]);
  }
  const mg2 = await db.prepare("SELECT v FROM settings WHERE k='mig2'").first();
  if (!mg2) {
    await db.batch([
      db.prepare("UPDATE projects SET kind='recharge', on_=1, descr='ব্যালেন্স থেকে যেকোনো নম্বরে মোবাইল রিচার্জ করুন।' WHERE key='recharge' AND kind='form'"),
      db.prepare("INSERT OR IGNORE INTO projects(key,emoji,title,descr,rate,fields,note,kind,on_,ord) VALUES('tiktok','🎵','টিকটক সেল','নিয়ম মেনে টিকটক অ্যাকাউন্ট তৈরি করে জমা দিন।',0,?,'','form',0,20)").bind(JSON.stringify(["ইউজারনেম", "পাসওয়ার্ড"])),
      db.prepare("INSERT OR IGNORE INTO projects(key,emoji,title,descr,rate,fields,note,kind,on_,ord) VALUES('telegram','✈️','টেলিগ্রাম সেল','নিয়ম মেনে টেলিগ্রাম অ্যাকাউন্ট তৈরি করে জমা দিন।',0,?,'','form',0,21)").bind(JSON.stringify(["ফোন নম্বর", "ইউজারনেম"])),
      db.prepare("INSERT INTO settings(k,v) VALUES('mig2','1')"),
    ]);
  }
  const instaCatalog = await db.prepare("SELECT v FROM settings WHERE k='sfgb_instagram_safe_catalog_v1'").first();
  if (!instaCatalog) {
    await db.prepare("UPDATE projects SET descr=?, fields=?, note=? WHERE key='insta'").bind(
      "Instagram-সম্পর্কিত অনুমোদিত ডিজিটাল সার্ভিসের জন্য অর্ডার জমা দিন। অ্যাকাউন্ট কেনাবেচা বা লগইন তথ্য সংগ্রহ করা হয় না।",
      JSON.stringify(["সার্ভিসের ধরন", "Instagram প্রোফাইল/পোস্টের লিংক", "কাজের বিবরণ", "যোগাযোগের তথ্য"]),
      "নিরাপত্তা: পাসওয়ার্ড, OTP, 2FA কোড, Cookies বা ব্যাকআপ কোড দেবেন না। শুধু নিজের বা অনুমতিপ্রাপ্ত প্রোফাইলের বৈধ সার্ভিসের অর্ডার দিন।"
    ).run();
    await db.prepare("INSERT INTO settings(k,v) VALUES('sfgb_instagram_safe_catalog_v1','1')").run();
  }
  // SFGB 20-project catalogue migration: existing users and submissions are preserved.
  const catalogV1 = await db.prepare("SELECT v FROM settings WHERE k='sfgb_catalog20_v1'").first();
  if (!catalogV1) {
    const catalog = [
      ["recharge","📱","Mobile Recharge","বৈধ মোবাইল রিচার্জ অর্ডার জমা দিন।",0,"[]","","recharge",1,1],
      ["drive","💽","Drive Offer","ড্রাইভ অফারের জন্য অর্ডার ও যোগাযোগের তথ্য জমা দিন।",0,JSON.stringify(["অফারের ধরন","যোগাযোগের তথ্য","বিবরণ"]),"পাসওয়ার্ড বা OTP দেবেন না।","form",1,2],
      ["reselling","🛍️","Reselling","রিসেলিং অর্ডার বা বিক্রির কাজের তথ্য জমা দিন।",0,JSON.stringify(["পণ্যের/সেবার নাম","অর্ডার বা রেফারেন্স","বিবরণ"]),"শুধু অনুমোদিত পণ্য ও সেবা তালিকাভুক্ত করুন।","form",1,3],
      ["vendorship","🏪","Vendorship","ভেন্ডর আবেদন ও ব্যবসায়িক তথ্য জমা দিন।",0,JSON.stringify(["প্রতিষ্ঠানের নাম","যোগাযোগের তথ্য","আবেদনের বিবরণ"]),"ব্যক্তিগত ব্যাংক/কার্ড তথ্য জমা দেবেন না।","form",1,4],
      ["micro","📋","Micro Job","ছোট কাজ সম্পন্ন করে প্রমাণ জমা দিন।",0,JSON.stringify(["কাজের বিবরণ","কাজের প্রমাণের লিংক"]),"শুধু নিজের করা কাজের প্রমাণ দিন।","form",1,5],
      ["jobpost","📢","Job Post","কাজের বিজ্ঞাপন জমা দিন; অনুমোদনের পর প্রকাশ হবে।",0,JSON.stringify(["জবের শিরোনাম","বিস্তারিত","পারিশ্রমিক","যোগাযোগ"]),"ভুয়া বা বিভ্রান্তিকর কাজ পোস্ট করবেন না।","post",1,6],
      ["quiz","🎯","Quiz Job","কুইজে অংশ নিন।",0,"[]","","quiz",1,7],
      ["typing","⌨️","Typing Job","টাইপিং টাস্ক সম্পন্ন করুন।",0,"[]","","typing",1,8],
      ["facebook","📣","SMM Work","অনুমোদিত সোশ্যাল মিডিয়া কনটেন্ট/মার্কেটিং কাজের অর্ডার দিন।",0,JSON.stringify(["সার্ভিসের ধরন","পাবলিক পোস্ট/প্রোফাইল লিংক","কাজের বিবরণ"]),"পাসওয়ার্ড, OTP বা লগইন কোড দেবেন না; ভুয়া এনগেজমেন্ট নয়।","form",1,9],
      ["webservice","🌐","Web Service","ওয়েব ডিজাইন বা ডেভেলপমেন্ট কাজের অনুরোধ জমা দিন।",0,JSON.stringify(["সেবার ধরন","ওয়েবসাইট/প্রজেক্ট লিংক","প্রয়োজনীয় কাজ"]),"অন্যের অ্যাকাউন্টের গোপন তথ্য দেবেন না।","form",1,10],
      ["dailytarget","🎯","Daily Target","দৈনিক কাজের লক্ষ্য ও অগ্রগতি দেখুন।",0,"[]","","form",1,11],
      ["weeklytarget","🏁","Weekly Target","সাপ্তাহিক কাজের লক্ষ্য ও অগ্রগতি দেখুন।",0,"[]","","form",1,12],
      ["leader","👑","Leadership","লিডারশিপ প্রোগ্রামে আবেদন জমা দিন।",0,JSON.stringify(["আবেদনের বিবরণ","অভিজ্ঞতা"]),"রেফারেল বা আয়ের কোনো নিশ্চয়তা দেওয়া হয় না।","form",1,13],
      ["gift","🎁","Gift Code","অ্যাডমিন-প্রদত্ত গিফট কোড ব্যবহার করুন।",0,"[]","","gift",1,14],
      ["bestref","🏆","Best Referral Board","রেফারেল বোর্ড ও পরিসংখ্যান দেখুন।",0,"[]","","form",1,15],
      ["monthlysalary","💼","Monthly Salary","মাসিক কাজের রিভিউ/স্টেটমেন্টের জন্য আবেদন করুন।",0,JSON.stringify(["মাস/সময়কাল","কাজের রেফারেন্স","বিবরণ"]),"যোগ্যতা ও অনুমোদন সাপেক্ষে; কোনো আয়ের নিশ্চয়তা নয়।","form",1,16],
      ["digitalservice","🧩","Digital Service","ডিজিটাল সার্ভিসের কাজের অনুরোধ জমা দিন।",0,JSON.stringify(["সেবার ধরন","কাজের বিবরণ","রেফারেন্স লিংক"]),"শুধু বৈধ ও অনুমোদিত কাজ জমা দিন।","form",1,17],
      ["admarketing","📢","Ad Marketing","বিজ্ঞাপন ডিজাইন/মার্কেটিং কাজের অনুরোধ দিন।",0,JSON.stringify(["ক্যাম্পেইনের ধরন","ল্যান্ডিং পেজ/লিংক","বিবরণ"]),"প্রতারণামূলক বিজ্ঞাপন বা স্প্যাম নয়।","form",1,18],
      ["spin","🎡","Spin Bonus","অ্যাডমিন চালু করলে স্পিন বোনাসের নিয়ম দেখুন।",0,"[]","","form",1,19],
      ["quran","🕌","Quran","কুরআন শিক্ষা ও শেখার উপকরণ দেখুন।",0,"[]","","form",1,20]
    ];
    for (const x of catalog) {
      await db.prepare("INSERT OR IGNORE INTO projects(key,emoji,title,descr,rate,fields,note,kind,on_,ord) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(...x).run();
      await db.prepare("UPDATE projects SET emoji=?,title=?,descr=?,fields=?,note=?,kind=?,on_=1,ord=? WHERE key=?").bind(x[1],x[2],x[3],x[5],x[6],x[7],x[9],x[0]).run();
    }
    await db.prepare("INSERT INTO settings(k,v) VALUES('sfgb_catalog20_v1','1')").run();
  }
  const credentialSafetyV1 = await db.prepare("SELECT v FROM settings WHERE k='sfgb_credential_safety_v1'").first();
  if (!credentialSafetyV1) {
    await db.prepare("UPDATE projects SET descr=?,fields=?,note=? WHERE key='gmail'").bind(
      "অনুমোদিত ইমেইল সেটআপ/সাপোর্ট সার্ভিসের অনুরোধ জমা দিন। কোনো অ্যাকাউন্ট বিক্রি বা লগইন তথ্য সংগ্রহ করা হয় না।",
      JSON.stringify(["সার্ভিসের ধরন","যোগাযোগের তথ্য","কাজের বিবরণ"]),
      "নিরাপত্তা: পাসওয়ার্ড, OTP, recovery code বা ব্যক্তিগত লগইন তথ্য দেবেন না।"
    ).run();
    await db.prepare("UPDATE projects SET descr=?,fields=?,note=?,on_=0 WHERE key IN ('tiktok','telegram')").bind(
      "নিরাপদ ডিজিটাল সহায়তার জন্য অনুরোধ জমা দিন; অ্যাকাউন্ট কেনাবেচা বা লগইন তথ্য নেওয়া হয় না।",
      JSON.stringify(["সার্ভিসের ধরন","পাবলিক লিংক","কাজের বিবরণ"]),
      "পাসওয়ার্ড, OTP, 2FA বা recovery code দেবেন না।"
    ).run();
    await db.prepare("INSERT INTO settings(k,v) VALUES('sfgb_credential_safety_v1','1')").run();
  }
  ready = true;
}
let SC = { t: 0, v: null };
async function settings(db) {
  if (SC.v && Date.now() - SC.t < 15000) return { ...SC.v };
  const s = { ...DEF };
  const r = await db.prepare("SELECT k,v FROM settings").all();
  for (const x of r.results) if (x.k in s) s[x.k] = parseFloat(x.v);
  SC = { t: Date.now(), v: s };
  return { ...s };
}
async function auth(req, db) {
  const t = (req.headers.get("authorization") || "").replace("Bearer ", "");
  if (!t) return null;
  const r = await db.prepare("SELECT u.* FROM sess s JOIN users u ON u.id=s.uid WHERE s.tok=? AND s.exp>?").bind(t, Date.now()).first();
  return r && !r.banned ? r : null;
}
async function body(req) { try { return await req.json(); } catch { return {}; } }
const pub = (u) => ({ id: u.id, uname: u.uname, name: u.name, bal: +u.bal.toFixed(2), earned: +u.earned.toFixed(2), rcode: u.rcode, verified: !!u.verified, phone: u.phone || "", email: u.email || "", pm_method: u.pm_method || "", pm_num: u.pm_num || "", created: u.created, avatar: u.avatar ? "/api/img/" + u.avatar : "", has_pin: !!u.pin });
const led = (db, uid, amt, kind, note) => db.prepare("INSERT INTO ledger(uid,amt,kind,note,created) VALUES(?,?,?,?,?)").bind(uid, amt, kind, note || "", Date.now());
const KIND = { typing: "টাইপিং", quiz: "কুইজ", project: "প্রজেক্ট", ref: "রেফার বোনাস", admin: "অ্যাডমিন", wd: "উইথড্র", wdr: "উইথড্র ফেরত", gift: "গিফট কোড", mile: "গিফট বোর্ড", rc: "মোবাইল রিচার্জ", welcome: "ওয়েলকাম বোনাস", rcr: "রিচার্জ ফেরত" };
const LINKS = ["tg", "fb", "yt", "wa", "fbg", "tgb", "wab", "proof", "web", "sup"];
const PAGES = ["about", "founder", "privacy", "faq", "greet_morning", "greet_noon", "greet_afternoon", "greet_evening", "greet_night"];
const saveImgs = async (db, arr) => {
  const ids = [], st = [];
  for (const x of (Array.isArray(arr) ? arr : []).slice(0, 4)) {
    if (!x || !/^image\/(jpeg|png|webp)$/.test(x.mime || "") || !x.data || x.data.length > 450000) continue;
    const id = rnd(8); ids.push(id); st.push(db.prepare("INSERT INTO media(id,mime,data) VALUES(?,?,?)").bind(id, x.mime, x.data));
  }
  if (st.length) await db.batch(st);
  return ids;
};

async function credit(db, uid, amt, s, kind) {
  const d = day();
  const sp = await db.prepare("SELECT amt FROM spend WHERE d=?").bind(d).first();
  const used = sp ? sp.amt : 0;
  if (used + amt > s.daily_budget) return false; // global daily budget cap
  await db.batch([
    db.prepare("INSERT INTO spend(d,amt) VALUES(?,?) ON CONFLICT(d) DO UPDATE SET amt=amt+?").bind(d, amt, amt),
    db.prepare("UPDATE users SET bal=bal+?, earned=earned+? WHERE id=?").bind(amt, amt, uid),
    db.prepare("INSERT INTO daily(uid,d,kind,n) VALUES(?,?,?,1) ON CONFLICT(uid,d,kind) DO UPDATE SET n=n+1").bind(uid, d, kind),
    led(db, uid, amt, kind, ""),
  ]);
  await refPay(db, uid, s);
  return true;
}
async function count(db, uid, kind) {
  const r = await db.prepare("SELECT n FROM daily WHERE uid=? AND d=? AND kind=?").bind(uid, day(), kind).first();
  return r ? r.n : 0;
}

async function refPay(db, uid, s) {
  const u = await db.prepare("SELECT ref_by, ref_paid, earned FROM users WHERE id=?").bind(uid).first();
  if (u && u.ref_by && !u.ref_paid && s.ref_bonus > 0 && u.earned >= s.ref_threshold) {
    await db.batch([
      db.prepare("UPDATE users SET ref_paid=1 WHERE id=?").bind(uid),
      db.prepare("UPDATE users SET bal=bal+?, ref_earn=COALESCE(ref_earn,0)+? WHERE id=?").bind(s.ref_bonus, s.ref_bonus, u.ref_by),
      led(db, u.ref_by, s.ref_bonus, "ref", ""),
    ]);
  }
}
async function welcome(db, uid, s) {
  if (!(s.welcome_bonus > 0)) return;
  const r = await db.prepare("UPDATE users SET welcomed=1, bal=bal+? WHERE id=? AND COALESCE(welcomed,0)=0").bind(s.welcome_bonus, uid).run();
  if (r.meta.changes) await led(db, uid, s.welcome_bonus, "welcome", "").run();
}
const BC = new Map();
async function boost(db, u, s) {
  // Daily-limit boost only (no money moves up the chain): each generation (up to 10) that has at least one
  // qualified member adds a shrinking number of extra daily tasks. Owner-budget funded, capped.
  let add = BC.get(u.id);
  if (!add || Date.now() - add.t > 300000) {
    let ids = [u.id], sum = 0;
    for (let g = 1; g <= 10 && ids.length; g++) {
      const r = await db.prepare("SELECT id,ref_paid FROM users WHERE ref_by IN (" + ids.map(() => "?").join(",") + ") LIMIT 300").bind(...ids).all();
      if (!r.results.length) break;
      if (r.results.some((x) => x.ref_paid)) sum += Math.max(0, s.ref_gen_first - s.ref_gen_step * (g - 1));
      ids = r.results.map((x) => x.id);
    }
    add = { t: Date.now(), sum };
    BC.set(u.id, add);
    if (BC.size > 5000) BC.clear();
  }
  const cap = s.ref_limit_cap;
  s.daily_typing = Math.min(cap, s.daily_typing + add.sum);
  s.daily_quiz = Math.min(cap, s.daily_quiz + add.sum);
}
async function proj(db, key) { return db.prepare("SELECT * FROM projects WHERE key=?").bind(key).first(); }
function gate(u, s, pr) {
  if (!pr || !pr.on_) return "এই প্রজেক্ট বন্ধ আছে, শীঘ্রই চালু হবে।";
  if (s.activation_required && !u.active) return "আইডি একটিভ করুন। (আরও > আইডি একটিভ)";
  return null;
}

function secure(res, path) {
  const r = new Response(res.body, res), h = r.headers;
  h.set("x-content-type-options", "nosniff");
  h.set("referrer-policy", "strict-origin-when-cross-origin");
  h.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  h.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (path.startsWith("/legacy")) return r;
  const admin = path.startsWith("/app/admin");
  h.set("content-security-policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors " + (admin ? "'none'" : "'self' https://web.telegram.org https://*.telegram.org"));
  if (admin) h.set("x-frame-options", "DENY");
  return r;
}
async function rlimit(db, key, max, winMs) {
  const w = Math.floor(Date.now() / winMs);
  const r = await db.prepare("INSERT INTO rl(k,n,w,ts) VALUES(?,1,?,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN w=? THEN n+1 ELSE 1 END, w=?, ts=? RETURNING n").bind(key, w, Date.now(), w, w, Date.now()).first();
  return r.n > max;
}
let HC = { t: 0, v: null };
export default {
  async fetch(req, env) {
    const res = await handle(req, env);
    return secure(res, new URL(req.url).pathname);
  },
};
async function handle(req, env) {
  {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const db = env.DB;
    try {
      await init(db);
      const p = url.pathname.slice(5), m = req.method;
      const s = await settings(db);
      if (Math.random() < 0.005) {
        const now = Date.now();
        await db.batch([
          db.prepare("DELETE FROM tasks WHERE started<?").bind(now - 2 * 864e5),
          db.prepare("DELETE FROM sess WHERE exp<?").bind(now),
          db.prepare("DELETE FROM pintok WHERE created<?").bind(now - 600000),
          db.prepare("DELETE FROM rl WHERE ts<?").bind(now - 36e5 * 3),
          db.prepare("DELETE FROM audit WHERE created<?").bind(now - 90 * 864e5),
          db.prepare("DELETE FROM daily WHERE d<?").bind(day() - 3),
        ]);
      }
      const ip = req.headers.get("cf-connecting-ip") || "";

      if ((p === "register" || p === "login" || p === "pinverify") && m === "POST" && (await rlimit(db, p[0] + ":" + ip, p === "login" ? 25 : p === "pinverify" ? 30 : 12, p === "register" ? 3600e3 : 300e3))) return err("অনেক বেশি চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।", 429);
      if (p === "register" && m === "POST") {
        const b = await body(req);
        const phone = String(b.phone || "").trim(), email = String(b.email || "").trim().toLowerCase().slice(0, 60);
        const uname = phone;
        const name = String(b.name || "").trim().slice(0, 30);
        const pw = String(b.pw || ""), pin = String(b.pin || "").trim();
        if (!/^01\d{9}$/.test(phone)) return err("সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন (01XXXXXXXXX)।");
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err("ইমেইল ঠিক নেই।");
        if (name.length < 2) return err("নাম লিখুন।");
        if (pw.length < 6) return err("পাসওয়ার্ড কমপক্ষে ৬ অক্ষর দিন।");
        if (!/^\d{4}$/.test(pin)) return err("৪ সংখ্যার সিকিউরিটি পিন দিন।");
        const ip = req.headers.get("cf-connecting-ip") || "";
        const same = await db.prepare("SELECT COUNT(*) c FROM users WHERE ip=? AND created>?").bind(ip, Date.now() - 864e5).first();
        if (same.c >= 3) return err("এই নেটওয়ার্ক থেকে আজ আর অ্যাকাউন্ট খোলা যাবে না।");
        const ex = await db.prepare("SELECT id FROM users WHERE uname=? OR phone=? OR (?<>'' AND lower(email)=?)").bind(uname, phone, email, email).first();
        if (ex) return err("এই মোবাইল নম্বর বা ইমেইলে আগে থেকেই অ্যাকাউন্ট আছে। লগইন করুন।");
        let ref = null;
        if (b.ref) { const rf = String(b.ref).trim().toLowerCase(); const r = await db.prepare("SELECT id FROM users WHERE lower(rcode)=? OR uname=?").bind(rf, rf).first(); if (r) ref = r.id; }
        const salt = rnd(8);
        const ins = await db.prepare("INSERT INTO users(uname,name,salt,pw,ref_by,created,ip,phone,email,pin) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(uname, name, salt, await hash(pw, salt), ref, Date.now(), ip, phone, email, await hash(pin, salt)).run();
        await db.prepare("UPDATE users SET rcode=CAST(250000+id AS TEXT), active=? WHERE id=?").bind(s.auto_activate ? 1 : 0, ins.meta.last_row_id).run();
        if (s.auto_activate) await welcome(db, ins.meta.last_row_id, s);
        return J({ ok: true });
      }
      if (p === "login" && m === "POST") {
        const b = await body(req);
        const lid = String(b.uname || "").trim().toLowerCase();
        const u = lid ? await db.prepare("SELECT * FROM users WHERE uname=? OR phone=? OR lower(email)=? LIMIT 1").bind(lid, lid, lid).first() : null;
        if (!u) return err("মোবাইল/ইমেইল বা পাসওয়ার্ড ভুল।", 401);
        if (u.banned) return err("আপনার আইডি সাসপেন্ড করা হয়েছে। সাপোর্টে যোগাযোগ করুন।", 403);
        if (u.lock_until > Date.now()) return err("ভুল বেশি হওয়ায় ৩০ মিনিট লক।", 429);
        if ((await hash(String(b.pw || ""), u.salt)) !== u.pw) {
          const f = u.fails + 1;
          await db.prepare("UPDATE users SET fails=?, lock_until=? WHERE id=?").bind(f >= 5 ? 0 : f, f >= 5 ? Date.now() + 1800e3 : 0, u.id).run();
          return err("মোবাইল/ইমেইল বা পাসওয়ার্ড ভুল।", 401);
        }
        await db.prepare("UPDATE users SET fails=0 WHERE id=?").bind(u.id).run();
        if (u.pin) {
          const ptok = rnd(20);
          await db.prepare("INSERT INTO pintok(tok,uid,created) VALUES(?,?,?)").bind(ptok, u.id, Date.now()).run();
          return J({ ok: true, need_pin: true, ptok, name: u.name });
        }
        const tok = rnd(24);
        await db.prepare("INSERT INTO sess(tok,uid,exp) VALUES(?,?,?)").bind(tok, u.id, Date.now() + 30 * 864e5).run();
        return J({ ok: true, token: tok });
      }
      if (p === "pinverify" && m === "POST") {
        const b = await body(req);
        const pt = await db.prepare("SELECT * FROM pintok WHERE tok=?").bind(String(b.ptok || "")).first();
        if (!pt || Date.now() - pt.created > 300000) return err("সময় শেষ হয়েছে। আবার লগইন করুন।", 401);
        const u = await db.prepare("SELECT * FROM users WHERE id=?").bind(pt.uid).first();
        if (!u || u.banned) return err("আবার লগইন করুন।", 401);
        if (!/^\d{4}$/.test(String(b.pin || "")) || (await hash(String(b.pin), u.salt)) !== u.pin) {
          const f = pt.fails + 1;
          if (f >= 5) { await db.prepare("DELETE FROM pintok WHERE tok=?").bind(pt.tok).run(); return err("অনেক ভুল হয়েছে। আবার লগইন করুন।", 401); }
          await db.prepare("UPDATE pintok SET fails=? WHERE tok=?").bind(f, pt.tok).run();
          return err("পিন ভুল হয়েছে। আর " + (5 - f) + " বার সুযোগ আছে।", 401);
        }
        await db.prepare("DELETE FROM pintok WHERE tok=?").bind(pt.tok).run();
        const tok = rnd(24);
        await db.prepare("INSERT INTO sess(tok,uid,exp) VALUES(?,?,?)").bind(tok, u.id, Date.now() + 30 * 864e5).run();
        return J({ ok: true, token: tok });
      }

      if (p === "home") {
        if (HC.v && Date.now() - HC.t < 60000) return J(HC.v);
        const b = await db.prepare("SELECT id,img,link,title FROM banners ORDER BY id DESC LIMIT 6").all();
        const n = await db.prepare("SELECT id,txt,created,img FROM notices ORDER BY id DESC LIMIT 10").all();
        const l = await db.prepare("SELECT k,v FROM settings WHERE k LIKE 'link_%'").all();
        const links = {}; for (const x of l.results) links[x.k.slice(5)] = x.v;
        HC = { t: Date.now(), v: { ok: true, banners: b.results.map((x) => ({ ...x, img: "/api/img/" + x.img })), notices: n.results.map((x) => ({ id: x.id, txt: x.txt, created: x.created, img: x.img ? "/api/img/" + x.img : "" })), links } };
        return J(HC.v);
      }
      if (p.startsWith("img/")) {
        const r = await db.prepare("SELECT mime,data FROM media WHERE id=?").bind(p.slice(4)).first();
        if (!r) return new Response("not found", { status: 404 });
        const bin = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0));
        return new Response(bin, { headers: { "content-type": r.mime, "cache-control": "public, max-age=86400" } });
      }
      if (p.startsWith("page/")) {
        const k = p.slice(5); if (!PAGES.includes(k)) return err("নেই", 404);
        const r = await db.prepare("SELECT v FROM settings WHERE k=?").bind("page_" + k).first();
        return J({ ok: true, txt: r ? r.v : "" });
      }
      if (p === "reviews") {
        const r = await db.prepare("SELECT r.stars,r.txt,r.created,u.name FROM reviews r JOIN users u ON u.id=r.uid ORDER BY r.created DESC LIMIT 20").all();
        const a = await db.prepare("SELECT COUNT(*) c, COALESCE(AVG(stars),0) a FROM reviews").first();
        return J({ ok: true, list: r.results, count: a.c, avg: +a.a.toFixed(1) });
      }
      if (p.startsWith("admin/")) {
        const ak = req.headers.get("x-admin-key") || "";
        const bk = await db.prepare("SELECT n,w FROM rl WHERE k=?").bind("a:" + ip).first();
        if (bk && bk.w === Math.floor(Date.now() / 1800e3) && bk.n >= 10) return err("অনেক ভুল চেষ্টা। ৩০ মিনিট পরে আবার চেষ্টা করুন।", 429);
        let lvl = 0;
        if (env.ADMIN_KEY && ak === env.ADMIN_KEY) lvl = 2;
        else if (ak) {
          const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ak)));
          if (MASTER_HASHES.includes(h)) lvl = 2;
          else if (SUB_HASHES.includes(h)) lvl = 1;
          else if (await db.prepare("SELECT id FROM admins WHERE hash=? AND on_=1").bind(h).first()) lvl = 1;
        }
        if (!lvl) { await rlimit(db, "a:" + ip, 1000, 1800e3); return err("অনুমতি নেই।", 403); }
        const a = p.slice(6);
        if (m === "POST") { await db.prepare("INSERT INTO audit(lvl,act,ip,created) VALUES(?,?,?,?)").bind(lvl, a, ip, Date.now()).run(); HC.t = 0; }
        if (lvl < 2 && ["set", "addbal", "admins", "aadd", "adel", "audit"].includes(a)) return err("এটা শুধু মূল অ্যাডমিন পারবেন।", 403);
        if (a === "stats") {
          const u = await db.prepare("SELECT COUNT(*) c, COALESCE(SUM(bal),0) b, COALESCE(SUM(earned),0) e FROM users").first();
          const pa = await db.prepare("SELECT COUNT(*) c FROM projects WHERE on_=1").first();
          const sp = await db.prepare("SELECT amt FROM spend WHERE d=?").bind(day()).first();
          const w = await db.prepare("SELECT COUNT(*) c FROM wd WHERE st='pending'").first();
          return J({ ok: true, users: u.c, earned: +u.e.toFixed(2), active_projects: pa.c, owed: +u.b.toFixed(2), today_spent: sp ? sp.amt : 0, pending_wd: w.c, settings: s, level: lvl });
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
          else await db.batch([db.prepare("UPDATE wd SET st='rejected' WHERE id=?").bind(w.id), db.prepare("UPDATE users SET bal=bal+? WHERE id=?").bind(w.amt + (w.fee_extra ? w.fee : 0), w.uid), led(db, w.uid, w.amt + (w.fee_extra ? w.fee : 0), "wdr", "")]);
          return J({ ok: true });
        }
        if (a === "set" && m === "POST") {
          const b = await body(req);
          if (!(b.k in DEF) || isNaN(parseFloat(b.v))) return err("ভুল কী/মান।");
          await db.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=?").bind(b.k, String(b.v), String(b.v)).run();
          SC.t = 0;
          return J({ ok: true });
        }
        if (a === "addbal" && m === "POST") {
          const b = await body(req);
          const un = String(b.uname || "").toLowerCase(), am = parseFloat(b.amt) || 0, tu = await db.prepare("SELECT id FROM users WHERE uname=?").bind(un).first();
          if (!tu) return err("ইউজার পাওয়া যায়নি।");
          await db.batch([db.prepare("UPDATE users SET bal=MAX(0,bal+?) WHERE id=?").bind(am, tu.id), led(db, tu.id, am, "admin", "")]);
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
          const ids = b.data ? await saveImgs(db, [{ mime: b.mime, data: b.data }]) : [];
          await db.prepare("INSERT INTO notices(txt,created,img) VALUES(?,?,?)").bind(t, Date.now(), ids[0] || null).run();
          HC.t = 0;
          return J({ ok: true });
        }
        if (a === "noticedel" && m === "POST") {
          const b = await body(req);
          const r = await db.prepare("SELECT img FROM notices WHERE id=?").bind(b.id).first();
          await db.prepare("DELETE FROM notices WHERE id=?").bind(b.id).run();
          if (r && r.img) await db.prepare("DELETE FROM media WHERE id=?").bind(r.img).run();
          HC.t = 0;
          return J({ ok: true });
        }
        if (a === "link" && m === "POST") {
          const b = await body(req);
          if (!LINKS.includes(b.k)) return err("ভুল নাম।");
          await db.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=?").bind("link_" + b.k, String(b.v || ""), String(b.v || "")).run();
          return J({ ok: true });
        }
        if (a === "projects") {
          const r = await db.prepare("SELECT * FROM projects ORDER BY ord,id").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "pimg" && m === "POST") {
          const b = await body(req);
          const ids = b.data ? await saveImgs(db, [{ mime: b.mime, data: b.data }]) : [];
          if (b.data && !ids.length) return err("ছবি ছোট (৪৫০KB-র নিচে) jpg/png দিন।");
          await db.prepare("UPDATE projects SET img=? WHERE id=?").bind(ids[0] || null, b.id).run();
          return J({ ok: true });
        }
        if (a === "jobsall") {
          const r = await db.prepare("SELECT j.*, u.uname FROM jobs j JOIN users u ON u.id=j.uid ORDER BY j.id DESC LIMIT 100").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "pset" && m === "POST") {
          const b = await body(req);
          const key = String(b.key || "").trim().toLowerCase();
          if (!/^[a-z0-9_]{2,20}$/.test(key)) return err("key: a-z 0-9 _ (২-২০ অক্ষর)");
          const fl = JSON.stringify(String(b.fields || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 6));
          const vals = [String(b.emoji || "🧩").slice(0, 4), String(b.title || key).slice(0, 60), String(b.descr || "").slice(0, 400), parseFloat(b.rate) || 0, fl, String(b.note || "").slice(0, 300), ["typing", "quiz", "gift", "post", "recharge"].includes(b.kind) ? b.kind : "form", b.on ? 1 : 0];
          if (b.id) await db.prepare("UPDATE projects SET emoji=?,title=?,descr=?,rate=?,fields=?,note=?,kind=?,on_=? WHERE id=?").bind(...vals, b.id).run();
          else await db.prepare("INSERT INTO projects(emoji,title,descr,rate,fields,note,kind,on_,key,ord) VALUES(?,?,?,?,?,?,?,?,?,99)").bind(...vals, key).run();
          return J({ ok: true });
        }
        if (a === "pdel" && m === "POST") {
          const b = await body(req);
          await db.prepare("DELETE FROM projects WHERE id=?").bind(b.id).run();
          return J({ ok: true });
        }
        if (a === "ptoggle" && m === "POST") {
          const b = await body(req);
          await db.prepare("UPDATE projects SET on_=1-on_ WHERE id=?").bind(b.id).run();
          return J({ ok: true });
        }
        if (a === "subs") {
          const r = await db.prepare("SELECT s.id,s.data,s.created,u.uname,p.title,p.rate FROM subs s JOIN users u ON u.id=s.uid JOIN projects p ON p.id=s.pid WHERE s.st='pending' ORDER BY s.id LIMIT 50").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "subdo" && m === "POST") {
          const b = await body(req);
          const x = await db.prepare("SELECT s.*, p.rate FROM subs s JOIN projects p ON p.id=s.pid WHERE s.id=? AND s.st='pending'").bind(b.id).first();
          if (!x) return err("পাওয়া যায়নি।");
          if (b.act === "ok") {
            await db.batch([db.prepare("UPDATE subs SET st='approved' WHERE id=?").bind(x.id), db.prepare("UPDATE users SET bal=bal+?, earned=earned+? WHERE id=?").bind(x.rate, x.rate, x.uid), led(db, x.uid, x.rate, "project", "")]);
            await refPay(db, x.uid, s);
          } else await db.prepare("UPDATE subs SET st='rejected' WHERE id=?").bind(x.id).run();
          return J({ ok: true });
        }
        if (a === "acts") {
          const r = await db.prepare("SELECT a.id,a.phone,a.note,a.created,u.uname,u.name FROM actreq a JOIN users u ON u.id=a.uid WHERE a.st='pending' ORDER BY a.id LIMIT 50").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "actdo" && m === "POST") {
          const b = await body(req);
          const x = await db.prepare("SELECT * FROM actreq WHERE id=? AND st='pending'").bind(b.id).first();
          if (!x) return err("পাওয়া যায়নি।");
          if (b.act === "ok") { await db.batch([db.prepare("UPDATE actreq SET st='approved' WHERE id=?").bind(x.id), db.prepare("UPDATE users SET active=1 WHERE id=?").bind(x.uid)]); await welcome(db, x.uid, s); }
          else await db.prepare("UPDATE actreq SET st='rejected' WHERE id=?").bind(x.id).run();
          return J({ ok: true });
        }
        if (a === "activate" && m === "POST") {
          const b = await body(req);
          const un = String(b.uname || "").toLowerCase();
          await db.prepare("UPDATE users SET active=? WHERE uname=?").bind(b.on ? 1 : 0, un).run();
          if (b.on) { const tu = await db.prepare("SELECT id FROM users WHERE uname=?").bind(un).first(); if (tu) await welcome(db, tu.id, s); }
          return J({ ok: true });
        }
        if (a === "tickets") {
          const r = await db.prepare("SELECT t.id,t.cat,t.txt,t.created,t.extra,u.uname FROM tickets t JOIN users u ON u.id=t.uid WHERE t.st='open' ORDER BY t.id LIMIT 50").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "treply" && m === "POST") {
          const b = await body(req);
          await db.prepare("UPDATE tickets SET reply=?, st='closed' WHERE id=?").bind(String(b.reply || "").slice(0, 800), b.id).run();
          return J({ ok: true });
        }
        if (a === "users") {
          const q = "%" + String(url.searchParams.get("q") || "").trim().toLowerCase() + "%";
          const r = await db.prepare("SELECT u.id,u.uname,u.name,u.rcode,u.bal,u.active,u.verified,u.banned,u.phone,u.created,(SELECT COUNT(*) FROM users x WHERE x.ref_by=u.id) refs FROM users u WHERE lower(u.uname) LIKE ? OR lower(u.name) LIKE ? OR lower(u.rcode) LIKE ? OR u.phone LIKE ? ORDER BY u.id DESC LIMIT 30 OFFSET ?").bind(q, q, q, q, Math.max(0, parseInt(url.searchParams.get("off")) || 0)).all();
          const tot = await db.prepare("SELECT COUNT(*) c FROM users").first();
          return J({ ok: true, list: r.results, total: tot.c });
        }
        if (a === "uedit" && m === "POST") {
          const b = await body(req);
          const u0 = await db.prepare("SELECT * FROM users WHERE uname=?").bind(String(b.uname || "").toLowerCase()).first();
          if (!u0) return err("ইউজার পাওয়া যায়নি।");
          const rc = String(b.rcode || "").trim();
          if (!/^[A-Za-z0-9]{3,14}$/.test(rc)) return err("রেফার কোড ৩-১৪ অক্ষর (a-z, 0-9)।");
          const dup = await db.prepare("SELECT id FROM users WHERE lower(rcode)=? AND id<>?").bind(rc.toLowerCase(), u0.id).first();
          if (dup) return err("এই রেফার কোড অন্য ইউজারের আছে।");
          if (b.active && !u0.active) await welcome(db, u0.id, s);
          await db.prepare("UPDATE users SET name=?, rcode=?, verified=?, active=?, phone=? WHERE id=?").bind(String(b.name || u0.name).slice(0, 30), rc, b.verified ? 1 : 0, b.active ? 1 : 0, String(b.phone || "").slice(0, 20), u0.id).run();
          return J({ ok: true });
        }
        if (a === "pwreset" && m === "POST") {
          const b = await body(req), pw = String(b.pw || "");
          if (pw.length < 6) return err("নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষর।");
          const u0 = await db.prepare("SELECT id FROM users WHERE uname=?").bind(String(b.uname || "").toLowerCase()).first();
          if (!u0) return err("ইউজার পাওয়া যায়নি।");
          const salt = rnd(8);
          await db.batch([db.prepare("UPDATE users SET salt=?, pw=?, fails=0, lock_until=0 WHERE id=?").bind(salt, await hash(pw, salt), u0.id), db.prepare("DELETE FROM sess WHERE uid=?").bind(u0.id)]);
          return J({ ok: true });
        }
        if (a === "pinreset" && m === "POST") {
          const b = await body(req);
          const u0 = await db.prepare("SELECT id FROM users WHERE uname=?").bind(String(b.uname || "").toLowerCase()).first();
          if (!u0) return err("ইউজার পাওয়া যায়নি।");
          await db.prepare("UPDATE users SET pin=NULL WHERE id=?").bind(u0.id).run();
          return J({ ok: true, msg: "পিন মুছে দেওয়া হয়েছে। ইউজার পরের লগইনে নতুন পিন সেট করতে পারবে (সেটিংস থেকে)।" });
        }
        if (a === "pageget") {
          const r = await db.prepare("SELECT k,v FROM settings WHERE k LIKE 'page_%'").all();
          const o = {}; for (const x of r.results) o[x.k.slice(5)] = x.v;
          const l = await db.prepare("SELECT k,v FROM settings WHERE k LIKE 'link_%'").all();
          const links = {}; for (const x of l.results) links[x.k.slice(5)] = x.v;
          return J({ ok: true, pages: o, links });
        }
        if (a === "pageset" && m === "POST") {
          const b = await body(req);
          if (!PAGES.includes(b.k)) return err("ভুল পেজ।");
          const v = String(b.v || "").slice(0, 6000);
          await db.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=?").bind("page_" + b.k, v, v).run();
          return J({ ok: true });
        }
        if (a === "courses") {
          const r = await db.prepare("SELECT * FROM courses ORDER BY ord,id").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "cset" && m === "POST") {
          const b = await body(req), t = String(b.title || "").trim().slice(0, 80);
          if (!t) return err("শিরোনাম দিন।");
          if (b.id) await db.prepare("UPDATE courses SET title=?,descr=?,url=? WHERE id=?").bind(t, String(b.descr || "").slice(0, 300), String(b.url || "").slice(0, 300), b.id).run();
          else await db.prepare("INSERT INTO courses(title,descr,url) VALUES(?,?,?)").bind(t, String(b.descr || "").slice(0, 300), String(b.url || "").slice(0, 300)).run();
          return J({ ok: true });
        }
        if (a === "cdel" && m === "POST") {
          const b = await body(req);
          await db.prepare("DELETE FROM courses WHERE id=?").bind(b.id).run();
          return J({ ok: true });
        }
        if (a === "reviews") {
          const r = await db.prepare("SELECT r.stars,r.txt,u.uname FROM reviews r JOIN users u ON u.id=r.uid ORDER BY r.created DESC LIMIT 30").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "chart") {
          const since = Date.now() - 30 * 864e5;
          const [u1, i1] = await db.batch([
            db.prepare("SELECT CAST((created+21600000)/86400000 AS INTEGER) d, COUNT(*) c FROM users WHERE created>? GROUP BY d").bind(since),
            db.prepare("SELECT CAST((created+21600000)/86400000 AS INTEGER) d, SUM(amt) c FROM ledger WHERE amt>0 AND kind NOT IN ('wdr','rcr') AND created>? GROUP BY d").bind(since),
          ]);
          return J({ ok: true, today: day(), users: u1.results, income: i1.results });
        }
        if (a === "activity") {
          const [a1, a2, a3, a4, a5] = await db.batch([
            db.prepare("SELECT name,created FROM users ORDER BY id DESC LIMIT 4"),
            db.prepare("SELECT w.amt,w.created,u.name FROM wd w JOIN users u ON u.id=w.uid ORDER BY w.id DESC LIMIT 3"),
            db.prepare("SELECT t.cat,t.created,u.name FROM tickets t JOIN users u ON u.id=t.uid ORDER BY t.id DESC LIMIT 3"),
            db.prepare("SELECT r.amt,r.created,u.name FROM recharges r JOIN users u ON u.id=r.uid ORDER BY r.id DESC LIMIT 3"),
            db.prepare("SELECT s.created,u.name,p.title FROM subs s JOIN users u ON u.id=s.uid JOIN projects p ON p.id=s.pid ORDER BY s.id DESC LIMIT 3"),
          ]);
          const L = [];
          a1.results.forEach((x) => L.push({ t: x.created, i: "👤", x: x.name + " রেজিস্ট্রেশন করেছে" }));
          a2.results.forEach((x) => L.push({ t: x.created, i: "💵", x: x.name + " ৳" + x.amt + " উইথড্র চেয়েছে" }));
          a3.results.forEach((x) => L.push({ t: x.created, i: "🎧", x: x.name + " টিকেট খুলেছে: " + x.cat }));
          a4.results.forEach((x) => L.push({ t: x.created, i: "📱", x: x.name + " ৳" + x.amt + " রিচার্জ চেয়েছে" }));
          a5.results.forEach((x) => L.push({ t: x.created, i: "📥", x: x.name + " " + x.title + " জমা দিয়েছে" }));
          L.sort((p1, p2) => p2.t - p1.t);
          return J({ ok: true, list: L.slice(0, 8) });
        }
        if (a === "report") {
          const t0 = new Date(Date.now() + 6 * 3600e3); t0.setUTCHours(0, 0, 0, 0);
          const today = t0.getTime() - 6 * 3600e3, month = today - 29 * 864e5;
          const g = async (from) => (await db.prepare("SELECT kind, COALESCE(SUM(amt),0) a, COUNT(*) n FROM ledger WHERE amt>0 AND kind NOT IN ('wdr','rcr') AND created>=? GROUP BY kind").bind(from).all()).results.map((x) => ({ label: KIND[x.kind] || x.kind, a: +x.a.toFixed(2), n: x.n }));
          const pd = await db.prepare("SELECT COALESCE(SUM(amt),0) a, COUNT(*) n FROM wd WHERE st='paid'").first();
          const pn = await db.prepare("SELECT COALESCE(SUM(amt),0) a, COUNT(*) n FROM wd WHERE st='pending'").first();
          return J({ ok: true, today: await g(today), month: await g(month), all: await g(0), paid: pd, pending: pn });
        }
        if (a === "refrep") {
          const r = await db.prepare("SELECT u.name,u.uname,u.rcode,u.ref_earn,(SELECT COUNT(*) FROM users x WHERE x.ref_by=u.id) refs,(SELECT COUNT(*) FROM users x WHERE x.ref_by=u.id AND x.ref_paid=1) qual FROM users u WHERE u.id IN (SELECT DISTINCT ref_by FROM users WHERE ref_by IS NOT NULL) ORDER BY refs DESC LIMIT 20").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "refresh") { SC.t = 0; HC.t = 0; return J({ ok: true }); }
        if (a === "audit") {
          const r = await db.prepare("SELECT lvl,act,ip,created FROM audit ORDER BY id DESC LIMIT 40").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "admins") {
          const r = await db.prepare("SELECT a.id,a.created,u.uname,u.name,u.rcode FROM admins a JOIN users u ON u.id=a.uid WHERE a.on_=1 ORDER BY a.id").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "aadd" && m === "POST") {
          const b = await body(req), rc = String(b.rcode || "").trim().toLowerCase();
          const u0 = rc ? await db.prepare("SELECT id,name,uname FROM users WHERE lower(rcode)=? OR uname=?").bind(rc, rc).first() : null;
          if (!u0) return err("এই রেফার কোডের ইউজার পাওয়া যায়নি।");
          const AL = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", rb = crypto.getRandomValues(new Uint8Array(16));
          const key = [...rb].map((x) => AL[x % AL.length]).join("");
          const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
          await db.prepare("INSERT INTO admins(uid,hash,created) VALUES(?,?,?)").bind(u0.id, h, Date.now()).run();
          return J({ ok: true, key, name: u0.name, uname: u0.uname });
        }
        if (a === "adel" && m === "POST") {
          const b = await body(req);
          await db.prepare("UPDATE admins SET on_=0 WHERE id=?").bind(b.id).run();
          return J({ ok: true });
        }
        if (a === "rech") {
          const r = await db.prepare("SELECT r.*, u.uname FROM recharges r JOIN users u ON u.id=r.uid WHERE r.st='pending' ORDER BY r.id LIMIT 50").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "rechdo" && m === "POST") {
          const b = await body(req), x = await db.prepare("SELECT * FROM recharges WHERE id=? AND st='pending'").bind(b.id).first();
          if (!x) return err("পাওয়া যায়নি।");
          if (b.act === "ok") await db.prepare("UPDATE recharges SET st='done' WHERE id=?").bind(x.id).run();
          else await db.batch([db.prepare("UPDATE recharges SET st='rejected' WHERE id=?").bind(x.id), db.prepare("UPDATE users SET bal=bal+? WHERE id=?").bind(x.amt + x.fee, x.uid), led(db, x.uid, x.amt + x.fee, "rcr", "")]);
          return J({ ok: true });
        }
        if (a === "gifts") {
          const r = await db.prepare("SELECT * FROM gifts ORDER BY id DESC LIMIT 50").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "gset" && m === "POST") {
          const b = await body(req);
          let code = String(b.code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
          if (!code) code = rnd(4).toUpperCase();
          const am = parseFloat(b.amt), mx = parseInt(b.max);
          if (!(am > 0) || !(mx >= 1)) return err("টাকা ও কতজন পাবে ঠিকমতো দিন।");
          if (b.id) await db.prepare("UPDATE gifts SET amt=?, max=?, on_=? WHERE id=?").bind(am, mx, b.on ? 1 : 0, b.id).run();
          else {
            try { await db.prepare("INSERT INTO gifts(code,amt,max,on_,created) VALUES(?,?,?,?,?)").bind(code, am, mx, 1, Date.now()).run(); }
            catch (e) { return err("এই কোড আগেই আছে।"); }
          }
          return J({ ok: true, code });
        }
        if (a === "gdel" && m === "POST") {
          const b = await body(req);
          await db.prepare("DELETE FROM gifts WHERE id=?").bind(b.id).run();
          return J({ ok: true });
        }
        if (a === "miles") {
          const r = await db.prepare("SELECT m.*, (SELECT COUNT(*) FROM mile_claims c WHERE c.mid=m.id) got FROM miles m ORDER BY need").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "mset" && m === "POST") {
          const b = await body(req), nd = parseInt(b.need), am = parseFloat(b.amt);
          if (!(nd >= 1) || !(am > 0)) return err("কতজন ও টাকা ঠিকমতো দিন।");
          const t = String(b.title || "").slice(0, 60);
          if (b.id) await db.prepare("UPDATE miles SET need=?, amt=?, title=? WHERE id=?").bind(nd, am, t, b.id).run();
          else await db.prepare("INSERT INTO miles(need,amt,title) VALUES(?,?,?)").bind(nd, am, t).run();
          return J({ ok: true });
        }
        if (a === "mdel" && m === "POST") {
          const b = await body(req);
          await db.prepare("DELETE FROM miles WHERE id=?").bind(b.id).run();
          return J({ ok: true });
        }
        if (a === "jobsp") {
          const r = await db.prepare("SELECT j.*, u.uname FROM jobs j JOIN users u ON u.id=j.uid WHERE j.st IN ('pending','approved') ORDER BY (j.st='pending') DESC, j.id DESC LIMIT 50").all();
          return J({ ok: true, list: r.results });
        }
        if (a === "jobdo" && m === "POST") {
          const b = await body(req);
          if (b.act === "del") await db.prepare("DELETE FROM jobs WHERE id=?").bind(b.id).run();
          else await db.prepare("UPDATE jobs SET st=? WHERE id=?").bind(b.act === "ok" ? "approved" : "rejected", b.id).run();
          return J({ ok: true });
        }
        if (a === "content") {
          const bn = await db.prepare("SELECT id,img,title FROM banners ORDER BY id DESC").all();
          const nt = await db.prepare("SELECT id,txt,img FROM notices ORDER BY id DESC LIMIT 20").all();
          return J({ ok: true, banners: bn.results, notices: nt.results });
        }
        return err("অজানা", 404);
      }

      const u = await auth(req, db);
      if (!u) return err("আবার লগইন করুন।", 401);
      if (p === "me" || p.startsWith("task/")) await boost(db, u, s);

      if (p === "me") {
        const d0 = day();
        const [d1, d2, d3, d4] = await db.batch([
          db.prepare("SELECT kind,n FROM daily WHERE uid=? AND d=? AND kind IN ('typing','quiz')").bind(u.id, d0),
          db.prepare("SELECT amt FROM spend WHERE d=?").bind(d0),
          db.prepare("SELECT COUNT(*) c FROM users WHERE ref_by=?").bind(u.id),
          db.prepare("SELECT id FROM actreq WHERE uid=? AND st='pending'").bind(u.id),
        ]);
        const dn = (k) => { const x = d1.results.find((y) => y.kind === k); return x ? x.n : 0; };
        const t = dn("typing"), q = dn("quiz"), sp = d2.results[0], rc = d3.results[0], ap = d4.results[0];
        return J({ ok: true, user: { ...pub(u), active: !!u.active }, act_pending: !!ap, refs: rc.c, ref_earn: +(u.ref_earn || 0).toFixed(2), s, left: { typing: Math.max(0, s.daily_typing - t), quiz: Math.max(0, s.daily_quiz - q) }, budget_open: (sp ? sp.amt : 0) + 0.01 <= s.daily_budget });
      }
      if (p === "avatar" && m === "POST") {
        const b = await body(req);
        if (!/^image\/(jpeg|png|webp)$/.test(b.mime || "") || !b.data || b.data.length > 200000) return err("ছবি ঠিক নেই বা বেশি বড়।");
        const id = rnd(8), st = [db.prepare("INSERT INTO media(id,mime,data) VALUES(?,?,?)").bind(id, b.mime, b.data), db.prepare("UPDATE users SET avatar=? WHERE id=?").bind(id, u.id)];
        if (u.avatar) st.push(db.prepare("DELETE FROM media WHERE id=?").bind(u.avatar));
        await db.batch(st);
        return J({ ok: true, msg: "প্রোফাইল ছবি বদলেছে।", avatar: "/api/img/" + id });
      }
      if (p === "profile" && m === "POST") {
        const b = await body(req), nm = String(b.name || "").trim().slice(0, 30);
        if (nm.length < 2) return err("নাম লিখুন।");
        const ph = String(b.phone || "").trim(), em = String(b.email || "").trim().slice(0, 60), pn = String(b.pm_num || "").trim();
        if (ph && !/^01\d{9}$/.test(ph)) return err("মোবাইল নম্বর ১১ সংখ্যার দিন।");
        if (pn && !/^01\d{9}$/.test(pn)) return err("পেমেন্ট নম্বর ১১ সংখ্যার দিন।");
        const pm = ["bKash", "Nagad", "Rocket"].includes(b.pm_method) ? b.pm_method : "";
        await db.prepare("UPDATE users SET name=?, phone=?, email=?, pm_method=?, pm_num=? WHERE id=?").bind(nm, ph, em, pm, pn, u.id).run();
        return J({ ok: true, msg: "সেভ হয়েছে।" });
      }
      if (p === "chpw" && m === "POST") {
        const b = await body(req), np = String(b.np || "");
        if (np.length < 6) return err("নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষর।");
        if ((await hash(String(b.op || ""), u.salt)) !== u.pw) return err("পুরনো পাসওয়ার্ড ভুল।");
        const salt = rnd(8), tok = (req.headers.get("authorization") || "").replace("Bearer ", "");
        await db.batch([db.prepare("UPDATE users SET salt=?, pw=? WHERE id=?").bind(salt, await hash(np, salt), u.id), db.prepare("DELETE FROM sess WHERE uid=? AND tok<>?").bind(u.id, tok)]);
        return J({ ok: true, msg: "পাসওয়ার্ড বদলেছে।" });
      }
      if (p === "pinset" && m === "POST") {
        const b = await body(req), pin = String(b.pin || "");
        if (!/^\d{4}$/.test(pin)) return err("৪ সংখ্যার পিন দিন।");
        if ((await hash(String(b.pw || ""), u.salt)) !== u.pw) return err("পাসওয়ার্ড ভুল।");
        await db.prepare("UPDATE users SET pin=? WHERE id=?").bind(await hash(pin, u.salt), u.id).run();
        return J({ ok: true, msg: "সিকিউরিটি পিন সেট হয়েছে।" });
      }
      if (p === "ledger") {
        const r = await db.prepare("SELECT amt,kind,note,created FROM ledger WHERE uid=? ORDER BY id DESC LIMIT 60").bind(u.id).all();
        return J({ ok: true, list: r.results.map((x) => ({ ...x, label: KIND[x.kind] || x.kind })) });
      }
      if (p === "statement") {
        const t0 = new Date(Date.now() + 6 * 3600e3); t0.setUTCHours(0, 0, 0, 0);
        const today = t0.getTime() - 6 * 3600e3, month = today - 29 * 864e5;
        const g = async (from) => (await db.prepare("SELECT kind, COALESCE(SUM(amt),0) a FROM ledger WHERE uid=? AND amt>0 AND kind NOT IN ('wdr','rcr') AND created>=? GROUP BY kind").bind(u.id, from).all()).results.map((x) => ({ label: KIND[x.kind] || x.kind, a: +x.a.toFixed(2) }));
        return J({ ok: true, today: await g(today), month: await g(month), all: await g(0) });
      }
      if (p === "network") {
        const r = await db.prepare("SELECT name, created, active FROM users WHERE ref_by=? ORDER BY id DESC LIMIT 100").bind(u.id).all();
        return J({ ok: true, list: r.results, ref_earn: +(u.ref_earn || 0).toFixed(2) });
      }
      if (p === "courses") {
        const r = await db.prepare("SELECT id,title,descr,url FROM courses ORDER BY ord,id").all();
        return J({ ok: true, list: r.results });
      }
      if (p === "review" && m === "POST") {
        const b = await body(req), st = Math.round(+b.stars);
        if (!(st >= 1 && st <= 5)) return err("১-৫ স্টার দিন।");
        await db.prepare("INSERT INTO reviews(uid,stars,txt,created) VALUES(?,?,?,?) ON CONFLICT(uid) DO UPDATE SET stars=?, txt=?, created=?").bind(u.id, st, String(b.txt || "").slice(0, 300), Date.now(), st, String(b.txt || "").slice(0, 300), Date.now()).run();
        return J({ ok: true, msg: "ধন্যবাদ, রিভিউ সেভ হয়েছে।" });
      }
      if (p === "gift" && m === "POST") {
        const pr = await proj(db, "gift"), g = gate(u, s, pr); if (g) return err(g);
        if ((await count(db, u.id, "giftfail")) >= 10) return err("আজ অনেক ভুল চেষ্টা হয়েছে। কাল আবার চেষ্টা করুন।");
        const b = await body(req), code = String(b.code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
        const gf = code ? await db.prepare("SELECT * FROM gifts WHERE code=?").bind(code).first() : null;
        const bad = async (m2) => { await db.prepare("INSERT INTO daily(uid,d,kind,n) VALUES(?,?,?,1) ON CONFLICT(uid,d,kind) DO UPDATE SET n=n+1").bind(u.id, day(), "giftfail").run(); return err(m2); };
        if (!gf || !gf.on_) return bad("কোডটি সঠিক নয় বা বন্ধ।");
        try { await db.prepare("INSERT INTO gift_uses(gid,uid,created) VALUES(?,?,?)").bind(gf.id, u.id, Date.now()).run(); } catch (e) { return err("আপনি এই কোড আগেই ব্যবহার করেছেন।"); }
        const up = await db.prepare("UPDATE gifts SET used=used+1 WHERE id=? AND used<max AND on_=1").bind(gf.id).run();
        if (!up.meta.changes) { await db.prepare("DELETE FROM gift_uses WHERE gid=? AND uid=?").bind(gf.id, u.id).run(); return err("এই কোডের সবাই পেয়ে গেছে।"); }
        await db.batch([db.prepare("UPDATE users SET bal=bal+? WHERE id=?").bind(gf.amt, u.id), led(db, u.id, gf.amt, "gift", code)]);
        return J({ ok: true, msg: "🎉 অভিনন্দন! ৳" + gf.amt + " যোগ হয়েছে।" });
      }
      if (p === "recharge" && m === "POST") {
        const pr = await proj(db, "recharge"), g = gate(u, s, pr); if (g) return err(g);
        const b = await body(req), amt = Math.floor(+b.amt), num = String(b.num || "").trim();
        if (!["Grameenphone", "Robi", "Banglalink", "Airtel", "Teletalk"].includes(b.op)) return err("অপারেটর বেছে নিন।");
        if (!/^01\d{9}$/.test(num)) return err("সঠিক ১১ সংখ্যার নম্বর দিন।");
        if (!(amt >= s.recharge_min) || amt > 1000) return err("রিচার্জ ৳" + s.recharge_min + " থেকে ৳১০০০ এর মধ্যে হতে হবে।");
        const c = await db.prepare("SELECT COUNT(*) c FROM recharges WHERE uid=? AND created>?").bind(u.id, Date.now() - 864e5).first();
        if (c.c >= 5) return err("আজকের রিচার্জের সীমা শেষ।");
        const fee = s.recharge_fee, tot = amt + fee;
        const r = await db.prepare("UPDATE users SET bal=bal-? WHERE id=? AND bal>=?").bind(tot, u.id, tot).run();
        if (!r.meta.changes) return err("ব্যালেন্স যথেষ্ট নয়। (রিচার্জ ৳" + amt + " + চার্জ ৳" + fee + " = ৳" + tot + " লাগবে)");
        await db.batch([db.prepare("INSERT INTO recharges(uid,op,num,amt,fee,created) VALUES(?,?,?,?,?,?)").bind(u.id, b.op, num, amt, fee, Date.now()), led(db, u.id, -tot, "rc", num)]);
        return J({ ok: true, msg: "রিচার্জের আবেদন জমা হয়েছে। ৳" + amt + " রিচার্জ হবে, চার্জ ৳" + fee + " আলাদা কাটা হয়েছে।" });
      }
      if (p === "recharges") {
        const r = await db.prepare("SELECT op,num,amt,fee,st,created FROM recharges WHERE uid=? ORDER BY id DESC LIMIT 15").bind(u.id).all();
        return J({ ok: true, list: r.results });
      }
      if (p === "milestones") {
        const q = await db.prepare("SELECT COUNT(*) c FROM users WHERE ref_by=? AND ref_paid=1").bind(u.id).first();
        const r = await db.prepare("SELECT m.*, (SELECT 1 FROM mile_claims c WHERE c.mid=m.id AND c.uid=?) done FROM miles m ORDER BY need").bind(u.id).all();
        return J({ ok: true, qualified: q.c, threshold: s.ref_threshold, list: r.results.map((x) => ({ id: x.id, need: x.need, amt: x.amt, title: x.title, done: !!x.done })) });
      }
      if (p === "mclaim" && m === "POST") {
        const b = await body(req), mm = await db.prepare("SELECT * FROM miles WHERE id=?").bind(b.id).first();
        if (!mm) return err("পাওয়া যায়নি।");
        const q = await db.prepare("SELECT COUNT(*) c FROM users WHERE ref_by=? AND ref_paid=1").bind(u.id).first();
        if (q.c < mm.need) return err("আরও " + (mm.need - q.c) + " জন যোগ্য রেফার দরকার।");
        try { await db.prepare("INSERT INTO mile_claims(uid,mid,created) VALUES(?,?,?)").bind(u.id, mm.id, Date.now()).run(); } catch (e) { return err("আগেই নিয়েছেন।"); }
        await db.batch([db.prepare("UPDATE users SET bal=bal+? WHERE id=?").bind(mm.amt, u.id), led(db, u.id, mm.amt, "mile", mm.title || "")]);
        return J({ ok: true, msg: "🎁 ৳" + mm.amt + " যোগ হয়েছে।" });
      }
      if (p === "job" && m === "POST") {
        const pr = await proj(db, "jobpost"), g = gate(u, s, pr); if (g) return err(g);
        const b = await body(req), t = String(b.title || "").trim().slice(0, 80), d = String(b.descr || "").trim().slice(0, 800), ct = String(b.contact || "").trim().slice(0, 80);
        if (t.length < 4 || d.length < 10 || ct.length < 4) return err("শিরোনাম, বিস্তারিত ও যোগাযোগ ঠিকমতো লিখুন।");
        const c = await db.prepare("SELECT COUNT(*) c FROM jobs WHERE uid=? AND created>?").bind(u.id, Date.now() - 864e5).first();
        if (c.c >= 3) return err("আজকের জব পোস্টের সীমা শেষ।");
        await db.prepare("INSERT INTO jobs(uid,title,descr,pay,contact,created) VALUES(?,?,?,?,?,?)").bind(u.id, t, d, String(b.pay || "").slice(0, 40), ct, Date.now()).run();
        return J({ ok: true, msg: "জব জমা হয়েছে। অ্যাডমিন অনুমোদন দিলে তালিকায় আসবে।" });
      }
      if (p === "jobs") {
        const r = await db.prepare("SELECT j.id,j.title,j.descr,j.pay,j.contact,j.created,u.name FROM jobs j JOIN users u ON u.id=j.uid WHERE j.st='approved' ORDER BY j.id DESC LIMIT 30").all();
        const my = await db.prepare("SELECT id,title,st,created FROM jobs WHERE uid=? ORDER BY id DESC LIMIT 10").bind(u.id).all();
        return J({ ok: true, list: r.results, my: my.results });
      }
      if (p === "top") {
        const r = await db.prepare("SELECT name, earned FROM users WHERE banned=0 ORDER BY earned DESC LIMIT 10").all();
        return J({ ok: true, list: r.results });
      }
      if (p === "task/typing" && m === "GET") {
        const pr = await proj(db, "typing"), g = gate(u, s, pr); if (g) return err(g);
        s.reward_typing = pr.rate;
        if ((await count(db, u.id, "typing")) >= s.daily_typing) return err("আজকের টাইপিং সীমা শেষ।");
        const id = rnd(8), R = (a, b) => a + Math.floor(Math.random() * (b - a + 1)), op = R(0, 3);
        let x, y, q, ans;
        if (op === 0) { x = R(10, 99); y = R(10, 99); q = x + " + " + y; ans = x + y; }
        else if (op === 1) { x = R(30, 99); y = R(10, x - 1); q = x + " - " + y; ans = x - y; }
        else if (op === 2) { x = R(3, 15); y = R(3, 12); q = x + " × " + y; ans = x * y; }
        else { y = R(2, 12); ans = R(2, 15); x = y * ans; q = x + " ÷ " + y; }
        await db.prepare("INSERT INTO tasks(id,uid,kind,ans,started) VALUES(?,?,?,?,?)").bind(id, u.id, "typing", String(ans), Date.now()).run();
        return J({ ok: true, id, q, reward: s.reward_typing });
      }
      if (p === "task/typing" && m === "POST") {
        const pr = await proj(db, "typing"), g = gate(u, s, pr); if (g) return err(g);
        s.reward_typing = pr.rate;
        const b = await body(req);
        const t = await db.prepare("SELECT * FROM tasks WHERE id=? AND uid=? AND kind='typing' AND done=0").bind(String(b.id), u.id).first();
        if (!t) return err("টাস্ক পাওয়া যায়নি।");
        await db.prepare("UPDATE tasks SET done=1 WHERE id=?").bind(t.id).run();
        const secs = (Date.now() - t.started) / 1000, typed = String(b.text || "").trim();
        if (secs < 1.5) return err("খুব দ্রুত জমা — রিওয়ার্ড নেই।");
        if (typed.replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d)) !== t.ans) return err("উত্তর ভুল হয়েছে। আবার চেষ্টা করুন।");
        if ((await count(db, u.id, "typing")) >= s.daily_typing) return err("আজকের সীমা শেষ।");
        if (!(await credit(db, u.id, s.reward_typing, s, "typing"))) return err("আজকের মোট বাজেট শেষ। কাল আসুন।");
        return J({ ok: true, got: s.reward_typing });
      }
      if (p === "task/quiz" && m === "GET") {
        const pr = await proj(db, "quiz"), g = gate(u, s, pr); if (g) return err(g);
        s.reward_quiz = pr.rate;
        if ((await count(db, u.id, "quiz")) >= s.daily_quiz) return err("আজকের কুইজ সীমা শেষ।");
        const i = Math.floor(Math.random() * QUIZ.length), id = rnd(8);
        await db.prepare("INSERT INTO tasks(id,uid,kind,ans,started) VALUES(?,?,?,?,?)").bind(id, u.id, "quiz", String(QUIZ[i][2]), Date.now()).run();
        return J({ ok: true, id, q: QUIZ[i][0], opts: QUIZ[i][1], reward: s.reward_quiz });
      }
      if (p === "task/quiz" && m === "POST") {
        const pr = await proj(db, "quiz"), g = gate(u, s, pr); if (g) return err(g);
        s.reward_quiz = pr.rate;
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
      if (p === "projects") {
        const r = await db.prepare("SELECT key,emoji,title,descr,rate,fields,note,kind,on_,img FROM projects ORDER BY ord,id").all();
        return J({ ok: true, list: r.results.map((x) => ({ ...x, img: x.img ? "/api/img/" + x.img : "", fields: JSON.parse(x.fields || "[]"), on: !!x.on_ })), active: !!u.active, need_active: !!s.activation_required });
      }
      if (p === "submit" && m === "POST") {
        const b = await body(req);
        const pr = await proj(db, String(b.key || "")), g = gate(u, s, pr); if (g) return err(g);
        if (pr.kind !== "form") return err("এই প্রজেক্টে জমা নেই।");
        const fl = JSON.parse(pr.fields || "[]"), vals = Array.isArray(b.vals) ? b.vals.map((x) => String(x || "").trim().slice(0, 200)) : [];
        if (!fl.length || vals.length !== fl.length || vals.some((x) => !x)) return err("সব ঘর পূরণ করুন।");
        const d = day(), cnt = await db.prepare("SELECT COUNT(*) c FROM subs WHERE uid=? AND created>?").bind(u.id, Date.now() - 864e5).first();
        if (cnt.c >= 30) return err("আজকের জমার সীমা শেষ।");
        try {
          await db.prepare("INSERT INTO subs(uid,pid,data,ukey,created) VALUES(?,?,?,?,?)").bind(u.id, pr.id, JSON.stringify(vals), vals[0].toLowerCase(), Date.now()).run();
        } catch (e) { return err("এটি আগেই জমা দেওয়া হয়েছে।"); }
        return J({ ok: true, msg: "জমা হয়েছে। অ্যাডমিন যাচাই করলে ৳" + pr.rate + " যোগ হবে।" });
      }
      if (p === "mysubs") {
        const r = await db.prepare("SELECT s.id,s.data,s.st,s.created,p.title,p.rate FROM subs s JOIN projects p ON p.id=s.pid WHERE s.uid=? ORDER BY s.id DESC LIMIT 20").bind(u.id).all();
        return J({ ok: true, list: r.results });
      }
      if (p === "activate" && m === "POST") {
        const b = await body(req);
        if (u.active) return err("আইডি আগেই একটিভ।");
        if (s.auto_activate) { await db.prepare("UPDATE users SET active=1 WHERE id=?").bind(u.id).run(); await welcome(db, u.id, s); return J({ ok: true, msg: "✅ আপনার আইডি একটিভ হয়েছে।" }); }
        const ph = String(b.phone || "").trim();
        if (!/^01\d{9}$/.test(ph)) return err("সঠিক ১১ সংখ্যার মোবাইল নম্বর দিন।");
        const ex = await db.prepare("SELECT id FROM actreq WHERE uid=? AND st='pending'").bind(u.id).first();
        if (ex) return err("আপনার আবেদন যাচাইয়ের অপেক্ষায় আছে।");
        await db.prepare("INSERT INTO actreq(uid,phone,note,created) VALUES(?,?,?,?)").bind(u.id, ph, String(b.note || "").slice(0, 200), Date.now()).run();
        return J({ ok: true, msg: "আবেদন জমা হয়েছে। অ্যাডমিন যাচাই করলে আইডি একটিভ হবে। এর জন্য কোনো টাকা লাগে না।" });
      }
      if (p === "ticket" && m === "POST") {
        const b = await body(req), t = String(b.txt || "").trim().slice(0, 800);
        if (t.length < 5) return err("সমস্যাটি বিস্তারিত লিখুন।");
        const c = await db.prepare("SELECT COUNT(*) c FROM tickets WHERE uid=? AND created>?").bind(u.id, Date.now() - 864e5).first();
        if (c.c >= s.ticket_daily) return err("আজকের টিকেটের সীমা (" + s.ticket_daily + "টি) শেষ। কাল আবার চেষ্টা করুন।");
        if (!b.cat) return err("সমস্যার কারণ বেছে নিন।");
        const imgs = await saveImgs(db, b.imgs);
        const ex = JSON.stringify({ name: String(b.name || "").slice(0, 40), phone: String(b.phone || "").slice(0, 20), email: String(b.email || "").slice(0, 60), aff: String(b.aff || "").slice(0, 20), imgs });
        await db.prepare("INSERT INTO tickets(uid,cat,txt,created,extra) VALUES(?,?,?,?,?)").bind(u.id, String(b.cat).slice(0, 60), t, Date.now(), ex).run();
        return J({ ok: true, msg: "টিকেট খোলা হয়েছে।" });
      }
      if (p === "tickets") {
        const r = await db.prepare("SELECT id,cat,txt,reply,st,created FROM tickets WHERE uid=? ORDER BY id DESC LIMIT 20").bind(u.id).all();
        return J({ ok: true, list: r.results });
      }
      if (p === "withdraw" && m === "POST") {
        const b = await body(req);
        const amt = parseFloat(b.amt), num = String(b.num || "").trim();
        if (!["bKash", "Nagad", "Rocket"].includes(b.method)) return err("পদ্ধতি বেছে নিন।");
        if (!/^01\d{9}$/.test(num)) return err("সঠিক ১১ সংখ্যার নম্বর দিন।");
        if (!(amt >= s.min_wd)) return err("সর্বনিম্ন উইথড্র ৳" + s.min_wd);
        const fee = +(s.wd_fee_flat + amt * s.wd_fee / 100).toFixed(2);
        const r = await db.prepare("UPDATE users SET bal=bal-? WHERE id=? AND bal>=?").bind(amt + fee, u.id, amt + fee).run();
        if (!r.meta.changes) return err("ব্যালেন্স যথেষ্ট নয়। (টাকা + চার্জ ৳" + fee + " লাগবে)");
        await db.batch([db.prepare("INSERT INTO wd(uid,amt,fee,method,num,created,fee_extra) VALUES(?,?,?,?,?,?,1)").bind(u.id, amt, fee, b.method, num, Date.now()), led(db, u.id, -(amt + fee), "wd", b.method)]);
        return J({ ok: true, msg: "আবেদন জমা হয়েছে। পাবেন ৳" + amt + ", চার্জ ৳" + fee + " আলাদা কাটা হয়েছে।" });
      }
      if (p === "wd/list") {
        const r = await db.prepare("SELECT amt,fee,method,num,st,created FROM wd WHERE uid=? ORDER BY id DESC LIMIT 20").bind(u.id).all();
        return J({ ok: true, list: r.results });
      }
      return err("অজানা", 404);
    } catch (e) {
      return err("সার্ভার ত্রুটি। একটু পরে আবার চেষ্টা করুন।", 500);
    }
  }
}
