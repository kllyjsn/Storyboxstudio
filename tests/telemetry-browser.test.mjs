import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import pilotMetrics from "../netlify/functions/pilot-metrics.mjs";

test("at 390px pilot telemetry stays off until keyboard opt-in and reset clears browser data", { timeout: 20000 }, async (t) => {
  const chrome = process.env.CHROME_BIN || ["google-chrome", "chromium", "chromium-browser"]
    .find((name) => spawnSync(name, ["--version"]).status === 0);
  if (!chrome) return t.skip("Set CHROME_BIN to run the browser test.");

  const posts = [];
  const methods = [];
  let failReset = false;
  let holdVote;
  let onHeldVote;
  const server = createServer(async (req, res) => {
    try {
      if (req.url === "/api/pilot-metrics") {
        methods.push(req.method);
        if (req.method === "POST") {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks));
          posts.push(body);
          if (body.event === "video_interest_no" && req.headers.cookie?.includes("storybox-video-vote=1")) {
            return res.end(JSON.stringify({ ok: true, alreadyCounted: true }));
          }
          if (body.event === "video_interest_yes") {
            if (holdVote) {
              onHeldVote();
              await holdVote;
            }
            res.setHeader("Set-Cookie", "storybox-video-vote=1; Path=/api/pilot-metrics; HttpOnly; Secure; SameSite=Lax");
          }
          return res.end(JSON.stringify({ ok: true, counted: true }));
        }
        if (failReset) {
          res.statusCode = 503;
          return res.end();
        }
        const result = await pilotMetrics(new Request(`http://${req.headers.host}${req.url}`, {
          method: req.method, headers: req.headers,
        }));
        res.writeHead(result.status, Object.fromEntries(result.headers));
        return res.end(await result.text());
      }
      if (req.url.startsWith("/api/")) {
        res.setHeader("Content-Type", "application/json");
        return res.end("{}");
      }
      const name = req.url === "/" ? "index.html" : new URL(req.url, "http://127.0.0.1").pathname.slice(1);
      const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
      const root = new URL("../static/", import.meta.url);
      const file = new URL(name, root);
      if (!file.href.startsWith(root.href)) throw new Error("Not a static file");
      const data = await fs.readFile(file);
      res.setHeader("Content-Type", types[path.extname(name)] || "application/octet-stream");
      res.end(data);
    } catch {
      res.statusCode = 404;
      res.end();
    }
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "storybox-chrome-"));
  const child = spawn(chrome, [
    "--headless", "--no-sandbox", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const closed = once(child, "close");
  t.after(async () => {
    child.kill();
    await closed;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const endpoint = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => reject(new Error(`Chrome exited: ${code}`)));
    let log = "";
    child.stderr.on("data", (chunk) => {
      log += chunk;
      const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(log)?.[1];
      if (port) resolve(`http://127.0.0.1:${port}`);
    });
  });
  const tabs = await fetch(`${endpoint}/json/list`).then((r) => r.json());
  const tab = tabs.find(({ type, url }) => type === "page" && url === "about:blank");
  assert.ok(tab, "Expected Chrome to open a blank page target");
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  t.after(() => socket.close());
  await once(socket, "open");
  const pageErrors = [];
  socket.addEventListener("message", (event) => {
    const { method, params } = JSON.parse(event.data);
    if (method === "Runtime.exceptionThrown") {
      pageErrors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    }
  });
  let id = 0;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const message = { id: ++id, method, params };
    function receive(event) {
      const data = JSON.parse(event.data);
      if (data.id !== message.id) return;
      socket.removeEventListener("message", receive);
      if (data.error) reject(new Error(data.error.message));
      else resolve(data.result);
    }
    socket.addEventListener("message", receive);
    socket.send(JSON.stringify(message));
  });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true,
    });
    assert.ok(!exceptionDetails, result.description);
    return result.value;
  };
  const until = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    const page = await evaluate('[location.href, document.querySelector("#telemetry-consent-status")?.textContent]');
    assert.fail(`Did not observe: ${expression}; page: ${page.join(" ")}; requests: ${methods.join(",")}; errors: ${pageErrors.join("; ")}`);
  };
  const press = async (key, virtualKeyCode) => {
    for (const type of key === "Enter" ? ["rawKeyDown", "char", "keyUp"] : ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", {
        type, key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: virtualKeyCode,
        ...(type === "char" ? { text: "\r", unmodifiedText: "\r" } : {}),
      });
    }
  };
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.telemetryAccess = [];
    for (const method of ["getItem", "setItem"]) {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function(key, ...args) {
        if (/^storybox-(anonymous-visitor|first-seen|video-vote|feedback-)/.test(key)) {
          telemetryAccess.push([method, key]);
        }
        return original.call(this, key, ...args);
      };
    }
  ` });
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  await until('document.readyState === "complete" && typeof trackPilotEvent === "function"');
  await evaluate(`(async () => {
    showView("create");
    getAnonymousFunnelIdentity();
    trackFunnelVisit();
    observeCreateFormVisit();
    getStoryFeedback("test");
    hasSentStoryFeedbackNote("test");
    await trackPilotEvent("story_submitted");
    await submitVideoInterest(true);
  })()`);
  assert.deepEqual(await evaluate("telemetryAccess"), []);
  assert.deepEqual(methods, []);
  await evaluate('$("#telemetry-reset-button").click()');
  await until('$("#telemetry-consent-status").textContent.includes("data was cleared")');
  assert.deepEqual(methods, []);
  const voteCookies = async () => (await send("Storage.getCookies")).cookies
    .filter((cookie) => cookie.name === "storybox-video-vote");
  assert.deepEqual(await voteCookies(), []);
  assert.deepEqual(await evaluate("telemetryAccess.filter(([method]) => method === 'setItem')"), []);
  const origin = `http://127.0.0.1:${server.address().port}`;
  await send("Storage.setCookies", { cookies: [{
    name: "storybox-video-vote", value: "1", url: origin, path: "/api/pilot-metrics",
    httpOnly: true, secure: true, sameSite: "Lax",
  }] });
  assert.equal((await voteCookies()).length, 1);
  assert.equal(await evaluate('localStorage.getItem("storybox-telemetry-consent")'), null);
  await evaluate('localStorage.setItem("storybox-video-vote", "1")');
  failReset = true;
  await evaluate('$("#telemetry-reset-button").click()');
  await until('$("#telemetry-consent-status").textContent.includes("Could not clear")');
  assert.deepEqual(methods, ["DELETE"]);
  assert.equal((await voteCookies()).length, 1);
  assert.equal(await evaluate('localStorage.getItem("storybox-video-vote")'), null);
  assert.equal(await evaluate('localStorage.getItem("storybox-telemetry-cookie-retry")'), "1");
  failReset = false;
  await evaluate('$("#telemetry-reset-button").click()');
  await until('$("#telemetry-consent-status").textContent.includes("data was cleared")');
  assert.deepEqual(methods, ["DELETE", "DELETE"]);
  assert.deepEqual(await voteCookies(), []);
  assert.equal(await evaluate('localStorage.getItem("storybox-telemetry-cookie-retry")'), null);
  assert.deepEqual(await evaluate(`[
    $("#telemetry-consent-checkbox").checked,
    $("#telemetry-consent-checkbox").labels.length,
    $("#admin-funnel-panel").hidden,
    document.documentElement.scrollWidth,
    innerWidth
  ]`), [false, 1, true, 390, 390]);
  await evaluate('$("#telemetry-consent-checkbox").focus()');
  await press(" ", 32);
  await until('localStorage.getItem("storybox-telemetry-consent") === "1"');
  await evaluate('submitVideoInterest(true)');
  assert.ok(posts.some((body) => body.event === "landing_visit" && body.visitor_id && body.consent === true));
  assert.deepEqual(posts.find((body) => body.event === "video_interest_yes"),
    { event: "video_interest_yes", consent: true });
  assert.equal((await voteCookies())[0].httpOnly, true);
  await evaluate(`localStorage.removeItem("storybox-video-vote");
    renderVideoInterest();
    submitVideoInterest(false)`);
  assert.equal(await evaluate('$("#video-interest-status").textContent'),
    "Your pilot vote was already counted in this browser.");
  await evaluate(`localStorage.setItem("storybox-feedback-story", "positive");
    localStorage.setItem("storybox-feedback-note-story", "1");
    localStorage.setItem("storybox-test-saved-story", "keep");
    $("#telemetry-consent-checkbox").focus();`);
  await press("Tab", 9);
  assert.equal(await evaluate("document.activeElement.id"), "telemetry-reset-button");
  await press("Enter", 13);
  await until('$("#telemetry-consent-status").textContent.includes("data was cleared")');
  assert.equal(methods.at(-1), "DELETE");
  assert.deepEqual(await voteCookies(), []);
  assert.deepEqual(await evaluate(`Object.keys(localStorage).filter((key) =>
    /storybox-(telemetry-consent|anonymous-visitor|first-seen|video-vote|feedback-)/.test(key))`), []);
  assert.equal(await evaluate('localStorage.getItem("storybox-test-saved-story")'), "keep");
  assert.equal(await evaluate('$("#telemetry-consent-checkbox").checked'), false);
  const count = methods.length;
  await evaluate('trackPilotEvent("story_submitted")');
  assert.equal(methods.length, count);
  if (process.env.STORYBOX_SCREENSHOT) {
    await evaluate('$("#telemetry-settings").scrollIntoView({ block: "center", behavior: "instant" })');
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    await fs.writeFile(process.env.STORYBOX_SCREENSHOT, Buffer.from(data, "base64"));
  }
  await evaluate('$("#telemetry-consent-checkbox").click()');
  let releaseVote;
  holdVote = new Promise((resolve) => { releaseVote = resolve; });
  const secondVoteReceived = new Promise((resolve) => { onHeldVote = resolve; });
  await evaluate("window.pendingVoteTest = submitVideoInterest(true); void 0");
  await secondVoteReceived;
  await evaluate(`(() => {
    const tab = document.createElement("iframe");
    return new Promise((resolve) => {
      tab.onload = () => {
        tab.contentWindow.localStorage.removeItem("storybox-telemetry-consent");
        tab.remove();
        resolve();
      };
      tab.hidden = true;
      document.body.append(tab);
    });
  })()`);
  await until('$("#telemetry-consent-checkbox").checked === false');
  failReset = true;
  releaseVote();
  await evaluate("pendingVoteTest");
  assert.equal(methods.at(-1), "DELETE");
  assert.equal((await voteCookies()).length, 1);
  assert.equal(await evaluate('localStorage.getItem("storybox-video-vote")'), null);
  assert.equal(await evaluate('localStorage.getItem("storybox-telemetry-cookie-retry")'), "1");
  await until('$("#telemetry-consent-status").textContent.includes("Could not clear")');
  failReset = false;
  await evaluate('$("#telemetry-reset-button").click()');
  await until('$("#telemetry-consent-status").textContent.includes("data was cleared")');
  assert.deepEqual(methods.slice(-2), ["DELETE", "DELETE"]);
  assert.deepEqual(await voteCookies(), []);
  assert.equal(await evaluate('localStorage.getItem("storybox-telemetry-cookie-retry")'), null);
  await evaluate('$("#telemetry-consent-checkbox").click()');
  failReset = true;
  await evaluate('$("#telemetry-reset-button").click()');
  await until('$("#telemetry-consent-status").textContent.includes("Could not clear")');
  assert.equal(methods.at(-1), "DELETE");
  failReset = false;
  await evaluate('$("#telemetry-reset-button").click()');
  await until('$("#telemetry-consent-status").textContent.includes("data was cleared")');
  assert.deepEqual(methods.slice(-2), ["DELETE", "DELETE"]);
  assert.equal(await evaluate('localStorage.getItem("storybox-telemetry-cookie-retry")'), null);
});
