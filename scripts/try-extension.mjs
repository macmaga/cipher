// Tries the extension in the browsers of this computer, with the test mode of Cipher and its test
// vault only:
//   node scripts/try-extension.mjs              every installed browser
//   node scripts/try-extension.mjs chrome edge  these ones
//   node scripts/try-extension.mjs --pause      also fills after the browser put the extension to sleep
//   node scripts/try-extension.mjs --pages      only serves the pages, for a trial by hand
// Each browser gets a new, temporary profile. What was started is stopped at the end.
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { build } from "vite";
import { PAGES, render } from "../extension/test-pages/pages.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const PORT = 1441;
const CIPHER_PORT = 9333;
const SITE = `http://essai.localhost:${PORT}`;
const IDS = JSON.parse(readFileSync(join(ROOT, "extension/ids.json"), "utf8")).test;
const ID = IDS.chromium;
const FIREFOX_PORT = 9444;
/** Firefox gives extensions a random address: fixed here, in the temporary profile. */
const FIREFOX_UUID = "6f1c1f0e-3f5a-4a53-9d38-6a1f6f0c1a11";
const { ProgramFiles, "ProgramFiles(x86)": ProgramFiles86, LOCALAPPDATA } = process.env;
const BROWSERS = {
  chrome: join(ProgramFiles, "Google/Chrome/Application/chrome.exe"),
  edge: join(ProgramFiles86, "Microsoft/Edge/Application/msedge.exe"),
  operagx: join(LOCALAPPDATA, "Programs/Opera GX/opera.exe"),
  opera: join(LOCALAPPDATA, "Programs/Opera/opera.exe"),
  firefox: join(ProgramFiles, "Mozilla Firefox/firefox.exe"),
  brave: join(ProgramFiles, "BraveSoftware/Brave-Browser/Application/brave.exe"),
};

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, check, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`timeout: ${what}`);
}

const react = await build({
  configFile: false,
  logLevel: "warn",
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    write: false,
    lib: { entry: join(ROOT, "extension/test-pages/react.tsx"), formats: ["iife"], name: "page" },
  },
});
const reactCode = [react].flat()[0].output[0].code;
const server = createServer((request, response) => {
  const name = request.url.slice(1).split("?")[0];
  if (name === "react.js")
    return response.setHeader("content-type", "text/javascript").end(reactCode);
  response.setHeader("content-type", "text/html");
  if (PAGES[name]?.policy) response.setHeader("content-security-policy", PAGES[name].policy);
  response.end(render(name));
});
await new Promise((done, fail) => server.once("error", fail).listen(PORT, "127.0.0.1", done));
if (process.argv.includes("--pages")) {
  console.log(`Pages : ${SITE}`);
  await new Promise(() => {});
}

const kill = (child) => {
  if (child.exitCode !== null) return;
  try {
    execFileSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
  } catch {
    // Already gone.
  }
};

/** Commands of the debugging protocol, through `write` and `receive`. */
function protocol(write) {
  const waiting = new Map();
  let last = 0;
  return {
    receive(text) {
      const { id, result, error, message } = JSON.parse(text);
      waiting.get(id)?.(
        error ? Promise.reject(new Error(error.message ?? `${error}: ${message}`)) : result,
      );
      waiting.delete(id);
    },
    send: (method, params = {}, sessionId = undefined) =>
      new Promise((done, fail) => {
        const late = () => fail(new Error(`no answer to ${method}`));
        const timer = setTimeout(late, 30_000);
        waiting.set(++last, (result) => {
          clearTimeout(timer);
          done(result);
        });
        write(JSON.stringify({ id: last, method, params, sessionId }));
      }),
  };
}

const evaluate = async (send, expression) => {
  const { result, exceptionDetails } = await send("Runtime.evaluate", {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? "page error");
  return result.value;
};

/** The window of Cipher, in test mode. */
async function startCipher() {
  const app = spawn("pnpm admin", {
    cwd: ROOT,
    shell: true,
    stdio: "ignore",
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CIPHER_PORT}`,
    },
  });
  const target = await until(
    "Cipher",
    async () => {
      const list = await fetch(`http://127.0.0.1:${CIPHER_PORT}/json`).catch(() => null);
      return (await list?.json())?.find((page) => page.url.includes("1440"));
    },
    600_000,
  );
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done) => (socket.onopen = done));
  const { send, receive } = protocol((text) => socket.send(text));
  socket.onmessage = (message) => receive(message.data);
  /** The page is not there at once, nor after a reload. */
  const ready = () =>
    until("window of Cipher", () =>
      evaluate(
        send,
        `return window.__TAURI_INTERNALS__ !== undefined
          && document.querySelector("input, [role=listbox]") !== null`,
      ).catch(() => false),
    );
  const run = (code) =>
    evaluate(
      send,
      `const invoke = window.__TAURI_INTERNALS__.invoke;
       const until = async (find) => { for (let i = 0; i < 80; i++) { const v = find(); if (v) return v;
         await new Promise((r) => setTimeout(r, 100)); } throw Error("Cipher: " + find); };
       const click = async (name) => (await until(() => [...document.querySelectorAll("button")]
         .find((b) => !b.disabled && b.textContent.trim() === name))).click();
       ${code}`,
    );
  const text = readFileSync(join(ROOT, ".admin-test/identifiants.txt"), "utf8");
  const password = JSON.stringify(/Mot de passe maître : (.+)/.exec(text)[1].trim());
  const unlock = () =>
    run(`await invoke("unlock_vault", { password: ${password} }); location.reload();`);
  return { app, run, unlock, ready, close: () => socket.close() };
}

/** Closes a browser started here and removes its profile. */
async function end(child, profile, close) {
  await Promise.race([close().catch(() => {}), wait(3000)]);
  await wait(1000);
  kill(child);
  await wait(500);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    console.warn(`left behind: ${profile}`);
  }
}

async function startChromium(name) {
  const profile = mkdtempSync(join(tmpdir(), `cipher-try-${name}-`));
  const args = [
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-pipe",
    "--enable-unsafe-extension-debugging",
    "--window-size=900,700",
    ...(name.startsWith("opera") ? [] : ["--headless=new"]),
    "about:blank",
  ];
  const child = spawn(BROWSERS[name], args, {
    stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
  });
  const [, , , input, output] = child.stdio;
  input.on("error", () => {});
  const { send, receive } = protocol((text) => input.write(`${text}\0`));
  let buffer = "";
  output.on("data", (data) => {
    const parts = (buffer + data).split("\0");
    buffer = parts.pop();
    parts.forEach(receive);
  });
  const early = new Promise((_, fail) =>
    child.once("exit", () => fail(new Error("closed at once: use an ordinary terminal"))),
  );
  early.catch(() => {});
  const { product } = await Promise.race([send("Browser.getVersion"), early]);
  const { id } = await send("Extensions.loadUnpacked", {
    path: join(ROOT, "extension/dist/chromium-test"),
  });
  if (id !== ID) throw new Error(`unexpected extension ${id}`);
  /** A tab in front, with its own commands. */
  async function open(url) {
    const { targetId } = await send("Target.createTarget", { url });
    return attach(targetId);
  }
  async function attach(targetId) {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const command = (method, params) => send(method, params, sessionId);
    // Not for the toolbar window nor the background, which have no tab.
    await command("Page.bringToFront").catch(() => {});
    return {
      run: (code) => evaluate(command, code),
      screenshot: async () => (await command("Page.captureScreenshot")).data,
      close: () => send("Target.closeTarget", { targetId }),
      async click(x, y) {
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
          const button = type === "mouseMoved" ? "none" : "left";
          await command("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
        }
      },
    };
  }
  /** The toolbar window, over the tab in front. */
  async function openToolbar() {
    const find = async (type, end) =>
      (await send("Target.getTargets")).targetInfos.find(
        (t) => (type === null || t.type === type) && t.url === `chrome-extension://${ID}/${end}`,
      );
    const worker = await attach(
      (await until("background", () => find("service_worker", "background.js"))).targetId,
    );
    await worker.run(`await chrome.action.openPopup()`);
    return attach((await until("toolbar window", () => find(null, "popup.html"))).targetId);
  }
  const stop = () => end(child, profile, () => send("Browser.close"));
  return { product, pages: `chrome-extension://${ID}`, open, openToolbar, stop };
}

/** The same with Firefox, which has its own protocol (WebDriver BiDi). */
async function startFirefox() {
  const profile = mkdtempSync(join(tmpdir(), "cipher-try-firefox-"));
  const preferences = {
    "extensions.webextensions.uuids": JSON.stringify({ [IDS.firefox]: FIREFOX_UUID }),
    "datareporting.policy.dataSubmissionEnabled": false,
    "browser.shell.checkDefaultBrowser": false,
    "browser.aboutwelcome.enabled": false,
  };
  const lines = Object.entries(preferences).map(
    ([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`,
  );
  writeFileSync(join(profile, "user.js"), lines.join("\n"));
  const args = ["-headless", "-no-remote", "-profile", profile];
  const size = ["-width", "900", "-height", "700"];
  const child = spawn(
    BROWSERS.firefox,
    [...args, ...size, `--remote-debugging-port=${FIREFOX_PORT}`],
    // Without this, pages of extensions cannot be opened.
    { stdio: "ignore", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } },
  );
  const connect = () =>
    new Promise((done) => {
      const socket = new WebSocket(`ws://127.0.0.1:${FIREFOX_PORT}/session`);
      socket.onopen = () => done(socket);
      socket.onerror = () => done(null);
    });
  const socket = await until("Firefox", connect, 30_000);
  const { send, receive } = protocol((text) => socket.send(text));
  socket.onmessage = (message) => receive(message.data);
  const { capabilities } = await send("session.new", { capabilities: {} });
  await send("webExtension.install", {
    extensionData: { type: "path", path: join(ROOT, "extension/dist/firefox-test") },
  });
  const pages = `moz-extension://${FIREFOX_UUID}`;
  async function open(url) {
    const { context } = await send("browsingContext.create", { type: "tab" });
    await send("browsingContext.navigate", { context, url, wait: "complete" });
    return {
      async run(code) {
        const { result, exceptionDetails } = await send("script.evaluate", {
          expression: `(async () => JSON.stringify(await (async () => { ${code} })()) ?? "null")()`,
          target: { context },
          awaitPromise: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.text);
        return JSON.parse(result.value);
      },
      screenshot: async () => (await send("browsingContext.captureScreenshot", { context })).data,
      close: () => send("browsingContext.close", { context }),
      front: () => send("browsingContext.activate", { context }),
      click: (x, y) =>
        send("input.performActions", {
          context,
          actions: [
            {
              type: "pointer",
              id: "mouse",
              actions: [
                { type: "pointerMove", x: Math.round(x), y: Math.round(y) },
                { type: "pointerDown", button: 0 },
                { type: "pointerUp", button: 0 },
              ],
            },
          ],
        }),
    };
  }
  /** Reached from a page of the extension: the protocol does not list the toolbar window. */
  async function openToolbar(tab) {
    const helper = await open(`${pages}/popup.css`);
    await tab.front();
    await helper.run(`await browser.action.openPopup()`);
    const popup = `const [popup] = browser.extension.getViews({ type: "popup" });
      const document = popup?.document; if (!document) return false;`;
    return {
      run: (code) => helper.run(`${popup} ${code}`),
      screenshot: () => null,
    };
  }
  const stop = () => end(child, profile, () => send("browser.close"));
  return { product: `Firefox/${capabilities.browserVersion}`, pages, open, openToolbar, stop };
}

/** A picture of the page, when `SHOTS` names a folder. */
async function picture(tab, name) {
  if (!process.env.SHOTS) return;
  const data = await tab.screenshot();
  if (data) writeFileSync(join(process.env.SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

/** Clicks in a field, then on the first account under it. */
async function fillFrom(tab, field) {
  const place = await until(field, () =>
    tab.run(`const f = document.querySelector("${field}") ?? document.querySelector("iframe");
      if (!f) return null; const r = f.getBoundingClientRect(); const shift = f.tagName === "IFRAME" ? 95 : 0;
      return { x: r.left + 60, y: shift ? r.top + shift : r.top + r.height / 2, bottom: shift ? r.top + shift + 12 : r.bottom };`),
  );
  await tab.click(place.x, place.y);
  await wait(1100);
  const shown = await tab.run(`return document.querySelector("html > [popover]") !== null`);
  await picture(tab, tab.name);
  await tab.click(place.x, place.bottom + 24);
  await wait(700);
  return shown;
}

const VALUES = `const doc = document.querySelector("iframe")?.contentDocument ?? document;
  return [...doc.querySelectorAll("input")].map((i) => i.value).join("/")
    + (doc.querySelector("#kept") ? "=" + doc.querySelector("#kept").textContent : "")`;

async function tryBrowser(name, cipher) {
  const browser = await (name === "firefox" ? startFirefox() : startChromium(name));
  const results = [];
  try {
    await wait(1500);
    const link = await browser.open(`${browser.pages}/popup.html#relier`);
    const code = await until("code", () =>
      link.run(`return document.querySelector(".code")?.textContent`),
    );
    await cipher.run(`await until(() => document.body.innerText.includes(${JSON.stringify(code)}));
      await new Promise((r) => setTimeout(r, 400)); await click("Relier");`);
    await picture(link, `${name}-link`);
    await until("linked", () =>
      link.run(`return document.body.innerText.includes("Navigateur relié")`),
    );
    await link.close();
    for (const [page, { expected }] of Object.entries(PAGES)) {
      const tab = await browser.open(`${SITE}/${page}`);
      tab.name = `${name}-${page}`;
      await wait(500);
      const shown = await fillFrom(tab, page === "signup" ? "#p" : "#u");
      let values = await tab.run(VALUES);
      if (page === "two-pages") {
        await tab.run(`document.querySelector("form").requestSubmit()`);
        await fillFrom(tab, "#p");
        values += `/${await tab.run(VALUES)}`;
      }
      const good = page === "react" ? "essai/secret-1=essai/secret-1" : "essai/secret-1";
      const result =
        values === good ? "filled" : /^\/*$/.test(values) ? "refused" : `odd: ${values}`;
      // A trap that never ran proves nothing.
      const trap = PAGES[page].body.includes("trapped");
      const sprung = !trap || (await tab.run(`return window.trapped === true`));
      results.push({ page, result, ok: result === expected && sprung, menu: shown, sprung });
      await tab.close();
    }
    const tab = await browser.open(`${SITE}/one-page`);
    await wait(500);
    const toolbar = await browser.openToolbar(tab);
    await until("account", () => toolbar.run(`return document.querySelector(".account") !== null`));
    await picture(toolbar, `${name}-toolbar`);
    toolbar.run(`document.querySelector(".account").click()`).catch(() => {});
    await wait(700);
    const result = (await tab.run(VALUES)) === "essai/secret-1" ? "filled" : "refused";
    results.push({ page: "toolbar", result, ok: result === "filled", menu: true, sprung: true });
    if (process.argv.includes("--pause")) {
      await tab.close();
      await wait(45_000);
      const later = await browser.open(`${SITE}/one-page`);
      later.name = `${name}-pause`;
      await wait(500);
      const menu = await fillFrom(later, "#u");
      const filled = (await later.run(VALUES)) === "essai/secret-1";
      const again = filled ? "filled" : "refused";
      results.push({ page: "after a pause", result: again, ok: filled, menu, sprung: true });
    }
  } finally {
    await browser.stop();
  }
  return { product: browser.product, results };
}

const asked = process.argv.slice(2).filter((name) => !name.startsWith("--"));
const names = Object.keys(BROWSERS).filter(
  (name) => existsSync(BROWSERS[name]) && (asked.length === 0 || asked.includes(name)),
);
const cipher = await startCipher();
let failed = false;
try {
  await cipher.ready();
  await cipher.unlock();
  await wait(500);
  await cipher.ready();
  await cipher.run(`for (const e of await invoke("list_entries")) if (e.title === "Essai") {
      await invoke("trash_entry", { id: e.id }); await invoke("delete_entry", { id: e.id }); }
    await invoke("create_entry", { input: { title: "Essai", favorite: false, tags: [], folder: null, fields:
      { type: "login", url: "${SITE}", username: "essai", password: "secret-1", notes: "" } } });
    await invoke("set_browser_fill", { enabled: true });`);
  for (const name of names) {
    try {
      const { product, results } = await tryBrowser(name, cipher);
      console.log(`${name} (${product})`);
      for (const { page, result, ok, menu, sprung } of results) {
        console.log(
          `  ${ok ? "OK " : "BAD"} ${page}: ${result}${menu ? "" : " (no menu)"}${sprung ? "" : " TRAP NOT RUN"}`,
        );
        failed ||= !ok;
      }
    } catch (error) {
      failed = true;
      console.log(`${name}: ${error.message}`);
    }
  }
} finally {
  await cipher
    .run(
      `for (const b of (await invoke("browser_status")).browsers) await invoke("unlink_browser", { id: b.id });
      await invoke("set_browser_fill", { enabled: false });`,
    )
    .catch((error) => console.log(`cleaning: ${error.message}`));
  cipher.close();
  kill(cipher.app);
  server.close();
}
process.exit(failed ? 1 : 0);
