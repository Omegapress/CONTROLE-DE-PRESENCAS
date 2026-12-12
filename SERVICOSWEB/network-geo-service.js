/**
 * CAMADA SERVICOSWEB — Coleta de IP, Rede e Localização (GPS)
 * Solicita permissão de localização ao abrir a tela de Registrar Presença.
 */
(function (global) {
  "use strict";

  var state = {
    ip: "",
    cidadeRegiao: "",
    latitude: null,
    longitude: null,
    precisaoM: null,
    geoStatus: "pendente",
    redeInfo: "",
    atualizadoEm: 0
  };

  function getConnectionSummary() {
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    var parts = [];
    if (conn) {
      if (conn.type) parts.push("Tipo: " + conn.type);
      if (conn.effectiveType) parts.push("Veloc.: " + conn.effectiveType.toUpperCase());
      if (typeof conn.downlink === "number") parts.push(conn.downlink + " Mbps");
      if (typeof conn.rtt === "number") parts.push("RTT " + conn.rtt + "ms");
    }
    parts.push(navigator.onLine ? "Online" : "Offline");
    return parts.join(" · ");
  }

  function getDeviceSummary() {
    var ua = navigator.userAgent || "";
    var isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    var os = /Android/i.test(ua)
      ? "Android"
      : /iPhone|iPad|iPod/i.test(ua)
      ? "iOS"
      : /Windows/i.test(ua)
      ? "Windows"
      : /Mac/i.test(ua)
      ? "Mac"
      : "Outro";
    return (isMobile ? "Celular" : "Computador") + " (" + os + ")";
  }

  function fetchPublicIp() {
    if (state.ip && Date.now() - state.atualizadoEm < 5 * 60 * 1000) {
      return Promise.resolve(state.ip);
    }
    return fetch("https://api.ipify.org?format=json")
      .then(function (r) {
        if (!r.ok) throw new Error("ipify");
        return r.json();
      })
      .then(function (d) {
        if (d && d.ip) {
          state.ip = String(d.ip);
          state.atualizadoEm = Date.now();
          return state.ip;
        }
        throw new Error("empty");
      })
      .catch(function () {
        return fetch("https://ipapi.co/json/")
          .then(function (r) {
            return r.json();
          })
          .then(function (d) {
            if (d && d.ip) {
              state.ip = String(d.ip);
              state.cidadeRegiao = [d.city, d.region_code, d.country_name].filter(Boolean).join(", ");
              state.atualizadoEm = Date.now();
            }
            return state.ip || "Indisponível";
          })
          .catch(function () {
            return state.ip || "Indisponível";
          });
      });
  }

  function requestLocationPermission() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) {
        state.geoStatus = "indisponivel";
        resolve(state);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          state.latitude = Number(pos.coords.latitude.toFixed(6));
          state.longitude = Number(pos.coords.longitude.toFixed(6));
          state.precisaoM = Math.round(pos.coords.accuracy || 0);
          state.geoStatus = "permitido";
          resolve(state);
        },
        function (err) {
          state.geoStatus = err && err.code === 1 ? "negado" : "erro";
          resolve(state);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  function prepareOnReaderOpen() {
    state.redeInfo = getConnectionSummary();
    return Promise.all([fetchPublicIp(), requestLocationPermission()]).then(function () {
      return getSnapshot();
    });
  }

  function getSnapshot() {
    state.redeInfo = getConnectionSummary();
    var locText = "Não autorizada";
    if (state.geoStatus === "permitido" && state.latitude != null && state.longitude != null) {
      locText = state.latitude + ", " + state.longitude + (state.precisaoM ? " (±" + state.precisaoM + "m)" : "");
    } else if (state.cidadeRegiao) {
      locText = "Aprox. IP: " + state.cidadeRegiao;
    } else if (state.geoStatus === "indisponivel") {
      locText = "GPS indisponível";
    }
    return {
      ip: state.ip || "Indisponível",
      rede: state.redeInfo,
      localizacao: locText,
      latitude: state.latitude,
      longitude: state.longitude,
      geoStatus: state.geoStatus,
      dispositivo: getDeviceSummary()
    };
  }

  global.NetworkGeoService = {
    prepareOnReaderOpen: prepareOnReaderOpen,
    fetchPublicIp: fetchPublicIp,
    requestLocationPermission: requestLocationPermission,
    getSnapshot: getSnapshot
  };
})(window);
