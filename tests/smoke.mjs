// Test aplikacji w przeglądarce: prawdziwy src/worker.js na atrapie D1 (node:sqlite) + pliki z public/ z nagłówkami z public/_headers.
// Uruchomienie: node --no-warnings tests/smoke.mjs   (wymaga Playwright z Chromium)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.js";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(ROOT, "public");

/* ---------- atrapa D1 ---------- */
function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(path.join(ROOT, "migrations/0001_init.sql"), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
    _exec: () => { const p = db.prepare(sql); return /^\s*select/i.test(sql) ? p.all(...args) : p.run(...args); },
  });
  return {
    raw: db,
    prepare: sql => stmt(sql),
    batch: async list => { db.exec("BEGIN"); try { const r = list.map(s => s._exec()); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } },
  };
}

/* ---------- serwer ---------- */
const headers = {};
fs.readFileSync(path.join(PUB, "_headers"), "utf8").split("\n").forEach(l => { const m = l.match(/^\s+([\w-]+):\s*(.+)$/); if (m) headers[m[1]] = m[2]; });
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
let D1 = fakeD1();
const env = { get DB() { return D1; } };
// Symulacja wdrożenia i słabej sieci: dopisek do pliku ("nowa wersja") i opóźnienie odpowiedzi.
const OVR = {}; // ścieżka → { append?: string, delay?: ms }
const server = http.createServer(async (q, r) => {
  const url = "http://localhost" + q.url;
  if (q.url.startsWith("/api/")) {
    const chunks = []; for await (const c of q) chunks.push(c);
    const res = await worker.fetch(new Request(url, { method: q.method, headers: q.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env);
    r.writeHead(res.status, Object.fromEntries(res.headers)); return r.end(Buffer.from(await res.arrayBuffer()));
  }
  let p = q.url.split("?")[0]; if (p === "/") p = "/index.html";
  const f = path.join(PUB, path.normalize(p));
  const o = OVR[p] || {};
  fs.readFile(f, (e, d) => {
    if (e || !f.startsWith(PUB) || p === "/_headers") { r.writeHead(404); return r.end(); }
    if (o.append) d = Buffer.concat([d, Buffer.from(o.append)]);
    setTimeout(() => { r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", ...headers }); r.end(d); }, o.delay || 0);
  });
});
await new Promise(res => server.listen(0, res));
const U = "http://localhost:" + server.address().port;

/* ---------- pomocnicze ---------- */
let failed = 0;
const ok = (cond, msg) => { console.log((cond ? "  ✓ " : "  ✗ ") + msg); if (!cond) failed++; };
const api = (method, body) => fetch(U + "/api/state", { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
// Zamykana strona dosyła zaległe zmiany (keepalive) — czekamy, żeby nie trafiły do bazy następnego testu.
const setServer = async state => { await new Promise(r => setTimeout(r, 300)); D1 = fakeD1(); return api("PUT", { state, baseRev: 0 }); };
const browser = await chromium.launch();
async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 851 }, serviceWorkers: opts.sw ? "allow" : "block" });
  const p = await ctx.newPage(); p.errors = []; p.dialogs = [];
  p.on("pageerror", e => p.errors.push(e.message + (process.env.STACK ? " @ " + e.stack : "")));
  p.on("console", m => { if (m.type() === "error") p.errors.push(m.text()); });
  p.on("dialog", d => { p.dialogs.push(d.message()); opts.dialog === "dismiss" ? d.dismiss() : d.accept(); });
  // Czcionki Google są poza testem (brak sieci w CI) — odpowiadamy pustym CSS.
  await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await p.goto(U); await p.waitForTimeout(700);
  return p;
}
const fam = (name, extra = {}) => ({ id: "f" + name, name, color: "#3b6fd1", status: "todo", day: 1, tasks: [], notes: {}, births: {}, colleges: {}, college: null, ...extra });
const simO = (id, extra = {}) => ({ id, first: id, last: "", fam: "", age: "Dorosły", parents: ["", ""], ex: [], spouse: "", ...extra });

try {
  console.log("API (worker.js)");
  {
    D1 = fakeD1();
    let r = await api("GET"); ok(r.status === 200 && r.body.rev === 0 && r.body.state === null, "pusty stan");
    r = await api("PUT", { state: { a: 1 }, baseRev: 0 }); ok(r.status === 200 && r.body.rev === 1, "pierwszy zapis → rev 1");
    r = await api("PUT", { state: { a: 2 }, baseRev: 0 }); ok(r.status === 409 && r.body.state.a === 1, "nieaktualny baseRev → 409 z danymi serwera");
    r = await api("PUT", { state: [1], baseRev: 1 }); ok(r.status === 400, "tablica zamiast obiektu → 400");
    r = await api("PUT", { state: { a: 2 }, baseRev: 1 }); ok(r.status === 200 && r.body.rev === 2, "drugi zapis → rev 2");
    const snaps = D1.raw.prepare("SELECT key, rev FROM meta WHERE key LIKE 'snap-%'").all(); ok(snaps.length === 1 && snaps[0].rev === 1, "kopia dnia z poprzedniego stanu (rev 1)");
    r = await api("PUT", { state: { a: 2 }, baseRev: 2 }); ok(r.status === 200 && D1.raw.prepare("SELECT count(*) n FROM meta WHERE key LIKE 'snap-%'").get().n === 1, "jedna kopia na dzień");
    // Strażnik transakcji: zapis z rev ustalonym przed cudzym zapisem musi się wycofać w całości.
    const { default: w } = await import("../src/worker.js");
    const orig = D1.prepare.bind(D1); let once = true;
    D1.prepare = sql => { if (once && /SELECT rev FROM meta WHERE key='current'/.test(sql)) { once = false; D1.raw.exec("UPDATE meta SET rev=rev+1 WHERE key='current'"); } return orig(sql); };
    const res = await w.fetch(new Request(U + "/api/state", { method: "PUT", body: JSON.stringify({ state: { a: 3 }, baseRev: 3 }) }), env);
    D1.prepare = orig;
    ok(res.status === 409, "równoczesny zapis → 409 (strażnik w batchu)");
    r = await api("GET"); ok(r.body.state.a === 2, "dane po odrzuconym zapisie bez zmian");
    r = await api("POST", {}); ok(r.status === 405, "nieobsługiwana metoda → 405");
  }

  console.log("Start przy wolnej sieci (ostatnie skrypty docierają później niż odczyt z IndexedDB)");
  {
    await setServer({ families: [fam("Wolna")], sims: [] });
    OVR["/app-tree.js"] = { delay: 1200 }; OVR["/app-kinship.js"] = { delay: 1200 };
    const p = await page(); await p.waitForTimeout(1500);
    delete OVR["/app-tree.js"]; delete OVR["/app-kinship.js"];
    ok(p.errors.length === 0, "start bez błędów" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    ok(await p.evaluate(() => S && S.families.length === 1 && SY.rev === 1), "dane z serwera wczytane");
    await p.context().close();
  }

  console.log("Ekrany (pusty stan)");
  {
    D1 = fakeD1(); const p = await page();
    for (const v of ["home", "compare", "tree", "cemetery", "notes", "home"]) { await p.click(`nav button[data-v=${v}]`); await p.waitForTimeout(150); }
    ok(p.errors.length === 0, "wszystkie zakładki bez błędów i naruszeń CSP" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }

  console.log("Studia (S) i narodziny (N)");
  {
    D1 = fakeD1(); const p = await page();
    await p.click("[data-act=addFamily]"); await p.fill("#fName", "Testowi"); await p.click("form[data-form=family] .btn.primary");
    await p.click("[data-act=play]"); await p.click('[data-act=setDay][data-v="2"]');
    await p.click('label.check:has-text("Studia") input');
    await p.click('label.check:has-text("Narodziny") input');
    await p.click('[data-act=setDay][data-v="3"]');
    await p.evaluate(() => { const f = S.families[0]; f.tasks.push({ id: "b2", t: "Narodziny bliźniąt", done: false }); render(); });
    await p.click('[data-id="b2"]');
    const days = () => p.evaluate(() => { const f = S.families[0]; return [1, 2, 3].map(r => `${r}:N${getFamilyBirthDays(f, r).join(",")}/S${getFamilyCollegeDays(f, r).join(",")}`).join(" "); });
    ok(await days() === "1:N2,3/S2 2:N/S 3:N/S", "runda 1: N w dniach 2 i 3, S w dniu 2 → " + await days());
    await p.click('[data-id="b2"]');
    ok((await days()).startsWith("1:N2/S2"), "odznaczenie drugich narodzin usuwa tylko ich dzień");
    for (let i = 0; i < 3; i++) await p.evaluate(() => { S.families.forEach(f => f.status = "done"); A.endRound(); });
    ok(await days() === "1:N2/S2 2:N/S 3:N/S", "po 3 rundach S zostaje w rundzie 1 i nie dubluje się w rundzie 2 → " + await days());
    ok(await p.evaluate(() => S.families[0].college === null), "studia zakończone po 2 dniach gry");
    await p.click("nav button[data-v=compare]");
    ok(await p.locator(".cmpSqBtn").count() === 10, "porównanie pokazuje 10 rund");
    await p.locator(".cmpSqBtn").first().click(); await p.waitForTimeout(100);
    ok(await p.locator("#roundSheet").count() === 1, "okno rundy otwarte");
    await p.mouse.click(5, 5); ok(await p.locator("#roundSheet").count() === 0, "kliknięcie w tło zamyka okno rundy");
    ok(p.errors.length === 0, "bez błędów" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }

  console.log("Złośliwe i niepełne dane");
  {
    await setServer({ round: "1<img src=x onerror=window.__x=1>", families: [fam("A", { color: '#fff;"><img src=x onerror=window.__x=2>', status: "zzz", notes: undefined, tasks: undefined })],
      sims: [simO("s1", { fam: "fA", photo: "x');}\"><img src=x onerror=window.__x=3>", age: "<b>x</b>" })] });
    const p = await page();
    for (const v of ["home", "compare", "tree", "cemetery", "notes"]) { await p.click(`nav button[data-v=${v}]`); await p.waitForTimeout(150); }
    await p.evaluate(() => { curFam = S.families[0].id; go("family"); });
    ok(await p.evaluate(() => window.__x) === undefined, "brak wykonania wstrzykniętego kodu");
    ok(await p.evaluate(() => S.round === 1 && S.families[0].status === "todo" && S.sims[0].photo === "" && S.families[0].tasks.length >= 4), "dane oczyszczone (runda, status, zdjęcie, zadania)");
    ok(p.errors.filter(e => !/Failed to load resource/.test(e)).length === 0, "ekrany nie wywracają się na niepełnych danych" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }

  console.log("Synchronizacja i kopie");
  for (const choice of ["accept", "dismiss"]) {
    await setServer({ hood: "Serwer", families: [fam("Wspólna")], sims: [] });
    const p = await page({ dialog: choice });
    await p.context().setOffline(true);
    await p.evaluate(() => { S.families.push(newFamily("Offline", 1)); save(); }); await p.waitForTimeout(600);
    await api("PUT", { state: { hood: "Inny telefon", families: [fam("Z drugiego")], sims: [] }, baseRev: 1 });
    await p.context().setOffline(false); await p.evaluate(() => pull()); await p.waitForTimeout(1500);
    ok(p.dialogs.length === 1, `${choice}: jedno pytanie o konflikt zamiast cichego nadpisania (pytań: ${p.dialogs.length}: ${p.dialogs.map(d=>d.slice(0,50)).join(" || ")})`);
    const names = await p.evaluate(() => S.families.map(f => f.name).join(","));
    const srv = (await api("GET")).body.state.families.map(f => f.name).join(",");
    const bk = await p.evaluate(async () => ((await idbGet("backups")) || []).map(b => b.state.families.map(f => f.name).join(",")));
    if (choice === "accept") {
      ok(names === "Z drugiego", "OK → dane z serwera na telefonie");
      ok(bk.includes("Wspólna,Offline"), "zmiany z telefonu zachowane w kopii");
      await p.click("nav button[data-v=notes]"); await p.waitForTimeout(200);
      const btn = p.locator('[data-act=restoreBackup][data-i="0"]'); await btn.click(); await btn.click(); await p.waitForTimeout(2200);
      ok(await p.evaluate(() => S.families.map(f => f.name).join(",")) === "Wspólna,Offline", "przywrócenie kopii z Notatnika");
      ok((await api("GET")).body.state.families.map(f => f.name).join(",") === "Wspólna,Offline", "przywrócona kopia trafia na serwer");
    } else {
      ok(names === "Wspólna,Offline" && srv === "Wspólna,Offline", "Anuluj → dane z telefonu wysłane na serwer");
      ok(bk.includes("Z drugiego"), "wersja z serwera zachowana w kopii");
    }
    await p.context().close();
  }

  console.log("Synchronizacja — przypadki z przeglądu kodu");
  {
    // Formularz otwarty podczas wczytania nowszych danych zostaje, a zapis nie kasuje pól zmienionych na serwerze.
    await setServer({ families: [], sims: [simO("a", { bio: "stara" })] });
    const p = await page();
    await p.evaluate(() => simSheet(sim("a"))); await p.fill("#sFirst", "Wpisane");
    await api("PUT", { state: { families: [], sims: [simO("a", { bio: "z serwera" }), simO("b")] }, baseRev: 1 });
    await p.evaluate(() => pull()); await p.waitForTimeout(500);
    ok(await p.locator("#sFirst").count() === 1 && await p.inputValue("#sFirst") === "Wpisane", "formularz Sima nie znika przy synchronizacji");
    await p.click("form[data-form=sim] .btn.primary"); await p.waitForTimeout(300);
    ok(await p.evaluate(() => sim("a").first === "Wpisane" && sim("a").bio === "z serwera" && !!sim("b")), "zapis formularza zachowuje dane z serwera");
    ok(await p.evaluate(async () => ((await idbGet("backups")) || []).length) === 0, "zwykłe wczytanie z serwera nie tworzy kopii");
    // Wyczyszczenie offline + zapis z innego urządzenia → pytanie, nie ciche cofnięcie.
    await p.waitForTimeout(1800); await p.context().setOffline(true);
    await p.evaluate(() => { S = { v: 1, hood: "", round: 1, families: [], sims: [], rules: "", lots: [] }; save(); }); await p.waitForTimeout(500);
    const rev = (await api("GET")).body.rev;
    await api("PUT", { state: { families: [fam("Inne")], sims: [] }, baseRev: rev });
    await p.context().setOffline(false); await p.evaluate(() => pull()); await p.waitForTimeout(800);
    ok(p.dialogs.length === 1, "wyczyszczenie offline: pytanie o konflikt zamiast cichego cofnięcia");
    await p.context().close();
  }
  {
    // Pusta nazwa otoczenia zostaje pusta.
    await setServer({ hood: "", families: [], sims: [] });
    const p = await page();
    ok(await p.evaluate(() => S.hood) === "", "pusta nazwa otoczenia nie wraca jako „Miłowo”");
    await p.context().close();
  }

  console.log("Studia trwające z poprzedniej rundy");
  {
    await setServer({ round: 2, families: [fam("A", { college: { active: true, startRound: 1, startDay: 2, days: 2 }, colleges: { 1: [2] }, tasks: [{ id: "c", t: "Studia", done: false }] })], sims: [] });
    const p = await page();
    await p.evaluate(() => { curFam = "fA"; go("family"); });
    await p.click('[data-id="c"]'); await p.click('[data-id="c"]'); await p.waitForTimeout(100);
    ok(await p.evaluate(() => JSON.stringify(S.families[0].college)) === JSON.stringify({ active: true, startRound: 1, startDay: 2, days: 2 }), "zaznaczenie i odznaczenie Studia nie kasuje trwających studiów");
    ok(await p.evaluate(() => getFamilyCollegeDays(S.families[0], 2).length === 0 && getFamilyCollegeDays(S.families[0], 1).join() === "2"), "historia S bez zmian");
    await p.context().close();
  }

  console.log("Service Worker — spójna wersja plików");
  {
    D1 = fakeD1(); const p = await page({ sw: true });
    await p.evaluate(async () => { await navigator.serviceWorker.register("/sw.js"); await navigator.serviceWorker.ready; });
    await p.reload(); await p.waitForTimeout(500);
    ok(await p.evaluate(() => !!navigator.serviceWorker.controller), "Service Worker kontroluje stronę");
    // „Wdrożenie” nowej wersji dwóch plików + słaba sieć dla dokumentu: strona musi wziąć WSZYSTKO ze starego cache.
    OVR["/app-core.js"] = { append: "\nwindow.__core='new';" }; OVR["/app-tree.js"] = { append: "\nwindow.__tree='new';" };
    OVR["/index.html"] = { delay: 5000 };
    await p.reload({ waitUntil: "load" }); await p.waitForTimeout(500);
    const v1 = await p.evaluate(() => [window.__core, window.__tree, typeof S]);
    ok(v1[0] === undefined && v1[1] === undefined && v1[2] === "object", "słaba sieć: cała strona ze starego cache, bez mieszania wersji → " + v1.join(","));
    delete OVR["/index.html"]; await p.waitForTimeout(5000);
    await p.reload(); await p.waitForTimeout(500);
    const v2 = await p.evaluate(() => [window.__core, window.__tree]);
    ok(v2[0] === "new" && v2[1] === "new", "dobra sieć: cała strona w nowej wersji → " + v2.join(","));
    await p.context().setOffline(true); await p.reload(); await p.waitForTimeout(500);
    const v3 = await p.evaluate(() => [window.__core, window.__tree, !!document.querySelector(".ball")]);
    ok(v3[0] === v3[1] && v3[2], "offline: działa i wersja spójna → " + v3.join(","));
    for (const k of Object.keys(OVR)) delete OVR[k];
    ok(p.errors.filter(e => !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(e)).length === 0, "bez błędów" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }

  console.log("Relacje");
  {
    await setServer({ families: [], sims: [simO("a", { spouse: "b", gender: "M" }), simO("b", { spouse: "a", gender: "K" }), simO("c", { gender: "K" })] });
    const p = await page();
    await p.evaluate(() => simSheet(sim("a"))); await p.selectOption("#sSpouse", "c"); await p.click("form[data-form=sim] .btn.primary"); await p.waitForTimeout(300);
    const r = await p.evaluate(() => ({ a: sim("a").spouse, c: sim("c").spouse, b: sim("b").spouse, aex: sim("a").ex, bex: sim("b").ex }));
    ok(r.a === "c" && r.c === "a" && r.b === "" && r.aex.includes("b") && r.bex.includes("a"), "zmiana małżonka w formularzu: poprzedni trafia do byłych");
    await p.evaluate(() => { sim("b").spouse = "c"; sim("c").spouse = ""; sim("a").spouse = ""; simSheet(sim("c")); });
    await p.click("form[data-form=sim] .btn.primary"); await p.waitForTimeout(300);
    ok(await p.evaluate(() => sim("b").spouse) === "", "zapis z pustym małżonkiem czyści jednostronne powiązanie");
    await p.context().close();
  }
  console.log("Synchronizacja — utrata danych (przegląd 21.12.2026)");
  const srvState = async () => (await api("GET")).body;
  const base = () => ({ rules: "start", families: [fam("A")], sims: [] });
  for (const choice of ["accept", "dismiss"]) {
    // Baza cofnięta do starszej kopii (niższy rev).
    await setServer(base()); const p = await page({ dialog: choice });
    for (let i = 0; i < 3; i++) { await p.evaluate(i => { S.rules = "v" + i; save(0); }, i); await p.waitForTimeout(450); }
    const old = JSON.stringify({ ...base(), rules: "z kopii" });
    D1.raw.exec("UPDATE meta SET rev=2 WHERE key='current'"); D1.raw.prepare("UPDATE chunks SET data=? WHERE key='current'").run(old);
    await p.evaluate(() => pull()); await p.waitForTimeout(700);
    await p.evaluate(() => { S.hood = "Dalej"; save(0); }); await p.waitForTimeout(800);
    const x = (await srvState()).state, bk = await p.evaluate(async () => ((await idbGet("backups")) || []).map(b => b.state.rules));
    ok(p.dialogs.length === 1 && x.hood === "Dalej" && x.rules === (choice === "accept" ? "z kopii" : "v2") && bk.includes(choice === "accept" ? "v2" : "z kopii"), `${choice}: cofnięta baza → jedno pytanie, wybór działa, druga wersja w kopii, dalszy zapis dochodzi`);
    await p.context().close();
  }
  {
    // Wyczyszczona baza: telefon wysyła dane od nowa.
    await setServer(base()); const p = await page(); D1 = fakeD1();
    await p.evaluate(() => { S.rules = "po"; save(0); }); await p.waitForTimeout(2300);
    ok((await srvState()).state?.rules === "po", "pusta baza: zapis z telefonu odtwarza dane");
    await p.waitForTimeout(100); D1 = fakeD1(); await p.reload(); await p.waitForTimeout(900);
    ok((await srvState()).state?.rules === "po", "pusta baza: odtworzenie także przy starcie");
    await p.context().close();
  }
  {
    // Pełna pamięć telefonu: zapis lokalny się nie udaje, serwer przyjmuje zmianę.
    await setServer(base()); const p = await page();
    await p.evaluate(() => { const o = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v, k) { const r = o.call(this, v, k); if (k === "state") this.transaction.abort(); return r; }; S.rules = "ważne"; save(0); });
    await p.waitForTimeout(800); ok((await srvState()).state.rules === "ważne", "nieudany zapis lokalny nie blokuje wysyłki");
    await p.reload(); await p.waitForTimeout(900); await p.evaluate(() => { S.hood = "X"; save(0); }); await p.waitForTimeout(800);
    const x = (await srvState()).state; ok(x.rules === "ważne" && x.hood === "X", "po restarcie stare dane z telefonu nie nadpisują serwera");
    await p.context().close();
  }
  {
    // Edycja tuż przed odpowiedzią serwera z nowszymi danymi.
    await setServer(base()); const p = await page();
    await api("PUT", { state: { ...base(), rules: "zdalne" }, baseRev: 1 });
    await p.route("**/api/state", async r => { if (r.request().method() === "GET") { const x = await r.fetch(); await new Promise(z => setTimeout(z, 600)); return r.fulfill({ response: x }); } return r.continue(); });
    await p.evaluate(() => { pull(); }); await p.waitForTimeout(500);
    await p.evaluate(() => { S.sims.push(newSim({ id: "nowy", first: "Nowy" })); save(); }); await p.waitForTimeout(900);
    ok(p.dialogs.length === 1 && await p.evaluate(async () => ((await idbGet("backups")) || []).some(b => b.state.sims.some(s => s.id === "nowy"))), "edycja w chwili pobierania: pytanie i kopia zamiast cichej utraty");
    await p.context().close();
  }
  for (const restart of [false, true]) {
    // Zapis dotarł, odpowiedź zginęła.
    await setServer(base()); const p = await page(); let n = 0;
    await p.route("**/api/state", async r => { if (r.request().method() === "PUT" && n++ === 0) { await r.fetch(); return r.abort(); } return r.continue(); });
    await p.evaluate(() => { S.families.push(newFamily("Nowa", 1)); S.rules = "jeden"; save(0); }); await p.waitForTimeout(500);
    if (restart) { await p.reload(); await p.waitForTimeout(700); }
    await p.evaluate(() => { S.rules = "jeden dwa"; save(0); }); await p.waitForTimeout(1300);
    ok(p.dialogs.length === 0 && (await srvState()).state.rules === "jeden dwa", "zgubiona odpowiedź serwera" + (restart ? " + restart" : "") + ": bez fałszywego konfliktu, zmiany wysłane");
    await p.context().close();
  }

  console.log("Rodzice, zdjęcia, import, zadania (przegląd 21.12.2026)");
  {
    await setServer({ families: [fam("A")], sims: [simO("a", { gender: "K" }), simO("b", { gender: "M" }), simO("d", { gender: "M" }), simO("c", { parents: ["a", ""], ptype: "a" })] });
    const p = await page();
    const addChild = who => p.evaluate(w => { treeSel = w; go("tree"); relSheet("child"); }, who).then(() => p.selectOption("#rWho", "c")).then(() => p.click("form[data-form=fe] .btn.primary"));
    await addChild("b"); ok(await p.evaluate(() => sim("c").parents.join() + sim("c").ptype) === "a,ba" && !p.dialogs.length, "„Dodaj dziecko” nie kasuje drugiego rodzica");
    await addChild("d"); ok(p.dialogs.length === 1 && await p.evaluate(() => sim("c").parents.includes("d")), "zastąpienie wpisanych rodziców wymaga potwierdzenia");
    await p.evaluate(() => { sim("c").parents = ["a", "b"]; simSheet(sim("a")); });
    ok(!(await p.$$eval("#sP1 option", x => x.map(o => o.value))).includes("c"), "dziecka nie można wybrać na rodzica");
    await p.selectOption("#sP1", "b"); await p.selectOption("#sP2", "b"); await p.click("form[data-form=sim] .btn.primary");
    ok(await p.evaluate(() => sim("a").parents.join("") === "" && !!document.querySelector("form[data-form=sim]")), "ta sama osoba jako oboje rodziców — odrzucona");
    // Zdjęcia
    const ph = await p.evaluate(async () => {
      closeSheet(); const png = "data:image/png;base64,iVBORw0KGgo=", z = ms => new Promise(r => setTimeout(r, ms)); resizePhoto = () => new Promise(r => setTimeout(() => r(png), 300));
      const choose = () => { const i = $("#simPhoto"), dt = new DataTransfer(); dt.items.add(new File(["x"], "a.png")); i.files = dt.files; i.dispatchEvent(new Event("change")); };
      simSheet(sim("a")); choose(); closeSheet(); simSheet(sim("b")); await z(500); saveSim(); const other = sim("b").photo;
      simSheet(sim("a")); choose(); saveSim(); saveSim(); await z(500); return { other, own: sim("a").photo === png, closed: !$(".sheetBg") };
    });
    ok(ph.other === "" && ph.own && ph.closed, "zdjęcie: szybki zapis czeka na wczytanie, nie trafia do innego Sima");
    // Pokrewieństwo
    ok(await p.evaluate(() => { S.sims.push(newSim({ id: "r1", gender: "M", parents: ["a", ""] })); const u = kinship("r1", "c").t; sim("r1").parents = ["a", "d"]; return u.startsWith("brat (") && kinship("r1", "c").t === "przyrodni brat"; }), "„przyrodni” tylko przy pełnych danych o rodzicach");
    ok(p.errors.length === 0, "bez błędów" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }
  {
    await setServer({ families: [], sims: [simO("jan", { first: "Jan", last: "Kos", gender: "M" }), simO("ewa", { first: "Ewa", last: "Kos", gender: "K", parents: ["", "jan"] })] });
    const p = await page(); await p.evaluate(() => { go("tree"); importSheet(); });
    const txt = ["iA\tpJan\tlKos\tgm", "iB\tpJan\tlKos\tgm\tfA", "iC\tpEwa\tlKos\tgf\tfB"].join("\n");
    const imp = async () => { await p.setInputFiles("#feFile", { name: "x.txt", mimeType: "text/plain", buffer: Buffer.from(txt) }); await p.waitForTimeout(400); };
    await imp();
    ok(await p.evaluate(() => { const j = S.sims.filter(s => s.first === "Jan"); return j.length === 2 && sim("ewa").parents[1] === "jan" && sim("jan").parents[1] === j.find(x => x.id !== "jan").id; }), "import: dziadek i wnuk o tym samym nazwisku to dwie osoby");
    ok(await p.evaluate(async () => { const b = (await idbGet("backups")) || []; return b.length === 1 && b[0].state.sims.length === 2; }), "import z FamilyEcho robi kopię przed zmianą");
    await p.evaluate(() => importSheet()); await imp(); ok(await p.evaluate(() => S.sims.length) === 3, "ponowny import nie tworzy duplikatów");
    await p.context().close();
  }
  {
    await setServer({ round: 5, families: [fam("A", { tasks: [{ id: "x", t: "Randki" }] }), fam("Stara", { births: undefined, tasks: [] })], sims: [] });
    const p = await page();
    ok(await p.evaluate(() => S.families[0].tasks.length === 1 && S.families[1].tasks.length === 2), "usunięte zadania nie wracają; stare dane nadal je dostają");
    const r = await p.evaluate(() => {
      const f = S.families[0]; curFam = f.id; f.tasks = ["Studia", "Studia Ani", "Narodziny", "Poród Ani"].map((t, i) => ({ id: "t" + i, t, done: false })); go("family");
      const tog = (id, on) => { const e = document.querySelector(`input[data-id="${id}"]`); e.checked = on; A.toggleTask(e); };
      tog("t0", true); f.day = 3; tog("t1", true); tog("t1", false); const col = f.college && f.college.startDay;
      tog("t3", true); A.toggleRoundN({ dataset: { fam: f.id, round: 5, day: 3 } }); closeRoundModal();
      const n = newFamily("Nowa", 1); S.families.push(n); f.status = "todo"; curFam = f.id; A.finishFamily(); go("tree");
      return { col, n: getFamilyBirthDays(f, 5).length, before: (renderRoundSquare(n, 4).match(/#e0a640/g) || []).length };
    });
    await p.waitForTimeout(500);
    ok(r.col === 1, "odznaczenie jednych studiów zostawia tok drugich"); ok(r.n === 0, "narodziny z własnego zadania da się usunąć w Porównaniu");
    ok(r.before === 0, "nowa rodzina nie ma rozegranych rund sprzed dodania");
    ok(p.errors.length === 0, "bez błędów" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }
  console.log("Formularze, „Wstecz”, kopie i liczniki (przegląd 22.12.2026)");
  {
    await setServer({ round: 3, families: [fam("A", { status: "done" }), fam("B")], sims: [simO("a", { fam: "fA", asp: "" }), simO("k", { fam: "fA", age: "Dziecko", dead: true })] });
    const p = await page(); let answer = true; p.removeAllListeners("dialog"); p.on("dialog", d => { p.dialogs.push(d.message()); answer ? d.accept() : d.dismiss(); });
    const has = s => p.locator(s).count(), back = async () => { await p.evaluate(() => history.back()); await p.waitForTimeout(150); };
    await p.evaluate(() => simSheet(sim("a")));
    ok(!(await p.isVisible("#sCause")), "pola śmierci ukryte u żywego Sima");
    await p.check("#sDead"); ok(await p.isVisible("#sCause") && await p.inputValue("#sRound") === "3", "pola śmierci po zaznaczeniu, z bieżącą rundą");
    await p.fill("#sRound", "99"); await p.click("form[data-form=sim] .btn.primary"); ok(await has("form[data-form=sim]") === 1 && await p.evaluate(() => !sim("a").dead), "śmierć w przyszłej rundzie odrzucona");
    answer = false; await p.mouse.click(5, 5); ok(p.dialogs.length === 1 && await has("form[data-form=sim]") === 1, "dotknięcie tła pyta i nie gubi wpisanych danych");
    await back(); ok(p.dialogs.length === 2 && await has("form[data-form=sim]") === 1, "„Wstecz” też pyta");
    await p.uncheck("#sDead"); await p.click("form[data-form=sim] .btn.primary"); ok(await p.evaluate(() => sim("a").asp === "" && !sim("a").dead) && await has(".sheetBg") === 0, "zapis nie zmienia pustej aspiracji");
    await p.evaluate(() => simSheet(sim("a"))); await p.mouse.click(5, 5); ok(p.dialogs.length === 2 && await has(".sheetBg") === 0, "nietknięty formularz zamyka się bez pytania");
    // Wstecz
    await p.click("nav button[data-v=compare]"); await p.locator(".cmpFamBtn").first().click(); await p.locator("[data-act=editFamily]").click();
    const v = []; for (let i = 0; i < 3; i++) { await back(); v.push(await p.evaluate(() => view + document.querySelectorAll(".sheetBg").length)); }
    ok(v.join() === "family0,compare0,home0" && await p.evaluate(() => !(history.state && history.state.d)), "„Wstecz”: formularz → karta → Porównanie → karuzela → " + v.join());
    await p.click("nav button[data-v=compare]"); await p.locator(".cmpSqBtn").first().click(); await back();
    ok(await has("#roundSheet") === 0, "„Wstecz” zamyka okno rundy (szybko)");
    await p.click("nav button[data-v=tree]"); await p.waitForTimeout(100); await p.click("nav button[data-v=home]"); await p.waitForTimeout(200);
    ok(await p.evaluate(() => !(history.state && history.state.d)), "powrót przyciskiem nie zostawia zbędnych wpisów — kolejne „Wstecz” od razu wychodzi");
    await p.click("nav button[data-v=compare]"); await p.locator(".cmpSqBtn").first().click(); await p.waitForTimeout(100); await back();
    ok(await has("#roundSheet") === 0 && await p.evaluate(() => view) === "compare", "„Wstecz” zamyka okno rundy");
    // Liczniki
    ok(await p.evaluate(() => { const g = f => (renderRoundSquare(f, 3).match(/#e0a640/g) || []).length; return g(fam("fB")) === 0 && g(fam("fA")) === 4; }), "nierozpoczęta rodzina ma 0 rozegranych dni");
    ok(await p.evaluate(() => { markDay(fam("fA"), "births", 3, 1, true); openRoundModal("fA", 3); const t = $("#roundSheet").innerText; closeRoundModal(); return !/Dzieci w rodzinie/.test(t); }), "zmarłe dzieci poza listą dzieci");
    // Koniec rundy, studia, usuwanie
    await p.evaluate(() => { startCollege(fam("fA"), 3, 2); markDay(fam("fA"), "colleges", 3, 2, true); fam("fB").status = "done"; go("home"); });
    ok(await has(".badge-s") === 1, "S na karuzeli w rundzie pójścia na studia");
    await p.click("[data-act=endRound]"); ok(await p.evaluate(() => S.round) === 3, "koniec rundy można anulować");
    answer = true; await p.click("[data-act=endRound]"); ok(await p.evaluate(() => S.round) === 4 && await has(".badge-s") === 0 && await has(".ring-college") === 1, "w kolejnej rundzie bez fałszywego S, tok studiów widoczny");
    await p.evaluate(() => { const c = { dataset: { confirm: "1" } }; editing = sim("a"); A.delSim(c); curFam = "fA"; A.delFamily(c); }); await p.waitForTimeout(400);
    const bk = await p.evaluate(async () => (await idbGet("backups")).map(b => [b.why, b.round, b.state.sims.length, b.state.families.length].join("/")));
    ok(bk.length === 3 && bk[2] === "przed zakończeniem rundy 3/3/2/2" && bk[1].endsWith("4/2/2") && bk[0].endsWith("4/1/2"), "kopie przed końcem rundy i usunięciami → " + bk.join("; "));
    // Niewysłane zmiany
    await p.waitForTimeout(1800); ok(!(await p.isVisible("#syncChip")), "bez ostrzeżenia, gdy wszystko wysłane");
    await p.route("**/api/state", r => r.request().method() === "PUT" ? r.fulfill({ status: 500, body: "{}" }) : r.continue());
    await p.evaluate(() => { S.hood = "z"; save(0); }); await p.waitForTimeout(700); ok(await p.isVisible("#syncChip"), "nieudana wysyłka → widoczne ostrzeżenie");
    await p.click("#syncChip"); ok((await p.innerText("#syncInfo")).includes("Serwer nie przyjął"), "opis w Notatniku");
    await p.unroute("**/api/state"); await p.click("#syncNow"); await p.waitForTimeout(500);
    ok(!(await p.isVisible("#syncChip")) && (await p.innerText("#syncInfo")).startsWith("✓") && (await api("GET")).body.state.hood === "z", "„Wyślij teraz” wysyła i czyści ostrzeżenie");
    ok(p.errors.filter(e => !/status of 500/.test(e)).length === 0, "bez błędów" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }
  console.log("Logika gry i rodziny (przegląd 22.12.2026, cz. 2)");
  {
    await setServer({ round: 2, families: [fam("A", { tasks: [{ id: "tn", t: "Narodziny" }] }), fam("B", { status: "done", day: 2 })], sims: [
      simO("ma", { gender: "K" }), simO("br", { gender: "M" }), simO("si", { gender: "K", parents: ["ma", ""] }), simO("maz", { gender: "M", parents: ["ma", ""], spouse: "zona" }), simO("zona", { gender: "K", spouse: "maz" }),
      simO("syn", { gender: "M", parents: ["si", ""], age: "Niemowlę" }), simO("obcy", { gender: "M" })] });
    const p = await page(); let answer = false; p.removeAllListeners("dialog"); p.on("dialog", d => { p.dialogs.push(d.message()); answer ? d.accept() : d.dismiss(); });
    const n = () => p.dialogs.length;
    ok(await p.evaluate(() => { const t = s => [isBirthTask({ t: s }), isCollegeTask({ t: s })].map(Number).join(""); return ["Narodziny", "narodziny Ani", "Ciąża", "👶 Poród Ewy", "Studia", "Studia Jana", "Pójście na studia"].map(t).join() === "10,10,10,10,01,01,01" && ["Skończyć studia", "Oszczędzać na studia", "Prezent na narodziny", "Urodziny", "Studiaż"].every(s => t(s) === "00"); }), "zdarzenia tylko z zadań zaczynających się od słowa");
    ok(await p.evaluate(() => kinship("syn", "zona").t === "siostrzeniec współmałżonka" && kinship("syn", "maz").t === "siostrzeniec"), "siostrzeniec współmałżonka");
    ok(await p.evaluate(() => AGES.map(older).join()) === "Dorosły,Dorosły,Dorosły,Dorosły,Senior,Senior", "wiek podpowiadany dla rodziców");
    // Ostrzeżenia
    const edit = async (id, f) => { await p.evaluate(i => simSheet(sim(i)), id); for (const [k, v] of Object.entries(f)) await p.selectOption(k, v); const b = n(); await p.click("form[data-form=sim] .btn.primary"); const r = { asked: n() - b, open: await p.locator("form[data-form=sim]").count() }; await p.evaluate(() => closeSheet()); return r; };
    let r = await edit("si", { "#sSpouse": "maz" }); ok(r.asked === 1 && r.open === 1 && await p.evaluate(() => sim("maz").spouse === "zona"), "ślub z bratem: pytanie, odmowa nic nie zmienia");
    r = await edit("obcy", { "#sP1": "syn", "#sSpouse": "syn" }); ok(r.asked === 1 && /na rodzica[\s\S]*na małżeństwo/.test(p.dialogs.at(-1)), "niemowlę jako rodzic i małżonek: jedno wspólne pytanie");
    r = await edit("maz", {}); ok(r.asked === 0 && r.open === 0, "zapis bez zmian relacji nie pyta");
    r = await edit("si", { "#sSpouse": "obcy", "#sP2": "br" }); ok(r.asked === 0 && await p.evaluate(() => sim("si").spouse === "obcy"), "zwykły ślub i rodzic bez pytania");
    await p.evaluate(() => { treeSel = "zona"; go("tree"); relSheet("child"); }); await p.selectOption("#rWho", "br"); await p.selectOption("#rP2", "maz"); await p.click("form[data-form=fe] .btn.primary"); ok(n() === 2, "dorosłe dziecko dorosłego rodzica bez pytania");
    await p.evaluate(() => { treeSel = "br"; relSheet("partner"); }); await p.selectOption("#rWho", "maz"); answer = true; await p.click("form[data-form=fe] .btn.primary"); ok(n() === 3 && await p.evaluate(() => sim("br").spouse === "maz"), "drzewo: po potwierdzeniu relacja zapisana");
    // Tura, dni, status
    ok(await p.evaluate(() => fam("fB").day) === 4, "zrobiona rodzina zawsze ma dzień 4");
    await p.evaluate(() => { curFam = "fA"; go("family"); const t = fam("fA").tasks.find(isBirthTask); const e = $(`input[data-id="${t.id}"]`); e.checked = true; A.toggleTask(e); });
    ok(await p.evaluate(() => fam("fA").status) === "prog", "zaznaczenie zadania rozpoczyna turę");
    await p.click('[data-act=setDay][data-v="3"]'); await p.click('[data-act=setStatus][data-v="done"]'); await p.click('[data-act=setDay][data-v="2"]'); await p.fill("#note", "z dnia 2");
    ok(await p.evaluate(() => { const f = fam("fA"); return f.status === "done" && f.day === 4 && f.notes["2-2"] === "z dnia 2" && $("#note").value === "z dnia 2"; }), "po zakończeniu tury można czytać i pisać notatki innych dni bez cofania postępu");
    await p.click('[data-act=setStatus][data-v="todo"]'); ok(await p.evaluate(() => fam("fA").day) === 1, "„Do zrobienia” wraca do dnia 1");
    // Usuwanie zaznaczonego zadania
    const del = () => p.evaluate(() => { const f = fam("fA"); A.delTask({ dataset: { id: f.tasks.find(isBirthTask).id } }); return getFamilyBirthDays(f, 2).length; });
    answer = false; ok(await del() === 1, "usunięcie zadania z zachowaniem zapisu narodzin");
    await p.evaluate(() => { const f = fam("fA"); f.births = {}; f.tasks.push({ id: "nn", t: "Narodziny", done: true, day: 1 }); markDay(f, "births", 2, 1, true); }); answer = true; ok(await del() === 0, "usunięcie zadania razem z zapisem narodzin");
    // Przyszłe rundy
    await p.evaluate(() => openRoundModal("fA", 3)); ok(await p.locator("#roundSheet [data-act^=toggleRound]:not([disabled])").count() === 0, "przyszła runda: bez dodawania zdarzeń");
    ok(await p.evaluate(() => { A.toggleRoundN({ dataset: { fam: "fA", round: 3, day: 1 } }); closeRoundModal(); const f = fam("fA"); A.toggleRoundN({ dataset: { fam: "fA", round: 2, day: 3 } }); closeRoundModal(); return !f.births[3] && f.status === "prog" && f.day === 3; }), "zdarzenie w bieżącej rundzie przesuwa turę do tego dnia");
    ok(p.errors.length === 0, "bez błędów" + (p.errors.length ? ": " + p.errors.join(" | ") : ""));
    await p.context().close();
  }
} finally {
  await browser.close(); server.close();
}
console.log(failed ? `\n${failed} test(y) nie przeszły` : "\nWszystkie testy przeszły");
process.exit(failed ? 1 : 0);
