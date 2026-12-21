(function () {
  "use strict";

  var API_URL = "/api/logs/stats";
  var REFRESH_MS = 30000;

  var LEVEL_COLORS = {
    INFO: "#06b6d4",
    WARN: "#f59e0b",
    WARNING: "#f59e0b",
    ERROR: "#ef4444",
    CRITICAL: "#9f1239",
    DEBUG: "#94a3b8"
  };
  var LEVEL_LABELS = { WARN: "WARNING" };

  var range = "30d";
  var charts = {};
  var nf = new Intl.NumberFormat("fr-FR");

  function $(id) { return document.getElementById(id); }

  // ---------- Utilitaires ----------
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function formatTime(ts, withDate) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return "";
    if (withDate) {
      return d.toLocaleString("fr-FR", {
        day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
      });
    }
    return d.toLocaleTimeString("fr-FR", {
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
  }

  function showAlert(message, isError) {
    var box = $("alertBox");
    box.textContent = message;
    box.className = "alert" + (isError ? " error" : "");
  }

  function hideAlert() {
    $("alertBox").className = "alert hidden";
  }

  // ---------- Indicateurs ----------
  // mode "bad-up" : une hausse est mauvaise (erreurs, avertissements)
  function setTrend(id, pct, mode) {
    var node = $(id);
    node.className = "trend";
    if (pct === null || pct === undefined) {
      node.textContent = "– vs période précédente";
      return;
    }
    if (pct === 0) {
      node.textContent = "= 0 % vs période précédente";
      return;
    }
    var up = pct > 0;
    node.textContent = (up ? "▲ " : "▼ ") +
      Math.abs(pct).toLocaleString("fr-FR") + " % vs période précédente";
    if (mode === "bad-up") {
      node.classList.add(up ? "bad" : "good");
    } else if (up) {
      node.classList.add("good");
    }
  }

  function renderKpis(kpis) {
    $("kpiTotal").textContent = nf.format(kpis.total_logs.value);
    $("kpiErrors").textContent = nf.format(kpis.error_logs.value);
    $("kpiWarnings").textContent = nf.format(kpis.warning_logs.value);
    $("kpiServices").textContent = nf.format(kpis.active_services.value);
    $("kpiToday").textContent = nf.format(kpis.logs_today);
    $("kpiFiles").textContent = nf.format(kpis.imported_files);

    setTrend("trendTotal", kpis.total_logs.change_pct, "total");
    setTrend("trendErrors", kpis.error_logs.change_pct, "bad-up");
    setTrend("trendWarnings", kpis.warning_logs.change_pct, "bad-up");

    var diff = kpis.active_services.change;
    var trend = $("trendServices");
    trend.className = "trend";
    if (diff > 0) {
      trend.textContent =
        "+" + diff + " " +
        (diff === 1 ? "nouveau service" : "nouveaux services") +
        " par rapport à la période précédente";
      trend.classList.add("good");
    } else if (diff < 0) {
      trend.textContent =
        Math.abs(diff) +
        (diff === -1 ? " service en moins" : " services en moins") +
        " par rapport à la période précédente";
    } else {
      trend.textContent = "stable vs période précédente";
    }
  }

  // ---------- Graphiques ----------
  function makeChart(key, canvasId, config) {
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart($(canvasId), config);
  }

  function renderVolume(volume) {
    var withDate = range === "7d" || range === "30d";
    var labels = volume.map(function (p) {
      return withDate
        ? formatTime(p.t, true)
        : new Date(p.t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    });
    var canvas = $("volumeChart");
    var gradient = canvas.getContext("2d").createLinearGradient(0, 0, 0, 230);
    gradient.addColorStop(0, "rgba(29, 111, 224, 0.22)");
    gradient.addColorStop(1, "rgba(29, 111, 224, 0)");

    makeChart("volume", "volumeChart", {
      type: "line",
      data: {
        labels: labels,
        datasets: [
          {
            label: "Tous les journaux",
            data: volume.map(function (p) { return p.total; }),
            borderColor: "#1d6fe0",
            backgroundColor: gradient,
            fill: true,
            tension: 0.35,
            pointRadius: 0,
            borderWidth: 1.5
          },
          {
            label: "Erreurs",
            data: volume.map(function (p) { return p.errors; }),
            borderColor: "#ef4444",
            fill: false,
            tension: 0.35,
            pointRadius: 0,
            borderWidth: 1.2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 10 }, maxRotation: 0, autoSkipPadding: 18 } },
          y: { beginAtZero: true, ticks: { font: { size: 10 } }, grid: { color: "#f1f5f9" } }
        }
      }
    });
  }

  var centerText = {
    id: "centerText",
    afterDraw: function (chart) {
      var area = chart.chartArea;
      var ctx = chart.ctx;
      var cx = (area.left + area.right) / 2;
      var cy = (area.top + area.bottom) / 2;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#111827";
      ctx.font = "600 20px system-ui, sans-serif";
      ctx.fillText(nf.format(chart.options.plugins.centerText.total), cx, cy - 6);
      ctx.fillStyle = "#6b7280";
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillText("total", cx, cy + 14);
      ctx.restore();
    }
  };

  function renderLevels(levels, total) {
    makeChart("levels", "levelChart", {
      type: "doughnut",
      data: {
        labels: levels.map(function (l) { return LEVEL_LABELS[l.level] || l.level; }),
        datasets: [{
          data: levels.map(function (l) { return l.count; }),
          backgroundColor: levels.map(function (l) { return LEVEL_COLORS[l.level] || "#cbd5e1"; }),
          borderWidth: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "74%",
        plugins: { legend: { display: false }, centerText: { total: total } }
      },
      plugins: [centerText]
    });

    var legend = $("levelLegend");
    legend.textContent = "";
    levels.forEach(function (l) {
      var item = el("div", "legend-item");
      var dot = el("span", "dot");
      dot.style.background = LEVEL_COLORS[l.level] || "#cbd5e1";
      item.appendChild(dot);
      item.appendChild(el("span", "", LEVEL_LABELS[l.level] || l.level));
      item.appendChild(el("span", "pct", l.percent.toLocaleString("fr-FR") + " %"));
      legend.appendChild(item);
    });
  }

  function renderServices(services) {
    makeChart("services", "serviceChart", {
      type: "bar",
      data: {
        labels: services.map(function (s) { return s.service; }),
        datasets: [{
          label: "Journaux",
          data: services.map(function (s) { return s.count; }),
          backgroundColor: "#06b6d4",
          borderRadius: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 10 }, maxRotation: 40, minRotation: 40, autoSkip: false } },
          y: { beginAtZero: true, ticks: { font: { size: 10 } }, grid: { color: "#f1f5f9" } }
        }
      }
    });
  }

  // ---------- Listes ----------
  function renderRecentErrors(errors) {
    var box = $("recentErrors");
    box.textContent = "";
    if (!errors.length) {
      box.appendChild(el("div", "empty", "Aucune erreur sur cette période."));
      return;
    }
    errors.forEach(function (e) {
      var row = el("div", "list-item");
      var main = el("div", "list-main");
      var badge = el("span", "badge" + (e.level === "CRITICAL" ? " critical" : ""), e.level || "ERROR");
      var text = el("div", "list-text");
      text.appendChild(el("div", "list-title", e.message || "(sans message)"));
      var meta = [e.service, e.endpoint, e.status ? "HTTP " + e.status : null]
        .filter(Boolean).join(" · ");
      text.appendChild(el("div", "list-meta", meta));
      main.appendChild(badge);
      main.appendChild(text);
      row.appendChild(main);
      row.appendChild(el("div", "list-time", formatTime(e.timestamp, range === "7d")));
      box.appendChild(row);
    });
  }

  function renderRecentImports(imports) {
    var box = $("recentImports");
    box.textContent = "";
    if (!imports.length) {
      box.appendChild(el("div", "empty", "Aucun fichier importé pour le moment."));
      return;
    }
    imports.forEach(function (f) {
      var row = el("div", "list-item");
      var main = el("div", "list-main");
      var text = el("div", "list-text");
      text.appendChild(el("div", "list-title", "Fichier importé : " + f.filename));
      text.appendChild(el("div", "list-meta", "Format " + f.format.toUpperCase()));
      main.appendChild(el("span", "dot-green"));
      main.appendChild(text);
      row.appendChild(main);
      row.appendChild(el("div", "list-time", formatTime(f.imported_at, true)));
      box.appendChild(row);
    });
  }

  // ---------- Chargement ----------
  function load() {
    return fetch(API_URL + "?range=" + encodeURIComponent(range))
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok) throw new Error(body.error || res.statusText);
          return body;
        });
      })
      .then(function (data) {
        renderKpis(data.kpis);
        renderVolume(data.volume);
        renderLevels(data.levels, data.kpis.total_logs.value);
        renderServices(data.services);
        renderRecentErrors(data.recent_errors);
        renderRecentImports(data.recent_imports);

        if (data.kpis.total_logs.value === 0) {
          showAlert("Aucun journal sur cette période. Choisissez une période plus large ou importez des journaux récents.", false);
        } else {
          hideAlert();
        }
      })
      .catch(function (err) {
        showAlert("Impossible de charger les statistiques : " + err.message, true);
      });
  }

  function init() {
    var buttons = document.querySelectorAll("#rangeBar .range-btn");
    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        range = btn.getAttribute("data-range");
        buttons.forEach(function (b) { b.classList.toggle("active", b === btn); });
        load();
      });
    });
    load();
    setInterval(function () { if (!document.hidden) load(); }, REFRESH_MS);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
