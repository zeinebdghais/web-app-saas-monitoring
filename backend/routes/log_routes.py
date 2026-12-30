from elasticsearch import Elasticsearch, BadRequestError
from flask import Blueprint, request, jsonify
import os
from datetime import datetime, timedelta, timezone
from pymongo.errors import PyMongoError
from services.mongo_service import list_searches, save_search
from routes.file_routes import UPLOAD_FOLDER, ALLOWED_EXTENSIONS


log_bp = Blueprint("logs", __name__)

es = Elasticsearch("http://localhost:9200")
INDEX = "logsight-logs-*"

# Champs texte parcourus par la recherche, avec leur poids
SEARCH_FIELDS = {
    "message": 3, "service": 2, "endpoint": 2, "user_id": 1, "method": 1,
    "level": 1, "ip": 1, "request_id": 1, "source_format": 1, "tags": 1,
}

# Champs dans lesquels on surligne les mots trouvés
HIGHLIGHT = {
    "pre_tags": ["<mark>"],
    "post_tags": ["</mark>"],
    "fields": {"message": {}, "service": {}, "endpoint": {}, "user_id": {}},
}

MAX_TERMS = 10  # nombre maximum de mots pris en compte dans q

RANGES = {
    "15m": (timedelta(minutes=15), "1m"),
    "1h": (timedelta(hours=1), "5m"),
    "24h": (timedelta(hours=24), "1h"),
    "7d": (timedelta(days=7), "6h"),
    "30d": (timedelta(days=30), "1d"),
}
ERROR_LEVELS = ["ERROR", "CRITICAL"]
WARNING_LEVELS = ["WARN", "WARNING"]


def build_term_query(term):
    """Un mot saisi : fragment de mot (wildcard) ou mot avec faute (fuzzy)."""
    t = term.lower()
    pattern = t.replace("\\", "\\\\").replace("*", "\\*").replace("?", "\\?")

    should = [
        {"wildcard": {field: {"value": f"*{pattern}*", "boost": boost}}}
        for field, boost in SEARCH_FIELDS.items()
    ]
    should.append({
        "multi_match": {
            "query": t,
            "fields": [f"{field}^{boost}"
                       for field, boost in SEARCH_FIELDS.items()],
            "fuzziness": "AUTO:4,8",
            "boost": 3,
        }
    })
    if t.isdigit() and len(t) <= 9:
        should.append({"term": {"status": int(t)}})

    return {"bool": {"should": should, "minimum_should_match": 1}}


@log_bp.route("/search", methods=["GET"])
def search_logs():
    """
    Recherche full-text et filtres sur les logs.

    ---
    tags:
      - Recherche des logs
    parameters:
      - name: q
        in: query
        type: string
        required: false
        description: "Recherche full-text tolérante sur tous les champs. Accepte des fragments de mots (notif trouve notification-service), des fautes de frappe (timout trouve timeout) et des nombres (503). Plusieurs mots sont combinés par ET. Résultats triés par pertinence."
      - name: level
        in: query
        type: string
        required: false
        description: "Niveau du log (DEBUG, INFO, WARN, ERROR, CRITICAL)"
      - name: service
        in: query
        type: string
        required: false
        description: Nom exact du service
      - name: source
        in: query
        type: string
        required: false
        description: "Format de la source (csv, json, txt)"
      - name: method
        in: query
        type: string
        required: false
        description: "Méthode HTTP (GET, POST, PUT, PATCH, DELETE)"
      - name: from
        in: query
        type: string
        required: false
        description: Date de début (ISO 8601)
      - name: to
        in: query
        type: string
        required: false
        description: Date de fin (ISO 8601)
      - name: page
        in: query
        type: integer
        required: false
        default: 1
        description: Numéro de la page
      - name: size
        in: query
        type: integer
        required: false
        default: 20
        description: Nombre de logs par page (maximum 100)
      - name: time_range
        in: query
        type: string
        required: false
        description: "Période choisie (24h, 7d, 30d), utilisée pour l'historique. Le filtrage se fait avec from et to."
    responses:
      200:
        description: "Résultats de la recherche. Avec q, chaque log contient aussi score et highlight."
        schema:
          type: object
          properties:
            total:
              type: integer
            page:
              type: integer
            size:
              type: integer
            logs:
              type: array
              items:
                type: object
            status:
              type: string
      400:
        description: Paramètres invalides
      500:
        description: Erreur lors de la recherche Elasticsearch
    """

    q = (request.args.get("q") or "").strip()
    terms = q.split()[:MAX_TERMS]
    level = request.args.get("level")
    source = request.args.get("source")
    service = request.args.get("service")
    method = request.args.get("method")
    date_from = request.args.get("from")
    date_to = request.args.get("to")
    # période choisie, pour l'historique
    time_range_label = request.args.get("time_range")

    # Bloc 1 : lecture de page et size
    try:
        page = max(int(request.args.get("page", 1)), 1)
        size = min(max(int(request.args.get("size", 20)), 1), 100)
    except ValueError:
        return jsonify({"error": "page et size doivent être des entiers."}), 400

    must = [build_term_query(term) for term in terms]
    filters = []

    if level:
        filters.append({"term": {"level.keyword": level.upper()}})
    if source:
        filters.append({"term": {"source_format.keyword": source.lower()}})
    if service:
        filters.append({"term": {"service.keyword": service}})
    if method:
        filters.append({"term": {"method.keyword": method.upper()}})
    if date_from or date_to:
        time_range = {}
        if date_from:
            time_range["gte"] = date_from
        if date_to:
            time_range["lte"] = date_to
        filters.append({"range": {"@timestamp": time_range}})

    # Avec une recherche texte : pertinence d'abord, puis date.
    # Sans texte : du plus récent au plus ancien.
    if terms:
        sort = [{"_score": "desc"}, {"@timestamp": "desc"}]
    else:
        sort = [{"@timestamp": "desc"}]

    search_params = {
        "index": INDEX,
        "query": {"bool": {"must": must or [{"match_all": {}}],
                           "filter": filters}},
        "sort": sort,
        "from_": (page - 1) * size,
        "size": size,
        "track_total_hits": True,
    }
    if terms:
        search_params["highlight"] = HIGHLIGHT

    # Bloc 2 : requête Elasticsearch
    try:
        result = es.search(**search_params)
    except BadRequestError as e:
        return jsonify({"error": f"Requête invalide : {str(e)}"}), 400
    except Exception as e:
        return jsonify({"error": f"Erreur de recherche : {str(e)}"}), 500
    # Historique des recherches (US15) : 1re page seulement, et seulement
    # si l'utilisateur a saisi un critère
    if page == 1:
        used_filters = {
            key: value for key, value in {
                "level": level, "service": service,
                "source": source, "method": method,
            }.items() if value
        }
        if time_range_label:
            used_filters["time_range"] = time_range_label
        else:
            used_filters.update({
                key: value for key, value in {
                    "from": date_from, "to": date_to,
                }.items() if value
            })
        if q or used_filters:
            save_search(q, used_filters, result["hits"]["total"]["value"])
    logs = []
    for hit in result["hits"]["hits"]:
        log = hit["_source"]
        log["id"] = hit["_id"]
        if terms:
            log["score"] = hit["_score"]
            log["highlight"] = hit.get("highlight", {})
        logs.append(log)

    return jsonify({
        "total": result["hits"]["total"]["value"],
        "page": page,
        "size": size,
        "logs": logs,
        "status": "success"
    }), 200


def _period_query(start, end):
    return {"range": {"@timestamp": {
        "gte": start.isoformat(), "lt": end.isoformat()
    }}}


def _level_counts(response):
    buckets = response["aggregations"]["levels"]["buckets"]
    return {b["key"]: b["doc_count"] for b in buckets}


def _change_pct(current, previous):
    """Variation en % par rapport à la période précédente (None si impossible)."""
    if not previous:
        return None
    return round((current - previous) / previous * 100, 1)


def _imported_files(limit=5):
    """Fichiers importés (tous formats), du plus récent au plus ancien."""
    files = []
    for extension in sorted(ALLOWED_EXTENSIONS):
        folder = os.path.join(UPLOAD_FOLDER, extension)
        for name in os.listdir(folder):
            path = os.path.join(folder, name)
            if os.path.isfile(path):
                imported_at = datetime.fromtimestamp(
                    os.path.getmtime(path), tz=timezone.utc)
                files.append({
                    "filename": name,
                    "format": extension,
                    "imported_at": imported_at.isoformat(),
                })
    files.sort(key=lambda f: f["imported_at"], reverse=True)
    return len(files), files[:limit]


# --- Route ----------------------------------------------------
@log_bp.route("/stats", methods=["GET"])
def stats():
    """
    Statistiques du tableau de bord.

    ---
    tags:
      - Tableau de bord
    parameters:
      - name: range
        in: query
        type: string
        required: false
        default: 30d
        description: "Période analysée : 15m, 1h, 24h, 7d ou 30d"
    responses:
      200:
        description: "Indicateurs, volume de logs dans le temps, répartition par niveau et par service, erreurs récentes, imports récents"
      400:
        description: Période invalide
      500:
        description: Erreur lors du calcul des statistiques
    """
    range_key = request.args.get("range", "30d")
    if range_key not in RANGES:
        return jsonify({
            "error": "range doit valoir 15m, 1h, 24h, 7d ou 30d."
        }), 400

    delta, interval = RANGES[range_key]
    end = datetime.now(timezone.utc)
    start = end - delta
    previous_start = start - delta

    shared_aggs = {
        "levels": {"terms": {"field": "level.keyword", "size": 10}},
        "active_services": {"cardinality": {"field": "service.keyword"}},
    }

    try:
        current = es.search(
            index=INDEX, size=0, track_total_hits=True,
            query=_period_query(start, end),
            aggs={
                **shared_aggs,
                "services": {"terms": {"field": "service.keyword",
                                       "size": 10}},
                "volume": {
                    "date_histogram": {
                        "field": "@timestamp",
                        "fixed_interval": interval,
                        "min_doc_count": 0,
                        "extended_bounds": {
                            "min": int(start.timestamp() * 1000),
                            "max": int(end.timestamp() * 1000),
                        },
                    },
                    "aggs": {"errors": {"filter": {
                        "terms": {"level.keyword": ERROR_LEVELS}}}},
                },
            },
        )
        previous = es.search(
            index=INDEX, size=0, track_total_hits=True,
            query=_period_query(previous_start, start),
            aggs=shared_aggs,
        )
        recent = es.search(
            index=INDEX, size=5,
            query={"bool": {"filter": [
                _period_query(start, end),
                {"terms": {"level.keyword": ERROR_LEVELS}},
            ]}},
            sort=[{"@timestamp": "desc"}],
        )
        today = es.count(
            index=INDEX,
            query={"range": {"@timestamp": {
                "gte": "now/d", "lte": "now", "time_zone": "+01:00"
            }}},
        )["count"]
    except Exception as e:
        return jsonify({"error": f"Erreur de statistiques : {str(e)}"}), 500

    # Période courante et période précédente
    total = current["hits"]["total"]["value"]
    levels = _level_counts(current)
    errors = sum(levels.get(level, 0) for level in ERROR_LEVELS)
    warnings = sum(levels.get(level, 0) for level in WARNING_LEVELS)
    services = current["aggregations"]["active_services"]["value"]

    prev_total = previous["hits"]["total"]["value"]
    prev_levels = _level_counts(previous)
    prev_errors = sum(prev_levels.get(level, 0) for level in ERROR_LEVELS)
    prev_warnings = sum(
        prev_levels.get(level, 0) for level in WARNING_LEVELS
    )
    prev_services = previous["aggregations"]["active_services"]["value"]

    files_count, recent_imports = _imported_files()

    return jsonify({
        "range": range_key,
        "kpis": {
            "total_logs": {"value": total,
                           "change_pct": _change_pct(total, prev_total)},
            "error_logs": {"value": errors,
                           "change_pct": _change_pct(errors, prev_errors)},
            "warning_logs": {"value": warnings,
                             "change_pct": _change_pct(warnings,
                                                       prev_warnings)},
            "active_services": {"value": services,
                                "change": services - prev_services},
            "logs_today": today,
            "imported_files": files_count,
        },
        "volume": [
            {"t": b["key"], "total": b["doc_count"],
             "errors": b["errors"]["doc_count"]}
            for b in current["aggregations"]["volume"]["buckets"]
        ],
        "levels": [
            {"level": level, "count": count,
             "percent": round(count / total * 100, 1) if total else 0}
            for level, count in levels.items()
        ],
        "services": [
            {"service": b["key"], "count": b["doc_count"]}
            for b in current["aggregations"]["services"]["buckets"]
        ],
        "recent_errors": [
            {
                "timestamp": hit["_source"].get("@timestamp"),
                "level": hit["_source"].get("level"),
                "message": hit["_source"].get("message"),
                "service": hit["_source"].get("service"),
                "endpoint": hit["_source"].get("endpoint"),
                "status": hit["_source"].get("status"),
            }
            for hit in recent["hits"]["hits"]
        ],
        "recent_imports": recent_imports,
        "status": "success",
    }), 200


@log_bp.route("/searches", methods=["GET"])
def search_history():
    """
    Historique des recherches.

    ---
    tags:
      - Historique
    parameters:
      - name: limit
        in: query
        type: integer
        required: false
        default: 50
        description: Nombre maximum de recherches renvoyées (200 maximum)
    responses:
      200:
        description: "Recherches de la plus récente à la plus ancienne : texte, filtres, nombre de résultats, date"
      400:
        description: Paramètre invalide
      503:
        description: MongoDB indisponible
    """
    try:
        limit = min(max(int(request.args.get("limit", 50)), 1), 200)
    except ValueError:
        return jsonify({"error": "limit doit être un entier."}), 400

    try:
        searches = list_searches(limit)
    except PyMongoError as e:
        return jsonify({"error": f"Historique indisponible : {str(e)}"}), 503

    return jsonify({
        "searches": searches,
        "total": len(searches),
        "status": "success"
    }), 200
