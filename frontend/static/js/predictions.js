document.addEventListener("DOMContentLoaded", () => {
  const canvas = document.getElementById("forecastChart");
  if (!canvas) {
    return;
  }

  const els = {
    alert: document.getElementById("forecastAlert"),
    subtitle: document.getElementById("forecastSubtitle"),
    note: document.getElementById("forecastNote"),
    message: document.getElementById("forecastMessage"),
    box: canvas.parentElement,
    kpiRecent: document.getElementById("kpiRecent"),
    kpiRecentLabel: document.getElementById("kpiRecentLabel"),
    kpiPredicted: document.getElementById("kpiPredicted"),
    kpiPredictedLabel: document.getElementById("kpiPredictedLabel"),
    kpiChange: document.getElementById("kpiChange"),
    hours: document.getElementById("historyHours"),
    horizon: document.getElementById("forecastHorizon"),
    threshold: document.getElementById("alertThreshold"),
  };

  const API_URL = "/api/ml/forecast";
  const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
  let chart = null;

  // ---------- Utilitaires ----------
  function formatHour(timestamp) {
    return new Date(timestamp).toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function setAlert(kind, text, icon) {
    els.alert.className = `forecast-alert ${kind}`;
    els.alert.textContent = "";
    const symbol = document.createElement("i");
    symbol.className = `bi ${icon}`;
    els.alert.appendChild(symbol);
    els.alert.appendChild(document.createTextNode(text));
  }

  function showProblem(text) {
    // Erreur ou données insuffisantes : on cache le graphique et on l'explique
    els.box.classList.add("hidden");
    els.message.className = "forecast-message error";
    els.message.textContent = text;
    els.subtitle.textContent = "Prévision indisponible";
    els.note.textContent = "";
    els.kpiRecent.textContent = "-";
    els.kpiPredicted.textContent = "-";
    els.kpiChange.textContent = "-";
    els.kpiChange.className = "forecast-kpi-value";
    els.alert.className = "forecast-alert hidden";
    if (chart) {
      chart.destroy();
      chart = null;
    }
  }

  // ---------- Affichage ----------
  function renderKpis(data, horizon) {
    const alert = data.alert;
    els.kpiRecentLabel.textContent = `Erreurs réelles (${horizon} dernières heures)`;
    els.kpiPredictedLabel.textContent = `Erreurs prévues (${horizon} prochaines heures)`;
    els.kpiRecent.textContent = number.format(alert.recent_errors);
    els.kpiPredicted.textContent = number.format(alert.predicted_errors);

    if (alert.change_pct === null) {
      els.kpiChange.textContent = "-";
      els.kpiChange.className = "forecast-kpi-value";
    } else {
      const sign = alert.change_pct > 0 ? "+" : "";
      els.kpiChange.textContent = `${sign}${number.format(alert.change_pct)} %`;
      els.kpiChange.className =
        "forecast-kpi-value " + (alert.change_pct > 0 ? "up" : "down");
    }

    if (alert.level === "warning") {
      setAlert("warning", alert.message, "bi-exclamation-triangle-fill");
    } else {
      setAlert("ok", alert.message, "bi-check-circle-fill");
    }
  }

  function renderChart(data) {
    const history = data.history;
    const forecast = data.forecast;
    const pastCount = history.length;
    const lastValue = history[pastCount - 1].value;
    const empty = (count) => new Array(count).fill(null);

    const labels = history.concat(forecast).map((p) => formatHour(p.t));

    // Les courbes de prévision démarrent au dernier point réel pour se raccorder
    const joined = (values) => [...empty(pastCount - 1), lastValue, ...values];

    const datasets = [
      {
        label: "Historique réel",
        data: [...history.map((p) => p.value), ...empty(forecast.length)],
        borderColor: "#1677ff",
        backgroundColor: "#1677ff",
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.25,
      },
      {
        label: "Prévision",
        data: joined(forecast.map((p) => p.value)),
        borderColor: "#f59e0b",
        backgroundColor: "#f59e0b",
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.25,
      },
      {
        label: "Borne basse",
        data: joined(forecast.map((p) => p.lower)),
        borderWidth: 0,
        pointRadius: 0,
        pointHoverRadius: 0,
        fill: false,
        tension: 0.25,
      },
      {
        label: "Intervalle de confiance 95 %",
        tooltipName: "Borne haute",
        data: joined(forecast.map((p) => p.upper)),
        borderWidth: 0,
        pointRadius: 0,
        pointHoverRadius: 0,
        backgroundColor: "rgba(245, 158, 11, 0.2)",
        fill: "-1", // remplit l'espace entre la borne haute et la borne basse
        tension: 0.25,
      },
    ];

    if (chart) {
      chart.destroy();
    }

    chart = new Chart(canvas, {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        spanGaps: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              usePointStyle: true,
              // la borne basse n'a pas d'entrée de légende
              filter: (item) => item.text !== "Borne basse",
            },
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                if (context.parsed.y === null) return undefined;
                const name = context.dataset.tooltipName || context.dataset.label;
                return `${name} : ${number.format(context.parsed.y)}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { maxTicksLimit: 10, maxRotation: 0, font: { size: 11 } },
          },
          y: {
            beginAtZero: true,
            title: { display: true, text: "Erreurs par heure" },
            ticks: { precision: 0 },
          },
        },
      },
    });
  }

  // ---------- Chargement ----------
  async function load() {
    const params = new URLSearchParams({
      hours: els.hours.value,
      horizon: els.horizon.value,
      threshold: String(Number(els.threshold.value) || 0),
    });
    els.subtitle.textContent = "Calcul de la prévision...";

    try {
      const response = await fetch(`${API_URL}?${params}`);
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || response.statusText);
      }

      els.box.classList.remove("hidden");
      els.message.className = "forecast-message hidden";

      const horizon = Number(els.horizon.value);
      renderKpis(data, horizon);
      renderChart(data);

      els.subtitle.textContent =
        `${data.history.length} h d’historique · ${data.forecast.length} h prévues`;
      els.note.textContent =
        `Modèle : ${data.model}. Fin des données : ${formatHour(data.data_end)}.`;
    } catch (error) {
      showProblem(error.message);
    }
  }

  // ---------- Événements ----------
  [els.hours, els.horizon, els.threshold].forEach((field) => {
    field.addEventListener("change", load);
  });

  load();
});
