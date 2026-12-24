import csv
import json
import os
from pymongo.errors import PyMongoError
from services.mongo_service import list_imports, save_import
from flask import Blueprint, request, jsonify
from werkzeug.utils import secure_filename
from datetime import datetime, timezone

from services.file_validator import validate_file

file_bp = Blueprint("files", __name__)

BASE_DIR = os.path.dirname(os.path.dirname(__file__))
STAGING_FOLDER = os.path.join(BASE_DIR, "tmp")
UPLOAD_FOLDER = os.path.join(BASE_DIR, "uploads")

ALLOWED_EXTENSIONS = {"csv", "json", "txt"}

os.makedirs(STAGING_FOLDER, exist_ok=True)
for _ext in ALLOWED_EXTENSIONS:
    os.makedirs(os.path.join(UPLOAD_FOLDER, _ext), exist_ok=True)


def allowed_file(filename):
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS
    )


def ensure_trailing_newline(path):
    """Logstash ne lit que les lignes terminées par un saut de ligne."""
    with open(path, "rb+") as f:
        f.seek(0, os.SEEK_END)
        if f.tell() == 0:
            return
        f.seek(-1, os.SEEK_END)
        if f.read(1) not in (b"\n", b"\r"):
            f.write(b"\n")


@file_bp.route("/upload", methods=["POST"])
def upload_file():
    """
    Importer un fichier de logs.

    ---
    tags:
      - Gestion des fichiers
    consumes:
      - multipart/form-data
    parameters:
      - name: file
        in: formData
        type: file
        required: true
        description: Fichier CSV, JSON ou TXT à importer
    responses:
      201:
        description: Fichier importé et validé avec succès
        schema:
          type: object
          properties:
            message:
              type: string
            filename:
              type: string
            format:
              type: string
            size:
              type: integer
            status:
              type: string
            imported_at:
              type: string
      400:
        description: Fichier absent, format non autorisé ou fichier invalide
    """

    if "file" not in request.files:
        return jsonify({"error": "Aucun fichier envoyé"}), 400

    file = request.files["file"]

    if file.filename == "":
        return jsonify({"error": "Aucun fichier sélectionné"}), 400

    if not allowed_file(file.filename):
        return jsonify({
            "error": "Format non autorisé. Formats acceptés : CSV, JSON, TXT"
        }), 400

    filename = secure_filename(file.filename)

    if "." not in filename:
        return jsonify({"error": "Nom de fichier invalide"}), 400

    extension = filename.rsplit(".", 1)[1].lower()

    # 1. Sauvegarde dans le dossier temporaire
    staging_path = os.path.join(STAGING_FOLDER, filename)
    file.save(staging_path)
    size = os.path.getsize(staging_path)

    # 2. Validation
    is_valid, message = validate_file(staging_path, extension)

    if not is_valid:
        os.remove(staging_path)
        save_import(filename, extension, size, "rejected", message)

        return jsonify({
            "error": message,
            "status": "invalid"
        }), 400

    # 3. Préparer le fichier
    ensure_trailing_newline(staging_path)

    final_path = os.path.join(UPLOAD_FOLDER, extension, filename)

    os.makedirs(os.path.dirname(final_path), exist_ok=True)

    os.replace(staging_path, final_path)
    save_import(filename, extension, os.path.getsize(final_path), "imported")
    # 4. Informations de l'importation
    imported_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    file_size = os.path.getsize(final_path)

    return jsonify({
        "message": message,
        "filename": filename,
        "format": extension,
        "size": file_size,
        "status": "uploaded",
        "imported_at": imported_at
    }), 201


@file_bp.route("/preview/<filename>", methods=["GET"])
def preview_file(filename):
    """
    Prévisualiser un fichier de logs.

    ---
    tags:
      - Gestion des fichiers
    parameters:
      - name: filename
        in: path
        type: string
        required: true
        description: Nom du fichier à prévisualiser
    responses:
      200:
        description: Prévisualisation des 10 premières lignes ou entrées
        schema:
          type: object
          properties:
            filename:
              type: string
            preview:
              type: array
              items:
                type: object
            status:
              type: string
      400:
        description: Nom de fichier ou format invalide
      404:
        description: Fichier introuvable
      500:
        description: Erreur lors de la prévisualisation
    """

    filename = secure_filename(filename)

    if "." not in filename:
        return jsonify({"error": "Nom de fichier invalide."}), 400

    extension = filename.rsplit(".", 1)[1].lower()
    if extension not in ALLOWED_EXTENSIONS:
        return jsonify({"error": "Format non autorisé."}), 400

    file_path = os.path.join(UPLOAD_FOLDER, extension, filename)
    if not os.path.exists(file_path):
        return jsonify({"error": "Fichier introuvable."}), 404

    try:
        if extension == "csv":
            with open(file_path, "r", encoding="utf-8-sig") as file:
                reader = csv.DictReader(file)
                preview = []
                for row in reader:
                    if len(preview) == 10:
                        break
                    preview.append(row)

        elif extension == "json":
            with open(file_path, "r", encoding="utf-8-sig") as file:
                data = json.load(file)
            preview = data[:10] if isinstance(data, list) else data

        else:  # txt
            with open(file_path, "r", encoding="utf-8-sig") as file:
                preview = [line.rstrip("\n")
                           for _, line in zip(range(10), file)]

        return jsonify({
            "filename": filename,
            "preview": preview,
            "status": "success"
        }), 200

    except Exception as e:
        return jsonify({
            "error": f"Erreur lors de la prévisualisation : {str(e)}"
        }), 500


@file_bp.route("/list", methods=["GET"])
def list_files():
    """
    Consulter la liste des fichiers importés.

    ---
    tags:
      - Gestion des fichiers
    responses:
      200:
        description: Liste des fichiers importés
        schema:
          type: object
          properties:
            files:
              type: array
              items:
                type: object
                properties:
                  filename:
                    type: string
                  format:
                    type: string
                  size:
                    type: integer
                  status:
                    type: string
                  imported_at:
                    type: string
            total:
              type: integer
            status:
              type: string
    """
    files = []

    for root, dirs, filenames in os.walk(UPLOAD_FOLDER):
        for filename in filenames:

            file_path = os.path.join(root, filename)

            if not os.path.isfile(file_path):
                continue

            extension = filename.rsplit(".", 1)[1].lower()

            imported_at = datetime.fromtimestamp(
                os.path.getmtime(file_path),
                tz=timezone.utc
            ).isoformat(timespec="seconds")

            files.append({
                "filename": filename,
                "format": extension,
                "size": os.path.getsize(file_path),
                "status": "uploaded",
                "imported_at": imported_at
            })

    files.sort(
        key=lambda file: file["imported_at"],
        reverse=True
    )

    return jsonify({
        "files": files,
        "total": len(files),
        "status": "success"
    }), 200


@file_bp.route("/<filename>", methods=["DELETE"])
def delete_file(filename):
    """Supprimer un fichier importé et les logs issus de ce fichier."""
    safe_filename = secure_filename(filename)
    if safe_filename != filename or "." not in safe_filename:
        return jsonify({"error": "Nom de fichier invalide."}), 400

    extension = safe_filename.rsplit(".", 1)[1].lower()
    if extension not in ALLOWED_EXTENSIONS:
        return jsonify({"error": "Format non autorisé."}), 400

    file_path = os.path.join(UPLOAD_FOLDER, extension, safe_filename)
    logstash_path = f"/usr/share/logstash/input/{extension}/{safe_filename}"

    try:
        from routes.log_routes import INDEX, es

        result = es.delete_by_query(
            index=INDEX,
            query={"term": {"log.file.path.keyword": logstash_path}},
            conflicts="proceed",
            refresh=True,
        )
    except Exception as e:
        return jsonify({
            "error": f"Impossible de supprimer les logs indexés : {str(e)}"
        }), 500

    file_deleted = os.path.isfile(file_path)
    if file_deleted:
        try:
            os.remove(file_path)
        except OSError as e:
            return jsonify({
                "error": f"Les logs indexés ont été supprimés, mais le fichier n'a pas pu l'être : {str(e)}",
                "deleted_documents": result.get("deleted", 0),
            }), 500

    if not file_deleted and result.get("deleted", 0) == 0:
        return jsonify({"error": "Fichier et logs indexés introuvables."}), 404

    return jsonify({
        "filename": safe_filename,
        "deleted_file": file_deleted,
        "deleted_documents": result.get("deleted", 0),
        "status": "success",
    }), 200


@file_bp.route("/history", methods=["GET"])
def import_history():
    """
    Historique des fichiers importés.

    ---
    tags:
      - Historique
    responses:
      200:
        description: "Imports du plus récent au plus ancien : nom, format, taille, statut, motif de refus, date"
      503:
        description: MongoDB indisponible
    """
    try:
        imports = list_imports()
    except PyMongoError as e:
        return jsonify({"error": f"Historique indisponible : {str(e)}"}), 503

    return jsonify({
        "imports": imports,
        "total": len(imports),
        "status": "success"
    }), 200
