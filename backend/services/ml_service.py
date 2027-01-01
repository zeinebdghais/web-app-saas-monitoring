"""
Partie Machine Learning : prédiction des erreurs futures.

Modèle : SARIMAX(1,0,1)(1,1,0,24), un modèle de la famille ARIMA avec une
saisonnalité de 24 heures (l'activité d'une application suit un cycle
quotidien). Il est appliqué à la racine carrée des comptages horaires : cette
transformation stabilise la variance des comptages et garantit des prévisions
et des intervalles de confiance jamais négatifs.
"""
import warnings

import numpy as np
from statsmodels.tsa.statespace.sarimax import SARIMAX

SEASON = 24          # cycle quotidien, en heures
MIN_POINTS = 72      # historique minimal : 3 jours
MODEL_NAME = "SARIMAX(1,0,1)(1,1,0,24) sur la racine carrée des comptages"


def forecast_hourly(values, horizon=24):
    """
    Prévoit les `horizon` prochaines heures à partir d'une série de comptages
    horaires (ordre chronologique).

    Retourne trois listes de même longueur : valeur prévue, borne basse et
    borne haute de l'intervalle de confiance à 95 %.
    Lève ValueError si l'historique est trop court.
    """
    series = np.asarray(values, dtype=float)
    if len(series) < MIN_POINTS:
        raise ValueError(
            f"Il faut au moins {MIN_POINTS} heures de données "
            f"({len(series)} disponibles)."
        )

    model = SARIMAX(
        np.sqrt(series),
        order=(1, 0, 1),
        seasonal_order=(1, 1, 0, SEASON),
        enforce_stationarity=False,
        enforce_invertibility=False,
    )
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        result = model.fit(disp=False).get_forecast(horizon)

    mean = np.clip(result.predicted_mean, 0, None) ** 2
    interval = np.clip(result.conf_int(alpha=0.05), 0, None) ** 2

    return (
        [round(float(v), 2) for v in mean],
        [round(float(v), 2) for v in interval[:, 0]],
        [round(float(v), 2) for v in interval[:, 1]],
    )


def trend_alert(history, predicted, threshold_pct=25, min_errors=10):
    """
    Alerte préventive : compare les erreurs prévues sur la période à venir aux
    erreurs réelles de la période précédente (de même durée).

    La tendance est « préoccupante » si la hausse prévue dépasse le seuil et
    si le nombre d'erreurs prévues est significatif (au moins `min_errors`).
    """
    span = len(predicted)
    recent = float(sum(history[-span:]))
    expected = float(sum(predicted))

    change_pct = None
    if recent > 0:
        change_pct = round((expected - recent) / recent * 100, 1)

    worrying = expected >= min_errors and (
        recent == 0 or (change_pct is not None and change_pct >= threshold_pct)
    )

    if worrying:
        message = (
            f"Tendance préoccupante : environ {round(expected)} erreurs "
            f"prévues sur les {span} prochaines heures"
        )
        if change_pct is not None:
            message += f" ({change_pct:+.0f} % par rapport aux {span} dernières heures)"
        message += "."
    else:
        message = (
            f"Tendance stable : environ {round(expected)} erreurs prévues "
            f"sur les {span} prochaines heures, contre {round(recent)} "
            f"sur les {span} dernières heures."
        )

    return {
        "level": "warning" if worrying else "ok",
        "message": message,
        "recent_errors": round(recent),
        "predicted_errors": round(expected, 1),
        "change_pct": change_pct,
        "threshold_pct": threshold_pct,
    }
