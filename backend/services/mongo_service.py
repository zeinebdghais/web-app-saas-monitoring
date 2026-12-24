import logging
import os
from datetime import datetime, timezone

from pymongo import DESCENDING, MongoClient
from pymongo.errors import PyMongoError

logger = logging.getLogger(__name__)

# Paramètres de connexion : variables d'environnement, valeurs locales par défaut
MONGO_URI = os.environ.get("MONGO_URI", "mongodb://localhost:27017")
MONGO_DB = os.environ.get("MONGO_DB", "logsight")

_client = None


def _db():
    """Connexion paresseuse : créée au premier appel, puis réutilisée."""
    global _client
    if _client is None:
        _client = MongoClient(MONGO_URI, tz_aware=True,
                              serverSelectionTimeoutMS=2000)
    return _client[MONGO_DB]


def save_import(filename, file_format, size, status, reason=None):
    """
    Enregistre un import dans la collection "imports".

    status : "imported" (fichier accepté) ou "rejected" (refusé à la validation).
    Ne lève jamais d'exception : si MongoDB est indisponible, l'erreur est
    journalisée et l'import continue normalement.
    """
    document = {
        "filename": filename,
        "format": file_format,
        "size": size,
        "status": status,
        "reason": reason,
        "imported_at": datetime.now(timezone.utc),
    }
    try:
        _db()["imports"].insert_one(document)
        return True
    except PyMongoError as e:
        logger.error(
            "MongoDB indisponible : l'import de %s n'a pas été enregistré (%s)",
            filename, e)
        return False


def list_imports(limit=100):
    """
    Historique des imports, du plus récent au plus ancien.
    Lève PyMongoError si MongoDB est indisponible.
    """
    cursor = (
        _db()["imports"]
        .find({}, {"_id": 0})
        .sort("imported_at", DESCENDING)
        .limit(limit)
    )
    return [
        {**doc, "imported_at": doc["imported_at"].isoformat()}
        for doc in cursor
    ]