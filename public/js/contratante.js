// Mapa próprio (MAP_TILE_URL na Vercel); sem ele, OpenStreetMap.
let mapCfg = null;
fetch("/api/contractor", { cache: "no-store" })
  .then((r) => r.json())
  .then((d) => (mapCfg = d.map || null))
  .catch(() => {});
const $ = (s) => document.querySelector(s),
  E = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    ),
  fmt = (x) => (x ? new Date(x).toLocaleString("pt-BR") : "—");
let token = sessionStorage.getItem("rfClientToken") || "",
  D = null,
  map = null,
  layer = null,
  timer = null,
  selected = "",
  tab = "live",
  follow = false;
function note(s = "", err = false) {
  $("#notice").innerHTML = s ? '<div class="note ' + (err ? "err" : "") + '">' + E(s) + "</div>" : "";
}
async function api(action, b = {}) {
  const r = await fetch("/api/contractor", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ action, ...b }),
    cache: "no-store",
  });
  const x = await r.json();
  if (!r.ok) throw Error(x.error || "Falha");
  return x;
}
function status(t) {
  if (t.ended_at) return "Encerrada";
  if (!t.position) return "Aguardando GPS";
  const age = Date.now() - t.position.measuredAt;
  return age > 60000 ? "Sem sinal" : age > 20000 ? "Sinal atrasado" : "Ao vivo";
}
const metric = (a, b) => '<div class="metric"><small>' + a + "</small><b>" + E(b) + "</b></div>",
  table = (head, rows) =>
    '<div class="tablewrap"><table><thead><tr>' +
    head.map((x) => "<th>" + x + "</th>").join("") +
    "</tr></thead><tbody>" +
    (rows.length
      ? rows
          .map((r) => "<tr>" + r.map((x, i) => '<td data-label="' + E(head[i]) + '">' + E(x) + "</td>").join("") + "</tr>")
          .join("")
      : '<tr><td colspan="' + head.length + '">Nenhum registro.</td></tr>') +
    "</tbody></table></div>";
function login() {
  clearInterval(timer);
  $("#app").innerHTML =
    '<div class="auth card stack"><div class="authhero"><div class="eyebrow">GESTÃO DE SERVIÇOS</div><h2>Seu transporte, sob controle.</h2><p>Acompanhe as rotas contratadas, sem acessar dados de outras empresas.</p></div><h1>Entrar como contratante</h1><label>Email<input id="email" type="email" autocomplete="username"></label><label>Senha<input id="password" type="password" autocomplete="current-password"></label><button id="login" class="btn">Entrar</button><a href="/">Voltar para motorista, passageiro ou transportadora</a><p>Solicite sua conta à transportadora.</p></div>';
  $("#login").onclick = async () => {
    try {
      const r = await api("login", { email: $("#email").value, password: $("#password").value });
      token = r.token;
      sessionStorage.setItem("rfClientToken", token);
      await load();
      render();
      timer = setInterval(refresh, 5000);
    } catch (e) {
      note(e.message, true);
    }
  };
}
async function load() {
  D = await api("data");
}
function render() {
  if (map) {
    map.remove();
    map = null;
  }
  $("#head").textContent = D.user.client;
  $("#app").innerHTML =
    '<div class="row"><div><div class="eyebrow">IGARAPÉ / CLIENTE</div><h1>Olá, ' +
    E(D.user.name) +
    "</h1><p>Operação de " +
    E(D.user.provider) +
    ' · Dados restritos às rotas contratadas</p></div><button id="logout" class="btn secondary">Sair</button></div><div class="clientnav"><button class="btn ' +
    (tab === "live" ? "" : "secondary") +
    '" data-tab="live">Ao vivo</button><button class="btn ' +
    (tab === "routes" ? "" : "secondary") +
    '" data-tab="routes">Rotas</button><button class="btn ' +
    (tab === "history" ? "" : "secondary") +
    '" data-tab="history">Relatórios</button><button class="btn ' +
    (tab === "incidents" ? "" : "secondary") +
    '" data-tab="incidents">Ocorrências</button></div><div id="metrics" class="metrics"></div><div id="body"></div>';
  document.querySelectorAll("[data-tab]").forEach(
    (b) =>
      (b.onclick = () => {
        tab = b.dataset.tab;
        render();
      }),
  );
  $("#logout").onclick = async () => {
    try {
      await api("logout");
    } catch {}
    sessionStorage.removeItem("rfClientToken");
    token = "";
    login();
  };
  if (tab === "live") {
    $("#body").innerHTML =
      '<div class="grid mapgrid"><div class="card mapcard"><div class="row"><h2>Veículos das rotas contratadas</h2><span class="pill">GPS REAL</span></div><div class="maptoolbar"><button class="btn secondary" id="fit">Centralizar</button><button class="btn secondary" id="follow">Seguir</button><button class="btn secondary" id="expand">Tela cheia</button></div><div class="map" id="map"></div><p class="foot">© OpenStreetMap · Não destinado à navegação.</p></div><div class="card"><h2>Viagens ativas</h2><div id="trips"></div><div id="detail"></div></div></div>';
    if (window.L) {
      map = L.map("map").setView([-3.1, -60.0], 12);
      L.tileLayer(mapCfg?.tiles || "https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: mapCfg?.tiles ? mapCfg.attribution : "© OpenStreetMap contributors",
        // O site usa no-referrer; o OpenStreetMap recusa tiles sem Referer. Enviamos só a origem.
        referrerPolicy: "strict-origin-when-cross-origin",
      }).addTo(map);
      layer = L.layerGroup().addTo(map);
      map.on("dragstart", () => {
        follow = false;
        $("#follow").textContent = "Seguir";
      });
    } else $("#map").textContent = "Mapa indisponível";
    $("#fit").onclick = () => draw(true);
    $("#follow").onclick = () => {
      follow = !follow;
      $("#follow").textContent = follow ? "Seguindo" : "Seguir";
      draw(true);
    };
    $("#expand").onclick = () => {
      const on = $(".mapcard").classList.toggle("expanded");
      document.body.classList.toggle("mapfull", on);
      $("#expand").textContent = on ? "Fechar tela cheia" : "Tela cheia";
      setTimeout(() => map?.invalidateSize(), 100);
    };
  }
  update(true);
}
function update(focus = false) {
  const ts = D.trips,
    active = ts.filter((t) => !t.ended_at);
  $("#metrics").innerHTML =
    metric("Rotas vinculadas", D.routes.length) +
    metric("Viagens ativas", active.length) +
    metric("Com GPS atual", active.filter((t) => status(t) === "Ao vivo").length) +
    metric("Encerradas (até 200 registros)", ts.filter((t) => t.ended_at).length);
  if (tab === "live") {
    $("#trips").innerHTML = active.length
      ? active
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
              "</small></button>",
          )
          .join("")
      : "<p>Nenhuma viagem ativa.</p>";
    document.querySelectorAll("[data-trip]").forEach(
      (b) =>
        (b.onclick = () => {
          selected = b.dataset.trip;
          draw(true);
        }),
    );
    draw(focus);
  }
  if (tab === "routes")
    $("#body").innerHTML =
      '<div class="card"><h2>Rotas contratadas</h2>' +
      table(
        ["Rota", "Turno", "Pontos"],
        D.routes.map((r) => [r.name, r.shift, r.stops.length]),
      ) +
      "</div>";
  if (tab === "history")
    $("#body").innerHTML =
      '<div class="card"><h2>Viagens — últimos 30 dias (até 200)</h2>' +
      table(
        ["Rota", "Veículo", "Início", "Fim", "Km estimados", "Check-ins"],
        ts.map((t) => [
          t.route,
          t.vehicle,
          fmt(t.started_at),
          fmt(t.ended_at),
          Number(t.distance_km || 0).toFixed(2),
          t.passengers || 0,
        ]),
      ) +
      "</div>";
  if (tab === "incidents")
    $("#body").innerHTML =
      '<div class="card"><h2>Ocorrências — últimos 30 dias</h2>' +
      table(
        ["Rota", "Categoria", "Data", "Status"],
        D.incidents.map((i) => [i.route, i.category, fmt(i.created_at), i.status]),
      ) +
      "</div>";
}
function draw(focus = false) {
  const active = D.trips.filter((t) => !t.ended_at),
    t = active.find((x) => x.id === selected);
  if ($("#detail"))
    $("#detail").innerHTML = t
      ? '<h2 style="margin-top:14px">' +
        E(t.route) +
        "</h2><p>" +
        E(status(t)) +
        " • " +
        Number(t.distance_km || 0).toFixed(2) +
        " km • " +
        (t.passengers || 0) +
        " check-ins</p><p>Última leitura: " +
        (t.position ? fmt(t.position.measuredAt) : "—") +
        "</p>"
      : "";
  if (!map) return;
  layer.clearLayers();
  const xy = [];
  for (const tr of t ? [t] : active) {
    const st = tr.stops || [];
    if (st.length > 1)
      L.polyline(
        st.map((p) => [p.lat, p.lng]),
        { color: "#4b1f3f", dashArray: "4 6", weight: 2 },
      ).addTo(layer);
    st.forEach((p) =>
      L.circleMarker([p.lat, p.lng], { radius: 5, color: "#4b1f3f" }).bindTooltip(E(p.name)).addTo(layer),
    );
    if (tr.position) {
      const p = tr.position;
      xy.push([p.lat, p.lng]);
      const cls = status(tr) === "Ao vivo" ? "" : status(tr) === "Sinal atrasado" ? "stale" : "offline";
      L.marker([p.lat, p.lng], {
        icon: L.divIcon({
          html: '<div class="bus ' + cls + '">▣</div>',
          className: "",
          iconSize: [39, 39],
          iconAnchor: [19, 19],
        }),
      })
        .bindTooltip(E(tr.vehicle) + " • " + E(status(tr)))
        .addTo(layer);
    }
  }
  if ((focus || follow) && xy.length) {
    if (xy.length === 1) map.setView(xy[0], 15);
    else map.fitBounds(xy, { padding: [30, 30], maxZoom: 15 });
  }
}
let loading = false;
async function refresh() {
  if (loading) return;
  loading = true;
  try {
    await load();
    update();
  } catch (e) {
    note(e.message, true);
  } finally {
    loading = false;
  }
}
(async () => {
  if (token) {
    try {
      await load();
      render();
      timer = setInterval(refresh, 5000);
      return;
    } catch {
      sessionStorage.removeItem("rfClientToken");
      token = "";
    }
  }
  login();
})();

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost"))
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
