from datetime import datetime, timedelta, timezone

from flask import Blueprint, jsonify, request

from routes.log_routes import ERROR_LEVELS, INDEX, es
from services.ml_service import MIN_POINTS, MODEL_NAME, forecast_hourly, trend_alert

ml_bp = Blueprint("ml", __name__)

HOUR = timedelta(hours=1)


def _int_param(name, default, minimum, maximum):
    """Lit un paramètre entier de l'URL et le borne entre minimum et maximum."""
    value = int(request.args.get(name, default))
    return min(max(value, minimum), maximum)


def _ms(moment):
    return int(moment.timestamp() * 1000)


@ml_bp.route("/forecast", methods=["GET"])
def forecast():
    """
    Prédiction des erreurs futures (modèle ARIMA saisonnier).

    ---
    tags:
      - Machine Learning
    parameters:
      - name: hours
        in: query
        type: integer
        required: false
        default: 168
        description: "Historique utilisé, en heures (72 à 720)"
      - name: horizon
        in: query
        type: integer
        required: false
        default: 24
        description: "Nombre d'heures à prévoir (1 à 72)"
      - name: threshold
        in: query
        type: integer
        required: false
        default: 25
        description: "Hausse prévue (en %) à partir de laquelle la tendance est jugée préoccupante"
    responses:
      200:
        description: "Historique réel, prévision avec intervalle de confiance à 95 % et alerte préventive"
      400:
        description: Paramètres invalides ou historique insuffisant
      404:
        description: Aucun log indexé
      500:
        description: Erreur lors de la prévision
    """
    try:
        hours = _int_param("hours", 168, MIN_POINTS, 720)
        horizon = _int_param("horizon", 24, 1, 72)
        threshold = _int_param("threshold", 25, 0, 1000)
    except ValueError:
        return jsonify({
            "error": "hours, horizon et threshold doivent être des entiers."
        }), 400

    # 1. Fenêtre d'historique : elle se termine à l'heure du dernier log indexé
    #    (l'heure en cours est exclue, car elle est incomplète) et ne remonte
    #    pas avant le premier log, pour ne pas remplir la série de faux zéros.
    try:
        bounds = es.search(
            index=INDEX, size=0,
            aggs={"first": {"min": {"field": "@timestamp"}},
                  "last": {"max": {"field": "@timestamp"}}},
        )["aggregations"]
    except Exception as e:
        return jsonify({"error": f"Erreur Elasticsearch : {str(e)}"}), 500

    if bounds["last"]["value"] is None:
        return jsonify({"error": "Aucun log indexé pour le moment."}), 404

    def _hour(ms):
        moment = datetime.fromtimestamp(ms / 1000, tz=timezone.utc)
        return moment.replace(minute=0, second=0, microsecond=0)

    end = _hour(bounds["last"]["value"])
    start = max(end - hours * HOUR, _hour(bounds["first"]["value"]))

    available = int((end - start) / HOUR)
    if available < MIN_POINTS:
        return jsonify({
            "error": f"Il faut au moins {MIN_POINTS} heures de logs pour "
                     f"prévoir ({available} disponibles)."
        }), 400

    # 2. Nombre d'erreurs par heure sur la fenêtre (les heures vides valent 0)
    try:
        result = es.search(
            index=INDEX, size=0,
            query={"bool": {"filter": [
                {"range": {"@timestamp": {
                    "gte": start.isoformat(), "lt": end.isoformat()}}},
                {"terms": {"level.keyword": ERROR_LEVELS}},
            ]}},
            aggs={"per_hour": {"date_histogram": {
                "field": "@timestamp",
                "fixed_interval": "1h",
                "min_doc_count": 0,
                "extended_bounds": {"min": _ms(start), "max": _ms(end - HOUR)},
            }}},
        )
    except Exception as e:
        return jsonify({"error": f"Erreur Elasticsearch : {str(e)}"}), 500

    buckets = result["aggregations"]["per_hour"]["buckets"]
    history = [{"t": b["key"], "value": b["doc_count"]} for b in buckets]

    # 3. Prévision et alerte
    try:
        mean, lower, upper = forecast_hourly(
            [point["value"] for point in history], horizon)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": f"Erreur de modélisation : {str(e)}"}), 500

    forecast_points = [
        {"t": _ms(end + i * HOUR), "value": mean[i],
         "lower": lower[i], "upper": upper[i]}
        for i in range(horizon)
    ]

    return jsonify({
        "history": history,
        "forecast": forecast_points,
        "alert": trend_alert([p["value"] for p in history], mean, threshold),
        "model": MODEL_NAME,
        "data_end": end.isoformat(),
        "status": "success",
    }), 200
