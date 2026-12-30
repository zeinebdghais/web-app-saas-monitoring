document.addEventListener("DOMContentLoaded", () => {
  // ---------- Utilitaires communs ----------
  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function textCell(text) {
    const cell = document.createElement("td");
    cell.textContent = text;
    return cell;
  }

  function messageRow(body, colspan, text, className) {
    body.textContent = "";
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = colspan;
    cell.className = `loading-cell ${className || ""}`.trim();
    cell.textContent = text;
    row.appendChild(cell);
    body.appendChild(row);
  }

  async function fetchJson(url) {
    const response = await fetch(url);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || response.statusText);
    }
    return data;
  }

  function errorText(error, what) {
    return error.message.startsWith("Historique indisponible")
      ? error.message
      : `Impossible de charger l’historique des ${what} : ${error.message}`;
  }

  // =====================================================
  // Historique des importations (US14)
  // =====================================================
  function initImports() {
    const tableBody = document.getElementById("historyTableBody");
    const countText = document.getElementById("historyCount");
    const statusFilter = document.getElementById("statusFilter");
    const pageSizeSelect = document.getElementById("historyPageSize");
    const paginationInfo = document.getElementById("historyPaginationInfo");
    const prevButton = document.getElementById("historyPrev");
    const nextButton = document.getElementById("historyNext");

    if (!tableBody || !statusFilter || !pageSizeSelect) {
      return;
    }

    const STATUS_LABELS = { imported: "Importé", rejected: "Refusé" };
    let imports = [];
    let currentPage = 1;

    function formatSize(bytes) {
      if (typeof bytes !== "number") return "-";
      if (bytes < 1024) return `${bytes} o`;
      const options = { maximumFractionDigits: 1 };
      if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toLocaleString("fr-FR", options)} Ko`;
      }
      return `${(bytes / (1024 * 1024)).toLocaleString("fr-FR", options)} Mo`;
    }

    function filteredImports() {
      const status = statusFilter.value;
      return status
        ? imports.filter((item) => item.status === status)
        : imports;
    }

    function render() {
      const items = filteredImports();
      const total = items.length;

      if (total === 0) {
        messageRow(
          tableBody,
          6,
          imports.length === 0
            ? "Aucun fichier importé pour le moment."
            : "Aucun fichier ne correspond à ce filtre.",
        );
        countText.textContent = "0 fichier";
        paginationInfo.textContent = "0 fichier";
        prevButton.disabled = true;
        nextButton.disabled = true;
        return;
      }

      const pageSize = Number(pageSizeSelect.value);
      const pageCount = Math.ceil(total / pageSize);
      currentPage = Math.min(currentPage, pageCount);
      const start = (currentPage - 1) * pageSize;
      const pageItems = items.slice(start, start + pageSize);

      tableBody.textContent = "";

      pageItems.forEach((item) => {
        const row = document.createElement("tr");

        row.appendChild(textCell(item.filename || "-"));

        const formatCell = document.createElement("td");
        const formatBadge = document.createElement("span");
        formatBadge.className = "badge-pill";
        formatBadge.textContent = (item.format || "-").toUpperCase();
        formatCell.appendChild(formatBadge);
        row.appendChild(formatCell);

        row.appendChild(textCell(formatSize(item.size)));
        row.appendChild(textCell(formatDate(item.imported_at)));

        const statusCell = document.createElement("td");
        const statusBadge = document.createElement("span");
        statusBadge.className = `status-badge status-${item.status}`;
        statusBadge.textContent = STATUS_LABELS[item.status] || item.status;
        statusCell.appendChild(statusBadge);
        row.appendChild(statusCell);

        row.appendChild(textCell(item.reason || "-"));

        tableBody.appendChild(row);
      });

      countText.textContent = `${total} fichier${total > 1 ? "s" : ""}`;
      paginationInfo.textContent =
        `${start + 1}–${start + pageItems.length} sur ${total} · ` +
        `Page ${currentPage} sur ${pageCount}`;
      prevButton.disabled = currentPage <= 1;
      nextButton.disabled = currentPage >= pageCount;
    }

    async function load() {
      try {
        const data = await fetchJson("/api/files/history");
        imports = data.imports || [];
        render();
      } catch (error) {
        messageRow(
          tableBody,
          6,
          errorText(error, "importations"),
          "error-cell",
        );
        countText.textContent = "Historique indisponible";
        paginationInfo.textContent = "-";
        prevButton.disabled = true;
        nextButton.disabled = true;
      }
    }

    statusFilter.addEventListener("change", () => {
      currentPage = 1;
      render();
    });
    pageSizeSelect.addEventListener("change", () => {
      currentPage = 1;
      render();
    });
    prevButton.addEventListener("click", () => {
      currentPage -= 1;
      render();
    });
    nextButton.addEventListener("click", () => {
      currentPage += 1;
      render();
    });

    load();
  }

  // =====================================================
  // Historique des recherches (US16)
  // =====================================================
  function initSearches() {
    const tableBody = document.getElementById("searchTableBody");
    const countText = document.getElementById("searchCount");

    if (!tableBody || !countText) {
      return;
    }

    const FILTER_LABELS = {
      level: "Niveau",
      service: "Service",
      source: "Source",
      method: "Méthode",
      time_range: "Période",
    };
    const RANGE_LABELS = {
      "24h": "24 dernières heures",
      "7d": "7 derniers jours",
      "30d": "30 derniers jours",
    };

    function filterChips(filters) {
      const container = document.createElement("div");
      container.className = "filter-chips";
      const entries = Object.entries(filters || {});

      if (entries.length === 0) {
        const none = document.createElement("span");
        none.className = "muted-text";
        none.textContent = "Aucun filtre";
        container.appendChild(none);
        return container;
      }

      if (filters.from || filters.to) {
        entries.push(["custom_range", "personnalisée"]);
      }

      entries.forEach(([key, value]) => {
        if (key === "from" || key === "to") return;
        const chip = document.createElement("span");
        chip.className = "filter-chip";
        const label = document.createElement("strong");
        label.textContent = `${FILTER_LABELS[key] || "Période"} :`;
        chip.appendChild(label);
        chip.appendChild(
          document.createTextNode(
            key === "time_range" ? RANGE_LABELS[value] || value : value,
          ),
        );
        container.appendChild(chip);
      });
      return container;
    }

    // Lien vers l'explorateur : il pré-remplit les filtres et relance la recherche
    function relaunchUrl(search) {
      const params = new URLSearchParams();
      if (search.query) params.set("q", search.query);
      Object.entries(search.filters || {}).forEach(([key, value]) => {
        if (
          ["level", "service", "source", "method", "time_range"].includes(key)
        ) {
          params.set(key, value);
        }
      });
      return `/explorer?${params.toString()}`;
    }

    function render(searches) {
      if (searches.length === 0) {
        messageRow(
          tableBody,
          5,
          "Aucune recherche enregistrée pour le moment.",
        );
        countText.textContent = "0 recherche";
        return;
      }

      tableBody.textContent = "";

      searches.forEach((search) => {
        const row = document.createElement("tr");

        const queryCell = document.createElement("td");
        if (search.query) {
          queryCell.textContent = search.query;
        } else {
          queryCell.className = "muted-text";
          queryCell.textContent = "(aucun texte)";
        }
        row.appendChild(queryCell);

        const filtersCell = document.createElement("td");
        filtersCell.appendChild(filterChips(search.filters));
        row.appendChild(filtersCell);

        const total = Number(search.total) || 0;
        row.appendChild(
          textCell(
            `${total.toLocaleString("fr-FR")} ${total > 1 ? "résultats" : "résultat"}`,
          ),
        );
        row.appendChild(textCell(formatDate(search.searched_at)));

        const actionCell = document.createElement("td");
        const link = document.createElement("a");
        link.className = "relaunch-link";
        link.href = relaunchUrl(search);
        const icon = document.createElement("i");
        icon.className = "bi bi-arrow-repeat";
        link.appendChild(icon);
        link.appendChild(document.createTextNode("Relancer"));
        actionCell.appendChild(link);
        row.appendChild(actionCell);

        tableBody.appendChild(row);
      });

      countText.textContent = `${searches.length} recherche${searches.length > 1 ? "s" : ""}`;
    }

    async function load() {
      try {
        const data = await fetchJson("/api/logs/searches");
        render(data.searches || []);
      } catch (error) {
        messageRow(tableBody, 5, errorText(error, "recherches"), "error-cell");
        countText.textContent = "Historique indisponible";
      }
    }

    load();
  }

  initImports();
  initSearches();
});
