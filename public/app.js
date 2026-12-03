// Claude for Meta Ray-Ban Display.
// Input on the glasses arrives as ArrowUp/Down/Left/Right, Enter (pinch) and
// Escape (back). Text is entered only through the on-screen keyboard.
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const promptEl = $("prompt");
  const promptTextEl = $("promptText");
  let draft = "";

  function setDraft(text) {
    draft = text;
    promptTextEl.textContent = text;
    promptTextEl.scrollTop = promptTextEl.scrollHeight;
  }
  const speakBtn = $("speak");
  const photoBtn = $("photoBtn");
  const appsBtn = $("appsBtn");
  const placeBtn = $("placeBtn");
  const resetBtn = $("reset");
  const statusEl = $("status");
  const welcomeEl = $("welcome");
  const exchangeEl = $("exchange");
  const questionEl = $("question");
  const answerEl = $("answer");
  const moreEl = $("more");
  const openAppBtn = $("openApp");
  const appsView = $("appsView");
  const appList = $("appList");
  const appsEmpty = $("appsEmpty");
  const keyboardEl = $("keyboard");

  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
      catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
    },
  };

  // Access key: open the app once as https://your-host/?key=YOUR_ACCESS_TOKEN
  const params = new URLSearchParams(location.search);
  if (params.has("key")) store.set("accessKey", params.get("key"));
  const accessKey = store.get("accessKey", "");
  const authHeaders = { "X-Access-Token": accessKey };

  // Each message: { role, content, app?: {id, title} } — app is set when Claude saved an app that turn.
  let messages = store.get("messages", []);
  let speakAloud = store.get("speakAloud", false);
  let shareLocation = store.get("shareLocation", false);
  let lastPosition = null; // { lat, lon, accuracy, at }
  let watchId = null;
  let busy = false;
  let controller = null;
  let view = "chat";

  function setStatus(text, kind = "") {
    statusEl.textContent = text;
    statusEl.className = "status" + (kind ? " " + kind : "");
  }

  // --- Chat view -------------------------------------------------------------

  // Size the answer box to a whole number of lines so text is never cut in half.
  function fitAnswer() {
    if (exchangeEl.hidden) return;
    answerEl.style.height = "0px";
    const lineHeight = parseFloat(getComputedStyle(answerEl).lineHeight) || 39;
    const available = exchangeEl.clientHeight - answerEl.offsetTop + exchangeEl.offsetTop;
    answerEl.style.height = Math.max(1, Math.floor(available / lineHeight)) * lineHeight + "px";
  }

  function updateMore() {
    const hasMore = !exchangeEl.hidden && answerEl.scrollTop + answerEl.clientHeight < answerEl.scrollHeight - 4;
    moreEl.hidden = !hasMore;
  }

  function setOpenApp(app) {
    openAppBtn.hidden = !app;
    if (app) {
      openAppBtn.textContent = `▶ Open ${app.title}`;
      openAppBtn.dataset.id = app.id;
    }
    fitAnswer();
    updateMore();
  }

  function showExchange(question, answer, { error = false, streaming = false } = {}) {
    welcomeEl.hidden = true;
    exchangeEl.hidden = false;
    questionEl.textContent = question;
    answerEl.textContent = answer;
    answerEl.classList.toggle("error", error);
    answerEl.classList.toggle("cursor", streaming);
    fitAnswer();
    updateMore();
  }

  // The question line above an answer; photo questions get a 📷 in front.
  function questionLabel(m) {
    if (!m.photo) return m.content;
    return "📷 " + (m.content || "What's in this photo?");
  }

  function renderLatest() {
    const last = messages.length - 1;
    if (last >= 1 && messages[last].role === "assistant") {
      showExchange(questionLabel(messages[last - 1]), messages[last].content);
      answerEl.scrollTop = 0;
      setOpenApp(messages[last].app || null);
    } else {
      welcomeEl.hidden = false;
      exchangeEl.hidden = true;
      setOpenApp(null);
    }
    updateMore();
  }

  function scrollAnswer(direction) {
    if (exchangeEl.hidden) return;
    const lineHeight = parseFloat(getComputedStyle(answerEl).lineHeight) || 39;
    const lines = Math.max(1, Math.floor((answerEl.clientHeight * 0.85) / lineHeight));
    answerEl.scrollTop = Math.round(answerEl.scrollTop / lineHeight + lines * direction) * lineHeight;
    updateMore();
  }

  function speak(text) {
    if (!speakAloud || !("speechSynthesis" in window) || !text) return;
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }

  function setSpeak(on) {
    speakAloud = on;
    store.set("speakAloud", on);
    speakBtn.setAttribute("aria-pressed", String(on));
    speakBtn.querySelector(".ico").textContent = on ? "🔊" : "🔈";
    if (!on && "speechSynthesis" in window) speechSynthesis.cancel();
  }

  // --- Location ----------------------------------------------------------------
  // The glasses only show the permission prompt after a pinch, so location starts
  // from the Place button; afterwards a watch keeps the latest fix ready for each send.

  function startWatching() {
    if (!("geolocation" in navigator) || watchId !== null) return;
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        lastPosition = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy, at: Date.now() };
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setPlace(false);
          setStatus("Location blocked", "error");
        }
      },
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 },
    );
  }

  function stopWatching() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    lastPosition = null;
  }

  function setPlace(on) {
    shareLocation = on;
    store.set("shareLocation", on);
    placeBtn.setAttribute("aria-pressed", String(on));
    if (on) startWatching();
    else stopWatching();
  }

  function togglePlace() {
    if (shareLocation) {
      setPlace(false);
      setStatus("Location off");
      return;
    }
    if (!("geolocation" in navigator)) {
      setStatus("No location here", "error");
      return;
    }
    setStatus("Finding you…", "busy");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        lastPosition = { lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: pos.coords.accuracy, at: Date.now() };
        setPlace(true);
        setStatus("Location on");
      },
      (err) => setStatus(err.code === err.PERMISSION_DENIED ? "Location blocked" : "Can't find you", "error"),
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 },
    );
  }

  // Sent with every question: local time zone always, location when shared and fresh.
  function currentContext() {
    const context = {};
    try { context.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* unknown */ }
    if (shareLocation && lastPosition && Date.now() - lastPosition.at < 10 * 60 * 1000) {
      const { lat, lon, accuracy } = lastPosition;
      context.location = { lat, lon, accuracy };
    }
    return context;
  }

  function resetChat() {
    if (controller) controller.abort();
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    messages = [];
    store.set("messages", messages);
    setDraft("");
    setStatus("Ready");
    renderLatest();
    promptEl.focus();
  }

  // What the server sees: text turns, with a note so Claude knows which app "it" refers to.
  // Photos travel as ids; the server adds the image itself.
  function apiMessages() {
    return messages.map((m) => ({
      role: m.role,
      content: m.app ? `${m.content}\n\n[Saved app "${m.app.title}" (app_id: ${m.app.id})]` : m.content,
      ...(m.photo ? { photo: m.photo.id } : {}),
    }));
  }

  // Sends the typed draft, or `text` with a photo ({ id, at }) from askAboutPhoto().
  async function send(text = draft.trim(), photo = null) {
    if ((!text && !photo) || busy) return;
    busy = true;
    setDraft("");
    if ("speechSynthesis" in window) speechSynthesis.cancel();

    const userMessage = { role: "user", content: text, ...(photo ? { photo } : {}) };
    messages.push(userMessage);
    const label = questionLabel(userMessage);
    let answer = "";
    let roundStart = 0;
    let savedApp = null;
    showExchange(label, "", { streaming: true });
    setOpenApp(null);
    answerEl.scrollTop = 0;
    setStatus("Thinking…", "busy");

    controller = new AbortController();
    let failed = null;
    try {
      const res = await fetch("api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ messages: apiMessages(), context: currentContext() }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Error ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const event = JSON.parse(line);
          switch (event.type) {
            case "round":
              if (answer && !/\s$/.test(answer)) answer += " ";
              roundStart = answer.length;
              break;
            case "retry":
              answer = answer.slice(0, roundStart);
              answerEl.textContent = answer;
              break;
            case "text":
              setStatus("Answering…", "busy");
              answer += event.text;
              answerEl.textContent = answer;
              updateMore();
              break;
            case "status":
              setStatus(event.text, "busy");
              break;
            case "app":
              savedApp = { id: event.app.id, title: event.app.title };
              setOpenApp(savedApp);
              break;
            case "app_deleted":
              if (savedApp && savedApp.id === event.id) { savedApp = null; setOpenApp(null); }
              break;
            case "error":
              failed = event.error;
              break;
          }
        }
      }
    } catch (err) {
      failed = err.name === "AbortError" ? "Stopped." : err.message || "Network error.";
    } finally {
      busy = false;
      controller = null;
      answerEl.classList.remove("cursor");
    }

    answer = answer.trim();
    if (!answer && savedApp) answer = `Saved ${savedApp.title}.`;
    if (answer) {
      messages.push({ role: "assistant", content: answer, ...(savedApp ? { app: savedApp } : {}) });
      answerEl.textContent = answer;
    } else {
      messages.pop(); // drop the unanswered question so the conversation stays valid
    }
    store.set("messages", messages.slice(-40));

    if (failed && !answer) {
      showExchange(label, failed, { error: true });
      setStatus("Error", "error");
    } else {
      setStatus(failed ? "Stopped" : "Ready", failed ? "error" : "");
      speak(answer);
    }
    fitAnswer();
    updateMore();
    if (savedApp && view === "chat") openAppBtn.focus();
  }

  // --- Photos ------------------------------------------------------------------
  // The glasses camera is closed to web apps, so photos come from the phone page
  // (/photo). Pinching 📷 sends the newest one to Claude with the typed draft, the
  // question typed on the phone, or no question at all.

  function timeAgo(iso) {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (!Number.isFinite(s) || s < 60) return "just now";
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
  }

  let fetchingPhoto = false;

  async function askAboutPhoto() {
    if (busy || fetchingPhoto) return;
    if (kbdOpen) closeKeyboard({ focus: false });
    fetchingPhoto = true;
    setStatus("Getting photo…", "busy");
    let photo = null;
    try {
      const res = await fetch("api/photo/latest", { headers: authHeaders, cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
      photo = body.photo;
    } catch (err) {
      setStatus("Error", "error");
      showExchange("📷 Photo", err.message || "Couldn't get the photo.", { error: true });
      setOpenApp(null);
      return;
    } finally {
      fetchingPhoto = false;
    }
    if (!photo) {
      setStatus("No photo yet");
      showExchange("📷 Photo", `No photo yet. On your phone, open ${location.host}/photo and send one.`);
      setOpenApp(null);
      return;
    }
    const text = draft.trim() || photo.question || "";
    await send(text, { id: photo.id, at: photo.at });
    if (!statusEl.classList.contains("error")) setStatus(`Photo from ${timeAgo(photo.at)}`);
    photoBtn.focus();
  }

  function openApp(id) {
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    location.href = `apps/${encodeURIComponent(id)}/`;
  }

  // --- Apps view -------------------------------------------------------------

  async function showApps() {
    if (kbdOpen) closeKeyboard({ focus: false });
    view = "apps";
    welcomeEl.hidden = true;
    exchangeEl.hidden = true;
    moreEl.hidden = true;
    openAppBtn.hidden = true;
    appsView.hidden = false;
    appsEmpty.hidden = true;
    appList.replaceChildren();
    setStatus("Your apps");

    let list = [];
    try {
      const res = await fetch("api/apps", { headers: authHeaders });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
      list = body.apps;
    } catch (err) {
      setStatus(err.message || "Couldn't load apps", "error");
    }
    if (view !== "apps") return;

    appsEmpty.hidden = list.length > 0;
    for (const app of list) {
      const row = document.createElement("div");
      row.className = "app-row";
      const open = document.createElement("button");
      open.className = "focusable app-open";
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = app.title;
      const desc = document.createElement("span");
      desc.className = "desc";
      desc.textContent = app.description;
      open.append(title, desc);
      open.addEventListener("click", () => openApp(app.id));

      const del = document.createElement("button");
      del.className = "focusable app-delete";
      del.textContent = "✕";
      del.setAttribute("aria-label", `Delete ${app.title}`);
      del.addEventListener("click", () => deleteApp(app, row, del));
      del.addEventListener("blur", () => { del.classList.remove("confirm"); del.textContent = "✕"; });

      row.append(open, del);
      appList.append(row);
    }
    const first = appList.querySelector(".app-open");
    (first || appsBtn).focus();
  }

  async function deleteApp(app, row, del) {
    if (!del.classList.contains("confirm")) {
      del.classList.add("confirm");
      del.textContent = "Delete?";
      return;
    }
    try {
      const res = await fetch(`api/apps/${encodeURIComponent(app.id)}`, { method: "DELETE", headers: authHeaders });
      if (!res.ok) throw new Error();
      const sibling = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      setStatus(`Deleted ${app.title}`);
      if (sibling) sibling.querySelector(".app-open").focus();
      else { appsEmpty.hidden = false; appsBtn.focus(); }
    } catch {
      setStatus("Delete failed", "error");
    }
  }

  function showChat() {
    view = "chat";
    appsView.hidden = true;
    setStatus(busy ? "Thinking…" : "Ready", busy ? "busy" : "");
    renderLatest();
    promptEl.focus();
  }

  // --- On-screen keyboard ----------------------------------------------------
  // The page has no input, textarea or contenteditable element, so a pinch can
  // never open the glasses' voice / handwriting composer. Typed text lives only
  // in `draft` and is shown in a plain <p>.

  const fn = (k, label, w = 1, aria = label) => ({ k, label, w, aria });
  const LAYOUTS = {
    letters: [
      [..."qwertzuiopü"],
      [..."asdfghjklöä"],
      [fn("shift", "⇧", 1.5, "Shift"), ..."yxcvbnm", fn("back", "⌫", 1.5, "Delete")],
      [fn("layer", "123", 1.5, "Numbers and symbols"), ",", fn("space", "space", 5.5, "Space"), ".", fn("send", "Send", 2)],
    ],
    symbols: [
      [..."1234567890"],
      [..."-/:;()€&@\""],
      [..."ß?!'%+=#*", fn("back", "⌫", 1.5, "Delete")],
      [fn("layer", "ABC", 1.5, "Letters"), ",", fn("space", "space", 5.5, "Space"), ".", fn("send", "Send", 2)],
    ],
  };

  let kbdOpen = false;
  let layer = "letters";
  let shift = "off"; // "off" | "once" | "lock"

  const keyRows = () => [...keyboardEl.children].map((row) => [...row.children]);

  function showPromptEnd() {
    promptTextEl.scrollTop = promptTextEl.scrollHeight;
  }

  function autoShift() {
    if (shift === "lock" || layer !== "letters") return;
    const v = draft;
    shift = v === "" || /[.!?]\s$/.test(v) ? "once" : "off";
  }

  function updateKeyLabels() {
    const upper = shift !== "off";
    for (const btn of keyboardEl.querySelectorAll(".key")) {
      if (btn.dataset.ch) btn.textContent = upper ? btn.dataset.ch.toUpperCase() : btn.dataset.ch;
      if (btn.dataset.k === "shift") {
        btn.setAttribute("aria-pressed", String(upper));
        btn.classList.toggle("lock", shift === "lock");
      }
    }
  }

  function renderKeyboard() {
    const rows = keyRows();
    const active = document.activeElement;
    const r = rows.findIndex((row) => row.includes(active));
    const c = r >= 0 ? rows[r].indexOf(active) : -1;

    keyboardEl.replaceChildren(...LAYOUTS[layer].map((keys) => {
      const row = document.createElement("div");
      row.className = "kb-row";
      for (const key of keys) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "focusable key";
        if (typeof key === "string") {
          btn.dataset.ch = key;
          btn.textContent = key;
        } else {
          btn.dataset.k = key.k;
          btn.textContent = key.label;
          btn.setAttribute("aria-label", key.aria);
          btn.classList.add(key.k === "send" ? "send" : "fn");
          btn.style.setProperty("--w", key.w);
        }
        row.append(btn);
      }
      return row;
    }));
    updateKeyLabels();

    if (r >= 0) {
      const next = keyRows();
      const row = next[Math.min(r, next.length - 1)];
      row[Math.min(c, row.length - 1)].focus();
    }
  }

  function insertText(s) {
    if (!s) return;
    setDraft(draft + (shift !== "off" ? s.toUpperCase() : s));
    if (shift === "once") shift = "off";
    autoShift();
    updateKeyLabels();
    showPromptEnd();
  }

  function backspace() {
    setDraft(Array.from(draft).slice(0, -1).join(""));
    autoShift();
    updateKeyLabels();
    showPromptEnd();
  }

  function openKeyboard() {
    kbdOpen = true;
    layer = "letters";
    shift = "off";
    autoShift();
    keyboardEl.hidden = false;
    document.body.classList.add("kbd-open");
    renderKeyboard();
    keyRows()[1][5].focus();
    showPromptEnd();
    fitAnswer();
    updateMore();
  }

  function closeKeyboard({ focus = true } = {}) {
    kbdOpen = false;
    keyboardEl.hidden = true;
    document.body.classList.remove("kbd-open");
    promptTextEl.scrollTop = 0;
    fitAnswer();
    updateMore();
    if (focus) promptEl.focus();
  }

  function pressKey(btn) {
    if (btn.dataset.ch) return insertText(btn.dataset.ch);
    switch (btn.dataset.k) {
      case "space": insertText(" "); break;
      case "back": backspace(); break;
      case "shift":
        shift = shift === "off" ? "once" : shift === "once" ? "lock" : "off";
        updateKeyLabels();
        break;
      case "layer":
        layer = layer === "letters" ? "symbols" : "letters";
        if (layer === "symbols") shift = "off"; else autoShift();
        renderKeyboard();
        break;
      case "send":
        if (!draft.trim() || busy) return;
        closeKeyboard();
        send();
        break;
    }
  }

  keyboardEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".key");
    if (btn) pressKey(btn);
  });

  function focusNearest(row, from) {
    const box = from.getBoundingClientRect();
    const x = box.left + box.width / 2;
    let best = row[0];
    let bestDist = Infinity;
    for (const btn of row) {
      const b = btn.getBoundingClientRect();
      const d = Math.abs(b.left + b.width / 2 - x);
      if (d < bestDist) { best = btn; bestDist = d; }
    }
    best.focus();
  }

  // Returns true when the key was handled by the keyboard.
  function handleKeyboardKey(e) {
    const rows = keyRows();
    const active = document.activeElement;
    const r = rows.findIndex((row) => row.includes(active));
    switch (e.key) {
      case "ArrowLeft":
      case "ArrowRight": {
        e.preventDefault();
        if (r < 0) return true;
        const row = rows[r];
        const dir = e.key === "ArrowLeft" ? -1 : 1;
        row[(row.indexOf(active) + dir + row.length) % row.length].focus();
        return true;
      }
      case "ArrowUp":
        e.preventDefault();
        if (r > 0) focusNearest(rows[r - 1], active);
        else if (r === 0) promptEl.focus();
        else scrollAnswer(-1);
        return true;
      case "ArrowDown":
        e.preventDefault();
        if (r < 0) rows[1][5].focus();
        else if (r < rows.length - 1) focusNearest(rows[r + 1], active);
        return true;
      case "Enter":
        if (active === promptEl) {
          e.preventDefault();
          if (draft.trim() && !busy) { closeKeyboard(); send(); }
          return true;
        }
        return false; // pinch on a key: the button's own click handles it
      case "Escape":
        if (busy && controller) return false;
        e.preventDefault();
        closeKeyboard();
        return true;
      case "Backspace":
        e.preventDefault();
        backspace();
        return true;
    }
    return typeTyped(e);
  }

  // Lets a physical keyboard (browser / simulator) type into the prompt display.
  function typeTyped(e) {
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return false;
    e.preventDefault();
    insertText(e.key);
    return true;
  }

  promptEl.addEventListener("click", () => { if (!kbdOpen) openKeyboard(); });

  // --- Input -----------------------------------------------------------------

  photoBtn.addEventListener("click", () => { if (view === "apps") showChat(); askAboutPhoto(); });
  speakBtn.addEventListener("click", () => setSpeak(!speakAloud));
  placeBtn.addEventListener("click", togglePlace);
  appsBtn.addEventListener("click", () => (view === "apps" ? showChat() : showApps()));
  resetBtn.addEventListener("click", () => { if (view === "apps") showChat(); resetChat(); });
  openAppBtn.addEventListener("click", () => openApp(openAppBtn.dataset.id));

  const footerControls = [promptEl, photoBtn, speakBtn, placeBtn, appsBtn, resetBtn];

  function moveFocusIn(list, delta) {
    const i = list.indexOf(document.activeElement);
    const next = i < 0 ? 0 : Math.min(list.length - 1, Math.max(0, i + delta));
    list[next].focus();
  }

  function handleChatKey(e) {
    if (kbdOpen && handleKeyboardKey(e)) return;
    if (!kbdOpen && document.activeElement === promptEl) {
      if (e.key === "Enter") { e.preventDefault(); openKeyboard(); return; }
      if (e.key === "Backspace") { e.preventDefault(); backspace(); return; }
      if (typeTyped(e)) return;
    }
    switch (e.key) {
      case "ArrowUp": e.preventDefault(); scrollAnswer(-1); break;
      case "ArrowDown": e.preventDefault(); scrollAnswer(1); break;
      case "ArrowLeft":
      case "ArrowRight": {
        e.preventDefault();
        const list = openAppBtn.hidden ? footerControls : [openAppBtn, ...footerControls];
        moveFocusIn(list, e.key === "ArrowLeft" ? -1 : 1);
        break;
      }
      case "Enter":
        if (document.activeElement === promptEl && draft.trim()) {
          e.preventDefault();
          send();
        }
        break;
      case "Escape":
        // Back gesture: stop a reply in progress, otherwise leave the app as usual.
        if (busy && controller) { e.preventDefault(); controller.abort(); }
        break;
    }
  }

  function handleAppsKey(e) {
    const rows = [...appList.querySelectorAll(".app-row")];
    const active = document.activeElement;
    const rowIndex = rows.findIndex((r) => r.contains(active));
    const col = active && active.classList.contains("app-delete") ? 1 : 0;
    switch (e.key) {
      case "ArrowUp":
      case "ArrowDown": {
        e.preventDefault();
        if (!rows.length) return;
        const dir = e.key === "ArrowUp" ? -1 : 1;
        if (rowIndex < 0) { if (dir < 0) rows.at(-1).children[0].focus(); return; }
        const next = rowIndex + dir;
        if (next >= rows.length) appsBtn.focus();
        else if (next >= 0) rows[next].children[col].focus();
        rows[Math.max(0, Math.min(rows.length - 1, next))].scrollIntoView({ block: "nearest" });
        break;
      }
      case "ArrowLeft":
      case "ArrowRight": {
        e.preventDefault();
        const dir = e.key === "ArrowLeft" ? -1 : 1;
        if (rowIndex >= 0) rows[rowIndex].children[Math.max(0, Math.min(1, col + dir))].focus();
        else moveFocusIn(footerControls, dir);
        break;
      }
      case "Escape":
        e.preventDefault();
        showChat();
        break;
    }
  }

  document.addEventListener("keydown", (e) => (view === "apps" ? handleAppsKey(e) : handleChatKey(e)));

  // --- Start -----------------------------------------------------------------
  setSpeak(speakAloud);
  placeBtn.setAttribute("aria-pressed", String(shareLocation));
  if (shareLocation) startWatching(); // permission was granted earlier, so no prompt
  if (params.get("view") === "apps") {
    history.replaceState(null, "", location.pathname);
    showApps();
  } else {
    renderLatest();
    promptEl.focus();
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
