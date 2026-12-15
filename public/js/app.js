const $ = (s) => document.querySelector(s),
  E = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    ),
  fmt = (x) => (x ? new Date(x).toLocaleString("pt-BR") : "—"),
  roleName = (r) => ({ admin: "Administrador", driver: "Motorista", passenger: "Passageiro" })[r] || r;
const store = {
  getItem(k) {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem(k, v) {
    try {
      sessionStorage.setItem(k, v);
    } catch {}
  },
  removeItem(k) {
    try {
      sessionStorage.removeItem(k);
    } catch {}
  },
};
// Fila de GPS fica no localStorage: sobrevive a fechar a aba ou o app até ser enviada.
const keep = {
  getItem(k) {
    try {
      return localStorage.getItem(k) ?? sessionStorage.getItem(k);
    } catch {
      return store.getItem(k);
    }
  },
  setItem(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      store.setItem(k, v);
    }
  },
  removeItem(k) {
    try {
      localStorage.removeItem(k);
    } catch {}
    store.removeItem(k);
  },
};
let token = store.getItem("rf2token") || "",
  D = null,
  page = "overview",
  map = null,
  layer = null,
  selected = null,
  history = [],
  stopDraft = [],
  editId = null,
  watch = null,
  wake = null,
  active = null,
  shareCode = "",
  queue = [],
  sending = false,
  lastSample = 0,
  polling = false,
  shared = null,
  myPoint = null,
  lastAlert = 0,
  stopRequested = false;
const pageNames = {
  overview: "Visão geral",
  vehicles: "Frota",
  routes: "Rotas",
  people: "Usuários",
  clients: "Contratantes",
  driver: "Motorista",
  history: "Viagens",
  incidents: "Ocorrências",
  audit: "Auditoria",
  passenger: "Minha rota",
  public: "Acompanhar viagem",
};
const publicCode = new URLSearchParams(location.hash.slice(1)).get("trip");
// QR do veículo aponta para /#embarque=CODIGO: a câmera do celular abre o app e faz o check-in.
let boardFromLink = new URLSearchParams(location.hash.slice(1)).get("embarque") || store.getItem("rfboard") || "",
  mapCfg = null;
const fmtCode = (c) => String(c || "").replace(/^(.{4})(.{4})$/, "$1-$2");
function note(t = "", type = "") {
  $("#notice").innerHTML = t ? '<div class="note ' + type + '">' + E(t) + "</div>" : "";
}
async function api(action, b = {}) {
  let r = await fetch("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ action, ...b }),
    cache: "no-store",
  });
  let d = await r.json();
  if (!r.ok) throw Error(d.error || "Erro de conexão");
  return d;
}
const get = (id) => document.getElementById(id).value,
  btn = (t, id, cls = "") => '<button class="btn ' + cls + '" id="' + id + '">' + t + "</button>",
  input = (label, id, ph = "", type = "text", val = "") =>
    "<label>" +
    label +
    '<input id="' +
    id +
    '" type="' +
    type +
    '" placeholder="' +
    E(ph) +
    '" value="' +
    E(val) +
    '"></label>',
  metric = (t, v) => '<div class="metric"><small>' + t + "</small><b>" + E(v) + "</b></div>",
  title = (t, d) =>
    '<div class="eyebrow">IGARAPÉ / ' + E((pageNames[page] || page).toUpperCase()) + "</div><h1>" + t + "</h1><p>" + d + "</p>",
  table = (headers, rows) =>
    '<div class="tablewrap"><table><thead><tr>' +
    headers.map((x) => "<th>" + x + "</th>").join("") +
    "</tr></thead><tbody>" +
    (rows.length
      ? rows
          .map(
            (r) =>
              "<tr>" +
              r.map((c, i) => '<td data-label="' + E(String(headers[i] ?? "").replace(/<[^>]*>/g, "")) + '">' + c + "</td>").join("") +
              "</tr>",
          )
          .join("")
      : '<tr><td colspan="' + headers.length + '">Nenhum registro.</td></tr>') +
    "</tbody></table></div>";
function bind(id, fn) {
  let el = $("#" + id);
  if (el) el.onclick = fn;
}
function busy(fn) {
  return async (e) => {
    const el = e?.currentTarget;
    if (el) el.disabled = true;
    try {
      await fn();
    } catch (err) {
      note(err.message, "err");
    } finally {
      if (el) el.disabled = false;
    }
  };
}
function km(a, b) {
  const k = Math.PI / 180,
    h =
      Math.sin(((b.lat - a.lat) * k) / 2) ** 2 +
      Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(((b.lng - a.lng) * k) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function status(t) {
  if (t.ended_at) return "Encerrada";
  if (!t.position) return "Aguardando GPS";
  const a = Date.now() - t.position.measuredAt;
  return a > 60000 ? "Sem sinal" : a > 20000 ? "Sinal atrasado" : "Ao vivo";
}
function tmetrics(t) {
  const p = t?.position,
    age = p ? Math.max(0, Math.floor((Date.now() - p.measuredAt) / 1000)) : null;
  return (
    '<div class="metrics">' +
    metric("Status", t ? status(t) : "—") +
    metric("Último GPS", age == null ? "—" : age + " s") +
    metric("Velocidade", p?.speed == null ? "—" : Math.round(p.speed * 3.6) + " km/h") +
    metric("Precisão", p ? Math.round(p.accuracy) + " m" : "—") +
    "</div><p>Distância registrada: " +
    Number(t?.distance_km || 0).toFixed(2) +
    " km • " +
    (t?.passengers || 0) +
    " check-ins registrados (não confirma ocupação física).</p>"
  );
}
let followMap = false,
  lastMapTrips = [],
  lastMapPoints = [],
  lastDraw = "";
function mapBox() {
  return '<div class="card mapcard"><div class="row"><h2>Mapa operacional</h2><span class="pill">GPS REAL</span></div><div class="maptoolbar"><button class="btn secondary" id="mapfit">⌖ Centralizar</button><button class="btn secondary" id="mapfollow" aria-pressed="false">Seguir veículo</button><button class="btn secondary" id="mapexpand">Tela cheia</button></div><div class="map" id="map">Carregando mapa…</div><div class="legend"><span><i class="dot" style="background:#0f4c3a"></i>Online</span><span><i class="dot" style="background:#e08a0b"></i>Atrasado</span><span><i class="dot" style="background:#8a8278"></i>Sem sinal</span><span><i class="dot" style="background:#4b1f3f"></i>Embarque</span></div><p class="foot">Linhas pontilhadas conectam os pontos; não indicam percurso rodoviário. © OpenStreetMap.</p></div>';
}
function initMap() {
  if (map) {
    map.remove();
    map = null;
  }
  lastDraw = "";
  followMap = false;
  document.body.classList.remove("mapfull");
  if (!$("#map")) return;
  if (!window.L) {
    $("#map").textContent = "Mapa indisponível. Consulte os indicadores GPS.";
    return;
  }
  $("#map").textContent = "";
  map = L.map("map", { preferCanvas: true }).setView([-3.1, -60.0], 12);
  // Mapbox (ou outro provedor) quando configurado no servidor; senão OpenStreetMap.
  // Se o provedor falhar (bloqueio, cota, rede), volta sozinho para o OpenStreetMap.
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const osm = () =>
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap contributors",
      // O site usa no-referrer; o OpenStreetMap recusa tiles sem Referer. Enviamos só a origem.
      referrerPolicy: "strict-origin-when-cross-origin",
    });
  const own = () => {
    if (!mapCfg?.tiles) return osm().addTo(map);
    if (mapCfg.tilesDark) $("#map")?.classList.add("map-own-dark");
    const lay = L.tileLayer((dark && mapCfg.tilesDark) || mapCfg.tiles, {
      maxZoom: 19,
      tileSize: mapCfg.tileSize || 256,
      zoomOffset: mapCfg.zoomOffset || 0,
      attribution: mapCfg.attribution,
      referrerPolicy: "strict-origin-when-cross-origin",
    }).addTo(map);
    let ok = 0,
      bad = 0;
    lay.on("tileload", () => ok++);
    lay.on("tileerror", () => {
      if (++bad < 3 || ok || !map) return;
      map.removeLayer(lay);
      $("#map")?.classList.remove("map-own-dark");
      osm().addTo(map);
    });
  };
  // Google Maps quando há chave; se falhar, o mapa de antes.
  if (mapCfg?.googleKey && window.IgarapeMaps) {
    const m = map;
    let fellBack = false;
    const fallback = () => {
      if (fellBack || map !== m) return;
      fellBack = true;
      m.eachLayer((l) => l instanceof L.GridLayer && m.removeLayer(l));
      $("#map")?.classList.remove("map-own-dark");
      own();
    };
    $("#map").classList.add("map-own-dark");
    IgarapeMaps.layer(mapCfg.googleKey, dark, fallback).then((g) => map === m && !fellBack && g.addTo(m).bringToBack(), fallback);
  } else own();
  layer = L.layerGroup().addTo(map);
  map.on("dragstart", () => {
    followMap = false;
    if ($("#mapfollow")) {
      $("#mapfollow").setAttribute("aria-pressed", "false");
      $("#mapfollow").textContent = "Seguir veículo";
    }
  });
  bind("mapfit", () => {
    lastDraw = "";
    draw(lastMapTrips, lastMapPoints, true);
  });
  bind("mapfollow", () => {
    followMap = !followMap;
    $("#mapfollow").setAttribute("aria-pressed", String(followMap));
    $("#mapfollow").textContent = followMap ? "Seguindo • ativo" : "Seguir veículo";
    if (followMap) {
      lastDraw = "";
      draw(lastMapTrips, lastMapPoints, true);
    }
  });
  bind("mapexpand", () => {
    const card = $(".mapcard");
    const on = card.classList.toggle("expanded");
    document.body.classList.toggle("mapfull", on);
    $("#mapexpand").textContent = on ? "Fechar tela cheia" : "Tela cheia";
    setTimeout(() => map.invalidateSize(), 100);
  });
}
function draw(trips, points = [], focus = false) {
  if (!map) return;
  lastMapTrips = trips;
  lastMapPoints = points;
  const sig = JSON.stringify([trips.map((t) => [t.id, t.position, t.stops, status(t)]), points, myPoint]);
  if (sig === lastDraw && !focus && !followMap) return;
  lastDraw = sig;
  layer.clearLayers();
  const xy = [];
  for (const t of trips) {
    const stops = t.stops || [];
    const path = D?.routes?.find((r) => r.id === t.route_id)?.path;
    if (Array.isArray(path) && path.length > 1)
      L.polyline(path, { color: "#4b1f3f", weight: 4, opacity: 0.75 }).addTo(layer);
    else if (stops.length > 1)
      L.polyline(
        stops.map((p) => [p.lat, p.lng]),
        { color: "#4b1f3f", weight: 2, dashArray: "5 7", opacity: 0.6 },
      ).addTo(layer);
    stops.forEach((p, i) => {
      xy.push([p.lat, p.lng]);
      L.circleMarker([p.lat, p.lng], {
        radius: 6,
        color: "#fff",
        weight: 2,
        fillColor: "#4b1f3f",
        fillOpacity: 1,
      })
        .bindTooltip(i + 1 + ". " + E(p.name))
        .addTo(layer);
    });
    if (t.position) {
      const p = t.position,
        st = status(t),
        cl = st === "Ao vivo" ? "" : st === "Sinal atrasado" ? "stale" : "offline";
      xy.push([p.lat, p.lng]);
      const svg =
        '<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 18v3m8-3v3M8 15h.01M16 15h.01"/></svg>';
      L.marker([p.lat, p.lng], {
        icon: L.divIcon({
          html: '<div class="bus ' + cl + '">' + svg + "</div>",
          className: "",
          iconSize: [39, 39],
          iconAnchor: [19, 19],
        }),
      })
        .bindTooltip(E(t.vehicle) + " • " + E(st))
        .addTo(layer);
      if (trips.length === 1 && Number.isFinite(p.accuracy))
        L.circle([p.lat, p.lng], {
          radius: p.accuracy,
          weight: 1,
          color: "#0f4c3a",
          fillOpacity: 0.08,
        }).addTo(layer);
    }
  }
  if (points.length > 1) {
    L.polyline(
      points.map((p) => [p.lat, p.lng]),
      { color: "#0f4c3a", weight: 4 },
    ).addTo(layer);
    for (const p of [points[0], points.at(-1)]) xy.push([p.lat, p.lng]);
  }
  if (myPoint) {
    L.circleMarker([myPoint.lat, myPoint.lng], {
      color: "#fff",
      weight: 3,
      fillColor: "#f29e1f",
      fillOpacity: 1,
      radius: 8,
    })
      .bindTooltip("Meu ponto")
      .addTo(layer);
    xy.push([myPoint.lat, myPoint.lng]);
  }
  if (followMap && trips.length === 1 && trips[0].position)
    map.panTo([trips[0].position.lat, trips[0].position.lng], { animate: false });
  else if (focus && xy.length) {
    if (xy.length === 1) map.setView(xy[0], 15);
    else map.fitBounds(xy, { padding: [30, 30], maxZoom: 15 });
  }
}
function auth(setup = false) {
  document.body.className = "role-auth";
  $("#shell").style.display = "block";
  $("#nav").classList.add("hidden");
  $("#head").textContent = "v2.8 • Mobilidade";
  $("#app").innerHTML =
    '<div class="auth card stack"><div class="authhero"><div class="eyebrow">IGARAPÉ / MOBILIDADE CORPORATIVA</div><h2>Conectamos pessoas e caminhos.</h2><p>Transporte corporativo com mais previsibilidade.</p></div><div class="eyebrow">ACESSO SEGURO</div><h1>' +
    (setup ? "Criar empresa" : "Bem-vindo ao Igarapé") +
    "</h1><p>" +
    (setup
      ? "Configure sua organização com a chave privada do piloto."
      : "Entre com sua conta corporativa.") +
    "</p>" +
    (setup
      ? input("Empresa", "org", "Ex.: Transportadora piloto") +
        input("Seu nome", "name") +
        input("Chave do piloto", "key", "", "password")
      : "") +
    input("Email", "email", "email@empresa.com", "email") +
    input("Senha (mínimo 10 caracteres)", "password", "", "password") +
    btn(setup ? "Criar conta administrativa" : "Entrar", "login") +
    btn(setup ? "Já tenho conta" : "Cadastrar transportadora", "toggle", "secondary") +
    (!setup
      ? '<div class="roles"><div class="rolechoice"><b>Motorista</b><small>Minha jornada e GPS</small></div><a class="rolechoice link" href="/passageiro/"><b>Passageiro →</b><small>Meu ônibus e embarque</small></a><div class="rolechoice"><b>Transportadora</b><small>Gestão da operação</small></div><a class="rolechoice link" href="/contratante.html"><b>Empresa contratante →</b><small>Portal de serviços</small></a></div>'
      : "") +
    "</div>";
  bind("toggle", () => {
    note();
    auth(!setup);
  });
  bind(
    "login",
    busy(async () => {
      const r = await api(setup ? "setup" : "login", {
        email: get("email"),
        password: get("password"),
        ...(setup ? { org: get("org"), name: get("name"), key: get("key") } : {}),
      });
      token = r.token;
      store.setItem("rf2token", token);
      await load();
      if (toPassengerSite()) return;
      page = D.user.role === "driver" ? "driver" : D.user.role === "passenger" ? "passenger" : "overview";
      render();
      note("Conta conectada.");
      pendingBoard();
    }),
  );
}
async function load() {
  D = await api("data");
  const running = D.trips.find((t) => !t.ended_at && t.driver_id === D.user.id);
  active = running?.id || null;
  if (active) {
    try {
      queue = JSON.parse(keep.getItem("rfq:" + active) || "[]");
      shareCode = store.getItem("rfs:" + active) || "";
    } catch {
      queue = [];
    }
  }
}
// Ícones de traço, iguais em qualquer celular (os símbolos Unicode variavam de aparelho para aparelho).
const svgIco = (d) =>
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + d + "</svg>";
const navIco = {
  overview: svgIco('<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>'),
  vehicles: svgIco('<rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 18v3m8-3v3M8 15h.01M16 15h.01"/>'),
  routes: svgIco('<path d="M5 19c4 0 4-5 7-5s3-5 7-5"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="9" r="2"/><path d="M5 5h6"/>'),
  people: svgIco('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.6-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.7.7 2.9 2.4 3.5 5.2"/>'),
  clients: svgIco('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h2m2 0h2M9 11h2m2 0h2M9 15h2m2 0h2M10 21v-3h4v3"/>'),
  driver: svgIco('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M12 14.5V21M9.6 11.3 3.3 9.6m11.1 1.7 6.3-1.7"/>'),
  history: svgIco('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  incidents: svgIco('<path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4m0 4h.01"/>'),
  audit: svgIco('<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
  passenger: svgIco('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  logout: svgIco('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>'),
  more: svgIco('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
};
function nav() {
  document.body.className = "role-" + D.user.role;
  const admin = D.user.role === "admin",
    items = admin
      ? [
          ["overview", "Visão geral"],
          ["vehicles", "Frota"],
          ["routes", "Rotas e pontos"],
          ["people", "Usuários"],
          ["clients", "Contratantes"],
          ["driver", "Motorista"],
          ["history", "Viagens e relatórios"],
          ["incidents", "Ocorrências"],
          ["audit", "Auditoria"],
        ]
      : D.user.role === "driver"
        ? [
            ["driver", "Minha viagem"],
            ["history", "Histórico"],
            ["incidents", "Ocorrências"],
          ]
        : [
            ["passenger", "Minha rota"],
            ["incidents", "Ocorrências"],
          ];
  $("#shell").style.display = "";
  $("#nav").classList.remove("hidden");
  // No celular a barra inferior mostra 4 atalhos; o resto (e Sair) fica em "Mais".
  const many = items.length > 4,
    navBtn = ([k, t], i) =>
      '<button data-page="' +
      k +
      '" class="' +
      (page === k ? "active" : "") +
      (many && i >= 4 ? " extra" : "") +
      '"' +
      (page === k ? ' aria-current="page"' : "") +
      '><span class="navico" aria-hidden="true">' +
      (navIco[k] || "•") +
      "</span><span>" +
      t +
      "</span></button>";
  $("#nav").classList.toggle("has-more", many);
  $("#nav").classList.remove("open");
  $("#nav").innerHTML =
    '<div class="caption" style="padding:8px 12px">' +
    E(D.user.org) +
    "</div>" +
    items.slice(0, 4).map(navBtn).join("") +
    (many
      ? '<button id="navmore" class="navmore' +
        (items.slice(4).some(([k]) => k === page) ? " active" : "") +
        '" aria-expanded="false"><span class="navico" aria-hidden="true">' +
        navIco.more +
        "</span><span>Mais</span></button>"
      : "") +
    '<div class="navextra">' +
    items
      .slice(4)
      .map((x, i) => navBtn(x, i + 4))
      .join("") +
    '<button id="logout" class="' +
    (many ? "extra" : "") +
    '"><span class="navico" aria-hidden="true">' +
    navIco.logout +
    "</span><span>Sair</span></button></div>";
  // Toque fora do painel "Mais" (no fundo escurecido) fecha o painel.
  $("#nav").onclick = (e) => {
    if (e.target === e.currentTarget) $("#nav").classList.remove("open");
  };
  bind("navmore", (e) => {
    const open = $("#nav").classList.toggle("open");
    e.currentTarget.setAttribute("aria-expanded", String(open));
  });
  $("#head").textContent = D.user.name + " • " + roleName(D.user.role);
  document.querySelectorAll("[data-page]").forEach(
    (b) =>
      (b.onclick = () => {
        page = b.dataset.page;
        selected = null;
        history = [];
        editId = null;
        stopDraft = [];
        note();
        render();
      }),
  );
  bind(
    "logout",
    busy(async () => {
      if (watch !== null) throw Error("Encerre ou pause o GPS antes de sair.");
      await api("logout");
      token = "";
      store.removeItem("rf2token");
      D = null;
      auth();
    }),
  );
}
function tripList(ts) {
  return (
    '<div class="stack">' +
    (ts.length
      ? ts
          .map(
            (t) =>
              '<button class="trip" data-trip="' +
              t.id +
              '"><b>' +
              E(t.route) +
              "</b><small>" +
              E(t.vehicle) +
              " • " +
              E(status(t)) +
              " • " +
              Number(t.distance_km).toFixed(1) +
              " km</small></button>",
          )
          .join("")
      : "<p>Nenhuma viagem registrada.</p>") +
    "</div>"
  );
}
function render() {
  if (!D) return auth();
  nav();
  let a = $("#app");
  if (page === "clients") {
    clientAdmin();
    return;
  }
  if (page === "overview") {
    const ts = D.trips.filter((t) => !t.ended_at);
    a.innerHTML =
      title("Central operacional", "Monitore a frota da sua empresa em tempo real.") +
      '<div class="metrics" id="dashmetrics">' +
      metric("Veículos", D.vehicles.length) +
      metric("Viagens ativas", ts.length) +
      metric("Com sinal", ts.filter((t) => status(t) === "Ao vivo").length) +
      metric("Ocorrências abertas", D.incidents.filter((i) => i.status === "Aberta").length) +
      '</div><div class="grid mapgrid">' +
      mapBox() +
      '<div class="card"><h2>Operação atual</h2><div id="trips">' +
      tripList(ts) +
      '</div><div id="detail"></div></div></div>';
    initMap();
    draw(ts, [], true);
    tripBindings();
  }
  if (page === "vehicles") {
    const v = D.vehicles.find((x) => x.id === editId) || {};
    a.innerHTML =
      title("Frota", "Cadastre ônibus e vans para a operação.") +
      '<div class="grid"><div class="card stack"><h2>' +
      (editId ? "Editar veículo" : "Novo veículo") +
      "</h2>" +
      input("Código", "code", "RF-001", "text", v.code) +
      input("Placa", "plate", "", "text", v.plate) +
      input("Capacidade", "capacity", "44", "number", v.capacity) +
      btn("Salvar veículo", "save") +
      btn("Limpar", "clear", "secondary") +
      '<div id="qrbox"></div></div><div class="card">' +
      table(
        ["Código", "Placa", "Lugares", ""],
        D.vehicles.map((x) => [
          E(x.code),
          E(x.plate),
          E(x.capacity),
          '<button class="btn secondary" data-edit="' +
            x.id +
            '">Editar</button> <button class="btn secondary" data-qr="' +
            x.id +
            '">QR de embarque</button>',
        ]),
      ) +
      "</div></div>";
    bind(
      "save",
      busy(async () => {
        await api("vehicle", {
          id: editId,
          code: get("code"),
          plate: get("plate"),
          capacity: Number(get("capacity")),
        });
        editId = null;
        await load();
        render();
        note("Veículo salvo.");
      }),
    );
    bind("clear", () => {
      editId = null;
      render();
    });
    editBindings();
    document.querySelectorAll("[data-qr]").forEach((b) => (b.onclick = busy(() => showQr(b.dataset.qr))));
  }
  if (page === "routes") {
    const r = D.routes.find((x) => x.id === editId) || {};
    a.innerHTML =
      title(
        "Rotas e pontos",
        "Cadastre o itinerário na ordem das paradas. Clique no mapa ou utilize o GPS atual.",
      ) +
      '<div class="grid"><div class="card stack"><h2>' +
      (editId ? "Editar rota" : "Nova rota") +
      "</h2>" +
      input("Nome da rota", "rname", "", "text", r.name) +
      input("Turno", "shift", "Administrativo / 1º turno", "text", r.shift) +
      '<div id="stops"></div><div class="row">' +
      btn("+ Adicionar ponto", "add", "secondary") +
      btn("Usar GPS atual", "gps", "secondary") +
      "</div>" +
      btn("Salvar rota", "save") +
      btn("Nova rota", "clear", "secondary") +
      "<h2>Rotas cadastradas</h2>" +
      table(
        ["Rota", "Turno", "Pontos", ""],
        D.routes.map((x) => [
          E(x.name),
          E(x.shift),
          x.stops.length,
          '<button class="btn secondary" data-edit="' + x.id + '">Editar</button>',
        ]),
      ) +
      "</div>" +
      mapBox() +
      "</div>";
    initMap();
    if (map)
      map.on("click", (e) => {
        readStops();
        stopDraft.push({
          name: "Ponto " + (stopDraft.length + 1),
          lat: e.latlng.lat.toFixed(6),
          lng: e.latlng.lng.toFixed(6),
        });
        renderStops();
      });
    renderStops();
    bind("add", () => {
      readStops();
      stopDraft.push({ name: "", lat: "", lng: "" });
      renderStops();
    });
    bind("gps", () =>
      navigator.geolocation.getCurrentPosition(
        (p) => {
          readStops();
          stopDraft.push({
            name: "Ponto " + (stopDraft.length + 1),
            lat: p.coords.latitude.toFixed(6),
            lng: p.coords.longitude.toFixed(6),
          });
          renderStops();
        },
        (e) => note(e.message, "err"),
        { enableHighAccuracy: true, timeout: 15000 },
      ),
    );
    bind(
      "save",
      busy(async () => {
        readStops();
        if (stopDraft.some((p) => !p.lat || !p.lng)) throw Error("Preencha coordenadas");
        await api("route", { id: editId, name: get("rname"), shift: get("shift"), stops: stopDraft });
        editId = null;
        stopDraft = [];
        await load();
        render();
        note("Rota salva.");
      }),
    );
    bind("clear", () => {
      editId = null;
      stopDraft = [];
      render();
    });
    editBindings();
  }
  if (page === "people") {
    a.innerHTML =
      title("Usuários", "Crie contas individuais para motoristas, passageiros e gestores.") +
      '<div class="grid"><div class="card stack">' +
      input("Nome", "name") +
      input("Email", "email", "", "email") +
      input("Senha inicial (10+ caracteres)", "password", "", "password") +
      '<label>Perfil<select id="role"><option value="driver">Motorista</option><option value="passenger">Passageiro</option><option value="admin">Administrador</option></select></label>' +
      btn("Cadastrar usuário", "save") +
      '</div><div class="card">' +
      table(
        ["Nome", "Email", "Perfil", "Status", ""],
        D.people.map((x) => [
          E(x.name),
          E(x.email),
          roleName(x.role),
          x.active ? "Ativo" : "Inativo",
          x.id === D.user.id
            ? "Você"
            : '<button class="btn secondary" data-user="' +
              x.id +
              '">' +
              (x.active ? "Desativar" : "Ativar") +
              "</button>",
        ]),
      ) +
      "</div></div>";
    bind(
      "save",
      busy(async () => {
        await api("user", {
          name: get("name"),
          email: get("email"),
          password: get("password"),
          role: get("role"),
        });
        await load();
        render();
        note("Usuário cadastrado.");
      }),
    );
    document.querySelectorAll("[data-user]").forEach(
      (b) =>
        (b.onclick = busy(async () => {
          const u = D.people.find((x) => x.id === b.dataset.user);
          await api("userStatus", { id: u.id, active: !u.active });
          await load();
          render();
        })),
    );
  }
  if (page === "driver") {
    const t = D.trips.find((x) => x.id === active);
    a.innerHTML =
      title("Minha jornada", "Inicie o GPS antes de sair e mantenha o celular fixado e carregado.") +
      '<div class="grid"><div class="card stack">' +
      (t
        ? "<h2>" +
          E(t.route) +
          " • " +
          E(t.vehicle) +
          '</h2><div id="detail">' +
          tmetrics(t) +
          '</div><div id="gpsstate" class="note">GPS ' +
          (watch !== null ? "em execução" : "pausado") +
          " • fila: " +
          queue.length +
          '</div><label>Link privado<input id="sharelink" readonly value="' +
          E(shareCode ? location.origin + "/#trip=" + shareCode : "") +
          '"></label>' +
          btn("Copiar link", "copy", "secondary") +
          btn("Gerar novo link (revoga anterior)", "rotate", "secondary") +
          btn("Ativar / retomar GPS", "resume") +
          btn("Pausar GPS", "pause", "secondary") +
          btn("Encerrar viagem", "end", "danger")
        : '<label>Veículo<select id="vehicle"><option value="">Selecionar</option>' +
          D.vehicles.map((v) => '<option value="' + v.id + '">' + E(v.code) + "</option>").join("") +
          '</select></label><label>Rota<select id="route"><option value="">Selecionar</option>' +
          D.routes.map((v) => '<option value="' + v.id + '">' + E(v.name) + "</option>").join("") +
          '</select></label><label class="check"><input id="consent" type="checkbox">Tenho autorização para transmitir o GPS durante esta viagem.</label>' +
          btn("Iniciar viagem real", "start") +
          (!D.routes.length || !D.vehicles.length
            ? "<p>O administrador precisa cadastrar uma rota e um veículo.</p>"
            : "")) +
      '<p class="foot">A versão web requer página aberta. A fila local pode guardar até 1.440 leituras durante falha de internet (aprox. 2 horas a cada 5 s).</p></div>' +
      mapBox() +
      "</div>";
    initMap();
    if (t) draw([t], [], true);
    bind(
      "start",
      busy(async () => {
        if (!$("#consent").checked) throw Error("Confirme a autorização");
        if (!get("vehicle") || !get("route")) throw Error("Selecione rota e veículo");
        await new Promise((r, j) =>
          navigator.geolocation.getCurrentPosition(r, j, { enableHighAccuracy: true, timeout: 20000 }),
        );
        const x = await api("start", { vehicle: get("vehicle"), route: get("route"), consent: true });
        active = x.id;
        shareCode = x.share;
        queue = [];
        store.setItem("rfs:" + active, shareCode);
        await load();
        render();
        resume();
      }),
    );
    bind("resume", resume);
    bind("pause", pause);
    bind(
      "copy",
      busy(async () => {
        if (!shareCode) throw Error("Gere um novo link");
        await navigator.clipboard.writeText(location.origin + "/#trip=" + shareCode);
        note("Link copiado. Compartilhe somente com pessoas autorizadas.");
      }),
    );
    bind(
      "rotate",
      busy(async () => {
        let x = await api("shareRotate", { trip: active });
        shareCode = x.share;
        store.setItem("rfs:" + active, shareCode);
        $("#sharelink").value = location.origin + "/#trip=" + shareCode;
        note("Link atualizado.");
      }),
    );
    bind(
      "end",
      busy(async () => {
        stopRequested = true;
        pause();
        try {
          while (sending) await new Promise((r) => setTimeout(r, 100));
          while (queue.length) {
            if (!navigator.onLine) throw Error("Reconecte para enviar o histórico antes de encerrar.");
            await flush();
          }
          await api("end", { trip: active });
          keep.removeItem("rfq:" + active);
          store.removeItem("rfs:" + active);
          active = null;
          shareCode = "";
          await load();
          render();
          note("Viagem encerrada e link revogado.");
        } finally {
          stopRequested = false;
        }
      }),
    );
  }
  if (page === "passenger") {
    const ts = D.trips.filter((x) => !x.ended_at);
    a.innerHTML =
      title("Minha rota", "Veja quando o fretado chega e confirme o embarque.") +
      '<div class="grid">' +
      mapBox() +
      '<div class="card stack"><div id="trips">' +
      tripList(ts) +
      '</div><div id="detail"></div>' +
      btn("Ler QR do ônibus", "scan") +
      '<div id="scanbox"></div>' +
      btn("Usar minha localização como ponto", "point", "secondary") +
      btn("Embarquei sem QR", "checkin", "secondary") +
      '<p class="foot">O ponto pessoal fica somente neste aparelho. O embarque por QR confere se você está perto do veículo.</p></div></div>';
    initMap();
    // Com uma só viagem ativa, já mostra a chegada prevista sem exigir toque.
    if (!selected && ts.length === 1) selected = ts[0].id;
    const sel = ts.find((x) => x.id === selected);
    draw(sel ? [sel] : ts, [], true);
    tripBindings();
    if (sel) detail(sel);
    bind("point", point);
    bind("scan", openScanner);
    bind(
      "checkin",
      busy(async () => {
        if (!selected) throw Error("Selecione uma viagem");
        await api("checkin", { trip: selected });
        note("Embarque registrado.");
        await load();
      }),
    );
  }
  if (page === "history") {
    a.innerHTML =
      title("Viagens e relatórios", "Histórico real, distância aproximada e exportação de dados.") +
      '<div class="card">' +
      table(
        ["Rota", "Veículo", "Início", "Fim", "Km", "Amostras", ""],
        D.trips.map((t) => [
          E(t.route),
          E(t.vehicle),
          fmt(t.started_at),
          fmt(t.ended_at),
          Number(t.distance_km).toFixed(2),
          t.point_count,
          '<button class="btn secondary" data-trip="' + t.id + '">Detalhes</button>',
        ]),
      ) +
      '<div class="row" style="margin-top:12px">' +
      btn("Exportar viagens CSV", "csv", "secondary") +
      '</div></div><div class="grid" style="margin-top:14px">' +
      mapBox() +
      '<div class="card"><h2>Trajeto registrado</h2><div id="detail">Selecione uma viagem.</div>' +
      btn("Exportar pontos CSV", "csvpoints", "secondary") +
      btn("Sugerir paradas a partir do GPS", "suggest", "secondary") +
      "</div></div>";
    initMap();
    tripBindings();
    bind("csv", () =>
      csv(
        "viagens",
        ["rota", "veiculo", "inicio", "fim", "km", "amostras"],
        D.trips.map((t) => [t.route, t.vehicle, t.started_at, t.ended_at, t.distance_km, t.point_count]),
      ),
    );
    bind("csvpoints", () =>
      csv(
        "gps",
        ["latitude", "longitude", "precisao_m", "data"],
        history.map((p) => [p.lat, p.lng, p.accuracy, new Date(p.measuredAt).toISOString()]),
      ),
    );
    bind("suggest", () => {
      if (D.user.role !== "admin") return note("Disponível ao administrador.", "warn");
      if (!selected || history.length < 2) return note("Selecione uma viagem com histórico.", "warn");
      const t = D.trips.find((x) => x.id === selected),
        st = [];
      let start = 0;
      for (let i = 1; i <= history.length; i++) {
        if (i === history.length || km(history[start], history[i]) > 0.04) {
          const last = history[i - 1];
          if (last.measuredAt - history[start].measuredAt >= 25000)
            st.push({ name: "Parada sugerida " + (st.length + 1), lat: last.lat, lng: last.lng });
          start = i;
        }
      }
      if (!st.length) return note("Nenhuma parada de 25 s detectada.", "warn");
      page = "routes";
      editId = t.route_id;
      stopDraft = st;
      render();
      note("Sugestões geradas. Revise antes de salvar.", "warn");
    });
  }
  if (page === "incidents") {
    a.innerHTML =
      title("Ocorrências", "Registre atrasos, panes e problemas de serviço.") +
      '<div class="grid"><div class="card stack"><label>Viagem<select id="incidenttrip">' +
      D.trips
        .map((t) => '<option value="' + t.id + '">' + E(t.route) + " • " + E(t.vehicle) + "</option>")
        .join("") +
      '</select></label><label>Categoria<select id="cat">' +
      ["Atraso", "Pane", "Conforto", "Limpeza", "Condução", "Outros"]
        .map((x) => "<option>" + x + "</option>")
        .join("") +
      '</select></label><label>Descrição<textarea id="desc" maxlength="500"></textarea></label>' +
      btn("Registrar ocorrência", "report") +
      '</div><div class="card">' +
      table(
        ["Categoria", "Descrição", "Status", ""],
        D.incidents.map((i) => [
          E(i.category),
          E(i.description),
          E(i.status),
          D.user.role === "admin" && i.status === "Aberta"
            ? '<button class="btn secondary" data-resolve="' + i.id + '">Resolver</button>'
            : "",
        ]),
      ) +
      "</div></div>";
    bind(
      "report",
      busy(async () => {
        await api("incident", { trip: get("incidenttrip"), category: get("cat"), description: get("desc") });
        await load();
        render();
        note("Ocorrência registrada.");
      }),
    );
    document.querySelectorAll("[data-resolve]").forEach(
      (b) =>
        (b.onclick = busy(async () => {
          await api("resolve", { id: b.dataset.resolve });
          await load();
          render();
        })),
    );
  }
  if (page === "audit") {
    a.innerHTML =
      title("Auditoria", "Registro de ações administrativas.") +
      '<div class="card" id="audit">Carregando…</div>';
    api("audit")
      .then((r) => {
        if ($("#audit"))
          $("#audit").innerHTML = table(
            ["Data", "Usuário", "Ação"],
            r.rows.map((x) => [fmt(x.created_at), E(x.name), E(x.action)]),
          );
      })
      .catch((e) => note(e.message, "err"));
  }
}
async function capi(action, b = {}) {
  const r = await fetch("/api/contractor", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ action, ...b }),
  });
  const x = await r.json();
  if (!r.ok) throw Error(x.error || "Falha");
  return x;
}
async function clientAdmin() {
  const a = $("#app");
  a.innerHTML =
    title("Empresas contratantes", "Cadastre empresas clientes e vincule apenas as rotas contratadas.") +
    '<div class="grid"><div class="card stack"><h2>Novo cliente e conta gestora</h2>' +
    input("Razão social / nome", "clientName") +
    input("Nome do gestor", "clientUser") +
    input("Email do gestor", "clientEmail", "", "email") +
    input("Senha inicial (10+ caracteres)", "clientPassword", "", "password") +
    '<h2>Rotas autorizadas</h2><div id="clientRoutes">' +
    D.routes
      .map(
        (r) => '<label class="check"><input type="checkbox" value="' + r.id + '">' + E(r.name) + "</label>",
      )
      .join("") +
    "</div>" +
    btn("Cadastrar contratante", "clientSave") +
    '<a href="/contratante.html" target="_blank" rel="noopener">Abrir portal da contratante</a></div><div class="card"><h2>Clientes e contratos</h2><div id="clientList">Carregando…</div></div></div>';
  bind(
    "clientSave",
    busy(async () => {
      await capi("create", {
        name: get("clientName"),
        user: get("clientUser"),
        email: get("clientEmail"),
        password: get("clientPassword"),
        routes: Array.from(document.querySelectorAll("#clientRoutes input:checked")).map((x) => x.value),
      });
      note("Contratante cadastrada.");
      await clientAdmin();
    }),
  );
  try {
    const r = await capi("list");
    if (page !== "clients") return;
    $("#clientList").innerHTML = r.clients.length
      ? r.clients
          .map(
            (c) =>
              '<div class="card stack" style="margin-bottom:10px"><b>' +
              E(c.name) +
              '</b><span class="caption">' +
              E(c.email) +
              "</span>" +
              D.routes
                .map(
                  (rt) =>
                    '<label class="check"><input type="checkbox" data-client="' +
                    c.id +
                    '" value="' +
                    rt.id +
                    '" ' +
                    (c.routes.includes(rt.id) ? "checked" : "") +
                    ">" +
                    E(rt.name) +
                    "</label>",
                )
                .join("") +
              '<button class="btn secondary" data-saveclient="' +
              c.id +
              '">Salvar rotas autorizadas</button></div>',
          )
          .join("")
      : "<p>Nenhuma contratante cadastrada.</p>";
    document.querySelectorAll("[data-saveclient]").forEach(
      (b) =>
        (b.onclick = busy(async () => {
          const cid = b.dataset.saveclient;
          await capi("assign", {
            id: cid,
            routes: Array.from(document.querySelectorAll('[data-client="' + cid + '"]:checked')).map(
              (x) => x.value,
            ),
          });
          note("Vínculos atualizados.");
        })),
    );
  } catch (e) {
    note(e.message, "err");
  }
}
function editBindings() {
  document.querySelectorAll("[data-edit]").forEach(
    (b) =>
      (b.onclick = () => {
        editId = b.dataset.edit;
        if (page === "routes") stopDraft = structuredClone(D.routes.find((x) => x.id === editId).stops);
        render();
      }),
  );
}
function readStops() {
  stopDraft = Array.from(document.querySelectorAll(".stoprow")).map((r) => ({
    name: r.children[0].value,
    lat: r.children[1].value,
    lng: r.children[2].value,
  }));
}
function renderStops() {
  let e = $("#stops");
  if (!e) return;
  e.innerHTML =
    '<h2>Pontos de embarque</h2><div class="stack">' +
    stopDraft
      .map(
        (p, i) =>
          '<div class="stoprow"><input aria-label="Nome" placeholder="Ponto ' +
          (i + 1) +
          '" value="' +
          E(p.name) +
          '"><input aria-label="Latitude" placeholder="Latitude" value="' +
          E(p.lat) +
          '"><input aria-label="Longitude" placeholder="Longitude" value="' +
          E(p.lng) +
          '"><button class="btn secondary" data-remove="' +
          i +
          '">×</button></div>',
      )
      .join("") +
    "</div>";
  e.querySelectorAll("[data-remove]").forEach(
    (b) =>
      (b.onclick = () => {
        readStops();
        stopDraft.splice(+b.dataset.remove, 1);
        renderStops();
      }),
  );
  draw([
    {
      stops: stopDraft
        .filter((p) => p.lat !== "" && p.lng !== "" && Number.isFinite(+p.lat) && Number.isFinite(+p.lng))
        .map((p) => ({ ...p, lat: +p.lat, lng: +p.lng })),
    },
  ]);
}
function tripBindings() {
  document.querySelectorAll("[data-trip]").forEach(
    (b) =>
      (b.onclick = busy(async () => {
        selected = b.dataset.trip;
        const t = D.trips.find((x) => x.id === selected);
        if (!t) return;
        if (page === "history") {
          history = (await api("points", { trip: selected })).points;
          draw([t], history, true);
        } else draw([t], [], true);
        detail(t);
      })),
  );
}
// Previsão para o passageiro: distância em linha reta x 1,3 (desvio típico das ruas),
// na velocidade atual do veículo ou, se parado/sem dado, a 25 km/h. É uma estimativa.
const ROAD_FACTOR = 1.3,
  DEFAULT_KMH = 25;
function etaMinutes(t, kmStraight) {
  const v = t.position?.speed != null && t.position.speed > 2 ? t.position.speed * 3.6 : DEFAULT_KMH;
  return Math.max(1, Math.round(((kmStraight * ROAD_FACTOR) / Math.min(Math.max(v, 12), 60)) * 60));
}
function nextStopIndex(p, st) {
  if (!st.length) return -1;
  let k = 0;
  st.forEach((s, i) => {
    if (km(p, s) < km(p, st[k])) k = i;
  });
  // Já passou do ponto mais próximo se está mais perto do seguinte do que os dois pontos entre si.
  if (k < st.length - 1 && km(p, st[k + 1]) < km(st[k], st[k + 1])) return k + 1;
  return km(p, st[k]) < 0.15 && k < st.length - 1 ? k + 1 : k;
}
function rideCard(t) {
  const p = t.position,
    st = t.stops || [],
    s = status(t),
    cls = { "Ao vivo": "live", "Sinal atrasado": "late", "Sem sinal": "off" }[s] || "off";
  let head = "<small>Aguardando o GPS do veículo</small><strong>—</strong>",
    line = "";
  if (p) {
    const next = nextStopIndex(p, st);
    if (myPoint) {
      head = "<small>Chega ao seu ponto em cerca de</small><strong>" + etaMinutes(t, km(p, myPoint)) + " min</strong>";
    } else if (next >= 0) {
      head =
        "<small>Próxima parada: " + E(st[next].name) + "</small><strong>" + etaMinutes(t, km(p, st[next])) + " min</strong>";
    } else {
      head = "<small>Veículo em rota</small><strong>" + s + "</strong>";
    }
    let acc = next >= 0 ? km(p, st[next]) : 0;
    line = st
      .map((x, i) => {
        if (i > next && next >= 0) acc += km(st[i - 1], x);
        const when = i < next ? "passou" : "~" + etaMinutes(t, acc) + " min";
        return (
          '<li class="' + (i < next ? "done" : i === next ? "now" : "") + '"><span></span><b>' + E(x.name) + "</b><em>" + when + "</em></li>"
        );
      })
      .join("");
  }
  return (
    '<div class="ride"><div class="eta">' +
    head +
    "<small>" +
    E(t.route) +
    " · veículo " +
    E(t.vehicle) +
    '</small><span class="state ' +
    cls +
    '"><i></i>' +
    s +
    "</span></div>" +
    (line ? '<ol class="stops">' + line + "</ol>" : "") +
    '<p class="foot">Tempos aproximados, calculados pela posição do GPS. ' +
    (t.passengers || 0) +
    " check-ins nesta viagem.</p></div>"
  );
}
function detail(t) {
  const el = $("#detail");
  if (!el) return;
  let p = t.position,
    st = t.stops || [],
    extra = "";
  if (p && myPoint) {
    const d = km(p, myPoint);
    extra = "<p>Até meu ponto: " + (d * 1000).toFixed(0) + " m em linha reta.</p>";
    if (d < 0.5 && Date.now() - lastAlert > 120000 && status(t) === "Ao vivo") {
      lastAlert = Date.now();
      note("Veículo a menos de 500 m do seu ponto (linha reta).");
    }
  }
  if (st.length)
    extra +=
      "<h2>Pontos cadastrados</h2>" +
      st
        .map((s) => "<p>" + E(s.name) + (p ? " • " + km(p, s).toFixed(2) + " km em linha reta" : "") + "</p>")
        .join("");
  if (page === "passenger" || page === "public") {
    el.innerHTML = rideCard(t);
    return;
  }
  el.innerHTML =
    '<h2 style="margin-top:14px">' +
    E(t.route) +
    "</h2>" +
    tmetrics(t) +
    extra +
    (D?.user.role === "admin" && page === "overview" && !t.ended_at
      ? btn("Encerrar viagem", "forceend", "danger")
      : "");
  bind(
    "forceend",
    busy(async () => {
      if (!confirm("Encerrar esta viagem?")) return;
      await api("end", { trip: t.id });
      selected = null;
      await load();
      render();
    }),
  );
}
function point() {
  navigator.geolocation.getCurrentPosition(
    (p) => {
      myPoint = { lat: p.coords.latitude, lng: p.coords.longitude };
      const t = shared || D?.trips.find((t) => t.id === selected);
      if (t) {
        detail(t);
        draw([t]);
      }
      note("Ponto salvo apenas neste aparelho.");
    },
    (e) => note(e.message, "err"),
    { enableHighAccuracy: true, timeout: 15000 },
  );
}
function csv(name, headers, rows) {
  const cell = (x) =>
    '"' +
    String(x ?? "")
      .replace(/^[=+@-]/, "'$&")
      .replace(/"/g, '""') +
    '"';
  const text = [headers, ...rows].map((r) => r.map(cell).join(";")).join("\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function lock() {
  try {
    if ("wakeLock" in navigator && document.visibilityState === "visible" && watch !== null)
      wake = await navigator.wakeLock.request("screen");
  } catch {}
}
function resume() {
  if (!active) return;
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = navigator.geolocation.watchPosition(
    (p) => {
      if (p.coords.accuracy > 150 || p.timestamp - lastSample < 4500) return;
      lastSample = p.timestamp;
      queue.push({
        lat: p.coords.latitude,
        lng: p.coords.longitude,
        accuracy: p.coords.accuracy,
        speed: p.coords.speed,
        measuredAt: Math.round(p.timestamp),
      });
      queue = queue.slice(-1440);
      try {
        keep.setItem("rfq:" + active, JSON.stringify(queue));
      } catch {}
      flush();
    },
    (e) => note("GPS: " + e.message, "warn"),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
  );
  lock();
  note("GPS ativado.");
}
function pause() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  if (wake) {
    wake.release().catch(() => {});
    wake = null;
  }
  note("GPS pausado.");
}
async function flush() {
  if (!active || !queue.length || sending || !navigator.onLine) return;
  const batch = queue.slice(0, 120),
    tid = active;
  sending = true;
  try {
    const r = await api("position", { trip: tid, points: batch });
    queue = queue.filter((p) => p.measuredAt > batch.at(-1).measuredAt);
    keep.setItem("rfq:" + tid, JSON.stringify(queue));
    const t = D.trips.find((t) => t.id === tid);
    if (t && r.position) {
      t.position = r.position;
      t.distance_km = r.distance_km ?? t.distance_km;
      if (page === "driver") {
        detail(t);
        draw([t]);
      }
    }
  } catch (e) {
    note("Fila mantida: " + e.message, "warn");
    if (stopRequested) throw e;
  } finally {
    sending = false;
  }
}
async function refresh() {
  if (polling || !D) return;
  polling = true;
  try {
    const x = await api("data");
    D = x;
    if (page === "overview" || page === "passenger") {
      const ts = D.trips.filter((t) => !t.ended_at),
        t = ts.find((t) => t.id === selected);
      if ($("#trips")) $("#trips").innerHTML = tripList(ts);
      tripBindings();
      draw(t ? [t] : ts);
      if (t) detail(t);
      if (page === "overview" && $("#dashmetrics"))
        $("#dashmetrics").innerHTML =
          metric("Veículos", D.vehicles.length) +
          metric("Viagens ativas", ts.length) +
          metric("Com sinal", ts.filter((t) => status(t) === "Ao vivo").length) +
          metric("Ocorrências abertas", D.incidents.filter((i) => i.status === "Aberta").length);
    }
    if (page === "driver" && active) {
      const t = D.trips.find((t) => t.id === active);
      if (!t || t.ended_at) {
        pause();
        active = null;
        render();
        note("Viagem encerrada pela central.");
      } else {
        if ($("#detail")) $("#detail").innerHTML = tmetrics(t);
        if ($("#gpsstate"))
          $("#gpsstate").textContent =
            "GPS " + (watch !== null ? "ativo" : "pausado") + " • " + queue.length + " na fila";
        draw([t]);
      }
    }
  } catch (e) {
    note(e.message, "warn");
  } finally {
    polling = false;
  }
}
async function publicView() {
  page = "public";
  document.body.className = "role-passenger";
  $("#shell").style.display = "block";
  $("#app").innerHTML =
    title("Acompanhar viagem", "Link privado de acompanhamento.") +
    '<div class="grid">' +
    mapBox() +
    '<div class="card stack"><div id="detail">Aguardando localização…</div>' +
    btn("Definir meu ponto pelo GPS", "point", "secondary") +
    '<p class="foot">Previsões estimadas pela distância em linha reta; o trânsito pode mudar o horário.</p></div></div>';
  initMap();
  bind("point", point);
  let first = true;
  const pull = async () => {
    try {
      shared = (await api("share", { share: publicCode })).trip;
      detail(shared);
      draw([shared], [], first);
      first = false;
    } catch (e) {
      note(e.message, "warn");
      if (layer) layer.clearLayers();
      $("#detail").textContent = "Viagem indisponível.";
    }
  };
  await pull();
  setInterval(pull, 5000);
}

// ---------- Embarque por QR ----------
async function showQr(vehicleId) {
  const v = D.vehicles.find((x) => x.id === vehicleId);
  if (!v) return;
  let code = v.board_code;
  if (!code) {
    code = (await api("boardCode", { vehicle: vehicleId })).code;
    v.board_code = code;
  }
  const url = location.origin + "/passageiro/#embarque=" + code;
  let svg = "";
  if (window.qrcode) {
    const q = qrcode(0, "M");
    q.addData(url);
    q.make();
    svg = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }
  $("#qrbox").innerHTML =
    '<div class="qrcard" id="qrprint"><div class="qrbrand"><img src="/logo.svg" alt="" width="36" height="36"><b>igarapé</b></div>' +
    '<div class="qr">' + svg + "</div><p>Aponte a câmera para registrar seu embarque</p>" +
    '<div class="qrcode">' + E(fmtCode(code)) + "</div><small>Veículo " + E(v.code) + "</small></div>" +
    btn("Imprimir", "qrprintbtn") +
    btn("Trocar código (invalida o QR impresso)", "qrrotate", "secondary");
  bind("qrprintbtn", () => window.print());
  bind(
    "qrrotate",
    busy(async () => {
      if (!confirm("Trocar o código? O QR já colado no veículo deixa de funcionar.")) return;
      v.board_code = (await api("boardCode", { vehicle: vehicleId })).code;
      await showQr(vehicleId);
    }),
  );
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
  if (code.length !== 8) throw Error("Código de embarque inválido");
  const here = await hereNow();
  const r = await api("qrCheckin", { code, ...(here || {}) });
  store.removeItem("rfboard");
  note("Embarque registrado no veículo " + r.trip.vehicle + " (" + r.trip.route + ").");
  selected = r.trip.id;
  await load();
  render();
}
// Passageiro tem um site próprio em /passageiro/. O token segue na mesma aba (sessionStorage).
function toPassengerSite() {
  if (D?.user.role !== "passenger") return false;
  location.replace("/passageiro/");
  return true;
}
// Veio pelo QR antes de entrar na conta: registra o embarque assim que um passageiro entra.
function pendingBoard() {
  const code = store.getItem("rfboard");
  if (!code || D?.user.role !== "passenger") return;
  boardWith(code).catch((e) => {
    store.removeItem("rfboard");
    note(e.message, "err");
  });
}
let scanStream = null;
function stopScanner() {
  if (scanStream) scanStream.getTracks().forEach((t) => t.stop());
  scanStream = null;
}
async function openScanner() {
  const box = $("#scanbox");
  if (!box) return;
  stopScanner();
  const typed =
    '<label>Ou digite o código do ônibus<input id="boardcode" placeholder="ABCD-2345" autocomplete="off" autocapitalize="characters"></label>' +
    btn("Registrar embarque", "boardtyped");
  const canScan = "BarcodeDetector" in window && navigator.mediaDevices?.getUserMedia;
  box.innerHTML = (canScan ? '<video id="scanvideo" playsinline muted></video>' : "") + typed;
  bind(
    "boardtyped",
    busy(async () => {
      stopScanner();
      await boardWith(get("boardcode"));
    }),
  );
  if (!canScan) return;
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const video = $("#scanvideo");
    video.srcObject = scanStream;
    await video.play();
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    const tick = async () => {
      if (!scanStream || !document.body.contains(video)) return stopScanner();
      try {
        const [hit] = await detector.detect(video);
        if (hit) {
          stopScanner();
          return busy(() => boardWith(hit.rawValue))();
        }
      } catch {}
      setTimeout(tick, 300);
    };
    tick();
  } catch {
    stopScanner();
    $("#scanvideo")?.remove();
    note("Câmera indisponível. Digite o código impresso abaixo do QR.", "warn");
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") lock();
});
window.addEventListener("online", () => flush());
window.addEventListener("offline", () => note("Sem internet. GPS será armazenado na fila local.", "warn"));
setInterval(() => {
  if (!publicCode) {
    flush();
    if (D) refresh();
  }
}, 5000);
(async () => {
  // QR antigo (/#embarque=) ou passageiro: o embarque agora acontece no site do passageiro.
  if (boardFromLink) {
    store.removeItem("rfboard");
    return location.replace("/passageiro/#embarque=" + encodeURIComponent(boardFromLink));
  }
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 4000);
    mapCfg = (await (await fetch("/api/session", { cache: "no-store", signal: ctl.signal })).json()).map || null;
  } catch {}
  if (publicCode) return publicView();
  if (token) {
    try {
      await load();
      if (toPassengerSite()) return;
      page = D.user.role === "driver" ? "driver" : D.user.role === "passenger" ? "passenger" : "overview";
      render();
      pendingBoard();
      return;
    } catch {
      token = "";
      D = null;
      store.removeItem("rf2token");
    }
  }
  auth();
})().catch((e) => {
  console.error("RotaFlow startup", e);
  const app = document.querySelector("#app");
  if (app)
    app.innerHTML =
      '<div class="auth card"><h1>Não foi possível iniciar</h1><p>Recarregue a página. Se o problema persistir, entre novamente pelo navegador.</p><a href="/">Tentar novamente</a></div>';
});

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost"))
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
