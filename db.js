'use strict';
/* طبقة قاعدة البيانات — معزولة هنا لتسهيل الانتقال لاحقًا إلى PostgreSQL:
   كل مخطط الجداول والفهارس في هذا الملف، وبقية الخادم يستخدم واجهة prepare/run/get/all فقط
   (لا يستخدم server.js أي API خاص بـ SQLite خارج هذه الواجهة و exec للـ transactions).
   عند الانتقال إلى PostgreSQL: يُستبدل هذا الملف بمحوّل async بنفس أسماء العمليات،
   وتتحول نقاط الاستدعاء في server.js إلى await (كل الـ handlers أصلًا async).
   انظر docs/SCALING.md لخطة 50 ألف مستخدم وما تبقّى فعليًا. */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  const cacheKb = Math.max(2000, Number(process.env.DB_CACHE_KB || 64000));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=${Math.max(1000, Number(process.env.DB_BUSY_TIMEOUT_MS || 5000))};
    PRAGMA cache_size=-${cacheKb}; PRAGMA temp_store=MEMORY;
    PRAGMA mmap_size=${Math.max(0, Number(process.env.DB_MMAP_BYTES || 268435456))};
    PRAGMA wal_autocheckpoint=1000; PRAGMA journal_size_limit=67108864;`);
  db.exec(`
  CREATE TABLE IF NOT EXISTS users(
   id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
   pass_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'player' CHECK(role IN ('player','owner')),
   banned_until INTEGER NOT NULL DEFAULT 0, ban_reason TEXT NOT NULL DEFAULT '',
   muted_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS cities(
   id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
   name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#2471a3', treasury INTEGER NOT NULL DEFAULT 50000,
   population INTEGER NOT NULL DEFAULT 1200, peace_until INTEGER NOT NULL DEFAULT 0,
   last_income_at INTEGER NOT NULL, last_attack_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_cities_name ON cities(name);
  CREATE TABLE IF NOT EXISTS buildings(city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   type TEXT NOT NULL, level INTEGER NOT NULL DEFAULT 0, hp INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(city_id,type));
  CREATE TABLE IF NOT EXISTS army(city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   unit TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(city_id,unit));
  CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, sender_id INTEGER NOT NULL REFERENCES users(id),
   recipient_id INTEGER REFERENCES users(id), body TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_msg_public ON messages(recipient_id,id DESC);
  CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(sender_id,recipient_id,id DESC);
  CREATE TABLE IF NOT EXISTS battles(id INTEGER PRIMARY KEY, attacker_city INTEGER NOT NULL, defender_city INTEGER NOT NULL,
   target_type TEXT NOT NULL, part TEXT NOT NULL DEFAULT '', damage INTEGER NOT NULL, loot INTEGER NOT NULL DEFAULT 0,
   detail TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_battles_cities ON battles(attacker_city,defender_city,id DESC);
  CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, text TEXT NOT NULL,
   is_read INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id,id DESC);
  CREATE TABLE IF NOT EXISTS ban_log(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, actor_id INTEGER NOT NULL,
   action TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', until_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_users_banned ON users(banned_until);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_cities_population ON cities(population DESC);
  CREATE TABLE IF NOT EXISTS idempotency(user_id INTEGER NOT NULL, key TEXT NOT NULL, response TEXT NOT NULL,
   created_at INTEGER NOT NULL, PRIMARY KEY(user_id,key));
  `);
  db.exec(`
  CREATE INDEX IF NOT EXISTS idx_battles_attacker ON battles(attacker_city,id DESC);
  CREATE INDEX IF NOT EXISTS idx_battles_defender ON battles(defender_city,id DESC);
  CREATE INDEX IF NOT EXISTS idx_msg_sender ON messages(sender_id,id DESC);
  CREATE INDEX IF NOT EXISTS idx_ban_log_user ON ban_log(user_id,id DESC);
  CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency(created_at);
  CREATE INDEX IF NOT EXISTS idx_cities_created ON cities(created_at);
  `);
  // أعمدة الترجمة (إنجليزي) — تُضاف لقواعد موجودة دون كسرها
  const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(r=>r.name);
  if (!cols('battles').includes('detail_en')) db.exec("ALTER TABLE battles ADD COLUMN detail_en TEXT NOT NULL DEFAULT ''");
  if (!cols('notifications').includes('text_en')) db.exec("ALTER TABLE notifications ADD COLUMN text_en TEXT NOT NULL DEFAULT ''");
  if (!cols('notifications').includes('kind')) db.exec("ALTER TABLE notifications ADD COLUMN kind TEXT NOT NULL DEFAULT ''");
  if (!cols('notifications').includes('ref_id')) db.exec("ALTER TABLE notifications ADD COLUMN ref_id INTEGER");
  if (!cols('messages').includes('is_read')) db.exec("ALTER TABLE messages ADD COLUMN is_read INTEGER NOT NULL DEFAULT 1");
  if (!cols('users').includes('lang')) db.exec("ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'ar'");
  if (!cols('users').includes('state_name')) db.exec("ALTER TABLE users ADD COLUMN state_name TEXT NOT NULL DEFAULT ''");
  if (!cols('users').includes('last_seen_public_id')) {
    db.exec("ALTER TABLE users ADD COLUMN last_seen_public_id INTEGER NOT NULL DEFAULT 0");
    /* الدردشة الجماعية القديمة لا تُحسب جديدة عند أول ترقية */
    db.exec("UPDATE users SET last_seen_public_id=(SELECT COALESCE(MAX(id),0) FROM messages WHERE recipient_id IS NULL)");
  }
  if (!cols('users').includes('last_seen_battle_id')) {
    db.exec("ALTER TABLE users ADD COLUMN last_seen_battle_id INTEGER NOT NULL DEFAULT 0");
    /* المعارك القديمة لا تُحسب جديدة عند أول ترقية */
    db.exec("UPDATE users SET last_seen_battle_id=(SELECT COALESCE(MAX(id),0) FROM battles)");
  }
  for(const [col,def] of [['totp_secret',"TEXT NOT NULL DEFAULT ''"],
      ['totp_enabled','INTEGER NOT NULL DEFAULT 0'],
      ['recovery_hashes',"TEXT NOT NULL DEFAULT '[]'"],
      ['email',"TEXT NOT NULL DEFAULT ''"],['phone',"TEXT NOT NULL DEFAULT ''"],
      ['email_verified','INTEGER NOT NULL DEFAULT 0'],
      ['phone_verified','INTEGER NOT NULL DEFAULT 0'],
      ['verify_code_hash',"TEXT NOT NULL DEFAULT ''"],
      ['verify_expires','INTEGER NOT NULL DEFAULT 0'],
      ['contact_2fa_enabled','INTEGER NOT NULL DEFAULT 0'],
      ['login_code_hash',"TEXT NOT NULL DEFAULT ''"],
      ['login_code_expires','INTEGER NOT NULL DEFAULT 0'],
      ['login_code_attempts','INTEGER NOT NULL DEFAULT 0'],
      ['failed_logins','INTEGER NOT NULL DEFAULT 0'],
      ['locked_until','INTEGER NOT NULL DEFAULT 0']])
    if(!cols('users').includes(col))db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
  if(!cols('sessions').includes('reauth_until'))
    db.exec('ALTER TABLE sessions ADD COLUMN reauth_until INTEGER NOT NULL DEFAULT 0');
  /* مهلة 5 دقائق بعد الخروج الصريح من المدينة بزر الرجوع: بعدها خروج تلقائي */
  if(!cols('sessions').includes('grace_until'))
    db.exec('ALTER TABLE sessions ADD COLUMN grace_until INTEGER NOT NULL DEFAULT 0');
  if(!cols('users').includes('session_epoch'))
    db.exec('ALTER TABLE users ADD COLUMN session_epoch INTEGER NOT NULL DEFAULT 0');
  /* كلمة مؤقتة يصدرها المالك لمن نسي كلمته: تُلزم بالتغيير عند أول دخول وتنتهي */
  if(!cols('users').includes('must_change_password'))
    db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  if(!cols('users').includes('temp_password_expires_at'))
    db.exec('ALTER TABLE users ADD COLUMN temp_password_expires_at INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS revoked_sessions(
    token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)`);
  const cityCols = cols('cities');
  for (const [col,def] of [['xp','INTEGER NOT NULL DEFAULT 0'],['morale','INTEGER NOT NULL DEFAULT 50'],
      ['fuel','INTEGER NOT NULL DEFAULT 100'],['ammo','INTEGER NOT NULL DEFAULT 100']])
    if (!cityCols.includes(col)) db.exec(`ALTER TABLE cities ADD COLUMN ${col} ${def}`);
  db.exec(`
  CREATE TABLE IF NOT EXISTS city_boosts(city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   kind TEXT NOT NULL CHECK(kind IN ('attack','defense','speed','res_iron','res_oil','res_gas','res_plastic','res_food')), percent INTEGER NOT NULL,
   expires_at INTEGER NOT NULL, PRIMARY KEY(city_id,kind));
  CREATE TABLE IF NOT EXISTS city_commanders(city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   slot TEXT NOT NULL CHECK(slot IN ('air1','air2','ground1','ground2')),
   commander_id TEXT NOT NULL, xp INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(city_id,slot));
  /* لقطات المدينة قبل الهجوم/يدوية/دورية — أساس باقات إعادة المدينة.
     state JSON صغير (~1KB): منشآت وجيش وسكان وإمداد ومعنويات. الخزينة تُسجَّل للعرض فقط ولا تُستعاد. */
  CREATE TABLE IF NOT EXISTS city_snapshots(
   id INTEGER PRIMARY KEY, city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   kind TEXT NOT NULL CHECK(kind IN ('pre_attack','manual','periodic')),
   battle_id INTEGER, attacker_name TEXT NOT NULL DEFAULT '',
   state TEXT NOT NULL, integrity_pct INTEGER NOT NULL DEFAULT 100,
   used_at INTEGER NOT NULL DEFAULT 0, restored_pack TEXT NOT NULL DEFAULT '',
   created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_snapshots_city ON city_snapshots(city_id,kind,id DESC);
  CREATE INDEX IF NOT EXISTS idx_snapshots_created ON city_snapshots(created_at);
  /* مخزون الباقات المشتراة بالريال الافتراضي (إعادة مدينة/إصلاح/إمداد/معنويات) */
  CREATE TABLE IF NOT EXISTS city_pack_inventory(
   city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   pack_id TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(city_id,pack_id));
  CREATE TABLE IF NOT EXISTS pack_log(
   id INTEGER PRIMARY KEY, city_id INTEGER NOT NULL, pack_id TEXT NOT NULL,
   action TEXT NOT NULL CHECK(action IN ('buy','use','restore')),
   price INTEGER NOT NULL DEFAULT 0, snapshot_id INTEGER, detail TEXT NOT NULL DEFAULT '',
   created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_pack_log_city ON pack_log(city_id,id DESC);
  `);
  if (!cols('cities').includes('last_restore_at'))
    db.exec('ALTER TABLE cities ADD COLUMN last_restore_at INTEGER NOT NULL DEFAULT 0');
  // خريطة العالم + استطلاع + أنماط غزو
  const cc2 = cols('cities');
  if (!cc2.includes('map_x')) db.exec('ALTER TABLE cities ADD COLUMN map_x INTEGER');
  if (!cc2.includes('map_y')) db.exec('ALTER TABLE cities ADD COLUMN map_y INTEGER');
  if (!cc2.includes('last_recon_at')) db.exec('ALTER TABLE cities ADD COLUMN last_recon_at INTEGER NOT NULL DEFAULT 0');
  if (!cc2.includes('last_relocate_at')) db.exec('ALTER TABLE cities ADD COLUMN last_relocate_at INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE INDEX IF NOT EXISTS idx_cities_map ON cities(map_x,map_y)');
  const bc = cols('battles');
  if (!bc.includes('mode')) db.exec("ALTER TABLE battles ADD COLUMN mode TEXT NOT NULL DEFAULT 'missile'");
  if (!bc.includes('report')) db.exec("ALTER TABLE battles ADD COLUMN report TEXT NOT NULL DEFAULT '{}'");
  db.exec(`
  CREATE TABLE IF NOT EXISTS intel_reports(
   id INTEGER PRIMARY KEY, attacker_city INTEGER NOT NULL, target_city INTEGER NOT NULL,
   method TEXT NOT NULL, accuracy TEXT NOT NULL, detected INTEGER NOT NULL DEFAULT 0,
   report TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_intel_attacker ON intel_reports(attacker_city,id DESC);
  CREATE INDEX IF NOT EXISTS idx_intel_target ON intel_reports(target_city,id DESC);
  /* هجمات مجدولة بزمن وصول: تُحسم عند arrive_at فقط، وتتحمل إعادة تشغيل الخادم */
  CREATE TABLE IF NOT EXISTS attacks(
   id INTEGER PRIMARY KEY, attacker_city INTEGER NOT NULL, defender_city INTEGER NOT NULL,
   mode TEXT NOT NULL, target_type TEXT NOT NULL, part TEXT NOT NULL DEFAULT 'main',
   forces TEXT NOT NULL DEFAULT '{}', distance_km INTEGER NOT NULL DEFAULT 0,
   depart_at INTEGER NOT NULL, arrive_at INTEGER NOT NULL,
   status TEXT NOT NULL DEFAULT 'inbound' CHECK(status IN ('inbound','resolved')),
   speedups INTEGER NOT NULL DEFAULT 0, battle_id INTEGER, result TEXT NOT NULL DEFAULT '',
   created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_attacks_due ON attacks(status,arrive_at);
  CREATE INDEX IF NOT EXISTS idx_attacks_attacker ON attacks(attacker_city,id DESC);
  CREATE INDEX IF NOT EXISTS idx_attacks_defender ON attacks(defender_city,id DESC);`);
  if (!cols('cities').includes('defense_ready_until'))
    db.exec('ALTER TABLE cities ADD COLUMN defense_ready_until INTEGER NOT NULL DEFAULT 0');
  if (!cols('cities').includes('air_defense_units'))
    db.exec('ALTER TABLE cities ADD COLUMN air_defense_units INTEGER'); /* عدد الدفاعات الجوية الفعلي، NULL = ممتلئة */
  for (const col of ['def_anti_air_units','def_anti_missile_units','def_anti_armor_units','def_anti_drone_units','def_anti_naval_units','def_integrated_units'])
    if (!cols('cities').includes(col)) db.exec(`ALTER TABLE cities ADD COLUMN ${col} INTEGER`); /* عدد كل نوع دفاع على حدة، NULL = ممتلئ */
  /* رادارات وكشف الهجمات وأنواع الصواريخ: أعمدة تُضاف لقواعد موجودة دون كسرها.
     detect_at = لحظة رصد الرادار للهجوم، detected_at = لحظة إشعار المدافع،
     radar_tier = مستوى معلومات الرادار 0..3، missile_type = نوع الصاروخ المنطلق. */
  const ac = cols('attacks');
  if (!ac.includes('detect_at')) db.exec('ALTER TABLE attacks ADD COLUMN detect_at INTEGER NOT NULL DEFAULT 0');
  if (!ac.includes('detected_at')) db.exec('ALTER TABLE attacks ADD COLUMN detected_at INTEGER NOT NULL DEFAULT 0');
  if (!ac.includes('radar_tier')) db.exec('ALTER TABLE attacks ADD COLUMN radar_tier INTEGER NOT NULL DEFAULT 0');
  if (!ac.includes('missile_type')) db.exec("ALTER TABLE attacks ADD COLUMN missile_type TEXT NOT NULL DEFAULT 'missile'");
  /* 3.6.68 بطلب وليد: أي مدينة تستطيع مهاجمة القواعد العسكرية */
  if (!ac.includes('target_base_id')) db.exec('ALTER TABLE attacks ADD COLUMN target_base_id INTEGER');
  if (!ac.includes('target_x')) db.exec('ALTER TABLE attacks ADD COLUMN target_x INTEGER');
  if (!ac.includes('target_y')) db.exec('ALTER TABLE attacks ADD COLUMN target_y INTEGER');
  db.exec('CREATE INDEX IF NOT EXISTS idx_attacks_detect ON attacks(status,detected_at,detect_at)');
  /* طابور بناء/تطوير طويل الأمد حتى مستوى 30: يُحسم عند finish_at ويتحمل إعادة التشغيل */
  db.exec(`CREATE TABLE IF NOT EXISTS construction_queue(
   id INTEGER PRIMARY KEY, city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   type TEXT NOT NULL, target_level INTEGER NOT NULL, cost INTEGER NOT NULL DEFAULT 0,
   started_at INTEGER NOT NULL, finish_at INTEGER NOT NULL,
   status TEXT NOT NULL DEFAULT 'building' CHECK(status IN ('building','done','cancelled')));
  CREATE INDEX IF NOT EXISTS idx_construction_city ON construction_queue(city_id,status,finish_at);`);

  /* طابور إنتاج الأسلحة في المصانع/المطار/الصوامع/الميناء: أرخص من المتجر لكنه يأخذ وقتًا،
     ويُحسم عند finish_at ويتحمل إعادة تشغيل الخادم. */
  db.exec(`CREATE TABLE IF NOT EXISTS production_queue(
   id INTEGER PRIMARY KEY, city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   unit TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, cost INTEGER NOT NULL DEFAULT 0,
   facility TEXT NOT NULL DEFAULT '', weapon_level INTEGER NOT NULL DEFAULT 1,
   started_at INTEGER NOT NULL, finish_at INTEGER NOT NULL,
   status TEXT NOT NULL DEFAULT 'producing' CHECK(status IN ('producing','done','cancelled')));
  CREATE INDEX IF NOT EXISTS idx_production_city ON production_queue(city_id,status,finish_at);`);

  const cc3=cols('cities');
  if(!cc3.includes('theme')) db.exec("ALTER TABLE cities ADD COLUMN theme TEXT NOT NULL DEFAULT 'dubai'");
  if(!cc3.includes('owned_themes')) db.exec("ALTER TABLE cities ADD COLUMN owned_themes TEXT NOT NULL DEFAULT '[]'");
  if(!cc3.includes('last_rename_at')) db.exec('ALTER TABLE cities ADD COLUMN last_rename_at INTEGER NOT NULL DEFAULT 0');

  if(!cc3.includes('palace_name')) db.exec("ALTER TABLE cities ADD COLUMN palace_name TEXT NOT NULL DEFAULT ''");
  if(!cc3.includes('palace_style')) db.exec("ALTER TABLE cities ADD COLUMN palace_style TEXT NOT NULL DEFAULT 'arabic'");
  if(!cc3.includes('palace_flag')) db.exec("ALTER TABLE cities ADD COLUMN palace_flag TEXT NOT NULL DEFAULT '👑'");

  /* اقتصاد الموارد: حديد/نفط/غاز/بلاستيك/غذاء بمخزون بداية عادل للمدن الحالية */
  const rc=cols('cities');
  for(const [col,def] of [['res_iron','REAL NOT NULL DEFAULT 350'],
      ['res_oil','REAL NOT NULL DEFAULT 300'],['res_gas','REAL NOT NULL DEFAULT 260'],
      ['res_plastic','REAL NOT NULL DEFAULT 220'],['res_food','REAL NOT NULL DEFAULT 500'],
      ['gold','REAL NOT NULL DEFAULT 0'],['silver','REAL NOT NULL DEFAULT 0'],
      ['bank_balance','INTEGER NOT NULL DEFAULT 0'],
      ['bank_gold','REAL NOT NULL DEFAULT 0'],['bank_silver','REAL NOT NULL DEFAULT 0'],
      ['peace_paid','INTEGER NOT NULL DEFAULT 0'],['peace_started','INTEGER NOT NULL DEFAULT 0'],
      ['peace_total_ms','INTEGER NOT NULL DEFAULT 0']])
    if(!rc.includes(col))db.exec(`ALTER TABLE cities ADD COLUMN ${col} ${def}`);
  const pc=cols('production_queue');
  if(!pc.includes('recipe'))db.exec("ALTER TABLE production_queue ADD COLUMN recipe TEXT NOT NULL DEFAULT '{}'");

  /* قطع أراضٍ ونسخ إضافية: النسخة الأولى في buildings، والنسخ 2..4 هنا.
     كل نسخة لها مستواها وصحتها وقطعة أرضها، بحد أقصى 4 لكل نوع. */
  db.exec(`CREATE TABLE IF NOT EXISTS facility_copies(
   city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   type TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot BETWEEN 2 AND 4),
   level INTEGER NOT NULL DEFAULT 0, hp INTEGER NOT NULL DEFAULT 0,
   plot_id INTEGER,
   PRIMARY KEY(city_id,type,slot));
  CREATE UNIQUE INDEX IF NOT EXISTS idx_facility_copies_plot
   ON facility_copies(city_id,plot_id) WHERE plot_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_facility_copies_city ON facility_copies(city_id,type);`);
  if(!cols('users').includes('is_npc'))db.exec("ALTER TABLE users ADD COLUMN is_npc INTEGER NOT NULL DEFAULT 0");
  if(!cols('cities').includes('defense_tactic'))db.exec("ALTER TABLE cities ADD COLUMN defense_tactic TEXT NOT NULL DEFAULT 'balanced'");
  db.exec(`CREATE TABLE IF NOT EXISTS city_votes(
   voter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   created_at INTEGER NOT NULL, PRIMARY KEY(voter_user_id,city_id));
  CREATE INDEX IF NOT EXISTS idx_city_votes_city ON city_votes(city_id);
  CREATE TABLE IF NOT EXISTS npc_memory(
   city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   tactic TEXT NOT NULL, wins INTEGER NOT NULL DEFAULT 0,
   losses INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(city_id,tactic));`);
  db.exec(`CREATE TABLE IF NOT EXISTS support_tickets(
   id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   city_id INTEGER REFERENCES cities(id) ON DELETE SET NULL,
   category TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
   attachment TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new'
     CHECK(status IN ('new','in_progress','resolved')),
   created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_support_user ON support_tickets(user_id,id DESC);
  CREATE INDEX IF NOT EXISTS idx_support_status ON support_tickets(status,id DESC);
  CREATE TABLE IF NOT EXISTS support_replies(
   id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
   author_user_id INTEGER NOT NULL REFERENCES users(id), is_owner INTEGER NOT NULL DEFAULT 0,
   body TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_support_replies_ticket ON support_replies(ticket_id,id);
  CREATE TABLE IF NOT EXISTS owner_audit(
   id INTEGER PRIMARY KEY, owner_user_id INTEGER NOT NULL, target_user_id INTEGER,
   target_city_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}',
   reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_owner_audit_created ON owner_audit(id DESC);
  


CREATE TABLE IF NOT EXISTS security_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, event TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS satellite_cities(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  name TEXT NOT NULL, specialty TEXT NOT NULL DEFAULT 'trade',
  level INTEGER NOT NULL DEFAULT 1, lat REAL NOT NULL DEFAULT 0,
  lon REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_satellite_user ON satellite_cities(user_id);

CREATE TABLE IF NOT EXISTS satellite_factories(
  satellite_id INTEGER NOT NULL, type TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(satellite_id,type)
);

CREATE TABLE IF NOT EXISTS rallies(
  id INTEGER PRIMARY KEY AUTOINCREMENT, alliance_id INTEGER NOT NULL,
  leader_user_id INTEGER NOT NULL, target_city_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'gathering', gather_until INTEGER NOT NULL,
  created_at INTEGER NOT NULL, result TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS rally_members(
  rally_id INTEGER NOT NULL, user_id INTEGER NOT NULL, city_id INTEGER NOT NULL,
  units TEXT NOT NULL DEFAULT '{}', power INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(rally_id,user_id)
);
CREATE TABLE IF NOT EXISTS alliances(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
  emblem TEXT NOT NULL DEFAULT '🛡️', leader_user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS alliance_members(
  alliance_id INTEGER NOT NULL, user_id INTEGER NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'member', joined_at INTEGER NOT NULL,
  PRIMARY KEY(alliance_id,user_id)
);
CREATE TABLE IF NOT EXISTS alliance_join_requests(
  id INTEGER PRIMARY KEY AUTOINCREMENT, alliance_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
  UNIQUE(alliance_id,user_id)
);
CREATE TABLE IF NOT EXISTS alliance_messages(
  id INTEGER PRIMARY KEY AUTOINCREMENT, alliance_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS council_meetings(
  id INTEGER PRIMARY KEY AUTOINCREMENT, alliance_id INTEGER NOT NULL,
  title TEXT NOT NULL, agenda TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', minutes TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER
);
CREATE TABLE IF NOT EXISTS council_proposals(
  id INTEGER PRIMARY KEY AUTOINCREMENT, meeting_id INTEGER NOT NULL,
  alliance_id INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'other',
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_by INTEGER NOT NULL, created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE TABLE IF NOT EXISTS council_votes(
  proposal_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  choice TEXT NOT NULL, voted_at INTEGER NOT NULL,
  PRIMARY KEY(proposal_id,user_id)
);
CREATE TABLE IF NOT EXISTS hidden_battles(
  user_id INTEGER NOT NULL, battle_id INTEGER NOT NULL,
  PRIMARY KEY(user_id,battle_id)
);
CREATE TABLE IF NOT EXISTS hidden_messages(
  user_id INTEGER NOT NULL, message_id INTEGER NOT NULL,
  PRIMARY KEY(user_id,message_id)
);
/* المفضلة: نقل رسالة/تقرير/إشعار إليها يخفيه من قائمته الأصلية
   ويظهر في تبويب المفضلة حتى يرجعه اللاعب أو يحذفه بنفسه */
CREATE TABLE IF NOT EXISTS favorites(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('message','battle','notification')),
  item_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(user_id,kind,item_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id,id DESC);
CREATE TABLE IF NOT EXISTS read_battles(
  user_id INTEGER NOT NULL, battle_id INTEGER NOT NULL,
  PRIMARY KEY(user_id,battle_id)
);
CREATE TABLE IF NOT EXISTS read_attacks(
  user_id INTEGER NOT NULL, attack_id INTEGER NOT NULL,
  PRIMARY KEY(user_id,attack_id)
);
CREATE TABLE IF NOT EXISTS daily_progress(
  day TEXT NOT NULL, user_id INTEGER NOT NULL, metric TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day,user_id,metric)
);
CREATE TABLE IF NOT EXISTS daily_claims(
  day TEXT NOT NULL, user_id INTEGER NOT NULL, quest_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL, PRIMARY KEY(day,user_id,quest_id)
);
CREATE TABLE IF NOT EXISTS daily_awards(
  day TEXT PRIMARY KEY, distributed_at INTEGER NOT NULL, detail TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS treasures(
  id INTEGER PRIMARY KEY AUTOINCREMENT, lat REAL NOT NULL, lon REAL NOT NULL,
  amount INTEGER NOT NULL, claimed_by INTEGER, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS announcements(
  id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_holdings(
  city_id INTEGER NOT NULL, symbol TEXT NOT NULL, shares INTEGER NOT NULL DEFAULT 0,
  avg_cost REAL NOT NULL DEFAULT 0, PRIMARY KEY(city_id,symbol)
);
CREATE TABLE IF NOT EXISTS payment_events(
   id TEXT PRIMARY KEY, user_id INTEGER, pack_id TEXT, snapshot_id INTEGER,
   status TEXT NOT NULL, created_at INTEGER NOT NULL);`);
  /* رسالة زائر من شاشة الدخول دون تسجيل: اسم ووسيلة رد اختيارية */
  if(!cols('support_tickets').includes('guest_name'))
    db.exec("ALTER TABLE support_tickets ADD COLUMN guest_name TEXT NOT NULL DEFAULT ''");
  if(!cols('support_tickets').includes('guest_contact'))
    db.exec("ALTER TABLE support_tickets ADD COLUMN guest_contact TEXT NOT NULL DEFAULT ''");
  /* ترحيل city_boosts لقبول speed وأنواع زيادة إنتاج كل مورد على حدة (3.6.66 بطلب وليد) */
  const boostSql=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='city_boosts'").get()?.sql||'';
  if(boostSql && !boostSql.includes("'res_iron'")){
    db.exec(`CREATE TABLE city_boosts_new(city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
     kind TEXT NOT NULL CHECK(kind IN ('attack','defense','speed','res_iron','res_oil','res_gas','res_plastic','res_food')), percent INTEGER NOT NULL,
     expires_at INTEGER NOT NULL, PRIMARY KEY(city_id,kind));
     INSERT OR IGNORE INTO city_boosts_new SELECT * FROM city_boosts;
     DROP TABLE city_boosts; ALTER TABLE city_boosts_new RENAME TO city_boosts;`);
  }
  const atkCols=cols('attacks');
  if(!atkCols.includes('plan'))db.exec("ALTER TABLE attacks ADD COLUMN plan TEXT NOT NULL DEFAULT 'direct'");
  if(!atkCols.includes('commander_id'))db.exec("ALTER TABLE attacks ADD COLUMN commander_id TEXT NOT NULL DEFAULT ''");
  if(!atkCols.includes('target_slot'))db.exec("ALTER TABLE attacks ADD COLUMN target_slot INTEGER NOT NULL DEFAULT 1");
  if(!atkCols.includes('planned_travel_ms'))db.exec("ALTER TABLE attacks ADD COLUMN planned_travel_ms INTEGER NOT NULL DEFAULT 0");
  if(!atkCols.includes('base_travel_ms'))db.exec("ALTER TABLE attacks ADD COLUMN base_travel_ms INTEGER NOT NULL DEFAULT 0");
  if(!atkCols.includes('speed_boost_pct'))db.exec("ALTER TABLE attacks ADD COLUMN speed_boost_pct INTEGER NOT NULL DEFAULT 0");
  if(!atkCols.includes('attack_boost_pct'))db.exec("ALTER TABLE attacks ADD COLUMN attack_boost_pct INTEGER NOT NULL DEFAULT 0"); /* تعزيز قوة هذا الهجوم من إشعاره قبل الوصول */
  if(!atkCols.includes('defense_boost_pct'))db.exec("ALTER TABLE attacks ADD COLUMN defense_boost_pct INTEGER NOT NULL DEFAULT 0"); /* تعزيز دفاعات المدافع من إشعار الرادار قبل الوصول */
  if(!atkCols.includes('from_base_id'))db.exec("ALTER TABLE attacks ADD COLUMN from_base_id INTEGER");
  if(!atkCols.includes('from_x'))db.exec("ALTER TABLE attacks ADD COLUMN from_x INTEGER");
  if(!atkCols.includes('from_y'))db.exec("ALTER TABLE attacks ADD COLUMN from_y INTEGER");
  /* 3.6.50: طريق عودة المهاجمين بعد الهجوم بنفس مدة الذهاب */
  if(!atkCols.includes('return_depart_at'))db.exec("ALTER TABLE attacks ADD COLUMN return_depart_at INTEGER NOT NULL DEFAULT 0");
  if(!atkCols.includes('return_arrive_at'))db.exec("ALTER TABLE attacks ADD COLUMN return_arrive_at INTEGER NOT NULL DEFAULT 0");
  if(!atkCols.includes('return_forces'))db.exec("ALTER TABLE attacks ADD COLUMN return_forces TEXT NOT NULL DEFAULT '{}'");
  if(!atkCols.includes('returned_at'))db.exec("ALTER TABLE attacks ADD COLUMN returned_at INTEGER NOT NULL DEFAULT 0");
  /* 3.6.52: تسريع العودة ببطاقات منفصلة أثناء طريق العودة */
  if(!atkCols.includes('return_speed_boost_pct'))db.exec("ALTER TABLE attacks ADD COLUMN return_speed_boost_pct INTEGER NOT NULL DEFAULT 0");
  /* قواعد عسكرية ينشئها اللاعب في مكان فارغ على الكرة: جيش يسافر إليها،
     يتدرب فيها الجنود، ويهاجم منها أو من مدينته، وتُمدّ بالتموينات أو تُستدعى */
  db.exec(`CREATE TABLE IF NOT EXISTS military_bases(
   id INTEGER PRIMARY KEY, city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
   name TEXT NOT NULL DEFAULT '', map_x INTEGER NOT NULL, map_y INTEGER NOT NULL,
   status TEXT NOT NULL DEFAULT 'enroute' CHECK(status IN ('enroute','active','returning')),
   garrison TEXT NOT NULL DEFAULT '{}', fuel INTEGER NOT NULL DEFAULT 0,
   ammo INTEGER NOT NULL DEFAULT 0, food INTEGER NOT NULL DEFAULT 0,
   depart_at INTEGER NOT NULL, arrive_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
   speed_boost_pct INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS idx_bases_city ON military_bases(city_id,status);
  CREATE TABLE IF NOT EXISTS base_training(
   id INTEGER PRIMARY KEY, base_id INTEGER NOT NULL REFERENCES military_bases(id) ON DELETE CASCADE,
   unit TEXT NOT NULL, count INTEGER NOT NULL, finish_at INTEGER NOT NULL,
   status TEXT NOT NULL DEFAULT 'training' CHECK(status IN ('training','done')),
   speed_boost_pct INTEGER NOT NULL DEFAULT 0);`);
  /* 3.6.66 بطلب وليد: مسيرة إنشاء القاعدة وتدريب جنودها في عدّاد الشاشة وقابلة للتسريع */
  const _bc=cols('military_bases'); if(!_bc.includes('speed_boost_pct'))db.exec("ALTER TABLE military_bases ADD COLUMN speed_boost_pct INTEGER NOT NULL DEFAULT 0");
  const _bt=cols('base_training'); if(!_bt.includes('speed_boost_pct'))db.exec("ALTER TABLE base_training ADD COLUMN speed_boost_pct INTEGER NOT NULL DEFAULT 0");
  const cq=cols('construction_queue');
  if(!cq.includes('slot'))db.exec("ALTER TABLE construction_queue ADD COLUMN slot INTEGER NOT NULL DEFAULT 1");
  if(!cq.includes('plot_id'))db.exec("ALTER TABLE construction_queue ADD COLUMN plot_id INTEGER");

  /* Prepared-statement cache: db.prepare() في node:sqlite يترجم SQL كل مرة؛
     التخزين هنا يلغي كلفة الترجمة من كل طلب (مهم عند آلاف الطلبات/ثانية). */
  /* تقارير شوهدت بالنظام القديم (حتى آخر معركة مرئية) لا تُحسب جديدة */
  try{db.exec(`INSERT OR IGNORE INTO read_battles(user_id,battle_id)
    SELECT u.id,b.id FROM users u JOIN cities c ON c.user_id=u.id
    JOIN battles b ON (b.attacker_city=c.id OR b.defender_city=c.id)
    WHERE b.id<=u.last_seen_battle_id`);}catch{}
  const stmtCache = new Map();
  const MAX_CACHED = 512;
  const rawPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    let st = stmtCache.get(sql);
    if (!st) {
      if (stmtCache.size >= MAX_CACHED) stmtCache.clear();
      st = rawPrepare(sql);
      stmtCache.set(sql, st);
    }
    return st;
  };
  db._stmtCacheSize = () => stmtCache.size;
  return db;
}
module.exports = { openDatabase };
