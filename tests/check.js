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

// Two functions with the same name: the browser keeps the last one without a word (a shop's crApply had replaced the
// hotel's, and changing a room did nothing any more)
function names() {
  const n = {};
  for (const m of HTML.matchAll(/^(?:async )?function (\w+)/gm)) n[m[1]] = (n[m[1]] || 0) + 1;
  const two = Object.keys(n).filter((k) => n[k] > 1);
  ok("code", "each function has its own name", Object.keys(n).length > 100 && !two.length, two);
}

async function open(b, size, role, init) {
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
  if (init) await p.addInitScript(init);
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
  if (/^\d{4}-|^\d\d:\d\d$/.test(v)) await l.fill(v);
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
// another app: the name at the top, then the list
const toApp = async (p, a) => {
  await tap(p, "#swp");
  await tap(p, `#mn [data-app=${a}]`);
};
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
  // one month on paper and in Excel, from Planned and from the month of the budget (v151)
  const xl = async (a) => (await Promise.all([p.waitForEvent("download"), tap(a)]))[0].suggestedFilename();
  const paper = async (a) => {
    await tap(a);
    await wait(p);
    const r = await p.evaluate(() => {
      const r = $("rb");
      return r.scrollWidth > r.clientWidth ? "too wide" : r.innerText;
    });
    await p.click("#clb");
    return r;
  };
  await go(p, "cgfut");
  const pm = await p.locator("[data-cgfm] option").nth(2).getAttribute("value");
  await p.selectOption("[data-cgfm]", pm);
  const pt = await p.evaluate((m) => [cgMoL(m), cgMoL(cgMoAdd(m, 1))], pm),
    p1 = await paper("cgfpr");
  ok(who, "Planned, one month printed", p1.includes(pt[0]) && !p1.includes(pt[1]), p1.slice(0, 200));
  const x1 = await xl("cgfx");
  ok(who, "Planned, one month in Excel", x1 === `cigale-prevu-${pm}.xlsx`, x1);
  await p.evaluate(() => {
    V = "cgbud";
    BUD = Object.assign(bdOpen(null), { y: 2027, i: 2, vw: "m" });
    R();
  });
  const p2 = await paper("cgbdpr");
  ok(who, "Budget, one month printed", p2.replace(/\s/g, "").includes("1000000"), p2.slice(0, 200));
  const x2 = await xl("cgbdxm");
  ok(who, "Budget, one month in Excel", x2 === "cigale-budget-2027-03.xlsx", x2);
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

// Grnier: an item linked to a dish, its sale, what the kitchen takes and a count
async function grenier(p, who) {
  await p.evaluate(() => {
    GRREL = true;
    S.cloud.add = ["cigale", "grenier"];
    S.gri = [];
    S.grm = [];
  });
  await go(p, "gr");
  await tap(p, "main [data-a=grnew]");
  await type(p, "[data-gr=n]", "Bouteille d’eau");
  await p.selectOption("[data-gr=un]", "btl");
  await type(p, "[data-gr=q0]", "24");
  await p.selectOption("[data-gr=lkm]", "Eau");
  await tap(p, "main [data-a=gris]");
  await p.clock.runFor(1000);
  await go(p, "tabs");
  await tap(p, "main [data-a=nb]");
  await tap(p, 'main [data-a=add][data-i="1"]');
  await tap(p, 'main [data-a=add][data-i="1"]');
  await go(p, "tabs");
  await toApp(p, "grenier");
  await tap(p, "main [data-a=grgo][data-v=grout]");
  await type(p, "[data-gr=who]", "Ali");
  await type(p, '[data-gr^="q:"]', "4");
  await tap(p, "main [data-a=grsv]");
  const left = () => p.evaluate(() => (kept(), (GRC = null), grLeft(S.gri[0].id)));
  ok(who, "Grnier, 24 less 2 sold and 4 taken", (await left()) === 18, await left());
  await tap(p, "nav [data-v=grcnt]");
  await type(p, '[data-gr^="q:"]', "17");
  await tap(p, "main [data-a=grsv]");
  const m = await p.evaluate(() => kept().grm.find((z) => z.ty === "cnt" && z.ls[0].q === 17));
  ok(who, "Grnier, the count says one is missing", (await left()) === 17 && !!m && m.ls[0].w === 18, m);
}

// A company in services and trade: a client, a quote, its invoice, a payment; nothing of a hotel on its screens
async function services(b, screen, role) {
  const who = screen + ", services, " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await p.evaluate(() => {
      Object.assign(S.cfg, { name: "Essai Services", btype: "svc", tvaAcct: 1, ttc: 0 });
      S.menu = JSON.parse(JSON.stringify(SVM));
      S.cats = SVC.slice();
      S.rooms = [];
      S.cloud.co = "essai";
      V = "tabs";
      R();
    });
    const nav = await p.evaluate(() =>
      [...document.querySelectorAll("nav > button")].filter((e) => e.offsetParent).map((e) => e.dataset.v),
    );
    ok(who, "clients in the menu, no bookings", nav.includes("cli") && !nav.includes("res"), nav);
    await p.locator("nav [data-v=cli]").click();
    await wait(p);
    await tap(p, "main [data-a=svcn]");
    await type(p, "[data-clf=n]", "Kaba BTP");
    await type(p, "[data-clf=nif]", "123456789");
    await type(p, "[data-clf=tel]", "620000000");
    await tap(p, "[data-a=svcs]");
    ok(
      who,
      "client saved",
      (await p.evaluate(() => kept().clis.map((c) => [c.n, c.nif, c.tel].join()))).join() ===
        "Kaba BTP,123456789,620000000",
    );
    await tap(p, "[data-a=svcq]");
    await type(p, "[data-qf=ob]", "Pose de deux climatiseurs");
    await type(p, "#svn", "Installation");
    await type(p, "#svq", "2");
    await type(p, "#svp", "500000");
    await tap(p, "[data-a=svl]");
    await tap(p, "[data-a=svqm] >> nth=2");
    let q = await p.evaluate(() => kept().quos.map((z) => [z.label, !!z.ci, z.items.length, calc(z).tot]));
    // (2 x 500 000 + 250 000) + 18 %
    ok(who, "quote saved with its lines and VAT", q.join() === "Kaba BTP,true,2,1475000", q);
    ok(who, "a quote is no sale and no debt", (await p.evaluate(() => cliOwed(S.clis[0]))) === 0);
    await tap(p, "[data-a=svqp]");
    const doc = await p.evaluate(() => $("rb").textContent);
    ok(
      who,
      "the printed quote names the client, the tax number and the subject",
      ["DEVIS", "Kaba BTP", "123456789", "climatiseurs", "1 475 000"].every((z) =>
        doc.replace(/[\u00a0\u202f]/g, " ").includes(z),
      ),
      doc.slice(0, 300),
    );
    const pdf = await p.evaluate(async () => {
      const u = new Uint8Array(await buildInvoicePdf(quoDoc(quo())).arrayBuffer());
      return Array.from(u, (c) => String.fromCharCode(c)).join("");
    });
    ok(
      who,
      "its PDF has a place to sign and no hotel words",
      /Bon pour accord/.test(pdf) && !/jour r/.test(pdf),
    );
    await p.click("#rc .rcx");
    await wait(p);
    await tap(p, "[data-a=svqi]");
    ok(
      who,
      "the accepted quote opens the client's bill",
      await p.evaluate(() => V === "tab" && tab().ci === S.clis[0].id && due(tab()) === 1475000),
    );
    if (role === "admin") {
      await tap(p, "main [data-a=ivgo]:not([data-ok])");
      await tap(p, "main [data-a=ivgo][data-ok]");
      const r = await p.evaluate(() => {
        const k = kept();
        return [k.tabs.length, k.rec.length, k.rec[0].inv, k.rec[0].cl.nif, invLeft(S.rec[0])];
      });
      ok(who, "invoice made, still to pay", r.join() === "0,1,1,123456789,1475000", r);
      ok(who, "the client owes the invoice", (await p.evaluate(() => cliOwed(S.clis[0]))) === 1475000);
      await tap(p, "#ipb");
      await type(p, "#ipa", "475000");
      await tap(p, "[data-a=ivsave]");
      ok(
        who,
        "part payment taken off what the client owes",
        (await p.evaluate(() => cliOwed(S.clis[0]))) === 1000000,
      );
      await p.evaluate(() => ($("rc").style.display = "none"));
      await go(p, "set");
      ok(
        who,
        "no partner of another company",
        !(await p.evaluate(() => /Fagan|Zenab/.test($("app").innerHTML))),
      );
      await p.evaluate(() => (SETG = "biz"));
      await go(p, "set");
      await tap(p, "main [data-a=pta]");
      await type(p, "[data-ptn]", "Associé Un");
      ok(
        who,
        "own partner saved with an account",
        await p.evaluate(
          () =>
            kept().cfg.ptn[0].n === "Associé Un" && assocs()[0].acc === "462001" && METS().includes("assoc"),
        ),
      );
    } else {
      const tot = await p.evaluate(() => Math.round(due(tab())));
      await type(p, "#pa", String(tot));
      // paid in full: closed at once
      await tap(p, "[data-a=ap]");
      ok(
        who,
        "paid at once, closed, nothing owed",
        await p.evaluate(() => kept().rec.length === 1 && cliOwed(S.clis[0]) === 0),
      );
    }
    ok(who, "the quote says invoiced", (await p.evaluate(() => quoSt(S.quos[0]))) === "inv");
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// A shop with the Grnier add-on: Colony sells (credit, invoice, delivery note), Grnier holds the stock and says what
// runs short, Cigale shows the sale; one stock underneath, and not the hotel's kitchen stock
async function store(b, screen, role) {
  const who = screen + ", Grnier store " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await p.evaluate(() => {
      Object.assign(S.cfg, { name: "Essai Magasin", btype: "shop", tvaDirect: 0, ttc: 1 });
      Object.assign(S, { menu: [], cats: [], rooms: [], prds: [], stks: [] });
      S.cloud.co = "essai";
      GRREL = true;
      S.cloud.add = ["cigale", "grenier"];
      S.clis = [{ id: "c1", n: "Hôtel Essai", wh: 1, at: "2027-01-01T08:00:00.000Z" }];
      const at = "2027-01-01T08:00:00.000Z";
      S.prds = [
        { id: "p1", n: "Oignons", u: "kg", p: 10000, p2: 8500, pc: 6000, min: 80, pkn: "sac", pkq: 25, at },
      ];
      S.stks = [{ id: "s1", ty: "cnt", at, by: "A", ls: [{ pid: "p1", q: 100, c: 6000 }] }];
      V = "tabs";
      R();
    });
    const nav = () =>
        p.evaluate(() =>
          [...document.querySelectorAll("nav > button")]
            .filter((e) => e.offsetParent)
            .map((e) => e.dataset.v)
            .join(),
        ),
      // what the list of the apps says beside Grnier
      low = async () => {
        await tap(p, "#swp");
        const n = await p.evaluate(
          () =>
            (document.querySelector("#mn [data-app=grenier] .bdg") || { textContent: "0" }).textContent.split(
              " ",
            )[0],
        );
        await p.keyboard.press("Escape");
        return n;
      },
      ad = role === "admin",
      menu = "tabs,cli,rec" + (ad ? ",rep,set" : "");
    ok(who, "Colony's menu has only its own pages", (await nav()) === menu, await nav());
    ok(who, "nothing runs short yet", (await low()) === "0", await low());
    await tap(p, "main [data-a=nb]");
    await tap(p, "[data-a=kpadd]");
    await p.selectOption("main [data-clp]", "c1");
    await wait(p);
    await tap(p, "[data-a=kppk]");
    await tap(p, "main [data-a=ivgo]:not([data-ok])");
    await tap(p, "main [data-a=ivgo][data-ok]");
    const r = await p.evaluate(() => [S.rec[0].snap.tot, invLeft(S.rec[0]), (KM = null) || kpS(S.prds[0]).q]);
    ok(who, "sold on credit, stock down", r[0] === r[1] && r[0] > 0 && r[2] === 100 - r[0] / 8500, r);
    const iv = await p.evaluate(() => $("rb").innerText);
    ok(who, "an invoice for the customer", /(FACTURE|INVOICE)/.test(iv) && /Hôtel Essai/.test(iv), iv);
    await p.click("#blb");
    await wait(p);
    const bl = await p.evaluate(() => $("rb").innerText);
    ok(
      who,
      "a delivery note with the quantities and no price",
      /(LIVRAISON|DELIVERY)/.test(bl) && /Oignons/.test(bl) && /kg/.test(bl) && !/8.500|GNF/.test(bl),
      bl,
    );
    await p.click("#rc .rcx");
    await wait(p);
    ok(who, "Colony says that something runs short", (await low()) === "1", await low());
    await toApp(p, "grenier");
    ok(
      who,
      "Grnier opens on the stock with its own menu",
      (await nav()) === (ad ? "gss,gsin,gscnt,gsord" : "gss,gsord") &&
        (await p.evaluate(() => /75/.test($("kpr").innerText) && !grOn())),
      await nav(),
    );
    await tap(p, "nav [data-v=gsord]");
    ok(who, "what to reorder", await p.evaluate(() => KP.v === "ord" && /Oignons/.test($("app").innerText)));
    if (ad) {
      await p.evaluate(() => ((KP.v = ""), R()));
      await tap(p, "main [data-a=kpin]");
      await p.evaluate(() => kpDl(S.prds[0]));
      await p.evaluate(() => R());
      await type(p, "[data-kpd=q]", "4");
      await type(p, "[data-kpd=c]", "150000");
      await tap(p, "[data-a=kpds]");
      await toApp(p, "colony");
      ok(who, "a delivery fills the stock again", (await low()) === "0", await low());
      await toApp(p, "grenier");
      await tap(p, "nav [data-v=gscnt]");
      await type(p, "[data-kpd=n]", "170");
      await tap(p, "[data-a=kpcs]");
      ok(who, "counted", (await p.evaluate(() => ((KM = null), kpS(S.prds[0]).q))) === 170);
      ok(
        who,
        "Cigale counts the sale once",
        await p.evaluate(() => {
          const d = wday();
          return cgSales(d, d).ttc === S.rec[0].snap.tot;
        }),
        await p.evaluate(() => cgSales(wday(), wday())),
      );
    }
    await toApp(p, "colony");
    ok(
      who,
      "back to the sales",
      await p.evaluate(() => V === "tabs" && !document.documentElement.classList.contains("gs")),
    );
    // the daily backup has the shop's words, and is the owner's only
    const bk = await p.evaluate(async () => {
      V = "rep";
      R();
      const c = $("sbk");
      if (!c) return "none";
      SBK.d = wday();
      const r = bkOn(SBK.d, () =>
        bkPdf(
          SBK.d,
          bkRecs(SBK.d).map((x) => [x, []]),
          [],
          [],
        ),
      );
      return [
        /réservation|chambre|booking|room/i.test(c.textContent),
        r.n > 2,
        (await r.blob.text()).slice(0, 5),
      ].join();
    });
    ok(who, "daily backup of a shop", bk === (ad ? "false,true,%PDF-" : "none"), bk);
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// Colony, Cigale and Grnier: three apps, each with its own menu. Only the one in use shows at the top, a tap on its name
// opens the list. A business without stock doesn't see Grnier; Résidence Diop keeps Colony | Cigale as they were
async function family(b, screen, role) {
  const who = screen + ", three apps " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    const start = (bt, co, add) =>
        p.evaluate(
          ([bt, co, add]) => {
            Object.assign(S.cfg, { name: "Essai", btype: bt, tvaDirect: 0, ttc: 1, grof: 0, md: {} });
            const at = "2027-01-01T08:00:00.000Z";
            Object.assign(S, { rec: [], tabs: [], prds: [], stks: [], exps: [] });
            S.cloud.co = co;
            S.cloud.add = add;
            S.cig = { id: "cfg", start: "2027-01-01", open: { cash: 500000, om: 0, bank: 1000000 } };
            if (bt === "shop") {
              S.prds = [{ id: "p1", n: "Savon", u: "pce", p: 10000, pc: 6000, min: 80, at }];
              S.stks = [{ id: "s1", ty: "cnt", at, by: "A", ls: [{ pid: "p1", q: 50, c: 6000 }] }];
            }
            KM = null;
            CUR = null;
            V = "tabs";
            R();
          },
          [bt, co, add],
        ),
      two = ["cigale", "grenier"],
      // the two names side by side of a company without Grnier
      apps = () =>
        p.evaluate(() =>
          [...document.querySelectorAll("#apps .apb")]
            .filter((e) => e.offsetParent)
            .map((e) => e.dataset.app)
            .join(),
        ),
      // the name at the top and the list it opens
      list = async () => {
        if (!(await p.locator("#swp").count())) return "none";
        const n = await p.evaluate(() => $("swp").querySelector("b").textContent.trim());
        await tap(p, "#swp");
        const l = await p.evaluate(() =>
          [...document.querySelectorAll("#mn .apl button")]
            .map((e) => e.innerText.replace(/\s+/g, " "))
            .join(),
        );
        await p.keyboard.press("Escape");
        return n + ": " + l;
      },
      ad = role === "admin",
      hd = ad ? "colony,cigale" : "",
      cg = ad ? "Cigale," : "",
      SOON = ad
        ? /^Colony: Colony,Cigale,Grnier (Bientôt|Coming soon)$/
        : /^Colony: Colony,Grnier (Bientôt|Coming soon)$/,
      sh = /^Colony: Colony,(Cigale,)?Grnier 1 (à racheter|to buy)$/;
    // Grnier "coming soon": its name in the list, greyed, and nothing of it opens, whatever the add-ons say
    for (const add of [["cigale"], two])
      for (const bt of ["shop", "resto", "hotel"]) {
        const of = ` in a ${bt}, add-ons ${add}`;
        await start(bt, "essai", add);
        ok(who, "coming soon" + of, SOON.test(await list()), await list());
        await tap(p, "#swp");
        ok(
          who,
          "no tap opens Grnier" + of,
          await p.evaluate(() => {
            const g = $("mn").querySelector(".soon");
            g.click();
            return (
              g.disabled &&
              !g.dataset.a &&
              !inGr() &&
              !inGs() &&
              !grOn() &&
              !isGre() &&
              !$("mn").querySelector("[data-app=grenier]")
            );
          }),
        );
        await p.keyboard.press("Escape");
        if (!ad) continue;
        await p.evaluate(() => ((V = "set"), R()));
        ok(
          who,
          "Settings say it is coming, with nothing to switch" + of,
          await p.evaluate(
            () =>
              /Bientôt|Coming soon/.test($("app").textContent) &&
              !document.querySelector("[data-a=cgfam], option[value=store]"),
          ),
        );
        if (bt !== "shop") continue;
        await tap(p, "nav [data-v=stk]");
        ok(
          who,
          "a shop keeps its stock in Colony" + of,
          await p.evaluate(() => V === "stk" && /Savon/.test($("app").textContent)),
        );
      }
    await start("hotel", await p.evaluate(() => RDCO), ["cigale"]);
    ok(
      who,
      "nothing announced at Résidence Diop",
      (await list()) === "none" && (await apps()) === hd,
      await list(),
    );
    await p.evaluate(() => (GRREL = true));
    await start("shop", "essai", two);
    ok(who, "the list, one product to buy", sh.test(await list()), await list());
    ok(who, "not three names side by side", (await apps()) === "", await apps());
    ok(
      who,
      "Escape gives the name back to the keyboard",
      await p.evaluate(() => document.activeElement.id === "swp"),
    );
    await toApp(p, "grenier");
    ok(
      who,
      "opens on the stock",
      await p.evaluate(() => inGs() && document.documentElement.classList.contains("gs")),
    );
    ok(who, "Grnier at the top", (await list()) === `Grnier: Colony,${cg}Grnier`, await list());
    if (ad) {
      await tap(p, "nav [data-v=gscnt]");
      await toApp(p, "cigale");
      ok(who, "Cigale with its own menu", await p.evaluate(() => V === "cgday" && inCig()));
      await toApp(p, "grenier");
      ok(who, "the count is still open", await p.evaluate(() => KP.v === "cnt"));
      await toApp(p, "colony");
      ok(who, "back in Colony where it was", await p.evaluate(() => V === "tabs"));
      await start("svc", "essai", two);
      ok(who, "no stock, no Grnier", (await list()) === "none" && (await apps()) === hd, await list());
      await p.evaluate(() => ((V = "set"), R()));
      await tap(p, "main [data-a=cgfam]");
      ok(
        who,
        "Grnier taken in Settings",
        /Grnier/.test(await list()) && (await p.evaluate(() => isShop())),
        await list(),
      );
    }
    for (const bt of ["resto", "hotel"]) {
      await start(bt, "essai", two);
      ok(who, "Grnier in a " + bt, (await list()) === `Colony: Colony,${cg}Grnier`, await list());
      await toApp(p, "grenier");
      await tap(p, "nav [data-v=grh]");
      await toApp(p, "colony");
      await toApp(p, "grenier");
      ok(who, "Grnier where it was in a " + bt, await p.evaluate(() => V === "grh"));
    }
    if (ad) {
      await p.evaluate(() => ((V = "set"), R()));
      await tap(p, "main [data-a=cgfam]");
      ok(who, "and can hide it", (await list()) === "none" && (await apps()) === hd, await list());
    }
    await start("hotel", await p.evaluate(() => RDCO), ["cigale"]);
    ok(
      who,
      "nothing of this at Résidence Diop",
      (await list()) === "none" && (await apps()) === hd,
      await list(),
    );
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// Shops with stock: products, a delivery by the carton, sales at both prices, credit, a cancelled receipt, a count
async function shop(b, screen, role) {
  const who = screen + ", shop " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await p.evaluate(() => {
      Object.assign(S.cfg, { name: "Essai Boutique", btype: "shop", tvaDirect: 0, ttc: 1 });
      S.menu = [];
      S.cats = [];
      S.rooms = [];
      S.cloud.co = "essai";
      S.clis = [{ id: "c1", n: "Salon Bah", wh: 1, at: "2027-01-01T08:00:00.000Z" }];
      V = "tabs";
      R();
    });
    const nav = () =>
        p.evaluate(() =>
          [...document.querySelectorAll("nav > button")]
            .filter((e) => e.offsetParent)
            .map((e) => e.dataset.v),
        ),
      q = (n) =>
        p.evaluate((n) => ((KM = null), [kpS(S.prds.find((z) => z.n === n)).q, S.stks.length].join()), n);
    ok(
      who,
      "stock in the menu",
      (await nav()).includes("stk") && !(await nav()).includes("res"),
      await nav(),
    );
    if (role === "admin") {
      await p.locator("nav [data-v=stk]").click();
      await wait(p);
      await tap(p, "main [data-a=kpnew]");
      for (const [k, v] of [
        ["n", "Savon"],
        ["c", "Soins"],
        ["p", "15 000"],
        ["p2", "12000"],
        ["q0", "10"],
        ["pc", "8000"],
        ["min", "5"],
      ])
        await type(p, `[data-kpp=${k}]`, v);
      await tap(p, "summary:has-text('Carton')");
      await p.selectOption("[data-kpp=pkn]", "ctn");
      await wait(p);
      await type(p, "[data-kpp=pkq]", "24");
      await tap(p, "[data-a=kpsv]:not([data-n])");
      ok(who, "product saved with its opening stock", (await q("Savon")) === "10,1", await q("Savon"));
      await tap(p, "main [data-a=kpin]");
      await type(p, "[data-kpd=q]", "2");
      await type(p, "[data-kpd=c]", "240000");
      await type(p, "[data-kpd=fr]", "48000");
      await tap(p, "[data-a=kpds]");
      // 10 at 8 000 and 48 at 10 000 + 1 000 of transport
      ok(
        who,
        "delivery of 2 cartons: 48 units, average cost with transport",
        await p.evaluate(() => kpS(S.prds[0]).q === 58 && Math.round(kpS(S.prds[0]).a) === 10483),
        await p.evaluate(() => kpS(S.prds[0])),
      );
    } else
      await p.evaluate(() => {
        S.prds = [
          {
            id: "p1",
            n: "Savon",
            c: "Soins",
            u: "pce",
            p: 15000,
            p2: 12000,
            min: 5,
            pc: 8000,
            pkn: "ctn",
            pkq: 24,
            at: "2027-01-01T08:00:00.000Z",
          },
        ];
        S.stks = [
          {
            id: "s1",
            ty: "cnt",
            at: "2027-01-01T08:00:00.000Z",
            by: "A",
            ls: [{ pid: "p1", q: 58, c: 8000 }],
          },
        ];
        save();
        R();
      });
    await p.locator("nav [data-v=tabs]").click();
    await wait(p);
    await tap(p, "main [data-a=nb]");
    await type(p, "#kpq", "sav");
    await tap(p, "[data-a=kpadd]");
    await tap(p, "[data-a=kpp]");
    ok(who, "retail price", (await p.evaluate(() => due(tab()))) === 30000);
    await type(p, "[data-kpl=p]", "14000");
    await tap(p, "main [data-a=ap]");
    let r = await p.evaluate(() => {
      const k = kept();
      return [k.tabs.length, k.rec.length, k.rec[0].snap.tot, k.rec[0].snap.ls[0].q, $("rc").style.display];
    });
    ok(who, "paid in full: receipt made at once, at the agreed price", r.join() === "0,1,28000,2,flex", r);
    ok(who, "stock down after the sale", (await q("Savon")).startsWith("56,"), await q("Savon"));
    await p.click("#rc .rcx");
    await wait(p);
    await tap(p, "main [data-a=nb]");
    await tap(p, "[data-a=kpadd]");
    ok(who, "no credit without a customer", (await p.locator("main [data-a=ivgo]").count()) === 0);
    await p.selectOption("main [data-clp]", "c1");
    await wait(p);
    ok(who, "wholesale customer, wholesale price", (await p.evaluate(() => due(tab()))) === 12000);
    await tap(p, "[data-a=kppk]");
    await type(p, "#pa", "88000");
    await tap(p, "main [data-a=ap]");
    await tap(p, "main [data-a=ivgo]:not([data-ok])");
    await tap(p, "main [data-a=ivgo][data-ok]");
    r = await p.evaluate(() => [S.rec[0].inv, S.rec[0].snap.tot, invLeft(S.rec[0]), cliOwed(S.clis[0])]);
    ok(who, "a carton sold on credit, part paid", r.join() === "1,288000,200000,200000", r);
    ok(who, "goods sold on credit left the stock", (await q("Savon")).startsWith("32,"), await q("Savon"));
    if (role === "admin") {
      await tap(p, "#ipb");
      await type(p, "#ipa", "50000");
      await tap(p, "[data-a=ivsave]");
      ok(who, "credit payment", (await p.evaluate(() => cliOwed(S.clis[0]))) === 150000);
      const d = await p.evaluate(() => kpFig(wday(), wday()));
      ok(who, "profit = sales less average cost", d.s === 316000 && Math.round(d.c) === 272552, d);
      await p.evaluate(() => show(S.rec[0]));
      await tap(p, "#vdb");
      await p.locator("main textarea, main input").last().fill("essai");
      await p.evaluate(() => (ER.reason = "essai"));
      await p.evaluate(() => document.querySelector("[data-a=vok]").click());
      await wait(p);
      ok(
        who,
        "a cancelled receipt puts the goods back",
        (await q("Savon")).startsWith("56,"),
        await q("Savon"),
      );
      await p.evaluate(() => ($("rc").style.display = "none"));
      await p.locator("nav [data-v=stk]").click();
      await wait(p);
      await tap(p, "main [data-a=kpcnt]");
      await type(p, "[data-kpd=n]", "50");
      await tap(p, "[data-a=kpcs]");
      ok(who, "the count sets the stock", (await q("Savon")).startsWith("50,"), await q("Savon"));
      await go(p, "rep");
      await go(p, "set");
    } else {
      await p.evaluate(() => ($("rc").style.display = "none"));
      await p.locator("nav [data-v=stk]").click();
      await wait(p);
      await tap(p, "main [data-a=kpo]");
      const tx = await p.evaluate(() => $("app").textContent);
      ok(
        who,
        "seller sees the stock, not the buying price",
        tx.includes("32") && !/Coût moyen|Valeur du stock|Modifier/.test(tx),
        tx,
      );
    }
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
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
    if (role === "admin" || role === "staff") await room(p, who);
    if (role === "admin" || role === "staff") await guests(p, who);
    if (role === "admin" || role === "staff") await leaving(p, who);
    if (role === "admin") await backup(p, who);
    if (role === "admin") await closeDay(p, who);
    if (role === "admin") await cigale(p, who);
    await bookMsg(p, who, role);
    if (role === "admin") await grenier(p, who);
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// a shop with Cigale: a delivery is entered once and is right in the stock, the tills and the accounts
async function shopCig(b, screen, role) {
  const who = screen + ", shop + Cigale " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await p.evaluate(() => {
      Object.assign(S.cfg, { name: "Essai Boutique", btype: "shop", tvaDirect: 0, ttc: 1 });
      S.menu = [];
      S.cats = [];
      S.rooms = [];
      S.cloud.co = "essai";
      S.clis = [{ id: "c1", n: "Salon Bah", tel: "620000000", at: "2027-01-01T08:00:00.000Z" }];
      S.prds = [
        {
          id: "p1",
          n: "Savon",
          u: "pce",
          p: 15000,
          p2: 12000,
          min: 5,
          pc: 8000,
          at: "2027-01-01T08:00:00.000Z",
        },
      ];
      S.stks = [
        { id: "s1", ty: "cnt", at: "2027-01-01T08:00:00.000Z", by: "A", ls: [{ pid: "p1", q: 10, c: 8000 }] },
      ];
      save();
      R();
    });
    // the same figures everywhere: Reports, Cigale's result, the journals and the stock itself
    const same = (what) =>
      p
        .evaluate(() => {
          KM = null;
          const a = "2027-01-01",
            z = wday(),
            n = (x) => Math.round(x),
            js = cgJournals(a, z).flatMap((q) => q[1]),
            co = cgOuts(a, z, 1).reduce((s, l) => s + l.amt, 0);
          let db = 0,
            cr = 0,
            c6 = 0;
          js.forEach((l) => {
            db += l[8];
            cr += l[9];
            if (/^6/.test(String(l[4]))) c6 += l[8] - l[9];
          });
          return { db: n(db), cr: n(cr), c6: n(c6), co: n(co), n: js.length };
        })
        .then((r) =>
          ok(
            who,
            what + ": journals balanced, same costs",
            r.n && Math.abs(r.db - r.cr) < 2 && Math.abs(r.c6 - r.co) < 2,
            r,
          ),
        );
    if (role !== "admin") {
      // the accountant and the viewer read everything and change nothing
      for (const v of ["tabs", "stk", "rep", "cig", "cgexp", "cgmon", "cgrep", "cgbud"]) await go(p, v);
      await go(p, "stk");
      const n = await p.locator("main [data-a=kpin]:visible, main [data-a=kpnew]:visible").count();
      ok(who, "no button to change the stock", n === 0, n);
      const x = await p.evaluate(() => $("app").textContent);
      ok(who, "stock value shown", x.replace(/\s/g, "").includes("80000"), x.slice(0, 300));
      ok(who, "no error in the page", !p.errs.length, p.errs);
      return;
    }
    const pos = () => p.evaluate(() => cigPos(wday(), wday()).cash.fin);
    const c0 = await pos();
    await p.locator("nav [data-v=stk]").click();
    await wait(p);
    await tap(p, "main [data-a=kpin]");
    await type(p, "[data-kpd=sup]", "Grossiste Madina");
    if (!(await p.locator("[data-kpd=q]").count())) await tap(p, "[data-a=kpda]");
    await type(p, "[data-kpd=q]", "20");
    await type(p, "[data-kpd=c]", "9000");
    await type(p, "[data-kpd=fr]", "20000");
    await tap(p, '[data-a=kpdp][data-w="part"]');
    await type(p, "[data-kpd=pa]", "60000");
    await tap(p, "[data-a=kpds]");
    let r = await p.evaluate(() => {
      const s = S.stks.find((z) => z.ty === "in");
      return [s && s.cg, S.exps.filter((e) => e.stk === s.id).length, s && kpDue(s), kpS(S.prds[0]).q];
    });
    ok(who, "delivery part paid: invoice, payment and transport", r.join() === "1,3,120000,30", r);
    ok(who, "cash down by what was paid", c0 - (await pos()) === 80000, [c0, await pos()]);
    await same("after a delivery");
    // the line made by the delivery is changed on the delivery only
    const id = await p.evaluate(() => S.exps.find((e) => e.stk && e.ty !== "inv").id);
    r = await p.evaluate((id) => {
      cigClick("cgo", { dataset: { z: id } });
      R();
      return [
        $("app").querySelectorAll("[data-a=kpdo]").length,
        $("app").querySelectorAll("[data-a=cgs]").length,
      ];
    }, id);
    ok(who, "a delivery's payment is locked in Cigale", r[0] > 0, r);
    // pay the rest from the delivery
    await p.evaluate(() => {
      V = "stk";
      KP.v = "dlv";
      KP.sid = S.stks.find((z) => z.ty === "in").id;
      R();
    });
    await type(p, "#kpya", "120 000");
    await tap(p, "[data-a=kpsp]");
    r = await p.evaluate(() => [
      kpDue(S.stks.find((z) => z.ty === "in")),
      cgSup().reduce((s, z) => s + z.bal, 0),
    ]);
    ok(who, "supplier paid in full", r.join() === "0,0", r);
    await same("after paying the supplier");
    // sold on credit, paid back later by the customer
    await p.locator("nav [data-v=tabs]").click();
    await wait(p);
    await tap(p, "main [data-a=nb]");
    await tap(p, "[data-a=kpadd]");
    await tap(p, "[data-a=kpp]");
    await p.selectOption("main [data-clp]", "c1");
    await wait(p);
    await tap(p, "main [data-a=ivgo]:not([data-ok])");
    await tap(p, "main [data-a=ivgo][data-ok]");
    const c1 = await pos();
    await tap(p, "#ipb");
    await type(p, "#ipa", "10000");
    await tap(p, "[data-a=ivsave]");
    ok(who, "a credit paid back is in the till", (await pos()) - c1 === 10000, [c1, await pos()]);
    r = await p.evaluate(() => {
      const a = wday(),
        d = kpFig(a, a),
        k = kept();
      return [d.s, Math.round(d.c), k.crps.length, (k.rec[0].pays || []).filter((q) => q.cr).length];
    });
    // 10 at 8 000 and 20 at 9 000 + 1 000 of transport
    ok(who, "sales and cost of the goods", r[0] === 30000 && r[1] === 18667 && r[2] === 1, r);
    await same("after a sale on credit");
    // the delivery is cancelled: everything it wrote goes with it, the payment made later too or it is said
    await p.evaluate(() => {
      $("rc").style.display = "none";
      V = "stk";
      KP.v = "dlv";
      KP.sid = S.stks.find((z) => z.ty === "in").id;
      R();
    });
    await tap(p, "[data-a=kpxin]");
    await tap(p, ".btn[data-a=kpxin][style]");
    r = await p.evaluate(() => {
      const s = S.stks.find((z) => z.ty === "in");
      KM = null;
      return [!!s.x, S.exps.filter((e) => e.stk === s.id && !e.x).length, kpS(S.prds[0]).q];
    });
    ok(who, "a cancelled delivery takes its lines back", r.join() === "true,0,8", r);
    await same("after cancelling the delivery");
    // a product list pasted from Excel or a notebook
    await p.evaluate(() => {
      KP = KP0();
      V = "stk";
      R();
    });
    await p.locator("main [data-a=kpimp]").first().click();
    await wait(p);
    await p.fill(
      "#kpi",
      "Produit\tPrix détail\tPrix gros\tPrix achat\tQuantité\nCrème\t25 000\t22 000\t15 000\t4\nSavon\t1\t1\t1\t1",
    );
    await tap(p, "[data-a=kpir]");
    await tap(p, "[data-a=kpig]");
    r = await p.evaluate(() => {
      const z = S.prds.find((q) => q.n === "Crème");
      KM = null;
      return z ? [S.prds.length, z.p, z.p2, kpS(z).q, Math.round(kpS(z).a)] : S.prds;
    });
    ok(who, "list pasted, known product left alone", r.join() === "2,25000,22000,4,15000", r);
    await same("after the list");
    // months of receipts are kept packed and read back whole
    r = await p.evaluate(() => {
      const x = S.rec[0],
        s = JSON.stringify(x);
      for (let i = 0; i < 300; i++) {
        const d = new Date(Date.UTC(2026, 6, 1 + (i % 150), 10)),
          z = JSON.parse(s);
        Object.assign(z, {
          no: iso(d).replace(/-/g, "") + "-ZZ-" + i,
          id: "old" + i,
          at: d.toISOString(),
          ts: d.toISOString(),
          _s: 1,
        });
        delete z.inv;
        S.rec.push(z);
        S.cloud.h["rec|" + z.no] = cj(z);
      }
      recSort();
      save();
      const parts = Object.keys(localStorage).filter((k) => k.startsWith(KEY + "-r-")).length;
      return [S.rec.length, kept().rec.length, parts];
    });
    ok(who, "old receipts packed", r[0] === 301 && r[2] > 1, r);
    await p.reload();
    await p.clock.runFor(1000);
    const n = await p.evaluate(() => S.rec.length);
    ok(who, "every receipt back after opening again", n === 301, n);
    for (const v of ["tabs", "stk", "rep", "set", "cig", "cgexp", "cgmon", "cgrep", "cgbud", "cgfut"]) {
      await go(p, v);
      const w = await p.evaluate(
        () => ($("app").textContent.match(/chambre|nuitée|hôtel|touristique|petit.déj/i) || [""])[0],
      );
      ok(who, "no hotel word on " + v, !w, w);
    }
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}
// Every kind of business (section 32): chosen in the set-up, every page drawn in both languages
async function kinds(b, screen, role) {
  const who = screen + ", kinds of business";
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    const all = await p.evaluate(() => {
      S.menu = JSON.parse(DEF).menu;
      return Object.keys(GNS);
    });
    for (const k of all) {
      await p.evaluate(() => {
        S.cfg.setup = "todo";
        S.cloud.co = "essai";
        S.rooms = [];
        WZ = 0;
        R();
      });
      await tap(p, `[data-a=wzt][data-v="${k}"]`);
      await tap(p, "[data-a=wzn]");
      const r = await p.evaluate(() => {
        const o = [],
          mods = [...document.querySelectorAll("[data-gnm]")].map((e) => +e.checked).join("");
        S.cfg.setup = "done";
        Object.assign(S.cfg, { name: "Essai", rsc: [{ id: "r1", n: "Fatou" }] });
        S.clis = [{ id: "c1", n: "Mariam Sow", tel: "620000000", gr: "A", at: "1" }];
        S.rdvs = [{ id: "a1", d: iso(new Date()), h: "10:00", du: 30, ci: "c1", rs: "r1", st: "", at: "1" }];
        S.plns = [
          {
            id: "p1",
            ci: "c1",
            n: "Mois",
            a: 100000,
            t: 1,
            ev: "m",
            d0: "2026-12-05",
            to: "",
            ds: [],
            dl: 5,
            at: "1",
          },
        ];
        S.jobs = [
          {
            id: "j1",
            no: "1",
            n: "Essai long",
            ci: "c1",
            d0: "2027-01-10",
            d1: "2027-01-12",
            am: 900000,
            rs: "r1",
            at: "1",
          },
        ];
        S.quos = [];
        const see = (n) => {
          R();
          const x = $("app").textContent + document.querySelector("nav").textContent,
            w =
              x.match(/undefined|NaN|\[[a-zA-Z]{1,2}\]|\b(gn|gna|gnp|gnj|gnc|kp|cl|sv|qt)_\w+/) ||
              x.match(/chambre|nuitée|touristique|petit.déj/i),
            sc = document.documentElement;
          if (w) o.push(S.cfg.lang + " " + n + ": " + w[0]);
          if (sc.scrollWidth > sc.clientWidth + 1) o.push(n + ": too wide " + sc.scrollWidth);
        };
        for (const lg of ["fr", "en"]) {
          S.cfg.lang = lg;
          for (const v of [
            "tabs",
            "cli",
            "rec",
            "rep",
            "set",
            "stk",
            "agd",
            "job",
            "abo",
            "cigday",
            "cgmon",
            "cgrep",
          ]) {
            gnTop();
            V = v;
            see(v);
          }
          CLE = { id: "c1" };
          V = "cld";
          see("client");
          for (const [v, g] of [
            ["agd", () => (GA.id = "a1")],
            ["agd", () => (GA.w = { ci: "", d: "2027-01-21", h: "10:00", du: 30, rs: "" })],
            ["job", () => (GJ.id = "j1")],
            ["job", () => (GJ.w = { ci: "c1" })],
            ["abo", () => (GP.id = "p1")],
            ["abo", () => (GP.w = { ci: "", ev: "t", ds: [{ k: "1", d: "2027-02-01", a: 5 }], dl: 5, t: 1 })],
          ]) {
            gnTop();
            g();
            V = v;
            see(v + " page");
          }
        }
        S.cfg.lang = "fr";
        gnTop();
        S.tabs = [];
        return { o, mods, b: S.cfg.btype, m: S.menu.length };
      });
      ok(who, k + ": every page, in French and English", !r.o.length, r.o.slice(0, 4));
    }
    // back to a hotel: nothing of the other kinds stays on the screen
    await p.evaluate(() => {
      S.cfg.setup = "todo";
      WZ = 0;
      R();
    });
    await tap(p, "[data-a=wzt][data-v=hotel]");
    const h = await p.evaluate(() => {
      S.cfg.setup = "done";
      V = "agd";
      R();
      return [
        V,
        S.cfg.sect,
        isSvc(),
        $("nmore").hidden,
        S.menu.length === JSON.parse(DEF).menu.length,
      ].join();
    });
    ok(who, "back to a hotel", h === "tabs,,false,true,true", h);
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

async function sector(p, k) {
  await p.evaluate((k) => {
    S.rooms = [];
    S.cloud.co = "essai";
    S.menu = JSON.parse(DEF).menu;
    gnPick(k);
    Object.assign(S.cfg, { name: "Essai", tvaAcct: 1, tvaDirect: 1, ttc: 0, setup: "done" });
    S.clis = [
      { id: "c1", n: "Aïssata Barry", tel: "620000001", gr: "6e A", at: "1" },
      { id: "c2", n: "Ibrahima Camara", tel: "620000002", gr: "6e A", at: "1" },
      { id: "c3", n: "Fanta Keïta", gr: "5e B", at: "1" },
    ];
    V = "tabs";
    save();
    R();
  }, k);
}
// the menu: straight on it, or under "Plus" on a phone
async function menu(p, v) {
  if (await p.locator(`nav [data-v=${v}]`).isVisible()) await p.locator(`nav [data-v=${v}]`).click();
  else {
    await p.locator("#nmore").click();
    await p.locator(`#mn [data-v=${v}]`).click();
  }
  await wait(p);
}

// A school: one class billed in one go, a payment, a statement; an appointment nobody planned
async function school(b, screen, role) {
  const who = screen + ", school, " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await sector(p, "ecole");
    await menu(p, "abo");
    await tap(p, "main [data-a=gnpn]");
    await p.selectOption("[data-gnp=ci]", "g:6e A");
    await type(p, "[data-gnp=n]", "Scolarité 2027");
    await type(p, "[data-gnp=a]", "500 000");
    if (await p.locator("[data-gnp=t]").count()) await p.selectOption("[data-gnp=t]", "0");
    await type(p, "[data-gnp=d0]", "2026-12-31");
    await tap(p, "[data-a=gnpv]");
    let r = await p.evaluate(() => kept().plns.map((z) => [z.ci, z.n, z.a, z.ev, z.t].join()));
    ok(
      who,
      "fees saved for the class, not for the others",
      r.join(";") === "c1,Scolarité 2027,500000,m,0;c2,Scolarité 2027,500000,m,0",
      r,
    );
    // 31 December only: the next one is on 31 January
    ok(who, "one month to bill each", (await p.evaluate(() => gnDue(iso(new Date())).length)) === 2);
    await tap(p, "[data-a=gnpg]");
    ok(who, "nothing billed at the first tap", (await p.evaluate(() => kept().rec.length)) === 0);
    await tap(p, "[data-a=gnpg]");
    r = await p.evaluate(() =>
      kept()
        .rec.map((z) => [z.label, z.inv, z.snap.tot, z.pk, z.dl].join())
        .sort(),
    );
    ok(
      who,
      "two invoices, to pay in 10 days",
      r.join(";") ===
        "Aïssata Barry,1,500000,2026-12,2027-01-21;Ibrahima Camara,1,500000,2026-12,2027-01-21" ||
        r.join(";") ===
          "Aïssata Barry,1,500000,2026-12,2027-01-10;Ibrahima Camara,1,500000,2026-12,2027-01-10",
      r,
    );
    ok(who, "nothing left to bill", (await p.evaluate(() => gnDue(iso(new Date())).length)) === 0);
    ok(
      who,
      "different invoice numbers",
      (await p.evaluate(() => new Set(S.rec.map((z) => z.no)).size)) === 2,
    );
    await menu(p, "cli");
    ok(who, "students, in the menu too", /Élèves/.test(await p.locator("nav [data-v=cli]").textContent()));
    await tap(p, `[data-a=gncg][data-w="5e B"]`);
    ok(who, "the list of one class", (await p.locator("#clr .rli").count()) === 1);
    await tap(p, `[data-a=gncg][data-w=""]`);
    await tap(p, "[data-a=svco][data-id=c1]");
    await tap(p, "main [data-a=ivo]");
    await tap(p, "#ipb");
    await type(p, "#ipa", "200000");
    await tap(p, "[data-a=ivsave]");
    r = await p.evaluate(() => [cliOwed(cliOf("c1")), kept().crps.length, kept().crps[0].a].join());
    ok(who, "part of the fees paid", r === "300000,1,200000", r);
    await p.click("#rc .rcx");
    await p.evaluate(() => {
      CLE = { id: "c1" };
      V = "cld";
      R();
    });
    await tap(p, "[data-a=gncs]");
    r = (await p.evaluate(() => $("rb").textContent)).replace(/[\u00a0\u202f]/g, " ");
    ok(
      who,
      "statement: billed, paid, balance",
      ["500 000", "200 000", "300 000", "Aïssata"].every((z) => r.includes(z)),
      r,
    );
    await p.click("#rc .rcx");
    // the invoice cancelled: the month can be billed again
    r = await p.evaluate(() => {
      const z = S.rec.find((q) => q.ci === "c2");
      z.void = 1;
      const n = gnDue(iso(new Date()))
        .map((q) => q.p.ci + q.z.k)
        .join();
      delete z.void;
      return n;
    });
    ok(who, "a cancelled invoice is to bill again", r === "c22026-12", r);
    r = await p.evaluate(() =>
      [gnMon("2027-01-31", 1), gnMon("2027-01-31", 2), gnMon("2028-02-29", 12)].join(),
    );
    ok(who, "the 31st, in shorter months", r === "2027-02-28,2027-03-31,2029-02-28", r);
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// A builder: a site from its quote, billed in part, with a Cigale expense, and its margin
async function site(b, screen, role) {
  const who = screen + ", builder, " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await sector(p, "btp");
    await menu(p, "job");
    await tap(p, "main [data-a=gnjn]");
    await type(p, "[data-gnj=n]", "Villa Barry");
    await p.selectOption("[data-gnj=ci]", "c1");
    await wait(p);
    await type(p, "[data-gnj=am]", "11 800 000");
    await type(p, "[data-gnj=pl]", "Kipé");
    await tap(p, "[data-a=gnjs]");
    let r = await p.evaluate(() =>
      kept()
        .jobs.map((z) => [z.n, z.ci, z.am, z.pl, z.no].join())
        .join(),
    );
    ok(who, "site saved", r === "Villa Barry,c1,11800000,Kipé,2027-AW-001", r);
    await tap(p, "[data-a=gnjp][data-w='30']");
    await tap(p, "[data-a=gnjb]");
    r = await p.evaluate(() => [V, tab().jb === S.jobs[0].id, calc(tab()).tot, tab().items[0].n].join());
    ok(
      who,
      "30 % of the agreed price, taxes included",
      r === "tab,true,3540000,Avancement 30 % · Villa Barry",
      r,
    );
    await tap(p, "main [data-a=ivgo]:not([data-ok])");
    await tap(p, "main [data-a=ivgo][data-ok]");
    ok(
      who,
      "invoice made and joined to the site",
      await p.evaluate(() => kept().rec[0].jb === S.jobs[0].id && kept().rec[0].inv === 1),
    );
    await p.click("#rc .rcx");
    await menu(p, "job");
    await tap(p, "main [data-a=gnjo]");
    if (role === "admin") {
      await tap(p, "main [data-a=gnjx]");
      await type(p, "[data-cg=amt]", "1000000");
      await p.selectOption("[data-cg=cat]", "marc");
      await tap(p, "main [data-a=cgs]");
      if (await p.locator("main [data-a=cgpn]").count()) await tap(p, "main [data-a=cgpn]");
      r = await p.evaluate(() => [V, kept().exps[0].jb === S.jobs[0].id, gnFigs()[S.jobs[0].id].exp].join());
      ok(who, "expense entered in Cigale from the site, back on it", r === "job,true,1000000", r);
      // the site goes on: 11 800 000 agreed / 1.18, less 1 000 000
      r = (await p.evaluate(() => $("app").textContent)).replace(/[\u00a0\u202f]/g, " ");
      ok(who, "margin", r.includes("Marge prévue9 000 000"), r.slice(0, 900));
    } else {
      r = await p.evaluate(() => $("app").textContent);
      ok(who, "no cost nor margin for staff", !/Marge|Coûts/.test(r), r.slice(0, 300));
    }
    await tap(p, "[data-a=gnjz]");
    ok(who, "asked first while something is left to bill", await p.evaluate(() => !kept().jobs[0].end));
    await tap(p, "[data-a=gnjz]");
    ok(who, "site finished", await p.evaluate(() => !!kept().jobs[0].end));
    if (role === "admin") {
      // 3 540 000 billed / 1.18 = 3 000 000, less 1 000 000
      r = (await p.evaluate(() => $("app").textContent)).replace(/[\u00a0\u202f]/g, " ");
      ok(who, "margin once finished", r.includes("Marge2 000 000"), r.slice(0, 900));
    }
    // a quote becomes a site
    r = await p.evaluate(() => {
      quoNew(cliOf("c2"));
      const q = quo();
      q.ob = "Clôture";
      svPut(q, { n: "Mur", p: 1000000, t: 1, q: 1 });
      R();
      return !!quo().no;
    });
    await tap(p, "main [data-a=gnjq]");
    r = await p.evaluate(() => [V, gnJob(GJ.id).n, gnJob(GJ.id).am, gnJob(GJ.id).ci].join());
    ok(who, "a site opened from a quote", r === "job,Clôture,1180000,c2", r);
    // costs: the employee's wait for the owner, the owner's go straight to Cigale
    await tap(p, "main [data-a=gnjc]");
    await type(p, "[data-gnjc=a]", "40 000");
    await tap(p, "main [data-a=gnjd]");
    if (role === "admin") {
      await p.evaluate(() => {
        gnJob(GJ.id).jcs = [
          {
            id: "n1",
            d: iso(new Date()),
            a: 25000,
            k: "gas",
            m: "cash",
            nt: "",
            by: "Bah",
            at: "2027-01-01T08:00:00.000Z",
          },
        ];
        save();
        R();
      });
      const c0 = await p.evaluate(() => [gnFigs()[GJ.id].exp, cigPos(wday(), wday()).cash.fin].join());
      await tap(p, "main [data-a=gnji]");
      r = await p.evaluate(
        (c) =>
          [
            c,
            gnFigs()[GJ.id].exp,
            cigPos(wday(), wday()).cash.fin - +c.split(",")[1],
            kept().exps.filter((e) => e.id === "jcn1").length,
          ].join(),
        c0,
      );
      ok(who, "an employee's cost entered in Cigale once", /^65000,-?\d+,65000,-25000,1$/.test(r), r);
    } else {
      r = await p.evaluate(() =>
        [gnJob(GJ.id).jcs.map((c) => c.a + c.by), (kept().exps || []).length].join(),
      );
      ok(who, "the employee's cost waits for the owner", /^40000\w+,0$/.test(r), r);
    }
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// A garage: an appointment, the car's bill with labour and a part, goods taken from the stock for a repair
async function garage(b, screen, role) {
  const who = screen + ", garage, " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await sector(p, "garage");
    await p.evaluate(() => {
      S.cfg.rsc = [{ id: "r1", n: "Sékou" }];
      S.prds = [{ id: "p1", n: "Filtre", p: 80000, t: 1, u: "pce", at: "1" }];
      S.stks = [
        { id: "s1", ty: "cnt", at: "2027-01-02T08:00:00.000Z", ls: [{ pid: "p1", q: 10, c: 50000 }] },
      ];
      save();
      R();
    });
    await menu(p, "agd");
    await tap(p, "main [data-a=gnan]");
    await type(p, "[data-gna=nm]", "Client de passage");
    await type(p, "[data-gna=h]", "10:00");
    await type(p, "[data-gna=wh]", "Vidange");
    await p.selectOption("[data-gna=rs]", "r1");
    await tap(p, "[data-a=gnas]");
    let r = await p.evaluate(() =>
      kept()
        .rdvs.map((z) => [z.nm, z.d, z.h, z.wh, z.p, z.rs].join())
        .join(),
    );
    ok(who, "appointment saved", r === "Client de passage,2027-01-21,10:00,Vidange,80000,r1", r);
    await tap(p, "main [data-a=gnan]");
    await p.selectOption("[data-gna=ci]", "c1");
    await wait(p);
    await type(p, "[data-gna=h]", "10:15");
    await p.selectOption("[data-gna=rs]", "r1");
    await tap(p, "[data-a=gnas]");
    ok(
      who,
      "same mechanic, same time: asked first",
      await p.evaluate(() => kept().rdvs.length === 1 && !!GA.ck),
    );
    await tap(p, "[data-a=gnas][data-ok]");
    ok(who, "saved anyway", (await p.evaluate(() => kept().rdvs.length)) === 2);
    await tap(p, "main [data-a=gnao]");
    await tap(p, "[data-a=gnak]");
    r = await p.evaluate(() =>
      [
        V,
        tab().id === "a" + S.rdvs[0].id,
        tab()
          .items.map((l) => l.n + l.p)
          .join("+"),
      ].join(),
    );
    ok(who, "arrived: the sale is ready", r === "tab,true,Vidange80000", r);
    await tap(p, "main [data-a=kpadd]");
    r = await p.evaluate(() => S.menu.findIndex((m) => m.n === "Diagnostic"));
    await tap(p, `main [data-a=gnm][data-i="${r}"]`);
    r = await p.evaluate(() =>
      kept()
        .tabs[0].items.map((l) => [l.n, l.p, l.q, l.pid || ""].join())
        .join(";"),
    );
    ok(
      who,
      "a part and labour on the same sale",
      r === "Vidange,80000,1,;Filtre,80000,1,p1;Diagnostic,150000,1,",
      r,
    );
    if (role === "admin") {
      await p.evaluate(() => {
        S.jobs = [{ id: "j1", no: "1", n: "Toyota RC 1234", ci: "c1", am: 0, at: "1" }];
        KP = { ...KP0(), v: "prd", id: "p1" };
        OPN.kpls = 1;
        V = "stk";
        R();
      });
      await p.fill("#kplq", "2");
      await p.selectOption("#kplw", "6");
      await p.selectOption("#kplj", "j1");
      await tap(p, "[data-a=kplo]");
      r = await p.evaluate(() => [kpS(kpOf("p1")).q, kept().stks[1].jb, gnFigs().j1.gd].join());
      ok(who, "two parts taken from the stock for a repair", r === "8,j1,100000", r);
    }
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// Who only looks: sees the pages of section 32, and no button that changes anything
async function look(b, screen, role) {
  const who = screen + ", every kind, " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await p.evaluate(() => {
      gnPick("garage");
      S.cfg.md.rec = 1;
      S.rdvs = [{ id: "a1", d: iso(new Date()), h: "10:00", du: 30, nm: "X", st: "", at: "1" }];
      S.clis = [{ id: "c1", n: "Y", tel: "620000000", at: "1" }];
      S.plns = [
        { id: "p1", ci: "c1", n: "Mois", a: 100000, t: 1, ev: "m", d0: "2027-01-05", ds: [], dl: 5, at: "1" },
      ];
      S.jobs = [{ id: "j1", no: "1", n: "Z", am: 900000, at: "1" }];
    });
    const r = await p.evaluate(() => {
      const o = [],
        ed = /^(gnan|gnae|gnas|gnak|gnam|gnax|gnp[1egnsvx]|gnt[ax]|gnj[bensvxzq]|gnra|gnrx|svc[nesxqt])$/,
        see = (n) => {
          R();
          document.querySelectorAll("main [data-a]").forEach((e) => {
            if (e.offsetParent && ed.test(e.dataset.a)) o.push(n + ":" + e.dataset.a);
          });
          if (document.querySelector("main [data-gna],main [data-gnp],main [data-gnj],main [data-gnm]"))
            o.push(n + ": field");
        };
      for (const [v, g] of [
        ["agd", () => 0],
        ["agd", () => (GA.id = "a1")],
        ["agd", () => (GA.w = { d: "", h: "" })],
        ["job", () => 0],
        ["job", () => (GJ.id = "j1")],
        ["abo", () => 0],
        ["abo", () => (GP.id = "p1")],
      ]) {
        gnTop();
        g();
        V = v;
        see(v);
        if (V !== v) o.push(v + " not shown");
      }
      const n0 = cj([S.rdvs, S.plns, S.jobs, S.rec]);
      gnTop();
      GP.id = "p1";
      GA.id = "a1";
      GJ.id = "j1";
      ["gnp1", "gnps", "gnpx", "gnpx", "gnam", "gnak", "gnjz", "gnjz", "gnjv"].forEach((a) =>
        gnClick(a, { dataset: { k: "2027-01", w: "no" } }),
      );
      if (cj([S.rdvs, S.plns, S.jobs, S.rec]) !== n0) o.push("changed");
      return o;
    });
    ok(who, "sees everything, changes nothing", !r.length, r);
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// Faults found by the review of 30/12/2026: periods billed twice, prices to the franc, a quote's file, the tap after a box
async function again(b, screen, role) {
  const who = screen + ", corrections";
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    const r = await p.evaluate(() => {
      const o = {},
        td = iso(new Date()),
        mo = td.slice(0, 7);
      S.menu = JSON.parse(DEF).menu;
      gnPick("garage");
      Object.assign(S.cfg, { tvaDirect: 1, tvaAcct: 1, ttc: 0 });
      Object.assign(S.cfg.md, { rec: 1 });
      S.clis = [{ id: "c1", n: "Barry", at: "1" }];
      // a quarter billed, then by the month: its months are not billed again
      const pl = {
        id: "p1",
        ci: "c1",
        n: "Loyer",
        a: 3000000,
        t: 0,
        ev: "q",
        d0: gnMon(td, 0),
        to: "",
        ds: [],
        dl: 5,
      };
      S.plns = [pl];
      gnDue(td).forEach(gnIssue);
      Object.assign(pl, { ev: "m", a: 1000000 });
      o.period = [gnDue(gnMon(td, 2)).length, gnDue(gnMon(td, 3)).length].join();
      // stopped, then started again: the months between are not billed, and can be put back
      S.rec = [];
      Object.assign(pl, { d0: gnMon(td, -4), x: 1, xd: gnDn(gnMon(td, -3), 5) });
      V = "abo";
      GP.id = "p1";
      gnClick("gnpx", { dataset: {} });
      o.stop = gnDue(td).length;
      gnClick("gnps", { dataset: { k: mo, w: "0" } });
      o.back =
        gnDue(td)
          .map((z) => z.z.k)
          .join() === [gnMon(td, -4), gnMon(td, -3), td].map((d) => d.slice(0, 7)).join();
      o.keys = cj(merge3({ sk: {} }, { sk: { a: 1 } }, { sk: { b: 1 } }).sk);
      // an agreed price, whole: what is billed is that price, to the franc, also after a correction
      S.jobs = [{ id: "j1", no: "1", n: "Taxi", ci: "c1", am: 1500000, at: "1" }];
      let bad = 0;
      [1500000, 95000, 10000, 60000, 1234567].forEach((a) => {
        S.jobs[0].am = a;
        S.tabs = [];
        V = "job";
        GJ = { ...GJ, id: "j1", w: null, bw: { pc: 100 } };
        gnClick("gnjb", { dataset: {} });
        const c = calc(S.tabs[0]);
        if (c.tot !== a || ecalc({ snap: c }).tot !== a) bad++;
      });
      o.franc = bad;
      // paid by card: the fee is not part of the price
      S.tabs[0].fee = 40000;
      S.tabs[0].pays = [{ m: "card", a: 1274567, fee: 40000, ts: td }];
      o.fee = gnFigs().j1.op + "," + gnFigs().j1.paid;
      // the service changes: its price too
      S.tabs = [];
      V = "agd";
      gnClick("gnan", { dataset: {} });
      const w = (n) => gnChange({ value: n, id: "" }, { gna: "wh" });
      w("Vidange");
      w("Diagnostic");
      o.price = cgRead(GA.w.p);
      // two devices, the same appointment, neither sent: both are kept, the service once
      const z = { id: "r1", at: "2027-01-02T08:00:00.000Z", ci: "c1" },
        mk = (x) =>
          gnBill("ar1", "c1", "", {}, [{ n: "Vidange", p: 80000, t: 1, q: 1 }], new Date(z.at).getTime()),
        A = mk(),
        B = mk();
      B.items.push({ n: "Pneu", p: 900000, t: 1, q: 1, e: "2027-01-05T10:00:00.000Z" });
      B.pays.push({ m: "cash", a: 500000, ts: "2027-01-05T10:01:00.000Z", by: "B" });
      const M = gnMrg(A, B);
      o.two = M.items.map((l) => l.n + l.q).join() + M.pays.length;
      // the stock holds something: it stays on
      S.stks = [{ id: "s1", ty: "cnt", at: "2027-01-02T08:00:00.000Z", ls: [] }];
      gnSetM("stk", false);
      gnPick("ecole");
      o.stock = S.cfg.btype + S.cfg.sect;
      return o;
    });
    const want = {
      period: "0,1",
      stop: 2,
      back: true,
      keys: '{"a":1,"b":1}',
      franc: 0,
      fee: "1234567,1234567",
      price: 150000,
      two: "Vidange1,Pneu11",
      stock: "shopgarage",
    };
    Object.keys(want).forEach((k) => ok(who, k, r[k] === want[k], r[k]));
    // an amount typed, then the button tapped at once
    await p.evaluate(() => {
      S.jobs[0].am = 500000;
      V = "job";
      GJ = { ...GJ, id: "j1", w: null, bw: {} };
      R();
    });
    await p.locator("[data-gnj=bam]").click();
    await p.keyboard.type("250000");
    await p.evaluate(() => document.querySelector("[data-a=gnjb]").scrollIntoView({ block: "center" }));
    const q = await p.locator("[data-a=gnjb]").boundingBox();
    await p.mouse.click(q.x + q.width / 2, q.y + q.height / 2);
    await p.clock.runFor(700);
    ok(
      who,
      "one tap after typing is enough",
      await p.evaluate(() => V === "tab" && calc(tab()).tot === 250000),
    );
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// The books of a services company, by hand: opening balances, an entry, equipment, a month's payroll, its taxes, the year.
// Then the same pages for the accountant, who reads and changes nothing
// What a new owner stumbles on: a tap right after typing, a deposit on a credit sale, prices chosen by hand, one payment
// for several invoices, names pasted, costs noted by an employee, the same vehicle rented twice
async function firstDay(b, screen, role) {
  const who = screen + ", first day, " + role,
    T = (p) => p.evaluate(() => $("app").textContent.replace(/[\u00a0\u202f]/g, " "));
  let p, r;
  try {
    p = await open(b, SCREENS[screen], role);
    // ---- a shop ----
    await sector(p, "gros");
    await p.evaluate(() => {
      S.cfg.tvaDirect = 0;
      S.prds = [
        {
          id: "p1",
          n: "Riz",
          c: "",
          u: "pce",
          p: 560000,
          p2: 520000,
          pc: 400000,
          by: "A",
          at: "2026-12-01T08:00:00.000Z",
        },
      ];
      S.stks = [
        {
          id: "k1",
          ty: "cnt",
          at: "2027-01-01T08:00:00.000Z",
          by: "A",
          ls: [{ pid: "p1", q: 100, c: 400000 }],
        },
      ];
      save();
      V = "tabs";
      R();
    });
    await tap(p, "main [data-a=nb]");
    await tap(p, "main [data-a=kpadd]");
    await tap(p, "main [data-a=kpwh][data-w='1']");
    await p.selectOption("main [data-clp]", "c1");
    await wait(p);
    r = await p.evaluate(() => [tab().wh, due(tab())].join());
    ok(who, "wholesale chosen by hand is kept", r === "1,520000", r);
    // a tap on the box selects the 1: 3 is 3, not 13
    await p.locator("main [data-kpl=q]").first().click();
    await p.clock.runFor(50);
    await p.keyboard.type("3");
    ok(
      who,
      "a quantity typed over the old one",
      (await p.locator("main [data-kpl=q]").first().inputValue()) === "3",
    );
    // straight to the button: the total changed, it is said and nothing is taken yet
    await p.locator("main [data-a=ap]").click();
    await p.clock.runFor(700);
    r = await p.evaluate(() =>
      [tab().items[0].q, tab().pays.length, $("pa").value, $("tst").textContent.replace(/\s/g, " ")].join(
        "|",
      ),
    );
    ok(
      who,
      "new total said before taking the money",
      r.startsWith("3|0|1560000|Le total est maintenant 1 560 000"),
      r,
    );
    // a deposit typed on a sale on credit
    await type(p, "#pa", "100000");
    await tap(p, "main [data-a=ivgo]:not([data-ok])");
    ok(who, "deposit shown before the credit", /Reçu maintenant.*100 000/.test(await T(p)));
    await tap(p, "main [data-a=ivgo][data-ok]");
    r = await p.evaluate(() =>
      [S.rec[0].pays[0].a, S.rec[0].pays[0].m, invLeft(S.rec[0]), kpS(kpOf("p1")).q].join(),
    );
    ok(who, "deposit kept, the rest owed", r === "100000,cash,1460000,97", r);
    await p.click("#rc .rcx");
    // more than there is
    await go(p, "tabs");
    await tap(p, "main [data-a=nb]");
    await tap(p, "main [data-a=kpadd]");
    await type(p, "main [data-kpl=q]", "120");
    await tap(p, "main [data-a=ap]");
    r = await p.evaluate(() => S.rec.length);
    await tap(p, "main [data-a=ap]");
    ok(
      who,
      "selling more than the stock is asked once",
      r === 1 && (await p.evaluate(() => S.rec.length)) === 2,
      r,
    );
    await p.click("#rc .rcx");
    // one payment for two credits, the oldest first
    await p.evaluate(() => {
      const x = gnBill("t2x", "c1", "", {}, [{ n: "Riz", p: 520000, t: 1, q: 1, pid: "p1" }]);
      S.tabs.push(x);
      closeTab(x, 1, "2027-02-10");
      $("rc").style.display = "none";
      CLE = { id: "c1" };
      V = "cld";
      R();
    });
    await tap(p, "main [data-a=gnkp]");
    ok(who, "all that is owed is proposed", (await p.inputValue("#gnca")).replace(/\s/g, "") === "1980000");
    await type(p, "#gnca", "1500000");
    await tap(p, "main [data-a=gnks]");
    r = await p.evaluate(() =>
      [
        kept().crps.map((z) => z.a),
        cliOwed(cliOf("c1")),
        $("rb").textContent.replace(/[\u00a0\u202f]/g, " "),
      ].join("|"),
    );
    ok(who, "one payment for two credits", r.startsWith("1460000,40000|480000|"), r);
    ok(
      who,
      "its receipt",
      /REÇU DE PAIEMENT.*Montant reçu1 500 000.*Reste à payer après ce paiement480 000/.test(r),
      r,
    );
    await p.click("#rc .rcx");
    // ---- a school ----
    await p.evaluate(() => {
      S = JSON.parse(DEF);
      S.rooms = [];
      gnPick("ecole");

      Object.assign(S.cfg, { name: "Test", setup: "", vq: 1, tvaDirect: 0, tvaAcct: 0, till: "AW" });
      save();
      V = "tabs";
      R();
    });
    r = await T(p);
    ok(
      who,
      "first steps for the owner only",
      /Pour commencer/.test(r) === (role === "admin"),
      r.slice(0, 300),
    );
    await menu(p, "cli");
    await tap(p, "main [data-a=gnki]");
    await p.fill(
      "#gncit",
      "Nom\tClasse\tParent\tTéléphone\nAwa Un\t6e A\tM. Un\t620 11 11 11\nBinta Deux\t6e B\tMme Deux\t620 22 22 22\nawa un\t6e A\t\t",
    );
    await tap(p, "main [data-a=gnkl]");
    await tap(p, "main [data-a=gnkg]");
    r = await p.evaluate(() =>
      kept()
        .clis.map((c) => [c.n, c.gr, c.ct, c.tel].join("/"))
        .join(";"),
    );
    ok(
      who,
      "pupils pasted, no double",
      r === "Awa Un/6e A/M. Un/620 11 11 11;Binta Deux/6e B/Mme Deux/620 22 22 22",
      r,
    );
    r = await p.evaluate(() =>
      gnImpL("Jean Trois; 620333333; 5e A\nPaul Quatre")
        .map((c) => [c.n, c.gr, c.tel].join("/"))
        .join(";"),
    );
    ok(who, "names typed without headings", r === "Jean Trois/5e A/620333333;Paul Quatre//", r);
    // ---- rentals ----
    await p.evaluate(() => {
      gnPick("cars");
      S.cfg.sect = "cars";
      S.cfg.btype = "svc";
      S.cfg.md = { job: 1, qt: 0 };
      S.cfg.rsc = [{ id: "r1", n: "4x4 n° 1" }];
      S.jobs = [
        {
          id: "j1",
          no: "1",
          n: "Mission",
          ci: "",
          nm: "Exemple",
          d0: gnDn(iso(new Date()), -20),
          d1: gnDn(iso(new Date()), -2),
          am: 1000000,
          rs: "r1",
          at: "2026-12-01T08:00:00.000Z",
        },
      ];
      save();
      R();
    });
    await menu(p, "job");
    ok(
      who,
      "a vehicle not back is not free",
      /4x4 n° 1Mission · devait revenir/.test(await T(p)),
      (await T(p)).slice(0, 400),
    );
    await tap(p, "main [data-a=gnjn]");
    await type(p, "[data-gnj=n]", "Mariage");
    await p.selectOption("[data-gnj=rs]", "r1");
    await type(p, "[data-gnj=pd]", "600 000");
    await type(p, "[data-gnj=nd]", "3");
    ok(who, "price per day × days", (await p.inputValue("[data-gnj=am]")).replace(/\s/g, "") === "1800000");
    await tap(p, "main [data-a=gnjs]");
    r = await p.evaluate(() => kept().jobs.length);
    ok(who, "the same vehicle twice is asked first", r === 1 && /est déjà pris/.test(await T(p)), r);
    // ---- a cost noted on a file, billed twice ----
    await p.evaluate(() => {
      GJ = { ...GJ, id: "j1", w: null, bw: {} };
      R();
    });
    await tap(p, "main [data-a=gnjc]");
    await type(p, "[data-gnjc=a]", "150 000");
    await p.selectOption("[data-gnjc=k]", "gas");
    await tap(p, "main [data-a=gnjd]");
    r = await p.evaluate(() =>
      [(kept().jobs[0].jcs || []).length, (kept().exps || []).length, gnFigs().j1.exp].join(),
    );
    ok(who, "a cost noted on the file", r === "1,0,150000", r);
    r = await T(p);
    ok(
      who,
      "margin for the owner only",
      /Marge/.test(r) === (role === "admin") && /Carburant/.test(r),
      r.slice(0, 400),
    );
    await tap(p, "main [data-a=gnjp][data-w='30']");
    await tap(p, "main [data-a=gnjb]");
    await p.evaluate(() => {
      GJ = { ...GJ, id: "j1", w: null, bw: {} };
      V = "job";
      R();
    });
    await type(p, "[data-gnj=bam]", "1 000 000");
    await tap(p, "main [data-a=gnjb]:not([data-ok])");
    ok(
      who,
      "more than agreed is asked first",
      (await p.evaluate(() => S.tabs.length)) === 1 && /Il ne reste que 700 000/.test(await T(p)),
    );
    await tap(p, "main [data-a=gnjp][data-w=r]");
    await tap(p, "main [data-a=gnjb]:not([data-ok])");
    r = await p.evaluate(() => [S.tabs.length, calc(tab()).tot, tab().items[0].n].join());
    ok(who, "the rest billed in one tap", r === "2,700000,Solde · Mission", r);
    // the set-up: VAT is asked, an item typed is not lost, no question of another trade
    if (role === "admin") {
      await p.evaluate(() => {
        S = JSON.parse(DEF);
        S.rooms = [];
        S.cfg.setup = "todo";
        S.cfg.till = "AW";
        WZ = 0;
        V = "wiz";
        R();
      });
      ok(who, "not called a hotel", (await p.textContent("#ttl")) === "Colony");
      await tap(p, "main [data-a=wzt][data-v=salon]");
      await tap(p, "main [data-a=wzn]");
      await type(p, "main [data-c=name]", "Salon Essai");
      await tap(p, "main [data-a=wzn]");
      await tap(p, "main [data-a=wzn]");
      ok(who, "VAT must be answered", /Choisissez une réponse/.test(await T(p)));
      await tap(p, "main [data-a=gnkv][data-w='0']");
      await tap(p, "main [data-a=wzn]");
      await type(p, "#wzmn", "Barbe");
      await type(p, "#wzmp", "20000");
      await tap(p, "main [data-a=wzn]");
      r = await p.evaluate(() =>
        [
          S.menu.some((m) => m.n === "Barbe" && m.p === 20000),
          S.cfg.tvaDirect,
          S.cfg.tvaAcct,
          tvaOn({ type: "acct" }),
        ].join(),
      );
      ok(who, "no VAT, and the item typed is kept", r === "true,0,0,false", r);
      await tap(p, "main [data-a=wzn]");
      await tap(p, "main [data-a=wzd]");
      // an appointment, its service in one tap, then paid: closed at once
      await menu(p, "agd");
      await tap(p, "main [data-a=gnan]");
      await type(p, "[data-gna=nm]", "Mariam");
      await tap(p, "main [data-a=gnkw]");
      const pr = await p.evaluate(() => GA.w.p);
      await tap(p, "main [data-a=gnas]");
      await tap(p, "main [data-a=gnao]");
      await tap(p, "main [data-a=gnak]");
      await tap(p, "main [data-a=ap]");
      r = await p.evaluate(() => [S.rec.length, S.tabs.length, nn(S.rec[0].snap.tot)].join("|"));
      ok(who, "came, paid the price said, finished", r === "1|0|" + pr, r + " / " + pr);
      await p.click("#rc .rcx");
      await go(p, "tabs");
      ok(who, "money of the day on the home page", /Encaissé aujourd’hui/.test(await T(p)));
    }
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

async function ledger(b, screen, role) {
  const who = screen + ", books " + role;
  let p;
  try {
    p = await open(b, SCREENS[screen], role);
    await p.evaluate((role) => {
      Object.assign(S.cfg, { name: "Essai Services", btype: "svc", tvaDirect: 1 });
      S.cloud.co = "essai";
      const y = wday().slice(0, 4),
        at = y + "-01-02T10:00:00.000Z";
      S.cig = { id: "cfg", start: y + "-01-01", open: { cash: 2000000, bank: 10000000 } };
      S.cig.sal = {
        cfg: {},
        st: [{ id: "s1", n: "Bah Aminata", base: 2000000, cn: 1, ct: "CDI", m: "bank" }],
        mo: {},
      };
      S.exps = [
        {
          id: "a1",
          no: "1",
          d: y + "-01-01",
          cat: "invt",
          amt: 5900000,
          tva: 900000,
          m: "bank",
          payee: "Groupe",
          at,
        },
        { id: "a2", no: "2", d: y + "-01-01", cat: "entr", amt: 300000, m: "cash", payee: "Garage", at },
      ];
      if (role !== "admin")
        S.exps.push({
          id: "od1",
          ty: "od",
          dd: y + "-01-01",
          lb: "Essai",
          rf: "",
          L: [
            { a: "658000", ti: "", dr: 1000, cr: 0 },
            { a: "401100", ti: "X", dr: 0, cr: 1000 },
          ],
          by: "A",
          at,
        });
      save();
      R();
    }, role);
    await go(p, "cgrep");
    await tap(p, "main [data-a=glgo]");
    const right = (what) =>
      p
        .evaluate(() => {
          const y = wday().slice(0, 4),
            a = y + "-01-01",
            z = y + "-12-31",
            Y = acYear(+y),
            c = {};
          glAll(z).forEach((r) => (c[r.pc] = (c[r.pc] || 0) + r.dr - r.cr));
          return {
            piece: Object.keys(c).filter((k) => Math.round(c[k])),
            chk: glChecks(a, z)
              .slice(0, 2)
              .map((q) => !!q[0]),
            ot: glRes(a, z).ot,
            bil: Math.round(Y.N.BZ.v - Y.N.DZ.v - ((Y.N.GAP || {}).v || 0)),
            flx: Y.gap,
          };
        })
        .then((r) =>
          ok(
            who,
            what + ": the books agree",
            !r.piece.length && r.chk.every(Boolean) && !r.ot && !r.bil && !r.flx,
            r,
          ),
        );
    if (role !== "admin") {
      for (const k of ["bal", "acc", "yr", "dmu", "pay", "im", "ent", "open", "num"]) {
        await tap(p, `main .gltb [data-v=${k}]`);
        const n = await p
          .locator(
            ["glnew", "gled", "glxq", "glope", "glna", "acin", "acpv", "acds", "acwa", "acys"]
              .map((q) => `main [data-a=${q}]:visible`)
              .join(","),
          )
          .count();
        ok(who, k + ": nothing to change", !n, n);
      }
      await right("read only");
      ok(who, "no error in the page", !p.errs.length, p.errs);
      return;
    }
    // opening balances
    await tap(p, "main .gltb [data-v=open]");
    await tap(p, "main [data-a=glope]");
    await type(p, "#gla0", "101");
    await type(p, "#glc0", "12M");
    await tap(p, "main [data-a=glsv]");
    ok(who, "opening balances", await p.evaluate(() => !glBal(glSt(), wday()).some((z) => z.a === glGap)));
    // an entry: refused while it does not balance, then kept
    await tap(p, "main .gltb [data-v=ent]");
    await tap(p, "main [data-a=glnew]");
    await type(p, "#gled", await p.evaluate(() => wday()));
    await type(p, "#glel", "Facture à recevoir");
    await type(p, "#gla0", "605700");
    await type(p, "#gld0", "250 000");
    await type(p, "#gla1", "408100");
    await type(p, "#glc1", "200 000");
    await tap(p, "main [data-a=glsv]");
    ok(who, "an entry that does not balance is refused", await p.evaluate(() => !glOds().length));
    await type(p, "#glc1", "250 000");
    await tap(p, "main [data-a=glsv]");
    ok(
      who,
      "an entry by hand is kept",
      await p.evaluate(() => glOds().length === 1 && glOds()[0].L[1].cr === 250000),
    );
    await right("entry");
    // equipment from the expense that paid it
    await tap(p, "main .gltb [data-v=im]");
    await tap(p, "main [data-a=acin][data-z=a1]");
    await tap(p, "main [data-a=acis]");
    ok(
      who,
      "equipment kept",
      await p.evaluate(() => acIms().length === 1 && acIms()[0].v === 5000000 && !acWait().length),
    );
    await right("equipment");
    // payroll and taxes of the month
    await p.evaluate(() => {
      AC.mo = wday().slice(0, 7);
    });
    await tap(p, "main .gltb [data-v=pay]");
    await tap(p, "main [data-a=acpv]");
    ok(who, "payroll kept", await p.evaluate(() => acPays().length === 1 && acPays()[0].L[0].br === 2500000));
    await right("payroll");
    await tap(p, "main .gltb [data-v=dmu]");
    await tap(p, "main [data-a=acds]");
    ok(who, "taxes marked as declared", await p.evaluate(() => !!glRec("dmu" + AC.mo).dn));
    ok(
      who,
      "the VAT of a declared month goes to VAT due",
      await p.evaluate(() => {
        const mo = AC.mo,
          q = glRec("dmu" + mo).dn.T,
          L = glAll(acMe(mo)).filter((r) => r.j === "TV"),
          v = (a) => L.filter((r) => r.a === glA(a)).reduce((x, r) => x + r.dr - r.cr, 0);
        return v("443000") === q.col && v("445000") === -q.ded && v("444100") === q.ded - q.col;
      }),
    );
    for (const k of ["dmu", "yr", "pay"]) {
      await tap(p, `main .gltb [data-v=${k}]`);
      ok(
        who,
        k + ": says that an accountant must check",
        (await p.locator("main .acn:visible").count()) === 1,
      );
    }
    await tap(p, "main .gltb [data-v=yr]");
    await tap(p, "main [data-a=acyv][data-v=nts]");
    await tap(p, "main .acnt:has(#acnt2B) summary");
    await type(p, "#acnt2B", "Coûts historiques");
    await tap(p, "main .acnt:has(#acnt7) summary");
    ok(
      who,
      "a note written is kept with the year",
      await p.evaluate(() => {
        R();
        return acNtT(acYrN(), "2B") === "Coûts historiques" && $("acnt2B").value === "Coûts historiques";
      }),
    );
    ok(
      who,
      "the notes give the same amounts as the balance sheet",
      await p.evaluate(() => {
        const Y = acYear(acYrN()),
          q = acNts(Y).find((z) => z.k === "11").R;
        return q.length > 1 && q[q.length - 1].b[1] === Y.N.BS.v;
      }),
    );
    await tap(p, "main [data-a=acyv][data-v=bil]");
    ok(
      who,
      "a minimum tax paid is not a cost: it goes against the tax of the year",
      await p.evaluate(() => {
        const y = acYrN(),
          d = acYear(y).to,
          r0 = acYear(y).I.XI;
        S.exps.push({
          id: "chkimf",
          no: "9",
          cat: "impo",
          m: "bank",
          d,
          amt: 5e5,
          payee: "DGI",
          note: "IMF",
        });
        GLM = null;
        const Y = acYear(y),
          z = Y.B.find((q) => q.a === glA("441000"));
        S.exps = S.exps.filter((e) => e.id !== "chkimf");
        GLM = ACV = null;
        return Y.I.XI === r0 && z && z.dr === 5e5;
      }),
    );
    ok(
      who,
      "IMF: one line in January, a payment linked to it is seen by Month and by the books, and it is the year's minimum",
      await p.evaluate(() => {
        const keep = [S.exps, S.rec, S.cig, AC.y, V],
          y = +wday().slice(0, 4),
          jan = y + "-01",
          fresh = () => (GLM = ACV = null),
          one = () => cgFut(1)[0].L.filter((q) => q.im).length;
        S.cig = { ...S.cig, imf: { r: 2, lo: 0, hi: 0 } };
        S.rec = [
          { no: "z", ts: y - 1 + "-12-10T12:00:00.000Z", pays: [], snap: { tot: 1e7, tva: 0, ls: [] } },
        ];
        const o = [one()];
        S.exps = S.exps.concat([
          {
            id: "zp",
            ty: "pl",
            dir: "out",
            cat: "impo",
            lb: "IMF",
            m: "bank",
            amt: 1,
            mo: jan,
            day: 15,
            dn: {},
          },
        ]);
        fresh();
        o.push(one(), cgIm(y - 1).left);
        const e = {
          id: "ze",
          no: "99",
          cat: "impo",
          m: "bank",
          d: jan + "-20",
          amt: 2e5,
          payee: "DGI",
          note: "",
        };
        S.exps = S.exps.concat([e]);
        fresh();
        o.push(acKind(e));
        S.exps.find((q) => q.id === "zp").dn = { [jan]: "ze" };
        fresh();
        o.push(acKind(e), cgIm(y - 1).left, one());
        S.cig.start = y - 1 + "-01-01";
        AC.y = y - 1;
        o.push(new RegExp('id="ac-mn"[^>]*placeholder="' + nn(2e5) + '"').test(vAcYr()));
        [S.exps, S.rec, S.cig, AC.y, V] = keep;
        fresh();
        window.imfT = o;
        return o.join() === [1, 1, 2e5, "x", "i", 0, 0, true].join();
      }),
      await p.evaluate(() => window.imfT),
    );
    ok(
      who,
      "every Excel file of the books can be made",
      await p.evaluate(() => {
        const mo = AC.mo || cgMo();
        return [glSheetsX(), acYrX(acYrN()), acDmuX(mo), acCnss(mo), acImX(iso(new Date()))].every(
          (x) =>
            x[1].length === x[0].length &&
            x[2].length === x[0].length &&
            xlsxBlob(
              x[0],
              x[1],
              x[2],
              x[0].map(() => ({})),
            ).size > 1000,
        );
      }),
    );
    ok(
      who,
      "who owes what equals the customers and suppliers of the balance sheet",
      await p.evaluate(() => {
        const Y = acYear(acYrN());
        return ["41", "40"].every((c, i) => {
          const L = glAgeR(c, Y.to),
            v = Y.L.filter((q) => q[0].startsWith(c) && (i ? q[1] < 0 : q[1] > 0));
          return (L.length ? L[L.length - 1].v : 0) === v.reduce((a, q) => a + Math.abs(q[1]), 0);
        });
      }),
    );
    // what comes after: an advance, an investment on credit, a receipt cancelled once its month is finished, a late
    // change of VAT, stock at year end, the payment of a declaration
    ok(
      who,
      "an advance to a supplier is not a cost, an investment on credit is owed apart",
      await p.evaluate(() => {
        const y = acYrN(),
          d = acYear(y).to,
          E = S.exps.slice(),
          r0 = acYear(y).I.XI,
          v = (Y, a) => (Y.B.find((q) => q.a === glA(a)) || { f: 0 }).f;
        S.exps.push(
          {
            id: "ck1",
            no: "91",
            cat: "entr",
            m: "bank",
            d,
            amt: 118000,
            tva: 18000,
            adv: 1,
            payee: "Avance SA",
          },
          { id: "ck2", ty: "inv", cat: "invt", d, amt: 590000, tva: 90000, payee: "Camions SA" },
        );
        GLM = ACV = null;
        const Y = acYear(y),
          k =
            Y.I.XI === r0 &&
            v(Y, "409100") === 118000 &&
            v(Y, "481200") === -590000 &&
            !glRes(Y.from, Y.to).ot;
        S.exps = E;
        GLM = ACV = null;
        return k;
      }),
    );
    ok(
      who,
      "a receipt cancelled after its month is finished does not change that month",
      await p.evaluate(() => {
        const E = S.exps.slice(),
          R0 = S.rec.slice(),
          s0 = S.cig.start,
          mo = cgPrevMo(cgPrevMo(cgMo())),
          at = mo + "-10T12:00:00.000Z",
          B = (to) => JSON.stringify(glBal(mo + "-01", to).map((z) => [z.a, z.f])),
          r = {
            id: "ckr",
            no: "CK-1",
            ts: at,
            at,
            type: "acct",
            label: "X",
            guest: "X",
            snap: { ls: [{ n: "Pose", q: 1, base: 1e6, tot: 1e6 }], ht: 1e6, tva: 18e4, tot: 118e4 },
            pays: [{ m: "cash", a: 118e4, ts: at }],
          };
        S.cig.start = mo + "-01";
        S.rec.push(r);
        S.exps.push({ id: "lock" + mo, ty: "lock", mo, on: 1, at: cgPrevMo(cgMo()) + "-05T10:00:00.000Z" });
        GLM = ACV = null;
        const a = B(acMe(mo)),
          x = glAll(wday()).length;
        r.void = 1;
        r.hist = [{ act: "void", ts: cgPrevMo(cgMo()) + "-20T10:00:00.000Z", was: {} }];
        GLM = ACV = null;
        const b = B(acMe(mo)),
          y = glAll(wday()),
          c = glChecks(mo + "-01", acMe(mo))[1][0] && glChecks(mo + "-01", wday())[1][0],
          net = y
            .filter((l) => l.a === glA("706100") && /CK-1/.test(l.lb))
            .reduce((q, l) => q + l.dr - l.cr, 0);
        S.exps = E;
        S.rec = R0;
        S.cig.start = s0;
        GLM = ACV = null;
        return a === b && c && !net && y.length > x;
      }),
    );
    ok(
      who,
      "VAT that moves after a declaration goes on the next one",
      await p.evaluate(() => {
        const E = S.exps.slice(),
          s0 = S.cig.start,
          m1 = cgPrevMo(cgMo()),
          m0 = cgPrevMo(m1);
        S.cig.start = m0 + "-01";
        S.exps.push({
          id: "ckv",
          no: "92",
          cat: "entr",
          m: "bank",
          d: m0 + "-05",
          amt: 118000,
          tva: 18000,
          payee: "G",
        });
        S.exps = S.exps.filter((e) => e.ty !== "dmu");
        GLM = ACV = null;
        S.exps.push({ id: "dmu" + m0, ty: "dmu", mo: m0, dn: { d: m1 + "-10", T: acDmu(m0).q } });
        const a = acVat(m1).n;
        S.exps.find((e) => e.id === "ckv").tva = 8000;
        GLM = ACV = null;
        const q = acVat(m1),
          k =
            q.n === a + 10000 &&
            q.rd === -10000 &&
            acDmuR(m1).some((z) => z[1] === t("ac_d_rg") && z[2] === 10000);
        S.exps = E;
        S.cig.start = s0;
        GLM = ACV = null;
        return k;
      }),
    );
    await type(p, "#acstg", "1 000 000");
    await tap(p, "main [data-a=acst]");
    ok(
      who,
      "stock counted at year end is booked",
      await p.evaluate(() => {
        const y = acYrN(),
          L = acRows("CL", acST(y + "-01-01", y + "-12-31"));
        return (
          acYr(y).st.g === 1e6 && L.length === 2 && L[0].a === "311000" && L[0].dr === 1e6 && L[1].cr === 1e6
        );
      }),
    );
    // a declaration paid in one tap: the expenses are there once, under the usual headings
    await p.evaluate(() => {
      AC.s0 = S.cig.start;
      AC.mo = cgPrevMo(cgMo());
      S.cig.start = cgPrevMo(AC.mo) + "-01";
      S.exps.push({
        id: "dmu" + AC.mo,
        ty: "dmu",
        mo: AC.mo,
        R: [{ lb: "Loyer", ti: "Garage", b: 100000, r: 10 }],
      });
      save();
      GL.t = "dmu";
      R();
    });
    await tap(p, "main [data-a=acds]");
    await tap(p, "main [data-a=actp]");
    ok(
      who,
      "a declaration paid in one tap",
      await p.evaluate(() => {
        const L = acPaid(AC.mo),
          q = glRec("dmu" + AC.mo).dn.T;
        return (
          L.reduce((a, e) => a + e.amt, 0) === q.tot &&
          q.tot > 10000 &&
          L.some((e) => e.wh && e.cat === "entr" && e.payee === "Garage" && e.amt === 10000) &&
          !document.querySelector("main [data-a=actp]")
        );
      }),
    );
    await right("declaration paid");
    await p.evaluate(() => {
      S.cig.start = AC.s0;
      S.exps = S.exps.filter((e) => e.dmu !== AC.mo && e.id !== "dmu" + AC.mo);
      save();
      GL.t = "yr";
      R();
    });
    await type(p, "#ac-is", "100 000");
    await tap(p, "main [data-a=acys]");
    ok(who, "tax of the year kept", await p.evaluate(() => acYr(+wday().slice(0, 4)).is === 100000));
    await right("year");
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  if (p) ok(who, "no error in the page", !p.errs.length, p.errs);
}

// Signed out: an update message never covers the sign-in form (Ken was locked out by it, 31/12/2026)
async function signIn(b, size) {
  const who = "sign-in " + size.join("x"),
    p = await open(b, size, "admin");
  try {
    const see = () =>
      p.evaluate(() => {
        const cov = ["#em", "#pw", "[data-a=li]", "[data-a=su]"].filter((q) => {
          const e = document.querySelector(q);
          e.scrollIntoView({ block: "center" });
          const r = e.getBoundingClientRect(),
            z = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !(z && (z === e || e.contains(z)));
        });
        scrollTo(0, 0);
        return { cov, upd: $("upd").style.display !== "none" };
      });
    const ver = (v) =>
      p.evaluate((v) => {
        const w = "Une phrase assez longue qui dit ce que cette version apporte au personnel de l’hôtel. ";
        window.fetch = async () => ({
          ok: true,
          json: async () => ({
            v,
            min: v,
            notes: [0, 1, 2, 3].map((i) => ({ v: v - i, fr: w + w, en: w + w })),
          }),
        });
        UPD = { v: 0, must: false, at: 0, hide: 0, notes: [], news: null };
        localStorage.setItem(KEY + "-seenv", APPV - 4);
        return updCheck(1);
      }, v);
    const appv = await p.evaluate(() => {
      window.me = SES;
      SES = null;
      R();
      return APPV;
    });
    await ver(appv + 4);
    let r = await see();
    ok(who, "required update shown, covers nothing", r.upd && !r.cov.length, r);
    await ver(appv);
    r = await see();
    ok(who, "what is new waits until signed in", !r.upd && !r.cov.length, r);
    await p.evaluate(() => {
      SES = me;
      R();
    });
    ok(who, "then it is shown", await p.locator("#upd ul").isVisible());
    await p.click("#updb");
    ok(who, "and OK closes it", !(await p.locator("#upd").isVisible()));
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  ok(who, "no error in the page", !p.errs.length, p.errs);
}

// The Android app (app/): the same screens with the phone's own features in place of the browser's. The features are
// played here by a stand-in that writes down what Colony asks of them. Google refuses an app that shows a price or a
// way to pay its subscription, so that is checked on every state of the subscription.
async function phoneApp(b, screen, role) {
  const who = "android app " + screen + " " + role,
    p = await open(b, SCREENS[screen], role, () => {
      window.NL = [];
      const f = (n, r) => async (a) => {
        NL.push([n, a]);
        return typeof r === "function" ? r(a) : r;
      };
      window.Capacitor = {
        isNativePlatform: () => true,
        Plugins: {
          Printer: { printWebView: f("print") },
          Share: { share: f("share") },
          AppLauncher: { openUrl: f("open") },
          App: { addListener: (e, cb) => (window.BACK = cb), minimizeApp: f("min") },
          Shell: { ready: f("ready") },
          WebView: {
            getServerBasePath: f("path", { path: "/data/files/web/v200-1" }),
            persistServerBasePath: f("persist"),
            setServerBasePath: f("set"),
          },
          Filesystem: {
            writeFile: f("write", (a) => ({ uri: "file:///x/" + a.path })),
            getUri: f("uri", (a) => ({ uri: "file:///data/files/" + a.path })),
            readdir: f("dir", { files: [{ name: "v199-1" }, { name: "v200-1" }] }),
            rmdir: f("rm"),
          },
        },
      };
    }),
    did = (n) => p.evaluate((n) => NL.filter((z) => z[0] === n).map((z) => z[1] || {}), n),
    clear = () => p.evaluate(() => void (NL.length = 0));
  try {
    await p.clock.runFor(4000);
    ok(who, "says it has started", (await did("ready")).length === 1);
    ok(
      who,
      "privacy page on the sign-in page, deleting an account without a business",
      await p.evaluate(() => {
        const keep = SES;
        SES = null;
        R();
        const a = !!document.querySelector('#app a[href*="confidentialite"]');
        // an account made in the app, with no business yet, can be deleted too
        const k = AUTHED;
        AUTHED = true;
        R();
        document.querySelector('#app [data-ui="acdel"]').click();
        const d = !!$("acdpw");
        uiShut();
        AUTHED = k;
        SES = keep;
        R();
        return a && d;
      }),
    );
    ok(
      who,
      "older screens deleted, the ones in use kept",
      (await did("rm")).map((z) => z.path).join() === "web/v199-1",
      await did("rm"),
    );
    // subscription: no price, no number, no link, in any state
    for (const [n, sub] of [
      ["trial", { tu: "2027-01-30" }],
      ["paid, near the end", { pu: "2027-02-01", pl: "1m" }],
      ["grace", { pu: "2027-01-18" }],
      ["locked", { pu: "2026-12-01" }],
    ]) {
      const r = await p.evaluate((sub) => {
        const keep = S.cloud.sub;
        S.cloud.sub = sub;
        V = "tabs";
        R();
        const a = $("app").innerText,
          x = !!document.querySelector("#app .subb [data-a=sub]");
        V = "sub";
        R();
        const h = a + $("app").innerText,
          l = [...document.querySelectorAll("#app a")].map((z) => z.href);
        S.cloud.sub = keep;
        V = "tabs";
        R();
        return {
          x,
          l,
          bad: (
            h.match(/623|Orange Money au|GNF \/|1 500 000|8 100 000|formule|payez|WhatsApp/gi) || []
          ).join(),
        };
      }, sub);
      ok(who, "nothing to buy: " + n, !r.x && !r.l.length && !r.bad, r);
    }
    // files go to the share menu, print to Android's print screen, links to their own app
    await clear();
    await p.evaluate(() => saveBlob(new Blob(["abc"]), "essai.xlsx"));
    await p.waitForFunction(() => NL.some((z) => z[0] === "share"));
    ok(
      who,
      "a download opens the share menu",
      (await did("write"))[0].data === "YWJj" && /essai\.xlsx$/.test((await did("share"))[0].files[0]),
      await did("write"),
    );
    await p.evaluate(() => doPrint());
    ok(who, "print opens Android's print screen", (await did("print")).length === 1);
    await p.click("#me");
    await p.click("#mn a[href*=guide]");
    const u = ((await did("open"))[0] || {}).url || "";
    ok(who, "the help centre opens without its page on paying", /guide\/\?store=1$/.test(u), u);
    // back button: what is on top, then the first page, then the app stays open behind
    await clear();
    await p.click("#me");
    await p.evaluate(() => BACK());
    ok(who, "back closes the menu", await p.evaluate(() => $("mn").hidden));
    await p.click("nav [data-v=res]");
    await p.evaluate(() => BACK());
    ok(who, "back goes to the first page", (await p.evaluate(() => V)) === "tabs");
    await p.evaluate(() => BACK());
    ok(who, "back on the first page leaves the app open", (await did("min")).length === 1);
    // an update cut short is refused, a whole one is installed
    const upd = (body) =>
      p.evaluate(async (body) => {
        NL.length = 0;
        NATU = false;
        window.fetch = async (u) => ({
          ok: true,
          text: async () => (/index\.html/.test(u) ? body : "{}"),
          blob: async () => new Blob(["i"]),
        });
        await natUpdate(200);
        return NL.map((z) => z[0] + ":" + ((z[1] && z[1].path) || ""));
      }, body);
    let l = await upd("<html>const APPV = 200;");
    ok(who, "an update cut short is refused", !l.some((z) => /^(set|write)/.test(z)), l);
    l = await upd('<html><script src="https://cdn.x/a.js"></script>const APPV = 200;</html>');
    ok(
      who,
      "an update is installed with its scripts",
      l.some((z) => /x0\.js$/.test(z)) && /^set:\/data\/files\/web\/v200/.test(l[l.length - 1]),
      l,
    );
    // delete my account: the password, refused ones, then nothing of the business stays on the device
    await p.evaluate(() => {
      window.pend = () => 0;
      NL.length = 0;
      sb.auth.signOut = async () => NL.push(["out"]);
      sb.rpc = async (n, a) => {
        NL.push([n, a]);
        return {
          error: a.pw === "bon" ? null : { message: a.pw === "seul" ? "last_admin" : "wrong_password" },
        };
      };
    });
    const del = async (pw) => {
      await p.click("#me");
      await p.click("[data-ui=acdel]");
      await p.fill("#acdpw", pw);
      await p.click("[data-ui=acdelgo]");
      const e = p.locator("#mn .err"),
        r = (await e.count()) ? await e.innerText() : "";
      if (r) await p.click("#mn [data-ui=shut]");
      return r;
    };
    ok(
      who,
      "no password, nothing deleted",
      /incorrect/.test(await del("")) && !(await did("delete_my_account")).length,
    );
    ok(who, "wrong password said", /incorrect/.test(await del("faux")));
    ok(who, "only admin told what to do", /seul administrateur/.test(await del("seul")));
    await del("bon");
    await p.waitForFunction(() => !SES);
    const r = await p.evaluate(() => ({
      left: kept().menu.some((z) => z.n === "Poulet") || kept().cfg.name === "Hôtel Essai" || !!S.cloud.uid,
      em: !!$("em"),
    }));
    ok(who, "account deleted, device emptied, sign-in page", !r.left && r.em, r);
  } catch (e) {
    ok(who, "stopped", false, e.message.split("\n").slice(0, 3).join(" "));
  }
  ok(who, "no error in the page", !p.errs.length, p.errs);
}

(async () => {
  markers();
  names();
  const b = await chromium.launch(),
    jobs = Object.keys(SCREENS)
      .flatMap((s) => ["admin", "staff", "bar", "barsup", "rooms"].map((r) => [run, s, r]))
      .concat([
        [services, "phone", "admin"],
        [services, "tablet", "staff"],
        [shop, "phone", "admin"],
        [shop, "tablet", "staff"],
        [store, "phone", "admin"],
        [store, "tablet", "staff"],
        [family, "phone", "admin"],
        [family, "tablet", "staff"],
        [shopCig, "phone", "admin"],
        [shopCig, "tablet", "accountant"],
        [shopCig, "phone", "viewer"],
        [kinds, "phone", "admin"],
        [kinds, "tablet", "admin"],
        [school, "phone", "admin"],
        [school, "tablet", "staff"],
        [site, "phone", "admin"],
        [site, "tablet", "staff"],
        [garage, "phone", "admin"],
        [garage, "tablet", "staff"],
        [again, "phone", "admin"],
        [again, "tablet", "staff"],
        [firstDay, "phone", "admin"],
        [firstDay, "tablet", "staff"],
        [look, "phone", "accountant"],
        [look, "tablet", "viewer"],
        [ledger, "phone", "admin"],
        [ledger, "tablet", "accountant"],
        [ledger, "phone", "viewer"],
        [phoneApp, "phone", "admin"],
        [phoneApp, "tablet", "staff"],
      ]);
  // ONLY=garage,site node tests/check.js: only these, while working. A release needs the whole run
  if (process.env.ONLY) {
    const w = process.env.ONLY.split(",");
    jobs.splice(0, jobs.length, ...jobs.filter((j) => w.includes(j[0].name)));
  }
  const next = async () => {
    for (let j; (j = jobs.shift());) await j[0](b, j[1], j[2]);
  };
  await Promise.all([next(), next(), next()]);
  for (const z of [
    [320, 568],
    [390, 664],
    [601, 962],
    [962, 601],
    [1440, 900],
  ])
    await signIn(b, z);
  await b.close();
  console.log(lines.sort().join("\n"));
  console.log(bad ? `\n${bad} of ${done} checks FAILED: do not release` : `\nALL OK (${done} checks)`);
  process.exit(bad ? 1 : 0);
})();
