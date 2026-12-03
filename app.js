(() => {
  "use strict";

  const CFG = window.APP_CONFIG || {};
  const DEMO = !CFG.supabaseUrl || !CFG.supabaseAnonKey;
  const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
  const APP_VERSION = 9;
  const SESSION_KEY = "raccoons-challenge-session";
  const ADMIN_KEY = "raccoons-challenge-admin";

  const ERRORS = {
    bad_login: "שם או קוד שגויים",
    locked: "יותר מדי ניסיונות שגויים. נסו שוב בעוד 15 דקות, או בקשו מהמאמן לאפס את הקוד.",
    invalid_recovery: "בחרו שאלת שחזור וכתבו תשובה (לפחות 2 תווים)",
    bad_answer: "התשובה לא נכונה. נסו לכתוב אותה כמו שכתבתם בהרשמה.",
    no_recovery: "לחשבון הזה לא הוגדרה שאלת שחזור. בקשו מהמאמן לאפס את הקוד.",
    name_taken: "השם הזה כבר רשום. אם זה אתם — עברו ל\"כניסה\". אחרת הוסיפו שם משפחה או אות.",
    invalid_name: "שם צריך להיות בין 2 ל-40 תווים",
    invalid_pin: "הקוד צריך להיות 4–6 ספרות",
    invalid_weight: "משקל לא תקין",
    not_found: "לא נמצא",
    bad_admin: "סיסמת מאמן שגויה",
    month_taken: "כבר יש אתגר לחודש הזה",
    invalid_challenge: "צריך חודש ולפחות תרגיל אחד (עד 6)",
    bad_dates: "תאריך הסיום לא יכול להיות לפני תאריך הפתיחה",
    network: "בעיית תקשורת. בדקו את החיבור ונסו שוב.",
  };
  const errText = (e) => (e && ERRORS[e.code]) || (e && e.message ? `${ERRORS.network} (${String(e.message).slice(0, 120)})` : ERRORS.network);

  // ------------------------------------------------------------------
  //  helpers
  // ------------------------------------------------------------------
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const normAnswer = (s) => String(s || "").toLowerCase().replace(/[\s.,'"`״׳!?:;()\-]/g, "");
  const QUESTIONS = ["שם חיית המחמד הראשונה שלי", "העיר שבה נולדתי", "שם בית הספר היסודי שלי", "שם הנעורים של אמא שלי", "הקבוצה שאני אוהד/ת"];
  const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  const fmtKg = (n) => (n == null ? "—" : (Math.round(Number(n) * 100) / 100).toLocaleString("he-IL", { maximumFractionDigits: 2 }));
  const fmtDay = (iso, withWeekday = true) => {
    if (!iso) return "";
    const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
    return new Intl.DateTimeFormat("he-IL", withWeekday ? { weekday: "long", day: "numeric", month: "numeric" } : { day: "numeric", month: "numeric" })
      .format(new Date(y, m - 1, d));
  };
  const fmtMonth = (iso) => {
    const [y, m] = String(iso).split("-").map(Number);
    return new Intl.DateTimeFormat("he-IL", { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));
  };
  const parseKg = (raw) => {
    const s = String(raw || "").replace(",", ".").replace(/[^\d.]/g, "");
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) && n > 0 && n < 1000 ? Math.round(n * 100) / 100 : NaN;
  };
  const delta = (start, end) => {
    if (start == null || end == null) return null;
    const d = Math.round((end - start) * 100) / 100;
    return { kg: d, pct: start > 0 ? (d / start) * 100 : 0 };
  };
  const signed = (n, digits = 1) => {
    const v = Number(n.toFixed(digits));
    return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toLocaleString("he-IL", { maximumFractionDigits: digits });
  };
  const store = {
    get(k, area = localStorage) { try { return JSON.parse(area.getItem(k)); } catch { return null; } },
    set(k, v, area = localStorage) { try { area.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
    del(k, area = localStorage) { try { area.removeItem(k); } catch { /* ignore */ } },
  };
  let toastTimer;
  const toast = (msg) => {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2200);
  };

  // ------------------------------------------------------------------
  //  API — Supabase (אמיתי) או localStorage (הדגמה). אותו ממשק בדיוק.
  // ------------------------------------------------------------------
  function remoteApi() {
    let client;
    const ready = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SUPABASE_JS;
      s.onload = () => {
        client = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: false } });
        resolve();
      };
      s.onerror = () => reject({ code: "network" });
      document.head.appendChild(s);
    });
    const rpc = async (fn, args = {}) => {
      await ready;
      const { data, error } = await client.rpc(fn, args);
      if (error) { console.error(fn, error); throw { code: "network", message: error.message || error.code || "unknown" }; }
      if (data && data.error) throw { code: data.error };
      return data;
    };
    return {
      challenges: () => rpc("app_challenges"),
      board: (c) => rpc("app_board", { p_challenge: c }),
      register: (n, p, pub, q, a) => rpc("app_register", { p_name: n, p_pin: p, p_public: pub, p_question: q, p_answer: a }),
      recoveryQuestion: (n) => rpc("app_recovery_question", { p_name: n }),
      recoverPin: (n, a, np) => rpc("app_recover_pin", { p_name: n, p_answer: a, p_new_pin: np }),
      setRecovery: (n, p, q, a) => rpc("app_set_recovery", { p_name: n, p_pin: p, p_question: q, p_answer: a }),
      state: (n, p) => rpc("app_state", { p_name: n, p_pin: p }),
      save: (n, p, c, ex, ph, w) => rpc("app_save_result", { p_name: n, p_pin: p, p_challenge: c, p_exercise: ex, p_phase: ph, p_weight: w }),
      setVisibility: (n, p, v) => rpc("app_set_visibility", { p_name: n, p_pin: p, p_public: v }),
      changePin: (n, p, np) => rpc("app_change_pin", { p_name: n, p_pin: p, p_new_pin: np }),
      deleteMe: (n, p) => rpc("app_delete_me", { p_name: n, p_pin: p }),
      adminLogin: (a) => rpc("app_admin_login", { p_admin: a }),
      adminBoard: (a, c) => rpc("app_admin_board", { p_admin: a, p_challenge: c }),
      adminSaveChallenge: (a, ch) => rpc("app_admin_save_challenge", {
        p_admin: a, p_id: ch.id || null, p_title: ch.title, p_month: ch.month, p_exercises: ch.exercises, p_active: ch.is_active,
        p_start: ch.start_date || null, p_end: ch.end_date || null,
      }),
      adminDeleteChallenge: (a, id) => rpc("app_admin_delete_challenge", { p_admin: a, p_id: id }),
      adminResetPin: (a, n, p) => rpc("app_admin_reset_pin", { p_admin: a, p_name: n, p_new_pin: p }),
      adminAthletes: (a) => rpc("app_admin_athletes", { p_admin: a }),
    };
  }

  function demoApi() {
    const KEY = "raccoons-challenge-demo-db";
    const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; };
    const seed = () => {
      const c = { id: "demo-c1", title: "12 חזרות נקיות במשקל הכי כבד", month: thisMonth(), exercises: ["בק סקוואט", "היפ טראסט"], is_active: true,
        start_date: thisMonth().slice(0, 8) + "03", end_date: thisMonth().slice(0, 8) + "28" };
      const people = [["מתאמן לדוגמה א", true, [60, 67.5, 80, 95]], ["מתאמנת לדוגמה ב", true, [45, 50, 70, 85]], ["מתאמן לדוגמה ג", true, [90, null, 120, null]], ["מתאמנת לדוגמה ד", false, [55, 60, 90, 100]]];
      const athletes = [], results = [];
      people.forEach(([name, pub, w], i) => {
        athletes.push({ id: "demo-a" + i, name, pin: "0000", is_public: pub });
        [["בק סקוואט", "start", w[0]], ["בק סקוואט", "end", w[1]], ["היפ טראסט", "start", w[2]], ["היפ טראסט", "end", w[3]]]
          .forEach(([exercise, phase, weight]) => weight != null && results.push({ athlete_id: "demo-a" + i, challenge_id: c.id, exercise, phase, weight }));
      });
      return { admin: "admin", athletes, challenges: [c], results };
    };
    const load = () => store.get(KEY) || seed();
    const save = (db) => store.set(KEY, db);
    const fail = (code) => { throw { code }; };
    const wait = (v) => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 120));
    const auth = (db, n, p) => {
      const a = db.athletes.find((x) => norm(x.name) === norm(n));
      if (!a || a.pin !== p) fail("bad_login");
      return a;
    };
    const admin = (db, pw) => { if (pw !== db.admin) fail("bad_admin"); };
    const stateOf = (db, a) => ({
      athlete: { name: a.name, is_public: a.is_public, recovery_question: a.question || null },
      results: db.results.filter((r) => r.athlete_id === a.id),
    });
    const boardData = (db, c, priv) => {
      const rs = db.results.filter((r) => r.challenge_id === c);
      const ids = [...new Set(rs.map((r) => r.athlete_id))];
      const ath = ids.map((id) => db.athletes.find((a) => a.id === id)).filter(Boolean);
      return {
        total: ath.length,
        hidden: ath.filter((a) => !a.is_public).length,
        rows: ath.filter((a) => a.is_public || priv).map((a) => ({
          name: a.name, is_public: a.is_public,
          w: Object.fromEntries(rs.filter((r) => r.athlete_id === a.id).map((r) => [r.exercise + "|" + r.phase, r.weight])),
        })),
      };
    };
    const run = (fn) => { try { return wait(fn(load())); } catch (e) { return Promise.reject(e); } };
    return {
      challenges: () => run((db) => [...db.challenges].sort((a, b) => b.month.localeCompare(a.month))),
      board: (c) => run((db) => boardData(db, c, false)),
      register: (n, p, pub, q, ans) => run((db) => {
        const name = String(n || "").trim().replace(/\s+/g, " ");
        if (name.length < 2 || name.length > 40) fail("invalid_name");
        if (!/^\d{4,6}$/.test(p || "")) fail("invalid_pin");
        if (!String(q || "").trim() || normAnswer(ans).length < 2) fail("invalid_recovery");
        if (db.athletes.some((a) => norm(a.name) === norm(name))) fail("name_taken");
        const a = { id: "a" + Date.now(), name, pin: p, is_public: pub !== false, question: String(q).trim(), answer: normAnswer(ans) };
        db.athletes.push(a); save(db);
        return stateOf(db, a);
      }),
      state: (n, p) => run((db) => stateOf(db, auth(db, n, p))),
      recoveryQuestion: (n) => run((db) => {
        const a = db.athletes.find((x) => norm(x.name) === norm(n));
        if (!a) fail("not_found");
        if (!a.question) fail("no_recovery");
        return { question: a.question };
      }),
      recoverPin: (n, ans, np) => run((db) => {
        if (!/^\d{4,6}$/.test(np || "")) fail("invalid_pin");
        const a = db.athletes.find((x) => norm(x.name) === norm(n));
        if (!a) fail("not_found");
        if (!a.question) fail("no_recovery");
        if (normAnswer(ans) !== a.answer) fail("bad_answer");
        a.pin = np; save(db);
        return { athlete: stateOf(db, a).athlete };
      }),
      setRecovery: (n, p, q, ans) => run((db) => {
        const a = auth(db, n, p);
        if (!String(q || "").trim() || normAnswer(ans).length < 2) fail("invalid_recovery");
        a.question = String(q).trim(); a.answer = normAnswer(ans); save(db);
        return { ok: true, athlete: stateOf(db, a).athlete };
      }),
      save: (n, p, c, ex, ph, w) => run((db) => {
        const a = auth(db, n, p);
        db.results = db.results.filter((r) => !(r.athlete_id === a.id && r.challenge_id === c && r.exercise === ex && r.phase === ph));
        if (w != null) db.results.push({ athlete_id: a.id, challenge_id: c, exercise: ex, phase: ph, weight: w, updated_at: new Date().toISOString() });
        save(db); return { ok: true };
      }),
      setVisibility: (n, p, v) => run((db) => { auth(db, n, p).is_public = v; save(db); return { ok: true }; }),
      changePin: (n, p, np) => run((db) => {
        const a = auth(db, n, p);
        if (!/^\d{4,6}$/.test(np || "")) fail("invalid_pin");
        a.pin = np; save(db); return { ok: true };
      }),
      deleteMe: (n, p) => run((db) => {
        const a = auth(db, n, p);
        db.athletes = db.athletes.filter((x) => x.id !== a.id);
        db.results = db.results.filter((r) => r.athlete_id !== a.id);
        save(db); return { ok: true };
      }),
      adminLogin: (pw) => run((db) => { admin(db, pw); return { ok: true }; }),
      adminBoard: (pw, c) => run((db) => { admin(db, pw); return boardData(db, c, true); }),
      adminSaveChallenge: (pw, ch) => run((db) => {
        admin(db, pw);
        const seen = new Set();
        const ex = ch.exercises.map((e) => String(e).trim().replace(/\s+/g, " ")).filter((e) => e && !seen.has(norm(e)) && seen.add(norm(e)));
        if (!ch.month || ex.length < 1 || ex.length > 6) fail("invalid_challenge");
        const month = ch.month.slice(0, 7) + "-01";
        if (db.challenges.some((c) => c.month === month && c.id !== ch.id)) fail("month_taken");
        let c = db.challenges.find((x) => x.id === ch.id);
        if (!c) { c = { id: "c" + Date.now() }; db.challenges.push(c); }
        if (ch.start_date && ch.end_date && ch.end_date < ch.start_date) fail("bad_dates");
        Object.assign(c, { title: ch.title || "", month, exercises: ex, start_date: ch.start_date || null, end_date: ch.end_date || null });
        db.challenges.forEach((x) => { if (ch.is_active) x.is_active = x.id === c.id; else if (x.id === c.id) x.is_active = false; });
        save(db); return { ok: true, id: c.id };
      }),
      adminDeleteChallenge: (pw, id) => run((db) => {
        admin(db, pw);
        db.challenges = db.challenges.filter((c) => c.id !== id);
        db.results = db.results.filter((r) => r.challenge_id !== id);
        save(db); return { ok: true };
      }),
      adminResetPin: (pw, n, np) => run((db) => {
        admin(db, pw);
        if (!/^\d{4,6}$/.test(np || "")) fail("invalid_pin");
        const a = db.athletes.find((x) => norm(x.name) === norm(n));
        if (!a) fail("not_found");
        a.pin = np; save(db); return { ok: true };
      }),
      adminAthletes: (pw) => run((db) => { admin(db, pw); return db.athletes.map(({ name, is_public }) => ({ name, is_public })); }),
    };
  }

  const api = DEMO ? demoApi() : remoteApi();

  // ------------------------------------------------------------------
  //  state
  // ------------------------------------------------------------------
  const S = {
    challenges: [],
    session: store.get(SESSION_KEY),         // {name, pin}
    me: null,                                // {athlete, results}
    authMode: store.get(SESSION_KEY + "-seen") ? "login" : "register",
    boardChallenge: null,
    admin: store.get(ADMIN_KEY, sessionStorage),
    editing: null,
  };

  const current = () => S.challenges.find((c) => c.is_active) || S.challenges[0] || null;
  const challengeById = (id) => S.challenges.find((c) => c.id === id);
  const myResult = (cid, ex, phase) => (S.me && S.me.results.find((x) => x.challenge_id === cid && x.exercise === ex && x.phase === phase)) || null;
  const myWeight = (cid, ex, phase) => {
    const r = myResult(cid, ex, phase);
    return r ? Number(r.weight) : null;
  };
  const datesHtml = (c) => (c.start_date || c.end_date) ? `<div class="dates">
      <div class="date"><span>נקודת פתיחה</span><b>${esc(c.start_date ? fmtDay(c.start_date) : "—")}</b></div>
      <div class="date"><span>מבחן סיום</span><b>${esc(c.end_date ? fmtDay(c.end_date) : "—")}</b></div>
    </div>` : "";

  // ------------------------------------------------------------------
  //  views
  // ------------------------------------------------------------------
  const app = $("#app");

  function heroHtml(c, { compact = false } = {}) {
    if (!c) {
      return `<section class="hero"><p class="eyebrow">אתגר החודש</p><h1>עוד אין אתגר פעיל</h1>
        <p class="hero-meta">המאמן יפתח את האתגר הבא בקרוב.</p></section>`;
    }
    return `<section class="hero">
      <p class="eyebrow">אתגר ${esc(fmtMonth(c.month))}</p>
      <h1>${c.exercises.map(esc).join(" + ")}</h1>
      <p class="hero-meta">${esc(c.title || "12 חזרות נקיות במשקל הכי כבד")}</p>
      ${datesHtml(c)}
      ${compact ? "" : `<details class="how"${S.session ? "" : " open"}>
        <summary>איך זה עובד</summary>
        <ol class="steps">
          <li><span><b>נקודת פתיחה:</b> 12 חזרות נקיות במשקל הכי כבד שאתם מצליחים. מחממים בעלייה בסטים קלים.</span></li>
          <li><span><b>רושמים כאן את המשקל.</b> זה המספר שאתם צריכים לנצח.</span></li>
          <li><span>כל החודש עובדים על התרגילים עם וריאציות, נפחים וקצבים שונים.</span></li>
          <li><span><b>מבחן סיום:</b> אותו מבחן — 12 חזרות, אותה טכניקה, אותו עומק. רושמים ורואים את העלייה.</span></li>
        </ol>
        <p class="rule">טכניקה לפני משקל. סקוואט לעומק קבוע, היפ טראסט עד נעילה מלאה.</p>
      </details>`}
    </section>`;
  }

  const questionPicker = (prefix = "") => `
    <label class="field"><span>שאלת שחזור (אם תשכחו את הקוד)</span>
      <select class="input" name="${prefix}q">
        <option value="">בחרו שאלה…</option>
        ${QUESTIONS.map((q) => `<option>${esc(q)}</option>`).join("")}
        <option value="__custom">שאלה משלי…</option>
      </select></label>
    <label class="field" data-custom-q hidden><span>השאלה שלי</span><input class="input" name="${prefix}cq" maxlength="80"></label>
    <label class="field"><span>התשובה (רק אתם יודעים אותה)</span><input class="input" name="${prefix}a" maxlength="60" autocomplete="off"></label>`;
  const readQuestion = (f, prefix = "") => {
    const v = f[prefix + "q"].value;
    return { q: v === "__custom" ? f[prefix + "cq"].value.trim() : v, a: f[prefix + "a"].value };
  };
  const bindQuestionPicker = (root) => root.querySelectorAll("select[name$=q]").forEach((sel) => {
    sel.onchange = () => { sel.closest("form").querySelector("[data-custom-q]").hidden = sel.value !== "__custom"; };
  });

  function recoverHtml(err = "") {
    const R = S.recover || {};
    return `<section class="card">
      <h2>שחזור קוד</h2>
      <p class="sub">${R.question ? "עונים על שאלת השחזור ובוחרים קוד חדש." : "כתבו את השם שאיתו נרשמתם."}</p>
      <form id="recover-form" novalidate>
        ${err ? `<p class="err">${esc(err)}</p>` : ""}
        <label class="field"><span>שם</span>
          <input class="input" name="name" maxlength="40" autocomplete="nickname" value="${esc(R.name || S.lastName || "")}" ${R.question ? "readonly" : ""}></label>
        ${R.question ? `
          <div class="q-box"><span>שאלת השחזור שלכם</span><b>${esc(R.question)}</b></div>
          <label class="field"><span>התשובה</span><input class="input" name="answer" maxlength="60" autocomplete="off"></label>
          <label class="field"><span>קוד חדש (4–6 ספרות)</span>
            <input class="input ltr" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label>
          <button class="btn block" type="submit">שמירת קוד חדש וכניסה</button>`
        : `<button class="btn block" type="submit">המשך</button>`}
      </form>
      <p class="hint" style="margin-top:12px"><button type="button" class="link-btn" data-mode="login">חזרה לכניסה</button></p>
    </section>`;
  }

  function authHtml(err = "") {
    if (S.authMode === "recover") return recoverHtml(err);
    const reg = S.authMode === "register";
    return `<section class="card">
      <h2>${reg ? "הצטרפות לאתגר" : "כניסה"}</h2>
      <p class="sub">${reg ? "בוחרים שם וקוד אישי של 4 ספרות — איתם נכנסים מכל מכשיר." : "השם והקוד שבחרתם בהרשמה."}</p>
      <div class="seg" role="tablist">
        <button type="button" data-mode="register" class="${reg ? "on" : ""}">פעם ראשונה</button>
        <button type="button" data-mode="login" class="${reg ? "" : "on"}">כבר נרשמתי</button>
      </div>
      <form id="auth-form" novalidate>
        ${err ? `<p class="err">${esc(err)}</p>` : ""}
        <label class="field"><span>שם (כמו שהקבוצה מכירה אתכם)</span>
          <input class="input" name="name" autocomplete="nickname" maxlength="40" required value="${esc(S.lastName || "")}"></label>
        <label class="field"><span>קוד אישי (4–6 ספרות)</span>
          <input class="input ltr" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="${reg ? "new-password" : "current-password"}" required></label>
        ${reg ? `${questionPicker()}
          <div class="switch-row" style="margin:6px 0 16px">
            <div class="txt"><strong>להציג את התוצאות שלי בלוח</strong><span>אפשר לשנות בכל רגע. כבוי = רק אתם והמאמן רואים.</span></div>
            <label class="switch"><input type="checkbox" name="pub" checked aria-label="להציג את התוצאות שלי בלוח"><span class="track"></span></label>
          </div>` : ""}
        <button class="btn block" type="submit">${reg ? "יאללה, מתחילים" : "כניסה"}</button>
      </form>
      ${reg ? "" : `<p class="hint" style="margin-top:12px"><button type="button" class="link-btn" data-mode="recover">שכחתי את הקוד</button></p>`}
    </section>`;
  }

  function slotHtml(c, ex, phase, i) {
    const r = myResult(c.id, ex, phase);
    const v = r ? Number(r.weight) : null;
    const planned = phase === "start" ? c.start_date : c.end_date;
    const saved = r && r.updated_at ? `נרשם ${fmtDay(r.updated_at, false)}` : planned ? fmtDay(planned) : "";
    return `<div class="slot">
      <label for="w-${i}-${phase}">${phase === "start" ? "נקודת פתיחה" : "מבחן סיום"}</label>
      <div class="kg"><input id="w-${i}-${phase}" data-ex="${esc(ex)}" data-phase="${phase}" inputmode="decimal" autocomplete="off"
        placeholder="0" value="${v == null ? "" : esc(v)}" aria-label="${esc(ex)} — ${phase === "start" ? "נקודת פתיחה" : "מבחן סיום"} בק״ג"><span class="unit">ק״ג</span></div>
      <div class="state" data-state>${esc(saved)}</div>
    </div>`;
  }

  function deltaHtml(start, end) {
    const d = delta(start, end);
    if (!d) {
      return start == null ? `<span>רשמו את משקל הפתיחה כדי להתחיל</span>` : `<span>בסוף החודש — מבחן הסיום. המטרה: יותר מ-${esc(fmtKg(start))} ק״ג</span>`;
    }
    const cls = d.kg > 0 ? "up" : d.kg < 0 ? "down" : "";
    return `<span>${d.kg > 0 ? "ניצחתם את עצמכם 🔥" : d.kg === 0 ? "אותו משקל — עוד חודש" : "יש חודשים כאלה"}</span>
      <b class="${cls}"><span class="num">${signed(d.kg, 2)}</span> ק״ג · <span class="num">${signed(d.pct)}%</span></b>`;
  }

  function historyHtml() {
    const cur = current();
    const past = S.challenges.filter((c) => c !== cur && S.me.results.some((r) => r.challenge_id === c.id));
    if (!past.length) return "";
    let tests = 0, improved = 0;
    past.forEach((c) => c.exercises.forEach((ex) => {
      const d = delta(myWeight(c.id, ex, "start"), myWeight(c.id, ex, "end"));
      if (d) { tests++; if (d.kg > 0) improved++; }
    }));
    return `<h2 class="section-title">כל האתגרים שלי</h2><section class="card">
      <p class="sub">השתתפתם ב-${past.length + (cur && S.me.results.some((r) => r.challenge_id === cur.id) ? 1 : 0)} אתגרים${tests ? ` · שיפרתם ב-${improved} מתוך ${tests} מבחנים` : ""}</p>
      <ul class="hist">
      ${past.map((c) => `<li><div class="m">${esc(fmtMonth(c.month))}${c.start_date && c.end_date ? ` <small>${esc(fmtDay(c.start_date, false))} – ${esc(fmtDay(c.end_date, false))}</small>` : ""}</div>
        ${c.exercises.map((ex) => {
          const s = myWeight(c.id, ex, "start"), e = myWeight(c.id, ex, "end"), d = delta(s, e);
          return `<div class="r"><span>${esc(ex)}</span><span>${esc(fmtKg(s))} ← ${esc(fmtKg(e))}${d ? ` <b class="num ${d.kg > 0 ? "up" : d.kg < 0 ? "down" : ""}">(${signed(d.kg, 2)})</b>` : ""}</span></div>`;
        }).join("")}</li>`).join("")}
    </ul></section>`;
  }

  function meHtml() {
    const c = current();
    const a = S.me.athlete;
    return `${heroHtml(c)}
      <p class="greet">היי <b>${esc(a.name)}</b> 👋 המשקלים נשמרים אוטומטית.</p>
      ${c ? c.exercises.map((ex, i) => `<section class="card ex-card" data-card="${esc(ex)}">
          <h3>${esc(ex)}</h3>
          <div class="pair">${slotHtml(c, ex, "start", i)}${slotHtml(c, ex, "end", i)}</div>
          <div class="delta" data-delta>${deltaHtml(myWeight(c.id, ex, "start"), myWeight(c.id, ex, "end"))}</div>
        </section>`).join("") : ""}
      <section class="card">
        <div class="switch-row">
          <div class="txt"><strong>התוצאות שלי גלויות לקבוצה</strong>
            <span id="vis-hint">${a.is_public ? "השם והמשקלים שלכם מופיעים בלוח התוצאות." : "פרטי: רק אתם והמאמן רואים את המספרים."}</span></div>
          <label class="switch"><input type="checkbox" id="vis" ${a.is_public ? "checked" : ""} aria-label="התוצאות שלי גלויות לקבוצה"><span class="track"></span></label>
        </div>
      </section>
      ${historyHtml()}
      ${a.recovery_question ? "" : `<section class="card notice">
        <h2>הגדירו שאלת שחזור</h2>
        <p class="sub">כדי שתוכלו לשחזר את הקוד לבד אם תשכחו אותו.</p>
        <form id="rec-form" novalidate>${questionPicker()}<button class="btn" type="submit">שמירה</button></form>
      </section>`}
      <details class="card" style="padding:14px 18px">
        <summary style="cursor:pointer;font-weight:700">הגדרות חשבון</summary>
        <form id="pin-form" style="margin-top:14px" novalidate>
          <label class="field"><span>קוד חדש</span>
            <input class="input ltr" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></label>
          <button class="btn ghost small" type="submit">החלפת קוד</button>
        </form>
        <p class="hint" style="margin-top:10px">הקוד הנוכחי שלכם: <b class="num" id="my-pin">••••</b> <button type="button" class="link-btn" id="show-pin">הצגה</button></p>
        ${a.recovery_question ? `<form id="rec-form" style="margin-top:18px;border-top:1px solid var(--line);padding-top:14px" novalidate>
          <p class="hint" style="margin-bottom:10px">שאלת השחזור הנוכחית: <b>${esc(a.recovery_question)}</b></p>
          ${questionPicker()}
          <button class="btn ghost small" type="submit">עדכון שאלת שחזור</button>
        </form>` : ""}
        <div class="row" style="margin-top:16px">
          <button class="btn ghost small" id="logout" type="button">יציאה</button>
          <button class="btn danger small" id="delete-me" type="button">מחיקת החשבון והתוצאות</button>
        </div>
      </details>`;
  }

  function boardRows(data, ex) {
    const rows = data.rows.map((r) => {
      const s = r.w[ex + "|start"] != null ? Number(r.w[ex + "|start"]) : null;
      const e = r.w[ex + "|end"] != null ? Number(r.w[ex + "|end"]) : null;
      return { name: r.name, is_public: r.is_public, s, e, d: delta(s, e) };
    }).filter((r) => r.s != null || r.e != null);
    rows.sort((a, b) => {
      if (a.d && b.d) return b.d.pct - a.d.pct || b.d.kg - a.d.kg;
      if (a.d) return -1;
      if (b.d) return 1;
      return (b.s ?? 0) - (a.s ?? 0);
    });
    return rows;
  }

  function boardListHtml(data, ex, { admin = false } = {}) {
    const rows = boardRows(data, ex);
    if (!rows.length) return `<p class="empty">עוד אין תוצאות גלויות בתרגיל הזה</p>`;
    const meKey = S.me ? norm(S.me.athlete.name) : null;
    const medals = ["🥇", "🥈", "🥉"];
    return `<ul class="lb">${rows.map((r, i) => {
      const rank = r.d ? (i < 3 && r.d.kg > 0 ? medals[i] : i + 1) : "·";
      const cls = r.d ? (r.d.kg > 0 ? "up" : r.d.kg < 0 ? "down" : "") : "";
      return `<li class="${norm(r.name) === meKey && !admin ? "me" : ""}">
        <span class="rank">${rank}</span>
        <span class="who"><strong>${esc(r.name)}${admin && !r.is_public ? `<span class="tag private">פרטי</span>` : ""}${norm(r.name) === meKey && !admin ? `<span class="tag">אתם</span>` : ""}</strong>
          <span>${esc(fmtKg(r.s))} ← ${esc(fmtKg(r.e))} ק״ג</span></span>
        <span class="gain ${cls}">${r.d ? `<span class="num">${signed(r.d.pct)}%</span><small><span class="num">${signed(r.d.kg, 2)}</span> ק״ג</small>` : `<small>ממתין לסיום</small>`}</span>
      </li>`;
    }).join("")}</ul>`;
  }

  function statsHtml(data, c) {
    let improved = 0, tested = 0;
    data.rows.forEach((r) => c.exercises.forEach((ex) => {
      const d = delta(r.w[ex + "|start"] != null ? Number(r.w[ex + "|start"]) : null, r.w[ex + "|end"] != null ? Number(r.w[ex + "|end"]) : null);
      if (d) { tested++; if (d.kg > 0) improved++; }
    }));
    return `<div class="stats">
      <div class="stat"><b>${data.total}</b><span>משתתפים</span></div>
      <div class="stat"><b>${tested ? Math.round((improved / tested) * 100) + "%" : "—"}</b><span>שיפרו (מהגלויים)</span></div>
      <div class="stat"><b>${data.hidden}</b><span>בחרו פרטי</span></div>
    </div>`;
  }

  async function renderBoard() {
    const cid = S.boardChallenge && challengeById(S.boardChallenge) ? S.boardChallenge : current() && current().id;
    const c = challengeById(cid);
    if (!c) { app.innerHTML = heroHtml(null); return; }
    app.innerHTML = `<div class="board-head"><h1>לוח התוצאות</h1>${monthSelect(cid)}</div><div class="loading">טוען…</div>`;
    bindMonthSelect(renderBoard);
    try {
      const data = await api.board(cid);
      if (location.hash !== "#board") return;
      app.innerHTML = `<div class="board-head"><h1>לוח התוצאות</h1>${monthSelect(cid)}</div>
        ${statsHtml(data, c)}
        ${c.exercises.map((ex) => `<section class="card"><h2 style="margin-bottom:10px">${esc(ex)}</h2>${boardListHtml(data, ex)}</section>`).join("")}
        <p class="hint">הדירוג לפי אחוז השיפור מנקודת הפתיחה — כי כל אחד מתחרה רק בעצמו.
        ${data.hidden ? `${data.hidden} ${data.hidden === 1 ? "משתתף בחר" : "משתתפים בחרו"} להשאיר את התוצאות פרטיות.` : ""}</p>
        ${S.session ? "" : `<p style="margin-top:16px"><a class="btn ghost block" href="#">להוספת התוצאות שלי</a></p>`}`;
      bindMonthSelect(renderBoard);
    } catch (e) {
      app.innerHTML = `<p class="err">${esc(errText(e))}</p>`;
    }
  }

  function monthSelect(cid) {
    if (S.challenges.length < 2) return "";
    return `<select class="input" id="month-sel" aria-label="בחירת חודש">${S.challenges.map((c) =>
      `<option value="${esc(c.id)}" ${c.id === cid ? "selected" : ""}>${esc(fmtMonth(c.month))}</option>`).join("")}</select>`;
  }
  function bindMonthSelect(rerender) {
    const sel = $("#month-sel");
    if (sel) sel.onchange = () => { S.boardChallenge = sel.value; rerender(); };
  }

  // ---------- admin ----------
  function adminLoginHtml(err = "") {
    return `<section class="card"><h2>כניסת מאמן</h2>
      <p class="sub">ניהול האתגרים החודשיים, איפוס קודים וצפייה בכל התוצאות.</p>
      <form id="admin-form" novalidate>
        ${err ? `<p class="err">${esc(err)}</p>` : ""}
        <label class="field"><span>סיסמת מאמן</span><input class="input ltr" type="password" name="pw" autocomplete="current-password"></label>
        <button class="btn block" type="submit">כניסה</button>
        ${DEMO ? `<p class="hint" style="margin-top:10px">במצב הדגמה הסיסמה היא admin</p>` : ""}
      </form></section>`;
  }

  // רשימת חודשים (במקום input type=month שלא נתמך בספארי ובפיירפוקס)
  function monthOptions(selected) {
    const now = new Date();
    const keys = [];
    for (let i = -6; i <= 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`);
    }
    const sel = (selected || "").slice(0, 7) + "-01";
    if (selected && !keys.includes(sel)) keys.unshift(sel);
    return keys.map((k) => `<option value="${k}" ${k === sel ? "selected" : ""}>${esc(fmtMonth(k))}</option>`).join("");
  }

  function challengeFormHtml(ch) {
    const isNew = !ch.id;
    const ex = ch.exercises.length ? ch.exercises : ["", ""];
    return `<section class="card" id="ch-form-card">
      <h2>${isNew ? "אתגר חדש" : "עריכת אתגר"}</h2>
      <p class="sub">${isNew ? "כל חודש — תרגילים חדשים. סמנו \"פעיל\" כדי שזה יהיה האתגר שכולם רואים." : "שינוי שם של תרגיל ינתק תוצאות שכבר נרשמו עליו."}</p>
      <form id="ch-form" novalidate>
        <label class="field"><span>חודש</span><select class="input" name="month" required>${monthOptions(ch.month)}</select></label>
        <div class="date-row">
          <label class="field"><span>תאריך נקודת פתיחה</span><input class="input" type="date" name="start_date" value="${esc(ch.start_date || "")}"></label>
          <label class="field"><span>תאריך מבחן סיום</span><input class="input" type="date" name="end_date" value="${esc(ch.end_date || "")}"></label>
        </div>
        <span class="field" style="margin-bottom:6px"><span>תרגילים</span></span>
        <div class="ex-list" id="ex-list">${ex.map((e) => exInput(e)).join("")}</div>
        <button type="button" class="btn ghost small" id="add-ex" style="margin-bottom:14px">+ תרגיל</button>
        <label class="field"><span>שורת הסבר (לא חובה)</span><input class="input" name="title" maxlength="80" value="${esc(ch.title || "12 חזרות נקיות במשקל הכי כבד")}"></label>
        <label class="check"><input type="checkbox" name="active" ${ch.is_active || isNew ? "checked" : ""}> אתגר פעיל (מה שכולם רואים עכשיו)</label>
        <div class="row">
          <button class="btn" type="submit">שמירה</button>
          ${isNew ? "" : `<button class="btn ghost" type="button" id="cancel-edit">ביטול</button>`}
        </div>
      </form></section>`;
  }
  const exInput = (v) => `<div class="row"><input class="input" name="ex" maxlength="40" placeholder="לדוגמה: דדליפט" value="${esc(v)}">
    <button type="button" class="btn ghost small" data-rm-ex aria-label="הסרת תרגיל">✕</button></div>`;

  async function renderAdmin(err = "") {
    if (!S.admin) { app.innerHTML = adminLoginHtml(err); bindAdminLogin(); return; }
    const cid = S.boardChallenge && challengeById(S.boardChallenge) ? S.boardChallenge : current() && current().id;
    const c = challengeById(cid);
    const nextMonth = (() => { const d = new Date(); d.setMonth(d.getMonth() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; })();
    const editing = S.editing || { month: nextMonth, exercises: [], title: "", is_active: true };
    app.innerHTML = `<div class="board-head"><h1>ניהול מאמן</h1><button class="btn ghost small" id="admin-out">יציאה</button></div>
      ${err ? `<p class="err">${esc(err)}</p>` : ""}
      <section class="card"><h2 style="margin-bottom:12px">אתגרים</h2>
        ${S.challenges.length ? S.challenges.map((x) => `<div class="admin-ch">
          <div class="t"><strong>${esc(fmtMonth(x.month))}${x.is_active ? `<span class="tag active">פעיל</span>` : ""}</strong>
            <span>${x.exercises.map(esc).join(" · ")}</span>
            ${x.start_date || x.end_date ? `<span>פתיחה ${esc(x.start_date ? fmtDay(x.start_date, false) : "—")} · סיום ${esc(x.end_date ? fmtDay(x.end_date, false) : "—")}</span>` : `<span class="warn-txt">חסרים תאריכים</span>`}</div>
          <div class="acts">
            ${x.is_active ? "" : `<button class="btn ghost small" data-activate="${esc(x.id)}">הפעלה</button>`}
            <button class="btn ghost small" data-edit="${esc(x.id)}">עריכה</button>
            <button class="btn danger small" data-del="${esc(x.id)}">מחיקה</button>
          </div></div>`).join("") : `<p class="empty">אין עדיין אתגרים</p>`}
      </section>
      ${challengeFormHtml(editing)}
      <div class="board-head" style="margin-top:24px"><h1 style="font-size:18px">כל התוצאות (כולל פרטיים)</h1>${monthSelect(cid)}</div>
      <div id="admin-board">${c ? `<div class="loading">טוען…</div>` : `<p class="empty">אין אתגר</p>`}</div>
      <section class="card"><h2>איפוס קוד למתאמן</h2><p class="sub">למי ששכח את הקוד. תנו לו את הקוד החדש בפרטי.</p>
        <form id="reset-form" novalidate>
          <label class="field"><span>שם המתאמן</span><input class="input" name="name" list="athlete-names" autocomplete="off"></label>
          <datalist id="athlete-names"></datalist>
          <label class="field"><span>קוד חדש</span><input class="input ltr" name="pin" inputmode="numeric" maxlength="6"></label>
          <button class="btn ghost" type="submit">איפוס</button>
        </form></section>`;
    bindAdmin();
    bindMonthSelect(() => renderAdmin());
    if (c) {
      try {
        const [data, people] = await Promise.all([api.adminBoard(S.admin, cid), api.adminAthletes(S.admin)]);
        const box = $("#admin-board");
        if (!box) return;
        box.innerHTML = statsHtml(data, c) + c.exercises.map((ex) =>
          `<section class="card"><h2 style="margin-bottom:10px">${esc(ex)}</h2>${boardListHtml(data, ex, { admin: true })}</section>`).join("");
        const dl = $("#athlete-names");
        if (dl) dl.innerHTML = people.map((p) => `<option value="${esc(p.name)}">`).join("");
      } catch (e) { handleAdminError(e); }
    }
  }

  function handleAdminError(e) {
    if (e && e.code === "bad_admin") { S.admin = null; store.del(ADMIN_KEY, sessionStorage); renderAdmin(errText(e)); }
    else toast(errText(e));
  }

  function bindAdminLogin() {
    $("#admin-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const pw = ev.target.pw.value;
      try { await api.adminLogin(pw); S.admin = pw; store.set(ADMIN_KEY, pw, sessionStorage); renderAdmin(); }
      catch (e) { renderAdmin(errText(e)); }
    };
  }

  function bindAdmin() {
    $("#admin-out").onclick = () => { S.admin = null; store.del(ADMIN_KEY, sessionStorage); location.hash = ""; };
    app.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => {
      S.editing = { ...challengeById(b.dataset.edit) };
      renderAdmin();
      $("#ch-form-card").scrollIntoView({ behavior: "smooth" });
    }));
    app.querySelectorAll("[data-activate]").forEach((b) => (b.onclick = async () => {
      const ch = challengeById(b.dataset.activate);
      try { await api.adminSaveChallenge(S.admin, { ...ch, is_active: true }); await refreshChallenges(); toast("האתגר הופעל"); renderAdmin(); }
      catch (e) { handleAdminError(e); }
    }));
    app.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
      const ch = challengeById(b.dataset.del);
      if (!confirm(`למחוק את אתגר ${fmtMonth(ch.month)} ואת כל התוצאות שנרשמו בו? אי אפשר לבטל.`)) return;
      try { await api.adminDeleteChallenge(S.admin, ch.id); await refreshChallenges(); toast("נמחק"); renderAdmin(); }
      catch (e) { handleAdminError(e); }
    }));
    const list = $("#ex-list");
    list.onclick = (ev) => {
      const rm = ev.target.closest("[data-rm-ex]");
      if (rm && list.children.length > 1) rm.parentElement.remove();
    };
    $("#add-ex").onclick = () => { if (list.children.length < 6) list.insertAdjacentHTML("beforeend", exInput("")); };
    const cancel = $("#cancel-edit");
    if (cancel) cancel.onclick = () => { S.editing = null; renderAdmin(); };
    $("#ch-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      const ch = {
        id: S.editing && S.editing.id,
        month: f.month.value,
        title: f.title.value,
        exercises: [...f.querySelectorAll("[name=ex]")].map((i) => i.value),
        is_active: f.active.checked,
        start_date: f.start_date.value || null,
        end_date: f.end_date.value || null,
      };
      try { await api.adminSaveChallenge(S.admin, ch); S.editing = null; await refreshChallenges(); toast("נשמר"); renderAdmin(); }
      catch (e) { if (e.code === "bad_admin") handleAdminError(e); else toast(errText(e)); }
    };
    $("#reset-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      try { await api.adminResetPin(S.admin, f.name.value, f.pin.value); toast(`הקוד של ${f.name.value.trim()} אופס`); f.reset(); }
      catch (e) { if (e.code === "bad_admin") handleAdminError(e); else toast(e.code === "not_found" ? "לא נמצא מתאמן בשם הזה" : errText(e)); }
    };
  }

  // ---------- me ----------
  function loginAs(me, pin) {
    S.me = me;
    S.session = { name: me.athlete.name, pin };
    store.set(SESSION_KEY, S.session);
    store.set(SESSION_KEY + "-seen", true);
  }

  function bindAuth() {
    app.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => {
      const f = $("#auth-form") || $("#recover-form");
      if (f && f.name.value) S.lastName = f.name.value;
      S.authMode = b.dataset.mode;
      S.recover = null;
      renderMe();
    }));
    bindQuestionPicker(app);
    const rf = $("#recover-form");
    if (rf) {
      rf.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = rf.querySelector("button[type=submit]");
        btn.disabled = true;
        try {
          if (!S.recover || !S.recover.question) {
            const name = rf.name.value;
            S.lastName = name;
            const r = await api.recoveryQuestion(name);
            S.recover = { name, question: r.question };
            renderMe();
          } else {
            const pin = rf.pin.value.trim();
            const r = await api.recoverPin(S.recover.name, rf.answer.value, pin);
            loginAs(await api.state(r.athlete.name, pin), pin);
            S.recover = null; S.authMode = "login";
            toast("הקוד הוחלף ונכנסתם 💪");
            renderMe();
          }
        } catch (e) {
          renderMe(e.code === "not_found" ? "לא מצאנו מתאמן בשם הזה. בדקו את האיות." : errText(e));
        }
      };
      return;
    }
    $("#auth-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target;
      const name = f.name.value, pin = f.pin.value.trim();
      S.lastName = name;
      const btn = f.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        if (S.authMode === "register") {
          const { q, a } = readQuestion(f);
          loginAs(await api.register(name, pin, f.pub.checked, q, a), pin);
        } else {
          loginAs(await api.state(name, pin), pin);
        }
        if (S.authMode === "register") toast("נרשמתם! עכשיו רושמים את נקודת הפתיחה 💪");
        renderMe();
      } catch (e) {
        renderMe(errText(e));
      }
    };
  }

  function bindMe() {
    const c = current();
    app.querySelectorAll(".kg input").forEach((input) => {
      const card = input.closest(".ex-card");
      const st = input.closest(".slot").querySelector("[data-state]");
      const ex = input.dataset.ex, phase = input.dataset.phase;
      const refreshDelta = () => {
        const vals = {};
        card.querySelectorAll(".kg input").forEach((i) => { const n = parseKg(i.value); vals[i.dataset.phase] = Number.isNaN(n) ? null : n; });
        card.querySelector("[data-delta]").innerHTML = deltaHtml(vals.start, vals.end);
      };
      input.addEventListener("input", () => { st.textContent = ""; st.className = "state"; refreshDelta(); });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") input.blur(); });
      input.addEventListener("change", async () => {
        const w = parseKg(input.value);
        if (Number.isNaN(w)) { st.textContent = "משקל לא תקין"; st.className = "state bad"; return; }
        if (w === myWeight(c.id, ex, phase)) return;
        st.textContent = "שומר…"; st.className = "state";
        try {
          await api.save(S.session.name, S.session.pin, c.id, ex, phase, w);
          S.me.results = S.me.results.filter((r) => !(r.challenge_id === c.id && r.exercise === ex && r.phase === phase));
          if (w != null) S.me.results.push({ challenge_id: c.id, exercise: ex, phase, weight: w, updated_at: new Date().toISOString() });
          st.textContent = w == null ? "נמחק" : "נשמר ✓"; st.className = "state ok";
          if (w != null) input.value = w;
        } catch (e) {
          st.textContent = "לא נשמר"; st.className = "state bad";
          toast(errText(e));
          if (e.code === "bad_login") logout();
        }
      });
    });
    $("#vis").onchange = async (ev) => {
      const v = ev.target.checked;
      try {
        await api.setVisibility(S.session.name, S.session.pin, v);
        S.me.athlete.is_public = v;
        $("#vis-hint").textContent = v ? "השם והמשקלים שלכם מופיעים בלוח התוצאות." : "פרטי: רק אתם והמאמן רואים את המספרים.";
        toast(v ? "התוצאות שלכם גלויות לקבוצה" : "התוצאות שלכם עכשיו פרטיות");
      } catch (e) { ev.target.checked = !v; toast(errText(e)); }
    };
    $("#logout").onclick = logout;
    $("#delete-me").onclick = async () => {
      if (!confirm("למחוק את החשבון וכל התוצאות שלכם מכל החודשים? אי אפשר לבטל.")) return;
      try { await api.deleteMe(S.session.name, S.session.pin); toast("החשבון נמחק"); logout(); }
      catch (e) { toast(errText(e)); }
    };
    bindQuestionPicker(app);
    const rec = $("#rec-form");
    if (rec) rec.onsubmit = async (ev) => {
      ev.preventDefault();
      const { q, a } = readQuestion(rec);
      try {
        const r = await api.setRecovery(S.session.name, S.session.pin, q, a);
        S.me.athlete = r.athlete;
        toast("שאלת השחזור נשמרה");
        renderMe();
      } catch (e) { toast(errText(e)); }
    };
    $("#show-pin").onclick = (ev) => {
      const el = $("#my-pin");
      const shown = el.textContent !== "••••";
      el.textContent = shown ? "••••" : S.session.pin;
      ev.target.textContent = shown ? "הצגה" : "הסתרה";
    };
    $("#pin-form").onsubmit = async (ev) => {
      ev.preventDefault();
      const np = ev.target.pin.value.trim();
      try {
        await api.changePin(S.session.name, S.session.pin, np);
        S.session.pin = np; store.set(SESSION_KEY, S.session);
        ev.target.reset(); toast("הקוד הוחלף");
      } catch (e) { toast(errText(e)); }
    };
  }

  function logout() {
    S.session = null; S.me = null; store.del(SESSION_KEY);
    S.authMode = "login";
    route();
  }

  async function renderMe(err = "") {
    if (S.session && !S.me) {
      app.innerHTML = `<div class="loading">טוען…</div>`;
      try { S.me = await api.state(S.session.name, S.session.pin); }
      catch (e) {
        if (e.code === "network") { app.innerHTML = `<p class="err">${esc(errText(e))}</p>`; return; }
        S.session = null; store.del(SESSION_KEY);
        err = errText(e);
      }
    }
    if (location.hash && location.hash !== "#") return;
    if (!S.me) {
      app.innerHTML = heroHtml(current()) + authHtml(err) +
        `<p style="text-align:center"><a class="muted-link" href="#board">לצפייה בלוח התוצאות ←</a></p>`;
      bindAuth();
    } else {
      app.innerHTML = meHtml();
      bindMe();
    }
    updateTabs();
  }

  // ------------------------------------------------------------------
  //  routing
  // ------------------------------------------------------------------
  function updateTabs() {
    const tabs = $("#tabs");
    const h = location.hash;
    tabs.hidden = h === "#admin";
    tabs.querySelectorAll("a").forEach((a) => a.classList.toggle("on", (a.dataset.tab === "board") === (h === "#board")));
  }

  function route() {
    updateTabs();
    window.scrollTo(0, 0);
    if (location.hash === "#board") return renderBoard();
    if (location.hash === "#admin") return renderAdmin();
    return renderMe();
  }

  async function refreshChallenges() {
    S.challenges = await api.challenges();
  }

  async function init() {
    $("#gym-name").textContent = CFG.gymName || "Raccoons Fitness";
    $("#demo-banner").hidden = !DEMO;
    $("#app-ver").textContent = "גרסה " + APP_VERSION;
    try { await refreshChallenges(); }
    catch (e) { app.innerHTML = `<p class="err">${esc(errText(e))}</p>`; return; }
    window.addEventListener("hashchange", route);
    route();
  }

  init();
})();
