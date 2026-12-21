document.addEventListener("DOMContentLoaded", () => {
  const fileInput = document.getElementById("fileInput");
  const browseBtn = document.getElementById("browseBtn");
  const dropZone = document.getElementById("dropZone");
  const selectedFile = document.getElementById("selectedFile");
  const importsTableBody = document.getElementById("importsTableBody");
  const importsPageSize = document.getElementById("importsPageSize");
  const importsPaginationInfo = document.getElementById(
    "importsPaginationInfo",
  );
  const importsPrevPage = document.getElementById("importsPrevPage");
  const importsNextPage = document.getElementById("importsNextPage");

  if (
    !fileInput ||
    !browseBtn ||
    !dropZone ||
    !selectedFile ||
    !importsTableBody ||
    !importsPageSize ||
    !importsPaginationInfo ||
    !importsPrevPage ||
    !importsNextPage
  ) {
    return;
  }

  const API_URL = "/api/files";
  const MAX_FILE_SIZE = 50 * 1024 * 1024;
  let importedFiles = [];
  let currentImportsPage = 1;

  // Ouvrir le sélecteur de fichiers
  browseBtn.addEventListener("click", () => {
    fileInput.click();
  });

  // Sélection d'un fichier
  fileInput.addEventListener("change", () => {
    if (fileInput.files.length > 0) {
      uploadFile(fileInput.files[0]);
    }
  });

  // Glisser-déposer
  dropZone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropZone.classList.add("drag-over");
  });

  dropZone.addEventListener("dragleave", () => {
    dropZone.classList.remove("drag-over");
  });

  dropZone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropZone.classList.remove("drag-over");

    const files = event.dataTransfer.files;

    if (files.length > 0) {
      uploadFile(files[0]);
    }
  });

  importsPageSize.addEventListener("change", () => {
    currentImportsPage = 1;
    renderImportedFiles();
  });

  importsPrevPage.addEventListener("click", () => {
    if (currentImportsPage > 1) {
      currentImportsPage -= 1;
      renderImportedFiles();
    }
  });

  importsNextPage.addEventListener("click", () => {
    const pageCount = Math.ceil(
      importedFiles.length / Number(importsPageSize.value),
    );
    if (currentImportsPage < pageCount) {
      currentImportsPage += 1;
      renderImportedFiles();
    }
  });

  // Importer un fichier
  function uploadFile(file) {
    const extension = file.name.split(".").pop().toLowerCase();

    if (!["csv", "json", "txt"].includes(extension)) {
      showMessage("Format non autorisé. Utilisez CSV, JSON ou TXT.", "error");
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      showMessage("Le fichier dépasse la limite de 50 Mo.", "error");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    selectedFile.textContent = `Importation de ${file.name}...`;
    browseBtn.disabled = true;
    browseBtn.textContent = "Envoi en cours...";

    fetch(`${API_URL}/upload`, {
      method: "POST",
      body: formData,
    })
      .then(async (response) => {
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || "Erreur lors de l'importation.");
        }

        return data;
      })
      .then((data) => {
        showMessage(data.message, "success");
        selectedFile.textContent = `${data.filename} — Importé avec succès`;

        loadImportedFiles();
      })
      .catch((error) => {
        showMessage(error.message, "error");
        selectedFile.textContent = "";
      })
      .finally(() => {
        browseBtn.disabled = false;
        browseBtn.textContent = "Parcourir les fichiers";
        fileInput.value = "";
      });
  }

  // Afficher les messages
  function showMessage(message, type) {
    let messageBox = document.getElementById("uploadMessage");

    if (!messageBox) {
      messageBox = document.createElement("div");
      messageBox.id = "uploadMessage";
      dropZone.after(messageBox);
    }

    messageBox.textContent = message;
    messageBox.className = `upload-message ${type}`;
  }

  // Charger les fichiers importés
  async function loadImportedFiles() {
    try {
      const response = await fetch(`${API_URL}/list`);

      if (!response.ok) {
        throw new Error("Impossible de charger la liste des fichiers.");
      }

      const data = await response.json();
      importedFiles = data.files || [];
      currentImportsPage = 1;
      renderImportedFiles();
    } catch (error) {
      importsTableBody.innerHTML = `
                <tr>
                    <td colspan="4" class="empty-message">
                        ${error.message}
                    </td>
                </tr>
            `;
      importsPaginationInfo.textContent = "Pagination indisponible";
      importsPrevPage.disabled = true;
      importsNextPage.disabled = true;
    }
  }

  function renderImportedFiles() {
    importsTableBody.innerHTML = "";

    if (importedFiles.length === 0) {
      importsTableBody.innerHTML = `
        <tr>
          <td colspan="4" class="empty-message">Aucun fichier importé.</td>
        </tr>
      `;
      importsPaginationInfo.textContent = "0 fichier";
      importsPrevPage.disabled = true;
      importsNextPage.disabled = true;
      return;
    }

    const pageSize = Number(importsPageSize.value);
    const pageCount = Math.ceil(importedFiles.length / pageSize);
    currentImportsPage = Math.min(currentImportsPage, pageCount);
    const startIndex = (currentImportsPage - 1) * pageSize;
    const pageFiles = importedFiles.slice(startIndex, startIndex + pageSize);

    pageFiles.forEach((file) => {
      const filename = typeof file === "string" ? file : file.filename;
      const row = document.createElement("tr");

      const nameCell = document.createElement("td");
      nameCell.textContent = filename;

      const dateCell = document.createElement("td");
      dateCell.textContent =
        typeof file === "object" && file.imported_at
          ? formatDate(file.imported_at)
          : "-";

      const sizeCell = document.createElement("td");
      sizeCell.textContent =
        typeof file === "object" && file.size ? formatSize(file.size) : "-";

      const statusCell = document.createElement("td");
      statusCell.textContent = "Importé";

      row.append(nameCell, dateCell, sizeCell, statusCell);
      importsTableBody.appendChild(row);
    });

    const firstFile = startIndex + 1;
    const lastFile = startIndex + pageFiles.length;
    importsPaginationInfo.textContent =
      `${firstFile}–${lastFile} sur ${importedFiles.length} fichiers · ` +
      `Page ${currentImportsPage} sur ${pageCount}`;
    importsPrevPage.disabled = currentImportsPage <= 1;
    importsNextPage.disabled = currentImportsPage >= pageCount;
  }

  // Formater la taille
  function formatSize(bytes) {
    return bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} Ko`
      : `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
  }

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }

    return new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  }

  // Charger la liste au démarrage
  loadImportedFiles();
});
