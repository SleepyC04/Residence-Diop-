// The check to run before every release, whatever was changed (also when only Cigale changed):
//
//   node tests/check.js            checks index.html of this folder
//   node tests/check.js old.html   checks another copy of the app
//
// It opens the app in a real browser, on a phone and on a tablet, and does with the keyboard and the taps what the
// hotel does all day: a new booking, a changed booking, a check-in, a payment, closing a bill. It ends with "ALL OK"
// or lists what failed (exit code 1). Nothing leaves the computer: no internet, no server, made-up data.
// Needs Playwright with Chromium (already there in Claude's cloud sessions).
const { chromium } = require("playwright"),
  fs = require("fs"),
  path = require("path");
const FILE = process.argv[2] || path.join(__dirname, "..", "index.html"),
  HTML = fs.readFileSync(FILE, "utf8"),
  NOW = new Date("2027-01-21T18:20:00Z"),
  SCREENS = { phone: [390, 844], tablet: [1180, 820] };
let bad = 0,
  done = 0;
const lines = [];
const ok = (who, what, cond, got) => {
  done++;
  if (!cond) bad++;
  lines.push(
    (cond ? "ok    " : "FAIL  ") + who + ": " + what + (cond ? "" : " (got " + JSON.stringify(got) + ")"),
  );
};

// Two fields marked the same way: the first one takes what is typed in the other (this is what broke bookings in v123)
function markers() {
  const a = HTML.indexOf('document.addEventListener("change"'),
    s = HTML.slice(a, HTML.indexOf("\n});", a)),
    n = {};
  for (const m of s.matchAll(/^ {2}if \(d\.(\w+) !== undefined/gm)) n[m[1]] = (n[m[1]] || 0) + 1;
  const two = Object.keys(n).filter((k) => n[k] > 1);
  ok("code", "each data- marker is read in one place", Object.keys(n).length > 5 && !two.length, two);
}

async function open(b, size, role) {
  const c = await b.newContext({
      viewport: { width: size[0], height: size[1] },
      hasTouch: true,
      locale: "fr-FR",
      timezoneId: "Africa/Conakry",
      serviceWorkers: "block",
    }),
    p = await c.newPage();
  p.setDefaultTimeout(4000);
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  await p.clock.install({ time: NOW });
  await p.route("**/*", (r) => {
    const u = r.request().url();
    if (u === "http://check.local/") return r.fulfill({ contentType: "text/html", body: HTML });
    if (u.includes("supabase-js"))
      return r.fulfill({
        contentType: "text/javascript",
        body: "window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}}}})}",
      });
    return r.abort();
  });
  await p.goto("http://check.local/");
  await p.clock.runFor(1000);
  await p.evaluate((role) => {
    S = JSON.parse(DEF);
    Object.assign(S.cfg, { name: "Hôtel Essai", lang: "fr", till: "AW", seen: 1 });
    S.menu = [
      { n: "Poulet", p: 90000, t: 1, c: "Plats", a: 1 },
      { n: "Eau", p: 10000, t: 1, c: "Boissons", a: 1 },
    ];
    S.cats = ["Plats", "Boissons"];
    S.rooms = ["1", "2", "3", "4"].map((n) => ({ n, r: 550847, ttc: 660000 }));
    S.cloud = {
      co: "demo",
      coName: S.cfg.name,
      role,
      name: "Awa",
      uid: "u1",
      lp: "",
      h: {},
      add: ["cigale"],
      sub: { pu: "2027-12-31", pl: "12m" },
    };
    S.cig = { start: "2027-01-01", open: { cash: 1000000, om: 0, momo: 0, bank: 0 } };
    SES = { name: "Awa", role, uid: "u1" };
    localStorage.setItem(KEY + "-seenv", APPV);
    // what the browser really kept, not only what is on the screen
    window.kept = () => JSON.parse(localStorage.getItem(KEY));
    V = "tabs";
    R();
  }, role);
  await p.clock.runFor(500);
  return p;
}
// more than 0.6 s: Colony ignores a second tap that comes too fast after "Clôturer"
const wait = (p) => p.clock.runFor(700);
const tap = async (p, sel) => {
  await p.locator(sel).first().click();
  await wait(p);
};
// types like a person: the box is emptied, filled with the keyboard, then left
async function type(p, sel, v) {
  const l = p.locator(sel).first();
  if (/^\d{4}-/.test(v)) await l.fill(v);
  else {
    await l.fill("");
    await l.pressSequentially(v);
  }
  await l.blur();
  await wait(p);
}
const go = (p, v) =>
  p.evaluate((v) => {
    V = v;
    R();
  }, v);
const books = (p) =>
  p.evaluate(() => kept().books.map((z) => [z.room, z.name, z.from, z.to, z.ttc, z.persons].join(" | ")));

async function bookings(p, who, role) {
  await go(p, "res");
  await tap(p, "main [data-a=bnew]");
  await type(p, "[data-bk=name]", "Total Énergies");
  await type(p, "[data-bk=from]", "2027-01-21");
  await type(p, "[data-bk=to]", "2027-01-23");
  await type(p, "[data-bk=ttc]", "650000");
  await type(p, "[data-bk=persons]", "2");
  for (const r of ["1", "2"])
    if (!(await p.evaluate((r) => BK.rooms.includes(r), r))) await tap(p, `[data-a=bkt][data-r="${r}"]`);
  for (const r of await p.evaluate(() => BK.rooms.filter((r) => r > "2")))
    await tap(p, `[data-a=bkt][data-r="${r}"]`);
  ok(
    who,
    "the name stays while rooms are chosen",
    (await p.inputValue("[data-bk=name]")) === "Total Énergies",
  );
  await tap(p, "[data-a=bsave]");
  let l = await books(p);
  ok(
    who,
    "new booking of two rooms saved",
    l.sort().join() ===
      ["1", "2"].map((r) => r + " | Total Énergies | 2027-01-21 | 2027-01-23 | 650000 | 2").join(),
    l,
  );
  if (role === "rooms") return;
  await p.evaluate(() => {
    BK = { ...S.books.find((z) => z.room === "2"), cd: 0 };
    V = "book";
    R();
  });
  await type(p, "[data-bk=name]", "Société Minière");
  await type(p, "[data-bk=to]", "2027-01-24");
  await type(p, "[data-bk=ttc]", "700000");
  await type(p, "[data-bk=persons]", "1");
  await p.locator("[data-bk=room]").selectOption("3");
  await wait(p);
  await tap(p, "[data-a=bsave]");
  l = (await books(p)).filter((z) => z[0] !== "1");
  ok(
    who,
    "changed booking saved (name, dates, price, room)",
    l.join() === "3 | Société Minière | 2027-01-21 | 2027-01-24 | 700000 | 1",
    l,
  );
}

const cur = (p) => p.evaluate(() => (kept().tabs.find((z) => z.id === CUR) || {}).pays || []);
// pays part of the open bill in Orange Money, then the rest in cash, and closes it
async function payClose(p, who, what) {
  const tot = await p.evaluate(() => calc(tab()).tot);
  await tap(p, "[data-ui=pm][data-v=om]");
  await type(p, "#pa", "60000");
  await tap(p, "[data-a=ap]");
  let l = await cur(p);
  ok(who, what + ", payment in Orange Money saved", l.length === 1 && l[0].m === "om" && l[0].a === 60000, l);
  await tap(p, "[data-ui=pm][data-v=cash]");
  await type(p, "#pa", String(tot - 60000));
  await tap(p, "[data-a=ap]");
  l = await cur(p);
  ok(who, what + ", rest paid in cash", l.length === 2 && l[1].m === "cash" && l[1].a === tot - 60000, l);
  const id = await p.evaluate(() => CUR);
  await tap(p, "[data-a=close]:not([data-ok])");
  await tap(p, "[data-a=close][data-ok]");
  const r = await p.evaluate((id) => {
    const k = kept(),
      z = k.rec.find((q) => q.id === id);
    return {
      left: k.tabs.some((q) => q.id === id),
      no: z && z.no,
      tot: z && z.snap.tot,
      n: z && z.pays.length,
    };
  }, id);
  ok(who, what + " closed, receipt made", !r.left && !!r.no && r.tot === tot && r.n === 2, {
    ...r,
    want: tot,
  });
  await p.evaluate(() => {
    const e = document.querySelector("#rc .rcx");
    if (e) e.click();
  });
  await wait(p);
}

async function table(p, who, role) {
  await go(p, "tabs");
  await tap(p, "main [data-a=nb]");
  await type(p, "main [data-f=label]", "Table 9");
  await tap(p, 'main [data-a=add][data-i="0"]');
  await tap(p, 'main [data-a=add][data-i="1"]');
  const x = await p.evaluate(() => {
    const z = kept().tabs.find((q) => q.id === CUR);
    return z && [z.label, z.items.length, calc(z).tot];
  });
  ok(who, "new note with two items saved", !!x && x[0] === "Table 9" && x[1] === 2 && x[2] >= 100000, x);
  // Bar supervisor: an item hit twice is taken off and written down; the barman has no button for it
  if (role === "bar") ok(who, "no button to take an item off", !(await p.locator("main [data-a=m]").count()));
  if (role === "barsup") {
    await tap(p, 'main [data-a=add][data-i="1"]');
    await tap(p, 'main .row:has-text("Eau") [data-a=m]');
    const r = await p.evaluate(() => {
      const z = kept().tabs.find((q) => q.id === CUR);
      return [z.items.find((l) => l.n === "Eau").q, (z.rmv || []).map((q) => q.by + q.l.q + q.l.n).join()];
    });
    ok(who, "an item hit twice taken off and written down", r.join("|") === "1|Awa1Eau", r);
  }
  await payClose(p, who, "table");
}

async function room(p, who) {
  await p.evaluate(() => {
    BK = { ...S.books.find((z) => z.room === "1"), cd: 0 };
    V = "book";
    R();
  });
  await tap(p, "[data-a=bci]");
  const x = await p.evaluate(() => {
    const z = kept().tabs.find((q) => q.id === CUR);
    return z && [z.type, z.label, z.guest, calc(z).tot];
  });
  ok(
    who,
    "check-in opens the room's bill",
    !!x && x[0] === "room" && x[1] === "1" && x[2] === "Total Énergies" && x[3] === 1300000,
    x,
  );
  await payClose(p, who, "room");
}

// A guest joins another one in a room during the stay: the tourist tax follows from that night, the room price stays
async function guests(p, who) {
  await p.evaluate(() => {
    S.tabs.push({
      ...{ id: "tpers", type: "room", label: "4", guest: "Sogela", persons: 1, nights: 1, ttc: 650000 },
      ...{
        rate: netFromTtc(650000, 1),
        ar: "2027-01-18",
        out: "2027-01-23",
        fx: 1,
        nm: 1,
        items: [],
        pays: [],
      },
    });
    CUR = "tpers";
    V = "tab";
    STAYO = { id: "tpers", o: true };
    R();
  });
  const see = () =>
    p.evaluate(() => {
      const z = kept().tabs.find((q) => q.id === "tpers"),
        c = calc(z);
      return [
        c.ls
          .filter((l) => l.tour)
          .map((l) => l.q)
          .join(""),
        c.tot,
        z.rate === netFromTtc(650000, 1),
      ].join();
    });
  await tap(p, "main [data-a=pcopen]");
  await tap(p, "main [data-a=pcstep][data-i='1']");
  await tap(p, "main [data-a=pcok]");
  ok(
    who,
    "one more guest from tonight, tourist tax from tonight only",
    (await see()) === "11122,3270000,true",
    await see(),
  );
  await tap(p, "main [data-a=pcdel]");
  ok(who, "the change taken off again", (await see()) === "11111,3250000,true", await see());
  await type(p, "main [data-f=persons]", "2");
  ok(
    who,
    "a number typed during the stay asks from which night",
    (await see()) === "11111,3250000,true",
    await see(),
  );
  await tap(p, "main [data-a=pcok]");
  ok(who, "and counts from tonight", (await see()) === "11122,3270000,true", await see());
  await p.evaluate(() => {
    S.tabs = S.tabs.filter((z) => z.id !== "tpers");
    save();
  });
}

// Réglages › Clôture d'une journée: the date picked is the one that closes
// the day guests leave: a corrected name reaches the open bill, and two rooms still go on one bill (Ken, 31/12/2026)
async function leaving(p, who) {
  await p.evaluate(() => {
    window.k0 = { books: S.books, tabs: S.tabs };
    const st = { from: "2027-01-19", ttc: 650000, persons: 1 };
    S.books = [
      { ...st, id: "lv1", room: "1", name: "Binta", to: "2027-01-20", st: "" },
      { ...st, id: "lv2", room: "2", name: "Sogela - Binta", to: "2027-01-21", st: "" },
    ];
    S.tabs = [];
    S.books.forEach((b) => openAccount(b.room, b));
    save();
    BK = { ...S.books[0], cd: 0 };
    V = "book";
    R();
  });
  await type(p, "[data-bk=name]", "Sogela");
  await tap(p, "[data-a=bsave]");
  const nm = await p.evaluate(() => kept().tabs.map((x) => x.label + x.guest));
  ok(
    who,
    "name corrected after check-out, on the open bill too",
    nm.join() === "1Sogela,2Sogela - Binta",
    nm,
  );
  await p.evaluate(() => {
    S.tabs[0].guest = "Autre";
    BK = { ...S.books[0], cd: 0 };
    V = "book";
    R();
  });
  await tap(p, "[data-a=bkgp]");
  await tap(p, '[data-a=bkga][data-b="lv2"]');
  const l = await p.evaluate(() => kept().tabs.map((x) => [x.label, x.guest, !!x.into, calc(x).tot]));
  ok(
    who,
    "two rooms on one bill on the day they leave, with the bookings' names",
    JSON.stringify(l) === '[["1","Sogela",true,0],["2","Sogela - Binta",false,1950000]]',
    l,
  );
  const h = await p.evaluate(() => recHtml(noteOf(S.tabs.find((x) => !x.into))));
  ok(who, "that bill shows both rooms and the whole stay", /2 \+ 1<.*19\/01\/2027 → 21\/01\/2027/.test(h), h);
  await p.evaluate(() => {
    Object.assign(S, k0);
    BK = null;
    save();
  });
}

async function closeDay(p, who) {
  await go(p, "set");
  await p.evaluate(() => {
    const e = document.querySelector("main [data-a=cday]");
    e.closest(".card").querySelector("input[type=date]").setAttribute("data-test", "day");
  });
  await p.locator("[data-test=day]").evaluate((e) => {
    e.value = "2027-01-15";
    e.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await wait(p);
  await p.evaluate(() => document.querySelector("main [data-a=cday]").click());
  await wait(p);
  const l = await p.evaluate(() => kept().closed.map((z) => z.d));
  ok(who, "the day picked in Réglages is the one closed", l.join() === "2027-01-15", l);
}

// Rapports › Sauvegarde du jour: the files written in the folder chosen, and a photo that does not come is said
async function backup(p, who) {
  await p.evaluate(() => {
    const dir = (o) => ({
      name: "RD - Filing",
      getDirectoryHandle: async (n) => (o[n + "/"] ? dir(o[n + "/"]) : dir((o[n + "/"] = {}))),
      getFileHandle: async (n) => ({
        createWritable: async () => ({ write: async (b) => (o[n] = b), close: async () => {} }),
        getFile: async () => o[n],
      }),
    });
    window.disk = {};
    window.showDirectoryPicker = async () => dir(disk);
    window.lost = 0;
    sb.storage = {
      from: () => ({
        list: async () => (lost ? { error: { message: "x" } } : { data: [] }),
      }),
    };
    $("rc").style.display = "none";
    SBK.d = iso(new Date(S.rec[0].ts));
  });
  const go1 = async () => {
    await go(p, "rep");
    await p.click("[data-a=sbkgo]");
    for (let i = 0; i < 40 && (await p.evaluate(() => SBK.run || !SBK.res)); i++) await p.clock.runFor(500);
    return p.evaluate(async () => ({
      f: Object.keys(disk["2027-01/"] || {}).map((k) => k.replace(/^\S+ /, "")),
      n: SBK.res.n,
      want: S.rec.filter((r) => iso(new Date(r.ts)) === SBK.d).length,
      miss: SBK.res.miss,
      err: SBK.res.err,
      m: (bkMarks()[SBK.d] || {}).m,
      pdf: (await ((disk["2027-01/"] || {})[rdTag() + " " + SBK.d + ".pdf"] || new Blob()).text()).slice(
        0,
        5,
      ),
    }));
  };
  let r = await go1();
  ok(
    who,
    "daily backup: PDF, Excel and data in the folder, with every receipt",
    r.f.join() === "2027-01-21.pdf,2027-01-21.xlsx,2027-01 data.json" &&
      r.n > 0 &&
      r.n === r.want &&
      r.pdf === "%PDF-" &&
      !r.err,
    r,
  );
  await p.evaluate(() => (lost = 1));
  r = await go1();
  ok(
    who,
    "daily backup: slips that did not come are said, the day stays to do",
    r.miss.length > 0 && r.m === 1,
    r,
  );
}

// Cigale, every day: counting the cash, an expense, the same one again, the printed list, a locked month
async function cigale(p, who) {
  const tap = async (a, x) => {
      await p.click(`#app [data-a=${a}]${x || ""}`);
      await wait(p);
    },
    fill = (k, v) => p.fill(`#app [data-cg=${k}]`, v),
    exps = () => p.evaluate(() => (kept().exps || []).filter((e) => !e.ty).length),
    expense = async (d) => {
      await go(p, "cgday");
      await tap("cgn");
      await p.selectOption("#app [data-cg=cat]", "ingr");
      if (d) await fill("d", d);
      await fill("amt", "20000");
      await fill("payee", "Marché");
      await fill("ref", "1736");
      await tap("cgs");
    };
  await p.evaluate(() => {
    S.cig = { id: "cfg", start: "2026-12-01", open: { cash: 1000000 } };
    // the report opened by closing the day
    $("rc").style.display = "none";
  });
  await go(p, "cgday");
  const ex = await p.evaluate(() => cigPos(wday(), wday()).cash.fin);
  await p.fill("#cntv", String(ex - 5000));
  await tap("cgcts");
  const c = await p.evaluate(() => kept().exps.find((e) => e.ty === "cnt"));
  ok(who, "Cigale, the cash count is kept", !!c && c.v === ex - 5000 && c.ex === ex, c);
  ok(
    who,
    "Cigale, counting does not move the balance",
    (await p.evaluate(() => cigPos(wday(), wday()).cash.fin)) === ex,
  );
  await expense();
  ok(who, "Cigale, an expense is saved", (await exps()) === 1, await exps());
  await expense();
  ok(who, "Cigale, the same slip again is asked about", (await exps()) === 1, await exps());
  await tap("cgdq", "[data-v=x]");
  await go(p, "cig");
  await tap("cgpe");
  const l = await p.evaluate(() => ({
    n: document.querySelectorAll("#rb .xpb").length,
    tot: document.querySelector("#rb .net span:last-child").textContent,
    out: f(cgOuts(CP.from, CP.to).reduce((a, e) => a + e.amt, 0)),
  }));
  ok(who, "Cigale, the printed list of expenses has the page's total", l.n === 1 && l.tot === l.out, l);
  await p.click("#rc .rcx");
  await wait(p);
  // changed in January, an item planned every 3 months since November keeps its months
  await p.evaluate(() => {
    const e = {
      id: "pq3",
      ty: "pl",
      lb: "Trimestre",
      dir: "out",
      amt: 2000000,
      m: "bank",
      cat: "div",
      day: "",
    };
    S.exps.push({ ...e, rep: 3, mo: "2026-11", d: "2026-11-01", by: "Awa", at: new Date().toISOString() });
    CPL = cgPlEdit(S.exps.find((z) => z.id === "pq3"));
    CGBK = "cgmon";
    V = "cgpl";
    R();
  });
  await wait(p);
  await p.fill("#app [data-cp2=amt]", "3000000");
  await tap("cgps");
  const q3 = await p.evaluate(() => {
    const e = S.exps.find((z) => z.id === "pq3");
    return [e.amt, ...["2027-02", "2027-05", "2027-08", "2027-11"].filter((m) => cgPlOn(e, m))].join();
  });
  ok(
    who,
    "Cigale, every 3 months stays so when changed",
    q3 === "3000000,2027-02,2027-05,2027-08,2027-11",
    q3,
  );
  // the budget offers no month after its last one
  await p.evaluate(() => {
    S.exps.push({
      id: "bud2027-in-b_bar",
      ty: "bud",
      y: 2027,
      dir: "in",
      k: "b_bar",
      v: Array(12).fill(1e6),
    });
    V = "cgbud";
    BUD = bdOpen(null);
    R();
  });
  await wait(p);
  const lm = await p.locator("#bdafm option").evaluateAll((l) => l[l.length - 1].value);
  ok(who, "Budget, no month offered after the last budget", lm === "2027-12", lm);
  await p.evaluate(() => {
    S.exps = S.exps.filter((e) => e.id !== "pq3" && e.ty !== "bud");
    save();
  });
  await go(p, "cgrep");
  await tap("cglk", '[data-mo="2026-12"]');
  await tap("cglkg");
  await expense("2026-12-20");
  ok(who, "Cigale, nothing is added to a locked month", (await exps()) === 1, await exps());
}

// The screen turned to the guest: the bill, a WhatsApp number, how they will pay. The guest can't reach the rest of
// Colony, records no payment, and only reception takes the screen back (a long press, or its code)
async function guestScreen(p, who, role) {
  await p.evaluate((bar) => {
    S.cfg.omc = "759727";
    S.tabs.push({
      ...{ id: "tgs", type: bar ? "bar" : "room", label: bar ? "Table 3" : "4", guest: "M. Barry" },
      ...{ persons: 1, nights: 1, ttc: 650000, rate: netFromTtc(650000, 1) },
      ...{ ar: "2027-01-19", out: "2027-01-21", nm: 1, pays: [] },
      items: [
        { n: "Poulet", p: 90000, t: 1, q: 1, d: "2027-01-19", e: "g1" },
        { n: "Poulet", p: 90000, t: 1, q: 1, d: "2027-01-19", e: "g2" },
      ],
    });
    CUR = "tgs";
    V = "tab";
    save();
    R();
  }, role.startsWith("bar"));
  const x = () => p.evaluate(() => kept().tabs.find((z) => z.id === "tgs")),
    tot = await p.evaluate(() => calc(tab()).tot),
    num = (h) => +h.replace(/\D/g, "");
  await tap(p, "main [data-a=gs]");
  const amt = await p.locator("#gs .gsl .row:not(.tot):not(.mut) > span:last-child").allTextContents();
  ok(
    who,
    "guest screen, the lines add up to the total",
    amt.reduce((a, z) => a + num(z), 0) === tot && num(await p.textContent("#gs .gsa")) === tot,
    [amt, tot],
  );
  const free = await p.evaluate(
    () => [...document.body.children].filter((z) => z.id !== "gs" && !z.inert).length,
  );
  await p.keyboard.press("Control+k");
  ok(who, "guest screen, nothing else can be reached", !free && !(await p.locator("#fnd").isVisible()), free);
  await tap(p, "#gs [data-gs=ok]");
  ok(who, "guest screen, asks how they pay", (await p.locator("#gs .gse").count()) === 1);
  await tap(p, "#gs [data-gs=m][data-v=om]");
  await type(p, "#gs [data-gi=wa]", "62012");
  await tap(p, "#gs [data-gs=ok]");
  ok(who, "guest screen, a wrong number is refused", !(await x()).wa && !(await x()).gp);
  await type(p, "#gs [data-gi=wa]", "620 12 34 56");
  await tap(p, "#gs [data-gs=ok]");
  const g = await x();
  ok(
    who,
    "guest screen, number and choice kept, no payment recorded",
    g.wa === "224620123456" && g.gp.m === "om" && g.gp.a === tot && !g.pays.length,
    [g.wa, g.gp, g.pays],
  );
  ok(who, "guest screen, Orange Money code shown", (await p.textContent("#gs .gsc")) === "759727");
  // an order added meanwhile on another device: the guest is asked to check again
  await p.evaluate(() => {
    tab().items.push({ n: "Eau", p: 10000, t: 1, q: 1, d: "2027-01-21", e: "g3" });
    save();
    R();
  });
  ok(who, "guest screen, follows the bill", num(await p.textContent("#gs .gsa")) > tot);
  await tap(p, "#gs [data-gs=ok]");
  await tap(p, "#gs [data-gs=rec]");
  ok(who, "guest screen, a short tap on Réception does not open Colony", await p.locator("#gs").isVisible());
  const bx = await p.locator("#gs [data-gs=rec]").boundingBox();
  await p.mouse.move(bx.x + 20, bx.y + 20);
  await p.mouse.down();
  await p.clock.runFor(1700);
  await p.mouse.up();
  await wait(p);
  ok(
    who,
    "back to reception: the bill, with Orange Money ready",
    !(await p.locator("#gs").isVisible()) &&
      (await p.evaluate(() => V + CUR + $("pm").value + document.querySelectorAll("[inert]").length)) ===
        "tabtgsom0",
  );
  // the message for WhatsApp
  const u = await p.evaluate(() => {
    let r = "";
    const o = window.open;
    window.open = (z) => (r = z);
    document.querySelector("main [data-a=wts]").click();
    window.open = o;
    return [r, calc(tab()).tot];
  });
  const msg = decodeURIComponent(u[0].split("text=")[1] || "");
  ok(
    who,
    "WhatsApp opens on the guest's number with the bill",
    u[0].includes("phone=224620123456&") && msg.includes("2 × Poulet") && msg.includes("*Total : "),
    msg,
  );
  // with a code
  await p.evaluate(() => {
    S.cfg.gpin = "4821";
    R();
  });
  await tap(p, "main [data-a=gs]");
  await tap(p, "#gs [data-gs=rec]");
  for (const k of "1111") await tap(p, `#gs [data-gs=key][data-k="${k}"]`);
  ok(who, "guest screen, a wrong code is refused", await p.locator("#gs").isVisible());
  for (const k of "4821") await tap(p, `#gs [data-gs=key][data-k="${k}"]`);
  ok(who, "guest screen, reception's code takes the screen back", !(await p.locator("#gs").isVisible()));
  await p.evaluate(() => {
    S.tabs = S.tabs.filter((z) => z.id !== "tgs");
    S.cfg.gpin = S.cfg.omc = "";
    PAYD = null;
    V = "tabs";
    save();
    R();
  });
}

// a booking changed on another device: the message for the admins and for who cleans the rooms (who opens nothing with
// it and is not told about prices), nobody else
async function bookMsg(p, who, role) {
  await go(p, "res");
  const note = (k, x, y) =>
    p.evaluate(
      ([k, x, y]) => {
        S.cloud.lp = "2027-01-21T00:00:00Z";
        bkNote(k, x, y);
        R();
      },
      [k, x, y],
    );
  const B = {
      id: "bmsg",
      room: "3",
      name: "Mme Bah",
      from: "2027-01-21",
      to: "2027-01-22",
      ttc: 660000,
      by: "Ken",
    },
    see = () => p.locator("#bkn").isVisible();
  await note("mod", B, { ...B, ttc: 700000 });
  ok(who, "message for a price changed", (await see()) === (role === "admin"), await see());
  await p.evaluate(() => {
    S.bkn = [];
  });
  await note("new", null, B);
  ok(who, "message for a new booking", (await see()) === ["admin", "rooms"].includes(role), await see());
  if (role === "rooms") {
    ok(who, "the message opens nothing", !(await p.locator("#bknb").isVisible()));
    await tap(p, "main [data-a=cln]");
    ok(who, "the message stays while rooms are ticked", await see());
    await tap(p, "#bknx");
    ok(who, "the message closes", !(await see()));
  }
  await p.evaluate(() => {
    S.bkn = [];
    S.clean = {};
    S.cloud.lp = "";
    save();
    R();
  });
}

async function run(b, screen, role) {
  const who = screen + ", " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    // Cigale first: what it leaves behind must not disturb the till
    if (role === "admin")
      for (const v of ["cgday", "cgmon", "cgfut", "cgbud"]) {
        await go(p, v);
        await wait(p);
      }
    if (role !== "bar" && role !== "barsup") await bookings(p, who, role);
    if (role !== "rooms") await table(p, who, role);
    if (role !== "rooms") await guestScreen(p, who, role);
    if (role === "admin" || role === "staff") await room(p, who);
    if (role === "admin" || role === "staff") await guests(p, who);
    if (role === "admin" || role === "staff") await leaving(p, who);
    if (role === "admin") await backup(p, who);
    if (role === "admin") await closeDay(p, who);
    if (role === "admin") await cigale(p, who);
    await bookMsg(p, who, role);
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

(async () => {
  markers();
  const b = await chromium.launch(),
    jobs = Object.keys(SCREENS).flatMap((s) =>
      ["admin", "staff", "bar", "barsup", "rooms"].map((r) => [s, r]),
    );
  const next = async () => {
    for (let j; (j = jobs.shift());) await run(b, ...j);
  };
  await Promise.all([next(), next(), next()]);
  await b.close();
  console.log(lines.sort().join("\n"));
  console.log(bad ? `\n${bad} of ${done} checks FAILED: do not release` : `\nALL OK (${done} checks)`);
  process.exit(bad ? 1 : 0);
})();
