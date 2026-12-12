/**
 * CAMADA FRONTEND — Helpers de Interface (Toast, Modais, Câmera de Foto e Carteirinha)
 */
(function (global) {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var toastTimer = null;

  function toast(msg) {
    var t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 3200);
  }

  function openModal(id) {
    var el = $(id);
    if (el) el.classList.add("open");
  }

  function closeModal(el) {
    if (!el) return;
    el.classList.remove("open");
    if (el.id === "modalPart") stopFotoCamera();
  }

  var confirmCb = null;
  function askConfirm(t, txt, cb) {
    $("mcTitle").textContent = t;
    $("mcText").textContent = txt;
    confirmCb = cb;
    openModal("modalConfirm");
  }

  function initModalClosers() {
    document.querySelectorAll(".overlay").forEach(function (ov) {
      ov.addEventListener("click", function (ev) { if (ev.target === ov) closeModal(ov); });
      ov.querySelectorAll("[data-close]").forEach(function (b) {
        b.addEventListener("click", function () { closeModal(ov); });
      });
    });
    var btnYes = $("btnConfirmYes");
    if (btnYes) {
      btnYes.addEventListener("click", function () {
        closeModal($("modalConfirm"));
        if (confirmCb) {
          var cb = confirmCb;
          confirmCb = null;
          cb();
        }
      });
    }
  }

  function downloadQR(part) {
    try {
      var c = global.QrService.createQrCanvas(part.codigo, 16, 32);
      var a = document.createElement("a");
      a.download = "qrcode-" + part.codigo + ".png";
      a.href = c.toDataURL("image/png");
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("QR de " + part.nome + " baixado.");
    } catch (e) {
      toast("Não foi possível gerar o QR.");
    }
  }

  function baixarCarteirinha(part) {
    var W = 680, H = 960;
    var c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    var ctx = c.getContext("2d");

    function rr(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    function drawRest() {
      ctx.fillStyle = "#16211a";
      ctx.textAlign = "center";
      ctx.font = "700 32px system-ui,-apple-system,sans-serif";
      var words = part.nome.split(/\s+/), line1 = "", line2 = "";
      words.forEach(function (w) {
        if (!line2 && (line1 + " " + w).trim().length <= 24) line1 = (line1 + " " + w).trim();
        else line2 = (line2 + " " + w).trim();
      });
      ctx.fillText(line1, W / 2, 336);
      if (line2) ctx.fillText(line2, W / 2, 374);

      var qrY = line2 ? 416 : 378, qrBox = 370;
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#dde3dd";
      ctx.lineWidth = 3;
      rr(W / 2 - qrBox / 2, qrY, qrBox, qrBox, 20);
      ctx.fill();
      ctx.stroke();

      try {
        var qr = global.qrcode(0, "M");
        qr.addData(part.codigo);
        qr.make();
        var n = qr.getModuleCount();
        var pad = 28, inner = qrBox - pad * 2, cell = inner / n;
        var ox = W / 2 - inner / 2, oy = qrY + pad;
        ctx.fillStyle = "#000000";
        for (var r = 0; r < n; r++) {
          for (var col = 0; col < n; col++) {
            if (qr.isDark(r, col)) {
              ctx.fillRect(Math.floor(ox + col * cell), Math.floor(oy + r * cell), Math.ceil(cell), Math.ceil(cell));
            }
          }
        }
      } catch (e) {}

      ctx.fillStyle = "#166e46";
      ctx.font = "700 34px ui-monospace,Menlo,Consolas,monospace";
      ctx.fillText(part.codigo, W / 2, qrY + qrBox + 62);
      ctx.fillStyle = "#526157";
      ctx.font = "600 20px system-ui,-apple-system,sans-serif";
      ctx.fillText([part.tribo, part.nacao].filter(Boolean).join(" · "), W / 2, 918);

      var a = document.createElement("a");
      a.download = "carteirinha-" + part.codigo + ".png";
      a.href = c.toDataURL("image/png");
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("Carteirinha de " + part.nome + " baixada.");
    }

    var cx = W / 2, cy = 232, rad = 64;
    var logo = new Image();
    logo.onload = function () {
      var maxW = 190, maxH = 150;
      var scale = Math.min(maxW / logo.width, maxH / logo.height);
      var logoW = logo.width * scale, logoH = logo.height * scale;
      ctx.drawImage(logo, (W - logoW) / 2, 8, logoW, logoH);
      drawParticipantPhoto();
    };
    logo.onerror = drawParticipantPhoto;
    logo.src = new URL("img/WhatsApp Image 2026-12-11 at 17.58.38 (1).jpeg", document.baseURI).href;

    function drawParticipantPhoto() {
      if (part.foto) {
        var im = new Image();
        im.onload = function () {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, Math.PI * 2);
          ctx.clip();
          var sc = Math.max((rad * 2) / im.width, (rad * 2) / im.height);
          var dw = im.width * sc, dh = im.height * sc;
          ctx.drawImage(im, cx - dw / 2, cy - dh / 2, dw, dh);
          ctx.restore();
          ctx.strokeStyle = "#dde3dd";
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, Math.PI * 2);
          ctx.stroke();
          drawRest();
        };
        im.onerror = function () { drawInitials(); drawRest(); };
        im.src = part.foto;
      } else {
        drawInitials();
        drawRest();
      }
    }

    function drawInitials() {
      ctx.fillStyle = "#e3f2e8";
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#166e46";
      ctx.font = "700 50px system-ui,-apple-system,sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(global.AttendanceService.initials(part.nome), cx, cy + 2);
      ctx.textBaseline = "alphabetic";
    }
  }

  /* Foto e câmera no formulário de participante */
  var pendingFoto = "";
  var fotoCamStream = null;

  function getPendingFoto() { return pendingFoto; }
  function setPendingFoto(v) { pendingFoto = v || ""; updateFotoPreview(); }

  function updateFotoPreview() {
    var img = $("fotoPreviewImg"), ph = $("fotoPreviewPh");
    if (!img || !ph) return;
    if (pendingFoto) {
      img.src = pendingFoto; img.hidden = false; ph.hidden = true;
      $("btnFotoCamera").textContent = "Tirar outra foto";
      $("btnFotoPick").textContent = "Trocar pela galeria";
      $("btnFotoRemove").hidden = false;
    } else {
      img.removeAttribute("src"); img.hidden = true; ph.hidden = false;
      $("btnFotoCamera").textContent = "Tirar foto";
      $("btnFotoPick").textContent = "Escolher da galeria";
      $("btnFotoRemove").hidden = true;
    }
  }

  function fotoErro(msg) {
    var e = $("fotoErr");
    if (e) { e.textContent = msg; e.classList.add("show"); }
    toast(msg);
  }

  function clearFotoErro() {
    var e = $("fotoErr");
    if (e) { e.textContent = ""; e.classList.remove("show"); }
  }

  function finishFoto(draw, w, h) {
    if (!w || !h) { fotoErro("Não foi possível ler a imagem."); return; }
    var max = 384;
    var sc = Math.min(1, max / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
    var c = document.createElement("canvas");
    c.width = cw; c.height = ch;
    var ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cw, ch);
    draw(ctx, cw, ch);
    pendingFoto = c.toDataURL("image/jpeg", 0.72);
    updateFotoPreview();
    clearFotoErro();
    toast("Foto pronta.");
  }

  function processFotoFile(file) {
    if (!file) return;
    clearFotoErro();
    var nome = String(file.name || "");
    if (file.type && file.type.indexOf("image/") !== 0 && !/\.(heic|heif)$/i.test(nome)) {
      fotoErro("Escolha um arquivo de imagem.");
      return;
    }
    function viaImage() {
      var url;
      try { url = URL.createObjectURL(file); } catch (e) { fotoErro("Não foi possível abrir o arquivo."); return; }
      var img = new Image();
      img.onload = function () {
        finishFoto(function (ctx, cw, ch) { ctx.drawImage(img, 0, 0, cw, ch); }, img.naturalWidth || img.width, img.naturalHeight || img.height);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      };
      img.onerror = function () { URL.revokeObjectURL(url); fotoErro("Esta foto não abriu no navegador. Envie JPG ou PNG."); };
      img.src = url;
    }
    if (global.createImageBitmap) {
      var tentou = false;
      try {
        global.createImageBitmap(file, { imageOrientation: "from-image" }).then(function (bmp) {
          finishFoto(function (ctx, cw, ch) { ctx.drawImage(bmp, 0, 0, cw, ch); }, bmp.width, bmp.height);
          if (bmp.close) bmp.close();
        }).catch(function () { if (!tentou) { tentou = true; viaImage(); } });
      } catch (e) { viaImage(); }
    } else {
      viaImage();
    }
  }

  function stopFotoCamera() {
    if (fotoCamStream) {
      try { fotoCamStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      fotoCamStream = null;
    }
    var v = $("fotoCamVideo");
    if (v) v.srcObject = null;
    var box = $("fotoCamBox");
    if (box) box.hidden = true;
  }

  function startFotoCamera() {
    clearFotoErro();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $("fFotoCamera").click();
      return;
    }
    stopFotoCamera();
    var req = navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false }).catch(function () {
      return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    });
    req.then(function (stream) {
      fotoCamStream = stream;
      var v = $("fotoCamVideo"), box = $("fotoCamBox");
      if (!v || !box) { stopFotoCamera(); return; }
      v.srcObject = stream;
      box.hidden = false;
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
    }).catch(function () {
      fotoErro("Não foi possível acessar a câmera. Verifique a permissão ou escolha da galeria.");
      $("fFotoCamera").click();
    });
  }

  function initFotoControls() {
    ["fFotoCamera", "fFoto"].forEach(function (id) {
      var inp = $(id);
      if (inp) inp.addEventListener("change", function () {
        var f = this.files && this.files[0];
        this.value = "";
        processFotoFile(f);
      });
    });
    $("btnFotoRemove").addEventListener("click", function () {
      pendingFoto = ""; clearFotoErro(); updateFotoPreview();
    });
    $("btnFotoCamera").addEventListener("click", startFotoCamera);
    $("btnFotoCamCancelar").addEventListener("click", stopFotoCamera);
    $("btnFotoCapturar").addEventListener("click", function () {
      var v = $("fotoCamVideo");
      if (!v || !v.videoWidth) { fotoErro("Aguarde a câmera carregar."); return; }
      finishFoto(function (ctx, cw, ch) { ctx.drawImage(v, 0, 0, cw, ch); }, v.videoWidth, v.videoHeight);
      stopFotoCamera();
    });
  }

  global.UiHelpers = {
    $: $,
    toast: toast,
    openModal: openModal,
    closeModal: closeModal,
    askConfirm: askConfirm,
    initModalClosers: initModalClosers,
    downloadQR: downloadQR,
    baixarCarteirinha: baixarCarteirinha,
    getPendingFoto: getPendingFoto,
    setPendingFoto: setPendingFoto,
    clearFotoErro: clearFotoErro,
    stopFotoCamera: stopFotoCamera,
    initFotoControls: initFotoControls
  };
})(window);
