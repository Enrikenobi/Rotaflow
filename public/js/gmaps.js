// Mapa do Google por baixo do Leaflet (via GoogleMutant), com as cores do Igarapé.
// Carrega o Google Maps só quando o servidor manda uma chave. Se o script não carregar,
// a chave for recusada ou demorar demais, quem chamou recebe um erro e usa outro mapa.
(function () {
  const LIGHT = [
    { elementType: "geometry", stylers: [{ color: "#f2eee4" }] },
    { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
    { elementType: "labels.text.fill", stylers: [{ color: "#5b544a" }] },
    { elementType: "labels.text.stroke", stylers: [{ color: "#f6f1e6" }] },
    { featureType: "poi", stylers: [{ visibility: "off" }] },
    { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#dde7d4" }] },
    { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
    { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#e6dfd0" }] },
    { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#f5ddb3" }] },
    { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#e3c48f" }] },
    { featureType: "transit", stylers: [{ visibility: "off" }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: "#c3d8d4" }] },
    { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#4f7c74" }] },
  ];
  const DARK = [
    { elementType: "geometry", stylers: [{ color: "#1d1b18" }] },
    { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
    { elementType: "labels.text.fill", stylers: [{ color: "#9c9284" }] },
    { elementType: "labels.text.stroke", stylers: [{ color: "#1a1714" }] },
    { featureType: "poi", stylers: [{ visibility: "off" }] },
    { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#1f2b25" }] },
    { featureType: "road", elementType: "geometry", stylers: [{ color: "#302b25" }] },
    { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#1a1714" }] },
    { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#4d3f2b" }] },
    { featureType: "transit", stylers: [{ visibility: "off" }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: "#13221e" }] },
    { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#4f7c74" }] },
  ];

  let loading = null;
  let authFailed = false;
  const onFail = new Set();

  // O Google chama esta função global quando a chave é recusada (site não liberado, faturamento etc.).
  window.gm_authFailure = () => {
    authFailed = true;
    onFail.forEach((f) => f());
  };

  function load(key) {
    if (authFailed) return Promise.reject(new Error("auth"));
    if (window.google?.maps?.Map) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      window.__igarapeGmReady = resolve;
      const s = document.createElement("script");
      s.src =
        "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(key) +
        "&v=weekly&loading=async&language=pt-BR&region=BR&callback=__igarapeGmReady";
      s.async = true;
      s.onerror = () => reject(new Error("script"));
      document.head.appendChild(s);
      setTimeout(() => reject(new Error("timeout")), 10000);
    }).then(() => {
      if (!window.L?.gridLayer?.googleMutant) throw new Error("mutant");
    });
    loading.catch(() => (loading = null));
    return loading;
  }

  window.IgarapeMaps = {
    // Promete uma camada do Leaflet com o mapa do Google; `failed` é chamado se a chave for recusada depois.
    layer(key, dark, failed) {
      if (failed) onFail.add(failed);
      return load(key).then(() => L.gridLayer.googleMutant({ type: "roadmap", maxZoom: 19, styles: dark ? DARK : LIGHT }));
    },
    forget(failed) {
      onFail.delete(failed);
    },
  };
})();
