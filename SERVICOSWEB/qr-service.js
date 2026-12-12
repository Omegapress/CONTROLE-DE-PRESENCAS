/**
 * CAMADA SERVICOSWEB — Geração e Leitura de QR Code (CDNs: qrcode-generator, qr-scanner, jsQR)
 */
(function (global) {
  "use strict";

  var barcodeDetector = null;

  function initBarcodeDetector() {
    if (barcodeDetector) return barcodeDetector;
    if (typeof global.BarcodeDetector === "function") {
      try {
        barcodeDetector = new global.BarcodeDetector({ formats: ["qr_code"] });
      } catch (e) {
        barcodeDetector = null;
      }
    }
    return barcodeDetector;
  }

  function qrSVG(text) {
    try {
      var qr = global.qrcode(0, "M");
      qr.addData(text);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
    } catch (e) {
      return '<div style="font-family:monospace;font-weight:700;padding:16px;text-align:center">' +
        global.AppSecurity.escHtml(text) + "</div>";
    }
  }

  function createQrCanvas(text, cell, margin) {
    var qr = global.qrcode(0, "M");
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var size = n * cell + margin * 2;
    var c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    var ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#000";
    for (var r = 0; r < n; r++) {
      for (var col = 0; col < n; col++) {
        if (qr.isDark(r, col)) ctx.fillRect(margin + col * cell, margin + r * cell, cell, cell);
      }
    }
    return c;
  }

  function decodeCanvasSource(source, w, h, canvasEl) {
    var c = canvasEl || document.createElement("canvas");
    var ctx = c.getContext("2d", { willReadFrequently: true });
    c.width = w;
    c.height = h;
    ctx.drawImage(source, 0, 0, w, h);

    if (typeof global.jsQR === "function") {
      try {
        var img = ctx.getImageData(0, 0, w, h);
        var res = global.jsQR(img.data, w, h, { inversionAttempts: "attemptBoth" });
        if (res && res.data) return Promise.resolve(res.data);
      } catch (e) {}
    }

    var bd = initBarcodeDetector();
    if (bd) {
      return bd.detect(c).then(function (codes) {
        return codes && codes[0] && codes[0].rawValue ? codes[0].rawValue : "";
      }).catch(function () {
        return "";
      });
    }

    if (global.QrScanner && typeof global.QrScanner.scanImage === "function") {
      return global.QrScanner.scanImage(c, { returnDetailedScanResult: true }).then(function (r) {
        return r && r.data ? r.data : "";
      }).catch(function () {
        return "";
      });
    }

    return Promise.resolve("");
  }

  global.QrService = {
    qrSVG: qrSVG,
    createQrCanvas: createQrCanvas,
    decodeCanvasSource: decodeCanvasSource,
    initBarcodeDetector: initBarcodeDetector
  };
})(window);
