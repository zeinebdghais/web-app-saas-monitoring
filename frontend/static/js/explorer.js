document.addEventListener("DOMContentLoaded", () => {
  const searchInput = document.getElementById("searchInput");
  const timeRangeFilter = document.getElementById("timeRangeFilter");
  const levelFilter = document.getElementById("levelFilter");
  const sourceFilter = document.getElementById("sourceFilter");
  const serviceFilter = document.getElementById("serviceFilter");
  const methodFilter = document.getElementById("methodFilter");
  const pageSize = document.getElementById("pageSize");
  const searchBtn = document.getElementById("searchBtn");
  const resetFilters = document.getElementById("resetFilters");
  const logsTableBody = document.getElementById("logsTableBody");
  const resultsCount = document.getElementById("resultsCount");
  const paginationInfo = document.getElementById("paginationInfo");
  const prevPage = document.getElementById("prevPage");
  const nextPage = document.getElementById("nextPage");

  let currentPage = 1;
  let lastPage = 1;

  enableColumnResizing();

  function enableColumnResizing() {
    const table = document.querySelector(".logs-table");
    const columns = Array.from(table.querySelectorAll("colgroup col"));
    const headers = Array.from(table.querySelectorAll("thead th"));
    const minimumWidths = [145, 85, 110, 110, 180, 85];
    const widths = columns.map(
      (column) => column.getBoundingClientRect().width,
    );

    table.style.width = `${widths.reduce((sum, width) => sum + width, 0)}px`;
    columns.forEach((column, index) => {
      column.style.width = `${widths[index]}px`;
    });

    headers.slice(0, -1).forEach((header, index) => {
      const handle = document.createElement("span");
      handle.className = "column-resizer";
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", "vertical");
      handle.setAttribute(
        "aria-label",
        `Redimensionner la colonne ${header.textContent.trim()}`,
      );
      handle.setAttribute("aria-valuemin", String(minimumWidths[index]));
      handle.setAttribute("aria-valuenow", String(Math.round(widths[index])));
      handle.tabIndex = 0;

      function resizeBy(delta) {
        const leftWidth = columns[index].getBoundingClientRect().width;
        const rightWidth = columns[index + 1].getBoundingClientRect().width;
        const allowedDelta = Math.max(
          minimumWidths[index] - leftWidth,
          Math.min(delta, rightWidth - minimumWidths[index + 1]),
        );
        const nextLeftWidth = leftWidth + allowedDelta;
        const nextRightWidth = rightWidth - allowedDelta;

        columns[index].style.width = `${nextLeftWidth}px`;
        columns[index + 1].style.width = `${nextRightWidth}px`;
        handle.setAttribute("aria-valuenow", String(Math.round(nextLeftWidth)));
      }

      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        handle.dataset.startX = String(event.clientX);
        handle.dataset.lastDelta = "0";
        document.body.classList.add("resizing-columns");
      });

      handle.addEventListener("pointermove", (event) => {
        if (!handle.hasPointerCapture(event.pointerId)) {
          return;
        }

        const delta = event.clientX - Number(handle.dataset.startX);
        const lastDelta = Number(handle.dataset.lastDelta);
        resizeBy(delta - lastDelta);
        handle.dataset.lastDelta = String(delta);
      });

      const stopResizing = () => {
        document.body.classList.remove("resizing-columns");
      };
      handle.addEventListener("pointerup", stopResizing);
      handle.addEventListener("pointercancel", stopResizing);
      handle.addEventListener("keydown", (event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          resizeBy(event.key === "ArrowRight" ? 10 : -10);
        }
      });

      header.appendChild(handle);
    });
  }

  async function loadLogs() {
    const params = new URLSearchParams({
      page: String(currentPage),
      size: pageSize.value,
    });

    [
      ["q", searchInput.value.trim()],
      ["level", levelFilter.value],
      ["source", sourceFilter.value],
      ["service", serviceFilter.value],
      ["method", methodFilter.value],
    ].forEach(([key, value]) => {
      if (value) {
        params.set(key, value);
      }
    });

    const rangeDurations = {
      "24h": 24 * 60 * 60 * 1000,
      "7d": 7 * 24 * 60 * 60 * 1000,
      "30d": 30 * 24 * 60 * 60 * 1000,
    };
    const rangeDuration = rangeDurations[timeRangeFilter.value];
    if (rangeDuration) {
      params.set("time_range", timeRangeFilter.value);
      const rangeEnd = new Date();
      params.set(
        "from",
        new Date(rangeEnd.getTime() - rangeDuration).toISOString(),
      );
      params.set("to", rangeEnd.toISOString());
    }

    logsTableBody.innerHTML =
      '<tr><td colspan="6" class="loading-cell">Chargement des journaux...</td></tr>';

    try {
      const response = await fetch(`/api/logs/search?${params.toString()}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Impossible de charger les journaux.");
      }

      renderLogs(data.logs);
      resultsCount.textContent =
        data.total === 0
          ? "Aucun journal correspondant. Vérifiez les filtres ou l’ingestion dans Elasticsearch."
          : `${data.total} ${data.total === 1 ? "journal trouvé" : "journaux trouvés"}`;
      lastPage = Math.max(1, Math.ceil(data.total / data.size));
      paginationInfo.textContent = `Page ${currentPage} sur ${lastPage}`;
      prevPage.disabled = currentPage <= 1;
      nextPage.disabled = currentPage >= lastPage;
    } catch (error) {
      logsTableBody.innerHTML = "";
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 6;
      cell.className = "loading-cell";
      cell.textContent = error.message;
      row.appendChild(cell);
      logsTableBody.appendChild(row);
      resultsCount.textContent = "Impossible de charger les journaux";
      paginationInfo.textContent = `Page ${currentPage}`;
      prevPage.disabled = true;
      nextPage.disabled = true;
    }
  }

  function renderLogs(logs) {
    logsTableBody.innerHTML = "";

    if (logs.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 6;
      cell.className = "loading-cell";
      cell.textContent =
        "Aucun journal correspondant. Vérifiez les filtres ou l’ingestion dans Elasticsearch.";
      row.appendChild(cell);
      logsTableBody.appendChild(row);
      return;
    }

    logs.forEach((log) => {
      const row = document.createElement("tr");
      const timestampCell = document.createElement("td");
      timestampCell.className = "timestamp-cell";
      timestampCell.textContent = formatTimestamp(
        log["@timestamp"] || log.timestamp,
      );

      const levelCell = document.createElement("td");
      const level = String(log.level || "-").toUpperCase();
      const levelBadge = document.createElement("span");
      levelBadge.className = `level-badge level-${level.toLowerCase()}`;
      levelBadge.textContent = level;
      levelCell.appendChild(levelBadge);

      const sourceCell = document.createElement("td");
      const logFilePath =
        log.log && log.log.file ? log.log.file.path : undefined;
      const source = log.source || logFilePath || log["log.file.path"];
      sourceCell.textContent = source
        ? String(source)
        : log.source_format
          ? String(log.source_format).toUpperCase()
          : "-";

      const serviceCell = document.createElement("td");
      serviceCell.className = "service-cell";
      serviceCell.textContent = log.service || "-";

      const messageCell = document.createElement("td");
      messageCell.className = "message-cell";
      messageCell.textContent = log.message || "-";

      const statusCell = document.createElement("td");
      statusCell.className = "status-cell";
      statusCell.textContent = log.status == null ? "-" : String(log.status);

      row.append(
        timestampCell,
        levelCell,
        sourceCell,
        serviceCell,
        messageCell,
        statusCell,
      );

      logsTableBody.appendChild(row);
    });
  }

  function formatTimestamp(value) {
    if (!value) {
      return "-";
    }

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return String(value)
        .replace("T", " ")
        .replace(/\.\d+Z?$/, "");
    }

    return new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "short",
      timeStyle: "medium",
    }).format(date);
  }

  searchBtn.addEventListener("click", () => {
    currentPage = 1;
    loadLogs();
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      currentPage = 1;
      loadLogs();
    }
  });

  resetFilters.addEventListener("click", () => {
    searchInput.value = "";
    timeRangeFilter.value = "all";
    levelFilter.value = "";
    sourceFilter.value = "";
    serviceFilter.value = "";
    methodFilter.value = "";
    currentPage = 1;
    loadLogs();
  });

  pageSize.addEventListener("change", () => {
    currentPage = 1;
    loadLogs();
  });

  prevPage.addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage -= 1;
      loadLogs();
    }
  });

  nextPage.addEventListener("click", () => {
    if (currentPage < lastPage) {
      currentPage += 1;
      loadLogs();
    }
  });

  // Pré-remplissage depuis l'URL (ex. bouton « Relancer » de l'historique)
  const urlParams = new URLSearchParams(window.location.search);
  [
    [searchInput, "q"],
    [levelFilter, "level"],
    [sourceFilter, "source"],
    [serviceFilter, "service"],
    [methodFilter, "method"],
    [timeRangeFilter, "time_range"],
  ].forEach(([field, key]) => {
    const value = urlParams.get(key);
    if (value === null) {
      return;
    }
    const isSelect = field.tagName === "SELECT";
    if (!isSelect || Array.from(field.options).some((o) => o.value === value)) {
      field.value = value;
    }
  });

  loadLogs();
});
