// Tries the real app on an Android emulator (or a phone plugged in): node app/tests/smoke.mjs <debug apk>
// First opening without internet, print screen, share menu, back button, new screens downloaded and kept, and the way
// back when downloaded screens don't start. Talks to the app's web view the way Chrome's developer tools do.
import { execFileSync } from "node:child_process";

const ID = "com.bigantsolutions.colony.app",
  ACT = ID + "/com.bigantsolutions.colony.MainActivity",
  CI = !!process.env.GITHUB_ACTIONS,
  adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 1 << 26 }),
  sh = (c) => adb("shell", c),
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const ok = (n, v, x) => {
  const l = `${v ? "ok  " : "FAIL"} ${n}${
    v || x === undefined ? "" : "  " + JSON.stringify(x).slice(0, 400)
  }`;
  console.log(CI ? `::${v ? "notice" : "error"} title=Android::${l}` : l);
  if (!v) bad++;
};
const until = async (f, ms = 20000) => {
  for (const end = Date.now() + ms; ; ) {
    let r;
    try {
      r = await f();
    } catch (e) {}
    if (r || Date.now() > end) return r;
    await wait(500);
  }
};

let ws,
  n = 0;
const open = () => sh(`am start -W -n ${ACT}`),
  stop = () => sh(`am force-stop ${ID}`),
  top = () =>
    sh("dumpsys activity activities")
      .split("\n")
      .filter((l) => /ResumedActivity/.test(l))
      .join(" ");
async function attach() {
  await until(async () => {
    const pid = sh(`pidof ${ID}`).trim();
    adb("forward", "tcp:9333", "localabstract:webview_devtools_remote_" + pid);
    const l = await (await fetch("http://127.0.0.1:9333/json")).json(),
      p = l.find((z) => z.type === "page" && /^https:\/\/localhost/.test(z.url));
    if (!p) return false;
    ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    return true;
  }, 60000);
}
async function js(expression) {
  const id = ++n;
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("no answer: " + expression.slice(0, 60))), 30000);
    const on = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== id) return;
      clearTimeout(t);
      ws.removeEventListener("message", on);
      const x = m.result && m.result.exceptionDetails;
      x ? rej(new Error(x.exception?.description || x.text)) : res(m.result.result.value);
    };
    ws.addEventListener("message", on);
    ws.send(
      JSON.stringify({
        id,
        method: "Runtime.evaluate",
        params: { expression, awaitPromise: true, returnByValue: true },
      })
    );
  });
}
const started = () =>
  until(
    () => js("typeof NAT === 'boolean' && NAT && document.querySelector('#app').innerText.length > 20"),
    30000
  );
// new screens as the website would serve them: the app's own, with another version number; `broken`: they never start
const update = (v, broken) =>
  js(`(async () => {
    const web = "https://app.bigantsolutions.com/", cdn = "https://cdn.example/s.js",
      get = async (u) => (await fetch(u)).text(), self = (u) => fetch.real(u);
    fetch.real = fetch.real || fetch;
    let h = await get("/index.html");
    h = h.replace(/const APPV = \\d+;/, "const APPV = ${v};").replace(/<script src="(?:supabase|x0)\\.js"/, '<script src="' + cdn + '"');
    if (${!!broken}) h = h.replace("const APPV", "throw new Error('broken'); const APPV");
    const lib = await get(document.querySelector('script[src$=".js"]').src), real = fetch;
    window.fetch = (u, o) => {
      u = String(u);
      if (u.startsWith(web + "index.html")) return Promise.resolve(new Response(h));
      if (u === cdn) return Promise.resolve(new Response(lib));
      if (u.startsWith(web + "version.json")) return Promise.resolve(new Response('{"v":${v}}'));
      if (u.startsWith(web)) return real("/" + u.slice(web.length), o);
      return real(u, o);
    };
    natUpdate(${v});
    return h.includes(cdn);
  })()`);

adb("wait-for-device");
adb("install", "-r", process.argv[2]);
sh(`pm clear ${ID}`);
const net = (on) => (
  sh(`svc wifi ${on ? "enable" : "disable"}`), sh(`svc data ${on ? "enable" : "disable"}`)
);

try {
  net(false);
  await wait(3000);
  open();
  await attach();
  ok("first opening without internet: the screens are there", await started());
  ok(
    "sign-in page shown",
    await until(() => js("!!document.querySelector('input[type=password]')")),
    await js("document.querySelector('#app').innerText")
  );
  ok(
    "Supabase's script is inside the app",
    await js("typeof supabase === 'object' && !!supabase.createClient")
  );
  const v0 = await js("APPV");
  ok(
    "the phone's features answer",
    await js("['Printer','Share','Filesystem','AppLauncher','App','Shell','WebView'].every((z) => !!NATP(z))")
  );

  net(true);
  ok(
    "the website answers the app (version, screens)",
    await until(
      () =>
        js(
          `Promise.all(["version.json", "index.html"].map((u) => fetch(WEBURL + u).then((r) => r.ok))).then((z) => z.every(Boolean))`
        ),
      60000
    )
  );

  await js("void doPrint()");
  ok("Print opens Android's print screen", await until(() => /print/i.test(top())), top());
  await wait(2500);
  sh("input keyevent 4");
  await until(() => top().includes(ID));

  await js(`void natShare(new Blob(["%PDF-1.4"], { type: "application/pdf" }), "essai.pdf").catch(() => {})`);
  ok("a PDF opens the share menu", await until(() => /chooser|resolver|intentresolver/i.test(top())), top());
  await wait(2500);
  sh("input keyevent 4");
  ok("back to Colony after sharing", await until(() => top().includes(ID)), top());

  sh("input keyevent 4");
  ok("the back button puts the app behind", await until(() => !top().includes(ID)), top());
  open();
  await attach();
  ok("and it is still running", (await js("APPV")) === v0);

  await wait(4000);
  await js(`localStorage.setItem("smoke", "kept")`);
  ok("new screens: downloaded", await update(900));
  await wait(3000);
  await attach();
  ok("new screens: open at once", await until(() => js("APPV === 900")), await js("APPV").catch(String));
  await started();
  ok("new screens: the data is the same", (await js(`localStorage.getItem("smoke")`)) === "kept");
  await wait(5000);
  stop();
  net(false);
  await wait(2000);
  open();
  await attach();
  await started();
  ok(
    "new screens: still there after closing, without internet",
    await until(() => js("APPV === 900")),
    await js("APPV").catch(String)
  );
  net(true);
  await wait(5000);

  // screens that never start, kept by force: three openings, then the app goes back to its own
  await update(901, true);
  await wait(4000);
  await attach();
  await js(`Capacitor.Plugins.WebView.persistServerBasePath().then(() => 1)`);
  await wait(3000); // Android writes it to the disk a moment later
  const state = () =>
    js(
      `Capacitor.Plugins.WebView.getServerBasePath().then((r) => { let v; try { v = APPV } catch (e) { v = String(e) } return [v, r.path] })`
    ).catch(String);
  ok("broken screens: in place", /Error/.test((await state())[0]), await state());
  let back = 0;
  for (let i = 1; i <= 5 && !back; i++) {
    stop();
    await wait(1000);
    open();
    await attach();
    await wait(5000);
    console.log(
      i,
      JSON.stringify(await state()),
      sh(`run-as ${ID} cat shared_prefs/ColonyShell.xml`).replace(/\s+/g, " ")
    );
    if (await js(`typeof APPV === "number" && APPV === ${v0}`).catch(() => false)) back = i;
  }
  ok("broken screens: the app goes back to its own after a few openings", back > 0 && back <= 4, back);
  ok("broken screens: the data is the same", (await js(`localStorage.getItem("smoke")`)) === "kept");

  const log = adb("logcat", "-d", "-s", "AndroidRuntime:E");
  ok("no crash", !/FATAL EXCEPTION/.test(log), log.slice(-600));
} catch (e) {
  ok("ran to the end", false, String(e.stack || e));
}
console.log(bad ? `${bad} FAILED` : "ALL OK");
process.exit(bad ? 1 : 0);
