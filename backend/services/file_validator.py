import json
import pandas as pd
import re

EXPECTED_CSV_COLUMNS = [
    "timestamp", "level", "service", "endpoint", "method", "status",
    "response_time_ms", "user_id", "ip", "request_id", "message"
]


EXPECTED_TXT_PATTERN = re.compile(
    r"^\s*"
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\s*\|\s*"
    r"(INFO|WARN|WARNING|ERROR|CRITICAL|DEBUG)\s*\|\s*"
    r"[a-zA-Z0-9_-]+\s*\|\s*"
    r"(GET|POST|PUT|PATCH|DELETE)\s+/\S*\s*\|\s*"
    r"\d{3}\s*\|\s*"
    r"\d+(?:\.\d+)?ms\s*\|\s*"
    r"user=[a-zA-Z0-9_-]+\s*\|\s*"
    r"ip=(?:\d{1,3}\.){3}\d{1,3}\s*\|\s*"
    r"req-[a-fA-F0-9]+\s*\|\s*"
    r".+\s*$"
)


EXPECTED_JSON_FIELDS = {
    "timestamp",
    "level",
    "service",
    "endpoint",
    "method",
    "status",
    "response_time_ms",
    "user_id",
    "ip",
    "request_id",
    "message"
}

EXPECTED_LEVELS = {
    "INFO", "WARN", "WARNING", "ERROR", "CRITICAL", "DEBUG"
}

EXPECTED_METHODS = {
    "GET", "POST", "PUT", "PATCH", "DELETE"
}


def validate_json_record(record):
    if not isinstance(record, dict):
        return False, "Chaque log JSON doit être un objet."

    missing_fields = EXPECTED_JSON_FIELDS - set(record.keys())

    if missing_fields:
        return False, (
            "Champs JSON manquants : "
            + ", ".join(sorted(missing_fields))
        )

    if not isinstance(record["timestamp"], str):
        return False, "Le champ timestamp doit être une chaîne."

    if record["level"] not in EXPECTED_LEVELS:
        return False, "Niveau de log invalide."

    if not isinstance(record["service"], str) or not record["service"].strip():
        return False, "Le champ service est invalide."

    if not isinstance(record["endpoint"], str) or not record["endpoint"].startswith("/"):
        return False, "Le champ endpoint est invalide."

    if record["method"] not in EXPECTED_METHODS:
        return False, "Méthode HTTP invalide."

    if type(record["status"]) is not int or not 100 <= record["status"] <= 599:
        return False, "Le code HTTP doit être un entier entre 100 et 599."

    if (
        isinstance(record["response_time_ms"], bool)
        or not isinstance(record["response_time_ms"], (int, float))
        or record["response_time_ms"] < 0
    ):
        return False, "response_time_ms doit être un nombre positif ou nul."

    if not isinstance(record["user_id"], str) or not record["user_id"].strip():
        return False, "Le champ user_id est invalide."

    if not isinstance(record["ip"], str):
        return False, "Le champ ip est invalide."

    if not isinstance(record["request_id"], str) or not record["request_id"].startswith("req-"):
        return False, "Le champ request_id est invalide."

    if not isinstance(record["message"], str) or not record["message"].strip():
        return False, "Le champ message est invalide."

    return True, "Log JSON valide."


def validate_file(file_path, extension):
    try:
        if extension == "csv":
            df = pd.read_csv(file_path)

            if df.empty:
                return False, "Le fichier CSV ne contient aucune donnée."

            if len(df.columns) == 0:
                return False, "Le fichier CSV ne contient aucune colonne."

            if any(str(column).strip() == "" for column in df.columns):
                return False, "Le fichier CSV contient des colonnes sans nom."

            if list(df.columns) != EXPECTED_CSV_COLUMNS:
                return False, (
                    "Colonnes CSV attendues : " +
                    ", ".join(EXPECTED_CSV_COLUMNS)
                )
            return True, "Fichier CSV valide."

        elif extension == "json":
            with open(file_path, "r", encoding="utf-8-sig") as file:
                data = json.load(file)

            if data is None or data == "" or data == [] or data == {}:
                return False, "Le fichier JSON est vide."

            records = data if isinstance(data, list) else [data]

            for index, record in enumerate(records, start=1):
                is_valid, message = validate_json_record(record)

                if not is_valid:
                    return False, f"Log JSON invalide à l'entrée {index} : {message}"

            return True, "Fichier JSON valide."

        elif extension == "txt":
            with open(file_path, "r", encoding="utf-8-sig") as file:
                lines = file.readlines()

            if not lines or not any(line.strip() for line in lines):
                return False, "Le fichier TXT est vide."

            for line_number, line in enumerate(lines, start=1):
                if not line.strip():
                    continue

                if not EXPECTED_TXT_PATTERN.match(line):
                    return False, (
                        f"Format TXT invalide à la ligne {line_number}. "
                        "Chaque ligne doit respecter le format de logs attendu."
                    )

            return True, "Fichier TXT valide."

    except pd.errors.EmptyDataError:
        return False, "Le fichier CSV est vide."

    except (pd.errors.ParserError, UnicodeDecodeError):
        return False, "Impossible de lire le fichier. Vérifiez son contenu."

    except json.JSONDecodeError:
        return False, "Le fichier JSON contient une syntaxe invalide."

    except Exception as e:
        return False, f"Erreur lors de la validation : {str(e)}"
