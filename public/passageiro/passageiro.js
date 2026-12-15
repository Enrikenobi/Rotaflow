// Igarapé Passageiro: onde está o ônibus, quando chega ao meu ponto e embarque pelo QR.
// Usa a mesma API do app principal (/api/session); não há regra de negócio nova aqui.
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const E = (x) =>
  String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// O token fica no aparelho para o passageiro não precisar entrar toda manhã (a sessão expira em 12 h no servidor).
const local = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
  del(k) {
    try {
      localStorage.removeItem(k);
    } catch {}
  },
};
const sessionToken = () => {
  try {
    return sessionStorage.getItem("rf2token");
  } catch {
    return null;
  }
};

const ICON = {
  now: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  lines:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 19c4 0 4-5 7-5s3-5 7-5"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="9" r="2"/><path d="M5 5h6"/></svg>',
  qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 14h3v3m4 0v4h-4m-3-3v3"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  me: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  locate: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>',
  bus: '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 18v3m8-3v3M8 15h.01M16 15h.01"/></svg>',
  river:
    '<svg class="river" viewBox="0 0 64 64" aria-hidden="true"><path d="M14 50c10 0 10-12 18-12s8-12 18-12" fill="none" stroke="#f6f1e6" stroke-width="6" stroke-linecap="round"/><circle cx="50" cy="26" r="7" fill="#f29e1f"/></svg>',
};

const S = {
  // O login recém-feito em / (passado pela aba) vale mais que um token antigo guardado aqui.
  token: sessionToken() || local.get("rfp:token") || "",
  D: null,
  tab: "agora",
  line: local.get("rfp:line") || "",
  pick: "", // viagem escolhida quando há mais de um ônibus na linha
  gpsPoint: null, // "minha localização" fica só na memória
  mapCfg: null,
  alerted: "",
  justBoarded: null,
};

// ---------- API ----------
async function api(action, body = {}) {
  let r;
  try {
    r = await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(S.token ? { Authorization: "Bearer " + S.token } : {}) },
      body: JSON.stringify({ action, ...body }),
      cache: "no-store",
    });
  } catch {
    throw Error("Sem internet. Confira a conexão e tente de novo.");
  }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && action !== "login") {
    logoutLocal();
    login("Sua sessão terminou. Entre de novo.");
    throw Error("Sua sessão terminou. Entre de novo.");
  }
  if (!r.ok) throw Error(d.error || "Não foi possível falar com o servidor.");
  return d;
}

let toastTimer = 0;
function toast(text, type = "") {
  const el = $("#toast");
  el.innerHTML = text ? '<div class="' + type + '">' + E(text) + "</div>" : "";
  clearTimeout(toastTimer);
  if (text) toastTimer = setTimeout(() => (el.innerHTML = ""), type === "err" ? 7000 : 4500);
}
function busy(fn) {
  return async (ev) => {
    const el = ev?.currentTarget;
    if (el) el.disabled = true;
    try {
      await fn(ev);
    } catch (e) {
      toast(e.message, "err");
    } finally {
      if (el && document.body.contains(el)) el.disabled = false;
    }
  };
}

// ---------- Tema (automático, claro ou escuro) ----------
function applyTheme() {
  const pref = local.get("rfp:theme") || "auto";
  const dark = pref === "dark" || (pref === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $('meta[name="theme-color"]').content = dark ? "#12100e" : "#0f4c3a";
  document.dispatchEvent(new Event("rfp:theme"));
}
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applyTheme);
applyTheme();

// ---------- Cálculo da chegada ----------
// Mesma regra do app principal: linha reta x 1,3 (desvio das ruas), na velocidade do veículo
// ou a 25 km/h quando parado/sem dado. É uma estimativa e a tela diz isso.
const ROAD_FACTOR = 1.3,
  DEFAULT_KMH = 25;
function km(a, b) {
  const k = Math.PI / 180,
    h = Math.sin(((b.lat - a.lat) * k) / 2) ** 2 + Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(((b.lng - a.lng) * k) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function etaMinutes(t, dist, factor = ROAD_FACTOR) {
  const v = t.position?.speed != null && t.position.speed > 2 ? t.position.speed * 3.6 : DEFAULT_KMH;
  return Math.max(1, Math.round(((dist * factor) / Math.min(Math.max(v, 12), 60)) * 60));
}
function nextStopIndex(p, st) {
  if (!st.length) return -1;
  let k = 0;
  st.forEach((s, i) => {
    if (km(p, s) < km(p, st[k])) k = i;
  });
  if (k < st.length - 1 && km(p, st[k + 1]) < km(st[k], st[k + 1])) return k + 1;
  return km(p, st[k]) < 0.15 && k < st.length - 1 ? k + 1 : k;
}
function status(t) {
  if (!t.position) return { label: "Aguardando GPS", cls: "off" };
  const age = Date.now() - t.position.measuredAt;
  if (age > 60000) return { label: "Sem sinal há " + Math.round(age / 60000) + " min", cls: "off" };
  if (age > 20000) return { label: "Sinal atrasado", cls: "late" };
  return { label: "Ao vivo", cls: "live" };
}

// ---------- Linha, ponto e viagem em foco ----------
const routes = () => S.D?.routes || [];
const trips = () => (S.D?.trips || []).filter((t) => !t.ended_at);
const routeOf = (id) => routes().find((r) => r.id === id);
const stopKey = (routeId) => "rfp:stop:" + routeId;
function myStopIndex(routeId) {
  const v = local.get(stopKey(routeId));
  return v === null || v === "" ? -1 : Number(v);
}
function setLine(routeId) {
  S.line = routeId || "";
  S.pick = "";
  if (S.line) local.set("rfp:line", S.line);
  else local.del("rfp:line");
}
// A bordo > escolhida > da minha linha > única rodando.
function focusTrip() {
  const ts = trips();
  // Com dois embarques ativos, vale o ônibus escolhido por último (S.pick).
  const aboard = ts.find((t) => t.boarded && t.id === S.pick) || ts.find((t) => t.boarded);
  if (aboard) return aboard;
  if (S.pick) {
    const p = ts.find((t) => t.id === S.pick);
    if (p) return p;
  }
  if (S.line) return ts.find((t) => t.route_id === S.line) || null;
  return ts.length === 1 ? ts[0] : null;
}

// Para onde o passageiro quer que o ônibus chegue: ponto escolhido da linha ou a localização atual.
function target(t) {
  const st = t?.stops || [];
  if (S.gpsPoint) return { name: "sua localização", lat: S.gpsPoint.lat, lng: S.gpsPoint.lng, index: -1 };
  const i = myStopIndex(t.route_id);
  if (i >= 0 && st[i]) return { ...st[i], index: i };
  return null;
}

function rideInfo(t) {
  const st = t.stops || [];
  const p = t.position;
  const next = p ? nextStopIndex(p, st) : -1;
  // Minutos acumulados até cada ponto ainda não passado.
  const times = st.map(() => null);
  if (p && next >= 0) {
    // Sem trânsito: pela distância ao longo do traçado das ruas, quando existe; senão linha reta x1,3.
    const path = routePath(routeOf(t.route_id));
    const pb = path ? project(path, p) : null;
    let acc = km(p, st[next]);
    for (let i = next; i < st.length; i++) {
      if (i > next) acc += km(st[i - 1], st[i]);
      const ps = pb && pb.d < 0.3 ? project(path, st[i]) : null;
      const along = ps && ps.d < 0.3 ? ps.along - pb.along : 0;
      times[i] = along > 0 ? etaMinutes(t, along, 1) : etaMinutes(t, acc);
    }
  }
  // Com o Mapbox: tempo com o trânsito de agora, descontando o que já passou desde a consulta.
  const tr = p ? trafficFor(t) : null;
  const lapse = tr ? (Date.now() - tr.at) / 1000 : 0;
  const mins = (sec) => Math.max(1, Math.round((sec - lapse) / 60));
  let traffic = false,
    slow = false;
  if (tr?.data.stops)
    tr.data.stops.forEach((sec, j) => {
      const i = tr.data.from + j;
      if (i >= next && i < st.length) {
        times[i] = mins(sec);
        traffic = true;
      }
    });
  const tg = target(t);
  let mine = null;
  if (p && tg) {
    if (tg.index >= 0) {
      mine = tg.index < next ? { passed: true } : { min: times[tg.index], meters: km(p, tg) * 1000 };
      const j = tg.index - (tr?.data.from ?? 0);
      if (tr?.data.stops?.[j] != null && tr.data.typical?.[j]) slow = tr.data.stops[j] > tr.data.typical[j] * 1.3 + 60;
    } else mine = { min: etaMinutes(t, km(p, tg)), meters: km(p, tg) * 1000 };
  }
  return { st, p, next, times, tg, mine, traffic, slow };
}

// Busca a chegada com trânsito no servidor a cada 30 s (o servidor também guarda por 25 s).
// Só pelos pontos da linha: a localização do passageiro nunca sai do aparelho.
let etaBusy = false;
const etaKey = (t) => t.id;
async function refreshEta(t) {
  if (!S.mapCfg?.traffic || !t?.position || etaBusy || document.visibilityState !== "visible") return;
  const key = etaKey(t);
  if (S.eta?.key === key && Date.now() - S.eta.at < 30000) return;
  etaBusy = true;
  let data = null;
  try {
    data = (await api("eta", { trip: t.id })).eta;
  } catch {
    // Sem resposta: fica a estimativa normal e tenta de novo daqui a 30 s.
  } finally {
    etaBusy = false;
  }
  S.eta = { key, trip: t.id, at: Date.now(), data };
  if (data && S.tab === "agora" && focusTrip()?.id === t.id) updateNow();
}

// ---------- Mapa ----------
// Leaflet com o mapa do Mapbox (quando há token) ou o OpenStreetMap em tom mais calmo.
// O ônibus desliza entre as posições do GPS seguindo o traçado da linha e aponta para onde vai;
// a linha forte mostra o caminho que falta até o seu ponto.
let map = null,
  tiles = null,
  layer = null,
  live = null,
  bus = null,
  anim = 0,
  lastSig = "",
  fittedFor = "",
  userMoved = false;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const isDark = () => document.documentElement.dataset.theme === "dark";
const mapColors = (dark) =>
  dark
    ? { ahead: "#e8c48f", casing: "#12100e", route: "#7d6f5c", stop: "#c8a06a", stopFill: "#1b1815" }
    : { ahead: "#0f4c3a", casing: "#ffffff", route: "#b9a888", stop: "#0f4c3a", stopFill: "#ffffff" };

let tilesFailed = false,
  googleFailed = false;
const googleDown = () => {
  googleFailed = true;
  setTiles();
};
function setTiles() {
  if (!map) return;
  if (tiles) tiles.remove();
  tiles = null;
  const el = map.getContainer();
  // Google Maps quando há chave; se ele falhar, Mapbox (ou o mapa configurado) e, por fim, OpenStreetMap.
  if (S.mapCfg?.googleKey && !googleFailed && window.IgarapeMaps) {
    const m = map,
      dark = isDark();
    el.classList.remove("map-osm");
    el.classList.add("map-own-dark");
    IgarapeMaps.layer(S.mapCfg.googleKey, dark, googleDown).then(
      (g) => {
        if (map !== m || tiles || isDark() !== dark) return;
        tiles = g.addTo(m);
        tiles.bringToBack();
      },
      googleDown,
    );
    return;
  }
  // Se o provedor falhar (bloqueio, cota, rede), fica no OpenStreetMap até recarregar a página.
  const c = S.mapCfg?.tiles && !tilesFailed ? S.mapCfg : null;
  tiles = L.tileLayer(c ? (isDark() && c.tilesDark) || c.tiles : "https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    tileSize: c?.tileSize || 256,
    zoomOffset: c?.zoomOffset || 0,
    attribution: c ? c.attribution : "© OpenStreetMap",
    // O site usa no-referrer; OpenStreetMap e tokens restritos do Mapbox exigem Referer. Enviamos só a origem.
    referrerPolicy: "strict-origin-when-cross-origin",
  }).addTo(map);
  if (c) {
    let ok = 0,
      bad = 0;
    const layer0 = tiles;
    tiles.on("tileload", () => ok++);
    tiles.on("tileerror", () => {
      if (++bad < 3 || ok || tiles !== layer0) return;
      tilesFailed = true;
      setTiles();
    });
  }
  el.classList.toggle("map-osm", !c);
  el.classList.toggle("map-own-dark", !!c?.tilesDark);
}
document.addEventListener("rfp:theme", () => {
  setTiles();
  lastSig = "";
  if (S.D && S.tab === "agora") updateNow();
});

function initMap() {
  if (map) {
    map.remove();
    map = null;
  }
  cancelAnimationFrame(anim);
  bus = null;
  tiles = null;
  lastSig = "";
  fittedFor = "";
  userMoved = false;
  if (!window.L || !$("#map")) return;
  map = L.map("map", { zoomControl: false, attributionControl: true, preferCanvas: false, zoomSnap: 0.25 }).setView([-3.1, -60.0], 12);
  setTiles();
  layer = L.layerGroup().addTo(map);
  live = L.layerGroup().addTo(map);
  // Só gestos da pessoa param o "seguir o ônibus"; zoom e enquadramento automáticos não contam.
  map.on("dragstart", () => (userMoved = true));
  map.getContainer().addEventListener("wheel", () => (userMoved = true), { passive: true });
  map.getContainer().addEventListener("touchstart", (e) => e.touches.length > 1 && (userMoved = true), { passive: true });
}

// Projeta um ponto no traçado: segmento, ponto mais próximo, distância até ele e km percorridos (along).
function project(path, p) {
  let best = null,
    along = 0;
  const kx = Math.cos((p.lat * Math.PI) / 180);
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i],
      b = path[i + 1];
    const dx = (b[1] - a[1]) * kx,
      dy = b[0] - a[0],
      l2 = dx * dx + dy * dy;
    const f = l2 ? Math.max(0, Math.min(1, ((p.lng - a[1]) * kx * dx + (p.lat - a[0]) * dy) / l2)) : 0;
    const q = { lat: a[0] + (b[0] - a[0]) * f, lng: a[1] + (b[1] - a[1]) * f };
    const seg = km({ lat: a[0], lng: a[1] }, { lat: b[0], lng: b[1] });
    const d = km(p, q);
    if (!best || d < best.d) best = { i, q, d, along: along + seg * f };
    along += seg;
  }
  return best;
}
const routePath = (r) => (Array.isArray(r?.path) && r.path.length > 1 ? r.path : null);
function bearing(a, b) {
  const k = Math.PI / 180,
    y = Math.sin((b.lng - a.lng) * k) * Math.cos(b.lat * k),
    x = Math.cos(a.lat * k) * Math.sin(b.lat * k) - Math.sin(a.lat * k) * Math.cos(b.lat * k) * Math.cos((b.lng - a.lng) * k);
  return (Math.atan2(y, x) / k + 360) % 360;
}

// Chegada com trânsito ainda válida para esta viagem (até 2 min).
function trafficFor(t) {
  const e = S.eta;
  return e && e.trip === t.id && e.data && Date.now() - e.at < 120000 ? e : null;
}

// Caminho que falta: do ônibus até o seu ponto (ou até o fim da linha), pelas ruas quando possível.
function aheadLine(t, r, st, tg) {
  const p = t.position;
  const dest = tg || (t.boarded && st.length ? st.at(-1) : null);
  if (!p || !dest) return null;
  const tr = trafficFor(t);
  // A rota com trânsito vai até o destino pedido (localização) ou até o último ponto.
  const base = tr?.data?.path?.length > 1 ? tr.data.path : routePath(r);
  if (!base) return null;
  const a = project(base, p),
    b = project(base, dest);
  if (!a || !b || a.d > 0.3 || b.d > 0.3 || b.along <= a.along) return null;
  return [[a.q.lat, a.q.lng], ...base.slice(a.i + 1, b.i + 1), [b.q.lat, b.q.lng]];
}

function busClass(t) {
  const s = status(t);
  return s.cls === "live" ? "" : s.cls === "late" ? "stale" : "offline";
}
function setHeading(deg) {
  if (!bus) return;
  bus.heading = deg;
  const el = bus.getElement()?.querySelector(".hd");
  if (el) {
    el.style.transform = "rotate(" + Math.round(deg) + "deg)";
    el.classList.add("on");
  }
}
function slide(pts) {
  cancelAnimationFrame(anim);
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + km(pts[i - 1], pts[i]));
  const total = acc.at(-1);
  // Saltos grandes (sinal perdido) não animam; o resto leva quase o intervalo entre posições.
  const dur = reduceMotion.matches || total > 1.5 || document.visibilityState !== "visible" ? 0 : 4600;
  const t0 = performance.now();
  const step = (now) => {
    if (!bus) return;
    const f = dur ? Math.min(1, (now - t0) / dur) : 1;
    const d = total * f;
    let i = 1;
    while (i < pts.length - 1 && acc[i] < d) i++;
    const a = pts[i - 1],
      b = pts[i],
      k = acc[i] - acc[i - 1] ? (d - acc[i - 1]) / (acc[i] - acc[i - 1]) : 1;
    bus.setLatLng([a.lat + (b.lat - a.lat) * k, a.lng + (b.lng - a.lng) * k]);
    if (km(a, b) > 0.004) setHeading(bearing(a, b));
    if (f < 1) anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
}
function placeBus(t, r) {
  const p = t?.position;
  if (!p) {
    cancelAnimationFrame(anim);
    if (bus) map.removeLayer(bus);
    bus = null;
    return null;
  }
  const path = routePath(r);
  const pr = path ? project(path, p) : null;
  const onRoad = pr && pr.d < 0.04;
  // Com o GPS a até 40 m do traçado, o ônibus "gruda" na rua, como nos apps de corrida.
  const goal = onRoad ? pr.q : { lat: p.lat, lng: p.lng };
  const cls = busClass(t);
  if (!bus || bus.trip !== t.id) {
    // Troca de ônibus: a animação do anterior não pode mover o novo.
    cancelAnimationFrame(anim);
    if (bus) map.removeLayer(bus);
    bus = L.marker([goal.lat, goal.lng], {
      icon: L.divIcon({
        html: '<div class="busm"><span class="hd"><i></i></span><div class="bus ' + cls + '">' + ICON.bus + "</div></div>",
        className: "",
        iconSize: [48, 48],
        iconAnchor: [24, 24],
      }),
      keyboard: false,
      zIndexOffset: 1000,
    })
      .bindTooltip("Ônibus " + E(t.vehicle))
      .addTo(map);
    Object.assign(bus, { trip: t.id, at: goal, pr: onRoad ? pr : null, heading: null });
    // Sem movimento ainda: aponta para o próximo trecho do traçado.
    if (onRoad && pr.i + 1 < path.length) setHeading(bearing(goal, { lat: path[pr.i + 1][0], lng: path[pr.i + 1][1] }));
    return goal;
  }
  const el = bus.getElement()?.querySelector(".bus");
  if (el) el.className = "bus " + cls;
  const from = bus.at;
  if (km(from, goal) < 0.003) return goal;
  let pts = [from, goal];
  // Pelo traçado quando os dois pontos estão nele e o avanço faz sentido (sem atalhos nem ré).
  if (onRoad && bus.pr && pr.along >= bus.pr.along && pr.along - bus.pr.along < km(from, goal) * 3 + 0.3)
    pts = [from, ...path.slice(bus.pr.i + 1, pr.i + 1).map(([lat, lng]) => ({ lat, lng })), goal];
  bus.pr = onRoad ? pr : null;
  bus.at = goal;
  slide(pts);
  return goal;
}

function drawMap(t, routeOnly) {
  if (!map) return;
  const r = t ? routeOf(t.route_id) : routeOnly;
  const st = t?.stops || r?.stops || [];
  const tg = t ? target(t) : null;
  const dark = isDark();
  const C = mapColors(dark);
  const path = routePath(r);
  const sig = JSON.stringify([t?.id, r?.id, st.length, tg, dark, path?.length, S.gpsPoint, t?.boarded]);
  const mineIdx = tg?.index ?? -1;
  if (sig !== lastSig) {
    lastSig = sig;
    layer.clearLayers();
    // Linha inteira, discreta; o trecho que falta vem por cima, forte.
    const line = path || (st.length > 1 ? st.map((p) => [p.lat, p.lng]) : null);
    if (line) {
      L.polyline(line, { color: C.casing, weight: 8, opacity: 0.9, lineCap: "round", lineJoin: "round", interactive: false }).addTo(layer);
      L.polyline(line, { color: C.route, weight: 4, opacity: 0.95, lineCap: "round", lineJoin: "round", dashArray: path ? null : "2 9", interactive: false }).addTo(layer);
    }
    st.forEach((p, i) => {
      if (i === mineIdx) return;
      L.circleMarker([p.lat, p.lng], { radius: 5, color: C.stop, weight: 3, fillColor: C.stopFill, fillOpacity: 1 })
        .bindTooltip(E(p.name))
        .addTo(layer);
    });
    // Seu ponto (ou você): pino laranja pulsando.
    const pin = tg ? [tg.lat, tg.lng] : null;
    if (pin)
      L.marker(pin, { icon: L.divIcon({ html: '<div class="pin"></div>', className: "", iconSize: [22, 22], iconAnchor: [11, 11] }), keyboard: false })
        .bindTooltip(tg.index >= 0 ? "Seu ponto: " + E(tg.name) : "Você")
        .addTo(layer);
  }
  live.clearLayers();
  if (t?.position) {
    const ahead = aheadLine(t, r, st, tg);
    if (ahead) {
      L.polyline(ahead, { color: C.casing, weight: 11, opacity: 1, lineCap: "round", lineJoin: "round", interactive: false }).addTo(live);
      L.polyline(ahead, { color: C.ahead, weight: 6, opacity: 1, lineCap: "round", lineJoin: "round", interactive: false }).addTo(live);
    }
  }
  const busAt = placeBus(t, r);
  // Enquadra uma vez por viagem/destino: ônibus + seu ponto; sem ônibus, a linha toda.
  const fitKey = [t?.id || routeOnly?.id || "", mineIdx, tg ? "t" : "", busAt ? "b" : ""].join(":");
  const xy = [];
  if (busAt) xy.push([busAt.lat, busAt.lng]);
  if (tg) xy.push([tg.lat, tg.lng]);
  if (!busAt) st.forEach((p) => xy.push([p.lat, p.lng]));
  if (userMoved || !xy.length) return;
  if (fittedFor !== fitKey) {
    // Durante uma animação de zoom o Leaflet ignora outro enquadramento: tenta de novo quando ela acabar.
    if (map._animatingZoom) {
      map.once("zoomend", () => S.tab === "agora" && updateNow());
      return;
    }
    fittedFor = fitKey;
    if (xy.length === 1) map.setView(xy[0], 15, { animate: !reduceMotion.matches });
    else map.fitBounds(xy, { paddingTopLeft: [48, 64], paddingBottomRight: [64, 48], maxZoom: 16, animate: !reduceMotion.matches });
  } else if (busAt && !map.getBounds().pad(-0.04).contains([busAt.lat, busAt.lng])) {
    // O ônibus chegou na borda: reenquadra ônibus e destino com um deslize suave.
    if (xy.length > 1) map.flyToBounds(xy, { paddingTopLeft: [48, 64], paddingBottomRight: [64, 48], maxZoom: 16, duration: 1.2, animate: !reduceMotion.matches });
    else map.panTo([busAt.lat, busAt.lng], { animate: !reduceMotion.matches, duration: 1.2 });
  }
}

// ---------- Telas ----------
function shell() {
  const u = S.D.user;
  $("#root").innerHTML =
    '<div class="app">' +
    '<header class="topbar"><div class="wordmark"><img src="/logo.svg" alt="" width="32" height="32">igarapé</div>' +
    '<div class="who">' + E(u.name.split(" ")[0]) + "<br>" + E(u.org) + "</div></header>" +
    '<nav class="tabs" aria-label="Seções">' +
    tabBtn("agora", "Agora", ICON.now) +
    tabBtn("linhas", "Linhas", ICON.lines) +
    tabBtn("embarcar", "Embarcar", ICON.qr, "board-tab") +
    tabBtn("conta", "Conta", ICON.me) +
    "</nav><main id=\"main\"></main></div>";
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => go(b.dataset.tab)));
}
function tabBtn(id, label, icon, cls = "") {
  return '<button data-tab="' + id + '" class="' + cls + '"><span class="icon">' + icon + "</span>" + label + "</button>";
}
function markTabs() {
  document.querySelectorAll(".tabs button").forEach((b) => {
    if (b.dataset.tab === S.tab) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  const aboard = trips().some((t) => t.boarded);
  const bt = $(".board-tab");
  if (bt) {
    bt.classList.toggle("boarded", aboard);
    bt.lastChild.textContent = aboard ? "A bordo" : "Embarcar";
    $(".icon", bt).innerHTML = aboard ? ICON.check : ICON.qr;
  }
}
function go(tab) {
  if (tab !== "embarcar") stopScanner();
  S.tab = tab;
  if (tab !== "embarcar") S.justBoarded = null;
  markTabs();
  render();
  window.scrollTo(0, 0);
}
function render() {
  const m = $("#main");
  if (!m) return;
  if (S.tab === "agora") return renderNow(m);
  if (S.tab === "linhas") return renderLines(m);
  if (S.tab === "embarcar") return renderBoard(m);
  if (S.tab === "conta") return renderAccount(m);
}

// Agora: o mapa em cima e, por baixo, quanto falta para o ônibus chegar.
function renderNow(m) {
  if (!$("#map")) {
    m.innerHTML =
      '<div class="now-layout"><div class="mapwrap"><div id="map" role="img" aria-label="Mapa com o ônibus e os pontos da linha"></div>' +
      '<button class="recenter" id="recenter" aria-label="Centralizar no ônibus">' + ICON.locate + "</button></div>" +
      '<section class="sheet"><div class="sheet-inner" id="sheet"></div></section></div>';
    initMap();
    $("#recenter").onclick = () => {
      userMoved = false;
      fittedFor = "";
      updateNow();
    };
  }
  updateNow();
}
function updateNow() {
  const el = $("#sheet");
  if (!el) return;
  const t = focusTrip();
  if (t) {
    el.innerHTML = rideHtml(t);
    bindRide(t);
    drawMap(t);
    alertIfClose(t);
    refreshEta(t);
    return;
  }
  const ts = trips();
  const line = routeOf(S.line);
  if (line) {
    const onLine = ts.filter((x) => x.route_id === line.id);
    el.innerHTML =
      '<div class="section-head"><h2>' + E(line.name) + "</h2>" +
      '<p class="muted">' + (line.shift ? "Turno " + E(line.shift) + ". " : "") + "Nenhum ônibus desta linha está rodando agora.</p></div>" +
      '<p class="note">Assim que o motorista iniciar a viagem, o ônibus aparece aqui com o tempo até o seu ponto. Deixe esta tela aberta ou volte mais perto do horário.</p>' +
      stopSelect(line, myStopIndex(line.id)) +
      stopsHtml(line.stops || [], -1, [], myStopIndex(line.id)) +
      (ts.length && !onLine.length ? '<button class="link" id="seeothers">Ver os ' + ts.length + " ônibus rodando agora</button>" : "");
    bindStopSelect(line.id);
    const others = $("#seeothers");
    if (others) others.onclick = () => go("linhas");
    drawMap(null, line);
    return;
  }
  if (ts.length > 1) {
    el.innerHTML =
      '<div class="section-head"><h2>Qual é o seu ônibus?</h2><p class="muted">' + ts.length + " ônibus rodando agora. Escolha a sua linha e a gente lembra da próxima vez.</p></div>" +
      '<div class="picker">' +
      ts.map((x) => '<button class="choice" data-line="' + E(x.route_id) + '" data-trip="' + E(x.id) + '"><b>' + E(x.route) + "</b><small>Ônibus " + E(x.vehicle) + " · " + E(status(x).label) + '</small><span class="go" aria-hidden="true">›</span></button>').join("") +
      "</div>";
    el.querySelectorAll("[data-line]").forEach(
      (b) =>
        (b.onclick = () => {
          setLine(b.dataset.line);
          S.pick = b.dataset.trip;
          updateNow();
        }),
    );
    drawMap(null, null);
    return;
  }
  el.innerHTML =
    '<div class="section-head"><h2>Nenhum ônibus rodando agora</h2><p class="muted">Escolha a sua linha para ver os pontos e acompanhar o ônibus quando a viagem começar.</p></div>' +
    (routes().length
      ? '<button class="btn" id="choose">Escolher minha linha</button>'
      : '<p class="note">Sua empresa ainda não cadastrou linhas. Fale com a transportadora.</p>');
  const c = $("#choose");
  if (c) c.onclick = () => go("linhas");
  drawMap(null, null);
}
function rideHtml(t) {
  const info = rideInfo(t);
  const s = status(t);
  const r = routeOf(t.route_id);
  // `min` vira o número grande; `word` é usado quando não há minutos para mostrar.
  let cls = "",
    lead = "",
    min = null,
    word = "";
  const toEnd = info.next >= 0 ? info.times[info.st.length - 1] : null;
  if (t.boarded) {
    cls = "aboard";
    if (toEnd != null) {
      lead = "A bordo até " + E(info.st.at(-1).name) + ", em cerca de";
      min = toEnd;
    } else {
      lead = "Você está a bordo";
      word = "Boa viagem";
    }
  } else if (!info.p) {
    lead = "A viagem começou, mas o GPS do ônibus ainda não respondeu";
    word = "Aguardando";
  } else if (info.mine?.passed) {
    lead = "O ônibus já passou pelo seu ponto";
    word = "Já passou";
  } else if (info.mine) {
    const arriving = info.mine.min <= 3 || info.mine.meters < 500;
    if (arriving) cls = "arriving";
    lead = (arriving ? "Chegando em " : "Chega em ") + E(info.tg.name) + (arriving ? "" : " em cerca de");
    min = info.mine.min;
  } else if (info.next >= 0) {
    lead = "Próxima parada: " + E(info.st[info.next].name);
    min = info.times[info.next];
  } else {
    lead = "Ônibus em rota";
    word = s.label;
  }
  const big = min != null ? min + "<small>min</small>" : E(word);
  const isWord = min == null;
  return (
    '<div class="eta ' + cls + '" aria-live="polite">' +
    '<p class="lead">' + lead + "</p>" +
    '<p class="big' + (isWord ? " word" : "") + '">' + big + "</p>" +
    '<div class="meta"><span class="state ' + s.cls + '"><i></i>' + E(s.label) + "</span>" +
    (info.traffic && !t.boarded && info.p ? '<span class="traffic' + (info.slow ? " slow" : "") + '">' + (info.slow ? "Trânsito lento" : "Com trânsito") + "</span>" : "") +
    "<span>" + E(t.route) + '</span><span class="vehicle">' + E(t.vehicle) + "</span></div></div>" +
    (t.boarded ? "" : stopSelect(r || { id: t.route_id, stops: info.st }, S.gpsPoint ? -2 : myStopIndex(t.route_id))) +
    stopsHtml(info.st, info.next, info.times, info.tg?.index ?? -1) +
    (t.boarded ? "" : '<button class="btn action" id="toboard">' + ICON.qr.replace("<svg", '<svg width="22" height="22"') + "Embarcar com o QR do ônibus</button>") +
    (trips().filter((x) => x.route_id === t.route_id).length > 1 ? '<button class="link" id="otherbus">Ver outro ônibus desta linha</button>' : "") +
    '<p class="fineprint">' +
    (info.traffic
      ? "Tempos calculados com o trânsito de agora, pela posição do GPS do ônibus. "
      : "Tempos aproximados pela posição do GPS do ônibus; o trânsito pode mudar o horário. ") +
    (t.passengers || 0) + (t.passengers === 1 ? " pessoa embarcou" : " pessoas embarcaram") + " nesta viagem.</p>"
  );
}
function stopSelect(r, sel) {
  const st = r.stops || [];
  if (!st.length) return "";
  return (
    '<div class="mystop"><label>Meu ponto<select id="mystop">' +
    '<option value="">Escolha onde você sobe</option>' +
    st.map((p, i) => '<option value="' + i + '"' + (sel === i ? " selected" : "") + ">" + E(p.name) + "</option>").join("") +
    '<option value="gps"' + (sel === -2 ? " selected" : "") + ">Onde estou agora (GPS)</option>" +
    "</select></label></div>"
  );
}
function bindStopSelect(routeId) {
  const s = $("#mystop");
  if (!s) return;
  s.onchange = async () => {
    if (s.value === "gps") {
      const here = await hereNow(12000);
      if (!here) {
        toast("Não foi possível ler a sua localização. Libere o GPS para este site ou escolha um ponto da lista.", "err");
        s.value = "";
        return;
      }
      S.gpsPoint = here;
      toast("Usando a sua localização atual. Ela fica só neste aparelho.");
    } else {
      S.gpsPoint = null;
      if (s.value === "") local.del(stopKey(routeId));
      else local.set(stopKey(routeId), s.value);
    }
    S.alerted = "";
    lastSig = "";
    updateNow();
  };
}
function stopsHtml(st, next, times, mine) {
  if (!st.length) return "";
  return (
    '<ol class="river" aria-label="Pontos da linha">' +
    st
      .map((x, i) => {
        const done = next >= 0 && i < next;
        const cls = [done ? "done" : "", i === next ? "now" : "", i === mine ? "mine" : ""].join(" ").trim();
        const when = done ? "passou" : times[i] != null ? "~" + times[i] + " min" : "";
        return '<li class="' + cls + '"><span class="dot"></span><b>' + E(x.name) + "</b><em>" + when + "</em></li>";
      })
      .join("") +
    "</ol>"
  );
}
function bindRide(t) {
  bindStopSelect(t.route_id);
  const b = $("#toboard");
  if (b) b.onclick = () => go("embarcar");
  const o = $("#otherbus");
  if (o)
    o.onclick = () => {
      const same = trips().filter((x) => x.route_id === t.route_id);
      S.pick = same[(same.findIndex((x) => x.id === t.id) + 1) % same.length].id;
      lastSig = "";
      updateNow();
    };
}
// Aviso quando o ônibus está chegando: vibra uma vez por viagem e ponto.
function alertIfClose(t) {
  if (t.boarded) return;
  const info = rideInfo(t);
  if (!info.mine || info.mine.passed || status(t).cls !== "live") return;
  if (info.mine.min > 3 && info.mine.meters > 500) return;
  const key = t.id + ":" + (info.tg.index ?? "gps");
  if (S.alerted === key) return;
  S.alerted = key;
  try {
    navigator.vibrate?.([200, 100, 200]);
  } catch {}
  toast("Seu ônibus está chegando em " + info.tg.name + ".");
}

// Linhas: todas as linhas da empresa, com as que estão rodando agora em destaque.
function renderLines(m) {
  const ts = trips();
  const rs = [...routes()].sort((a, b) => (ts.some((t) => t.route_id === b.id) ? 1 : 0) - (ts.some((t) => t.route_id === a.id) ? 1 : 0));
  m.innerHTML =
    '<div class="view"><div class="section-head"><h1>Linhas</h1><p class="muted">Escolha a sua linha. O Igarapé lembra dela neste aparelho.</p></div>' +
    (rs.length
      ? '<div class="picker">' +
        rs
          .map((r) => {
            const running = ts.filter((t) => t.route_id === r.id);
            const sub = running.length
              ? '<span class="live-tag">' + (running.length === 1 ? "1 ônibus rodando agora" : running.length + " ônibus rodando agora") + "</span>"
              : (r.shift ? "Turno " + E(r.shift) + " · " : "") + (r.stops?.length || 0) + " pontos";
            return '<button class="choice' + (r.id === S.line ? " selected" : "") + '" data-line="' + E(r.id) + '"' + (r.id === S.line ? ' aria-current="true"' : "") + "><b>" + E(r.name) + "</b><small>" + sub + '</small><span class="go" aria-hidden="true">' + (r.id === S.line ? "Minha linha" : "›") + "</span></button>";
          })
          .join("") +
        "</div>"
      : '<p class="note">Sua empresa ainda não cadastrou linhas. Fale com a transportadora.</p>') +
    "</div>";
  m.querySelectorAll("[data-line]").forEach(
    (b) =>
      (b.onclick = () => {
        setLine(b.dataset.line);
        S.gpsPoint = null;
        go("agora");
      }),
  );
}

// Embarcar: câmera lendo o QR do ônibus ou o código digitado.
let scanStream = null;
function stopScanner() {
  if (scanStream) scanStream.getTracks().forEach((t) => t.stop());
  scanStream = null;
}
function renderBoard(m) {
  const f = focusTrip();
  const aboard = f?.boarded ? f : null;
  if (S.justBoarded || aboard) {
    const b = S.justBoarded || { route: aboard.route, vehicle: aboard.vehicle };
    m.innerHTML =
      '<div class="view"><div class="success"><div class="check">' + ICON.check + "</div>" +
      "<h1>" + (S.justBoarded ? "Embarque registrado" : "Você está a bordo") + "</h1>" +
      '<p class="muted">' + E(b.route) + ' · ônibus <span class="mono">' + E(b.vehicle) + "</span></p></div>" +
      '<div class="stack"><button class="btn" id="seeride">Acompanhar a viagem</button>' +
      '<button class="btn ghost" id="again">Embarquei em outro ônibus</button></div></div>';
    $("#seeride").onclick = () => go("agora");
    $("#again").onclick = () => {
      S.justBoarded = null;
      openScanView(m);
    };
    return;
  }
  openScanView(m);
}
function openScanView(m) {
  const canScan = "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia;
  m.innerHTML =
    '<div class="view stack"><div class="section-head"><h1>Embarcar</h1><p class="muted">' +
    (canScan ? "Aponte a câmera para o QR colado no ônibus." : "Digite o código impresso abaixo do QR do ônibus.") +
    " O embarque só vale perto do veículo.</p></div>" +
    (canScan
      ? '<div class="scanner" id="scanner"><video id="scanvideo" playsinline muted></video><div class="frame"></div><p class="hint">Procurando o QR…</p></div>' +
        '<button class="btn action" id="startcam">Abrir a câmera</button>'
      : "") +
    '<label class="codefield">Código do ônibus<input id="boardcode" inputmode="text" placeholder="ABCD-2345" autocomplete="off" autocapitalize="characters" maxlength="9"></label>' +
    '<button class="btn" id="boardtyped">Registrar embarque</button>' +
    noQrHtml() +
    "</div>";
  $("#boardtyped").onclick = busy(async () => {
    stopScanner();
    await boardWith($("#boardcode").value);
  });
  $("#boardcode").onkeydown = (e) => {
    if (e.key === "Enter") $("#boardtyped").click();
  };
  const nq = $("#noqr");
  if (nq)
    nq.onclick = busy(async () => {
      const t = focusTrip();
      if (!t) throw Error("Escolha o seu ônibus na aba Agora primeiro.");
      await api("checkin", { trip: t.id });
      S.justBoarded = { route: t.route, vehicle: t.vehicle };
      await load();
      markTabs();
      render();
    });
  if (canScan) {
    $("#scanner").classList.add("hidden");
    $("#startcam").onclick = busy(startCamera);
    // Se a pessoa já autorizou a câmera antes, abre direto.
    navigator.permissions
      ?.query({ name: "camera" })
      .then((p) => {
        if (p.state === "granted" && S.tab === "embarcar") startCamera().catch(() => {});
      })
      .catch(() => {});
  }
}
function noQrHtml() {
  const t = focusTrip();
  if (!t) return "";
  return '<button class="link" id="noqr">O ônibus ' + E(t.vehicle) + " não tem QR? Registrar embarque assim mesmo</button>";
}
async function startCamera() {
  stopScanner();
  const box = $("#scanner");
  if (!box) return;
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
  } catch {
    toast("Não foi possível abrir a câmera. Digite o código impresso abaixo do QR.", "err");
    return;
  }
  box.classList.remove("hidden");
  $("#startcam")?.classList.add("hidden");
  const video = $("#scanvideo");
  video.srcObject = scanStream;
  await video.play().catch(() => {});
  const detector = new BarcodeDetector({ formats: ["qr_code"] });
  const tick = async () => {
    if (!scanStream || !document.body.contains(video)) return stopScanner();
    try {
      const [hit] = await detector.detect(video);
      if (hit) {
        stopScanner();
        $(".hint", box).textContent = "QR lido. Registrando…";
        try {
          await boardWith(hit.rawValue);
        } catch (e) {
          toast(e.message, "err");
          if ($("#startcam")) $("#startcam").classList.remove("hidden");
          box.classList.add("hidden");
        }
        return;
      }
    } catch {}
    setTimeout(tick, 250);
  };
  tick();
}
function hereNow(timeout = 8000) {
  return new Promise((ok) => {
    if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => ok(null),
      { enableHighAccuracy: true, timeout, maximumAge: 30000 },
    );
  });
}
async function boardWith(raw) {
  const m = String(raw).match(/embarque=([0-9A-Za-z-]+)/);
  const code = (m ? m[1] : String(raw)).toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (code.length !== 8) throw Error("O código tem 8 letras e números, como ABCD-2345.");
  const here = await hereNow();
  const r = await api("qrCheckin", { code, ...(here || {}) });
  local.del("rfp:board");
  S.justBoarded = { route: r.trip.route, vehicle: r.trip.vehicle };
  S.pick = r.trip.id;
  await load();
  const t = trips().find((x) => x.id === r.trip.id);
  if (t) setLine(t.route_id), (S.pick = t.id);
  try {
    navigator.vibrate?.(120);
  } catch {}
  S.tab = "embarcar";
  markTabs();
  render();
}

// Conta: tema, problemas relatados e sair.
let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  if (S.tab === "conta") render();
});
function renderAccount(m) {
  const u = S.D.user;
  const pref = local.get("rfp:theme") || "auto";
  const ts = trips();
  const inc = S.D.incidents || [];
  m.innerHTML =
    '<div class="view stack"><div class="section-head"><h1>' + E(u.name) + '</h1><p class="muted">Passageiro de ' + E(u.org) + "</p></div>" +
    '<div class="group"><h3>Aparência</h3><div class="segmented" role="group" aria-label="Tema">' +
    [["auto", "Automático"], ["light", "Claro"], ["dark", "Escuro"]]
      .map(([k, l]) => '<button data-theme-pref="' + k + '" aria-pressed="' + (pref === k) + '">' + l + "</button>")
      .join("") +
    "</div></div>" +
    (installPrompt ? '<div class="group"><h3>Ter o Igarapé na tela inicial</h3><p class="muted small">Abre direto no seu ônibus, sem procurar o link.</p><button class="btn" id="install">Instalar no celular</button></div>' : "") +
    '<div class="group"><h3>Relatar um problema</h3>' +
    (ts.length
      ? '<label>Ônibus<select id="inctrip">' +
        ts.map((t) => '<option value="' + E(t.id) + '"' + (focusTrip()?.id === t.id ? " selected" : "") + ">" + E(t.route) + " · " + E(t.vehicle) + "</option>").join("") +
        '</select></label><label>O que aconteceu<select id="inccat">' +
        ["Atraso", "Pane", "Conforto", "Limpeza", "Condução", "Outros"].map((x) => "<option>" + x + "</option>").join("") +
        '</select></label><label>Detalhes<textarea id="incdesc" maxlength="500" placeholder="Ex.: o ônibus passou direto pelo ponto"></textarea></label><button class="btn" id="report">Enviar para a transportadora</button>'
      : '<p class="muted small">Dá para relatar um problema enquanto um ônibus está rodando.</p>') +
    (inc.length
      ? "<div>" +
        inc
          .slice(0, 8)
          .map(
            (i) =>
              '<div class="incident"><b>' + E(i.category) + '</b><span class="badge' + (i.status === "Resolvida" ? " ok" : "") + '">' + E(i.status) + "</span><small>" + E(i.description || "Sem detalhes") + " · " + new Date(i.created_at).toLocaleDateString("pt-BR") + "</small></div>",
          )
          .join("") +
        "</div>"
      : "") +
    "</div>" +
    '<button class="btn danger" id="logout">Sair desta conta</button>' +
    '<p class="fineprint">Igarapé · seu ponto e a sua localização ficam só neste aparelho. <a href="/">Área da operação</a></p></div>';
  m.querySelectorAll("[data-theme-pref]").forEach(
    (b) =>
      (b.onclick = () => {
        local.set("rfp:theme", b.dataset.themePref);
        applyTheme();
        render();
      }),
  );
  const ins = $("#install");
  if (ins)
    ins.onclick = async () => {
      installPrompt.prompt();
      await installPrompt.userChoice.catch(() => {});
      installPrompt = null;
      render();
    };
  const rep = $("#report");
  if (rep)
    rep.onclick = busy(async () => {
      await api("incident", { trip: $("#inctrip").value, category: $("#inccat").value, description: $("#incdesc").value });
      toast("Problema enviado para a transportadora.");
      await load();
      render();
    });
  $("#logout").onclick = busy(async () => {
    await api("logout").catch(() => {});
    logoutLocal();
    login();
  });
}

// ---------- Entrada ----------
function logoutLocal() {
  S.token = "";
  S.D = null;
  local.del("rfp:token");
  try {
    sessionStorage.removeItem("rf2token");
  } catch {}
  stopScanner();
}
function login(msg = "") {
  if (map) {
    map.remove();
    map = null;
  }
  const pending = local.get("rfp:board");
  $("#root").innerHTML =
    '<div class="login"><section class="login-top">' + ICON.river +
    '<div class="wordmark"><img src="/logo.svg" alt="" width="40" height="40">igarapé</div>' +
    "<h1>Seu fretado, na hora certa.</h1>" +
    "<p>Veja onde o ônibus está, quanto falta para chegar ao seu ponto e registre o embarque pelo QR.</p></section>" +
    '<form class="login-form" id="loginform" novalidate>' +
    (pending ? '<p class="note">Entre para registrar o embarque no ônibus que você escaneou.</p>' : "") +
    (msg ? '<p class="note err">' + E(msg) + "</p>" : "") +
    '<label>Email<input id="email" type="email" autocomplete="username" inputmode="email" placeholder="voce@empresa.com" required></label>' +
    '<label>Senha<input id="password" type="password" autocomplete="current-password" required></label>' +
    '<button class="btn" id="enter" type="submit">Entrar</button>' +
    '<p class="foot">Use o email e a senha que a sua empresa ou a transportadora cadastrou. Esqueceu a senha? Peça uma nova a quem administra o transporte.</p>' +
    '<p class="foot">É motorista ou da transportadora? <a href="/">Entre pela área da operação</a>.</p></form></div>';
  $("#loginform").onsubmit = (e) => {
    e.preventDefault();
    busy(async () => {
      const r = await api("login", { email: $("#email").value, password: $("#password").value });
      S.token = r.token;
      local.set("rfp:token", S.token);
      await start();
    })({ currentTarget: $("#enter") });
  };
}
async function load() {
  S.D = await api("data");
  // Viagem escolhida que acabou: volta para a regra normal.
  if (S.pick && !trips().some((t) => t.id === S.pick)) S.pick = "";
  if (S.line && !routeOf(S.line)) setLine("");
}
async function start() {
  await load();
  if (S.D.user.role !== "passenger") {
    // Motorista e administrador usam o app principal com o mesmo login.
    try {
      sessionStorage.setItem("rf2token", S.token);
    } catch {}
    local.del("rfp:token");
    local.del("rfp:board");
    location.replace("/");
    return;
  }
  local.set("rfp:token", S.token);
  shell();
  const pending = local.get("rfp:board");
  S.tab = pending || S.tab === "embarcar" ? "embarcar" : S.tab;
  markTabs();
  render();
  if (pending) {
    try {
      await boardWith(pending);
    } catch (e) {
      local.del("rfp:board");
      toast(e.message, "err");
    }
  }
}

// Atualiza a cada 5 s com a tela aberta; para quando o celular bloqueia (economiza bateria e dados).
let polling = false;
async function refresh() {
  if (polling || !S.D || document.visibilityState !== "visible") return;
  polling = true;
  try {
    await load();
    markTabs();
    if (S.tab === "agora") updateNow();
  } catch (e) {
    // Sessão expirada já leva ao login dentro de api().
    if (S.token) toast(e.message, "err");
  } finally {
    polling = false;
  }
}
setInterval(refresh, 5000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refresh();
  else stopScanner();
});
addEventListener("online", () => toast("Conexão de volta."));
addEventListener("offline", () => toast("Sem internet. Os horários voltam a atualizar quando o sinal voltar.", "err"));

(async () => {
  const hash = new URLSearchParams(location.hash.slice(1));
  const board = hash.get("embarque");
  if (board) local.set("rfp:board", board);
  if (hash.get("aba") === "embarcar") S.tab = "embarcar";
  if (board || hash.get("aba")) history.replaceState(null, "", location.pathname);
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 4000);
    S.mapCfg = (await (await fetch("/api/session", { cache: "no-store", signal: ctl.signal })).json()).map || null;
  } catch {}
  if (!S.token) return login();
  try {
    await start();
  } catch (e) {
    logoutLocal();
    login(navigator.onLine ? "" : e.message);
  }
})();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
