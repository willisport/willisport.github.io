"""Garmin Connect: Login (mit Token-Cache) + normalisierte Aktivitaeten/Gesundheitsdaten."""

import logging
import os
from datetime import datetime, timedelta
from pathlib import Path

from garminconnect import Garmin, GarminConnectAuthenticationError

from common import GARMIN_KIND_MAP, is_walking_pace, map_garmin_type

TOKEN_STORE = str(Path(__file__).parent / ".garmin_tokens")
logging.getLogger("garminconnect").setLevel(logging.CRITICAL)      # nennt sonst bei Stoerungen Adressen mit dem Profilnamen, das Protokoll ist oeffentlich


def get_client() -> Garmin:
    try:
        api = Garmin()
        api.login(TOKEN_STORE)
        return api
    except Exception:
        pass

    email = os.environ.get("GARMIN_EMAIL")
    password = os.environ.get("GARMIN_PASSWORD")
    if not email or not password:
        raise RuntimeError(
            "Keine gueltigen Garmin-Tokens gefunden und GARMIN_EMAIL/GARMIN_PASSWORD "
            "fehlen in sync/.env."
        )

    api = Garmin(
        email=email,
        password=password,
        prompt_mfa=lambda: input("Garmin MFA-Code: ").strip(),
    )
    try:
        api.login(TOKEN_STORE)
    except GarminConnectAuthenticationError as e:
        raise RuntimeError(f"Garmin-Login fehlgeschlagen: {e}")
    return api


def _normalize_activity(a: dict) -> dict:
    type_key = (a.get("activityType") or {}).get("typeKey") or ""
    distance_m = a.get("distance") or 0
    duration_s = a.get("duration") or 0
    distance_km = distance_m / 1000
    duration_min = duration_s / 60
    avg_hr = a.get("averageHR")

    entry = {
        "source": "garmin",
        "sourceId": str(a.get("activityId")),
        "startTime": a.get("startTimeLocal"),
        "name": a.get("activityName") or "Aktivitaet",
        "type": map_garmin_type(type_key),
        "rawType": type_key,
        "distanceKm": round(distance_km, 2),
        "durationMin": round(duration_min, 1),
        "avgHr": avg_hr,
        "elevationGainM": round(a.get("elevationGain") or 0),
    }
    kind = GARMIN_KIND_MAP.get(type_key.lower())
    if entry["type"] == "lauf" and is_walking_pace(distance_km, duration_min):
        entry["type"], kind = "sonstiges", "gehen"            # z. B. rueckwaerts auf dem Laufband: kein Lauf, zaehlt nicht als Laufkilometer
    if kind:
        entry["kind"] = kind
    if entry["type"] == "lauf" and distance_km > 0.3:
        entry["paceSecPerKm"] = duration_s / distance_km
    if entry["type"] == "rad" and duration_min > 0:
        entry["avgSpeedKmh"] = round(distance_km / (duration_min / 60), 1)
    return entry


def fetch_activities(api: Garmin, start: datetime, end: datetime) -> list:
    raw = api.get_activities_by_date(start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
    return [_normalize_activity(a) for a in raw]


def fetch_daily_metrics(api: Garmin, day: datetime) -> dict:
    """Schlaf, Body Battery, HRV, Ruhepuls fuer genau einen Tag."""
    date_str = day.strftime("%Y-%m-%d")
    out = {
        "totalMin": None, "deepMin": None, "lightMin": None, "remMin": None, "awakeMin": None,
        "restingHr": None, "hrv": None, "sleepScore": None, "bodyBattery": None, "stress": None,
    }

    try:
        sleep = api.get_sleep_data(date_str)
        dto = sleep.get("dailySleepDTO", {}) if sleep else {}
        if dto.get("sleepTimeSeconds") is not None:
            out["deepMin"] = round((dto.get("deepSleepSeconds") or 0) / 60)
            out["lightMin"] = round((dto.get("lightSleepSeconds") or 0) / 60)
            out["remMin"] = round((dto.get("remSleepSeconds") or 0) / 60)
            out["awakeMin"] = round((dto.get("awakeSleepSeconds") or 0) / 60)
            # totalMin = Summe der Segmente (nicht Garmins "sleepTimeSeconds", das
            # awake ausschliesst) - so ergeben die Balkensegmente im Frontend 100%.
            out["totalMin"] = out["deepMin"] + out["lightMin"] + out["remMin"] + out["awakeMin"]
        score = dto.get("sleepScores", {}).get("overall", {}).get("value")
        out["sleepScore"] = score
    except Exception as e:
        print(f"  [warn] Schlafdaten fuer {date_str} nicht verfuegbar: {type(e).__name__}")

    try:
        out["restingHr"] = api.get_stats(date_str).get("restingHeartRate")
    except Exception as e:
        print(f"  [warn] Ruhepuls fuer {date_str} nicht verfuegbar: {type(e).__name__}")

    try:
        bb = api.get_body_battery(date_str, date_str)
        if bb and isinstance(bb, list) and bb[0].get("bodyBatteryValuesArray"):
            vals = [v[1] for v in bb[0]["bodyBatteryValuesArray"] if v[1] is not None]
            if vals:
                out["bodyBattery"] = vals[-1]
    except Exception as e:
        print(f"  [warn] Body Battery fuer {date_str} nicht verfuegbar: {type(e).__name__}")

    try:
        hrv = api.get_hrv_data_range(date_str, date_str)
        summaries = (hrv or {}).get("hrvSummaries") or []
        if summaries:
            out["hrv"] = summaries[0].get("lastNightAvg")
    except Exception as e:
        print(f"  [warn] HRV fuer {date_str} nicht verfuegbar: {type(e).__name__}")

    try:
        stress = api.get_all_day_stress(date_str)
        out["stress"] = stress.get("avgStressLevel") if stress else None
        if out["stress"] is not None and out["stress"] < 0:
            out["stress"] = None  # Garmin nutzt -1/-2 fuer "keine Daten"
    except Exception as e:
        print(f"  [warn] Stresslevel fuer {date_str} nicht verfuegbar: {type(e).__name__}")

    return out


def fetch_recovery_trend(api: Garmin, end: datetime, days: int = 28) -> list:
    """Schlafdauer, Schlaf-Score, Ruhepuls und HRV-Status der letzten Naechte (eine Abfrage) - fuer die Bilder im
    Verlauf und die Ueberlastungs-Erkennung (mehrere schlechte Tage in Folge)."""
    start = end - timedelta(days=days - 1)
    try:
        rows = api.get_sleep_daily(start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
    except Exception as e:
        print(f"  [warn] Erholungsverlauf nicht verfuegbar: {type(e).__name__}")
        return []
    out = []
    for row in rows or []:
        vals = row.get("values") or {}
        phases = [vals.get(k) for k in ("deepTime", "lightTime", "remTime")]          # wie auf Heute: Summe der Schlafphasen
        secs = sum(phases) if all(isinstance(x, (int, float)) for x in phases) else vals.get("totalSleepTimeInSeconds")
        out.append({
            "date": row.get("calendarDate"),
            "sleepMin": round(secs / 60) if secs else None,
            "sleepScore": vals.get("sleepScore"),
            "restingHr": vals.get("restingHeartRate"),
            "hrvStatus": vals.get("hrvStatus"),
        })
    return sorted(out, key=lambda r: r["date"] or "")


def fetch_race_predictions(api: Garmin) -> dict:
    """Garmins geschaetzte Wettkampfzeiten (Sekunden) anhand aktueller Fitness."""
    try:
        r = api.get_race_predictions()
        return {
            "time5kSec": r.get("time5K"),
            "time10kSec": r.get("time10K"),
            "timeHalfMarathonSec": r.get("timeHalfMarathon"),
            "timeMarathonSec": r.get("timeMarathon"),
        }
    except Exception as e:
        print(f"  [warn] Rennprognose nicht verfuegbar: {type(e).__name__}")
        return {}


def fetch_training_metrics(api: Garmin) -> dict:
    """FTP (Rad) und Laktatschwellen-Puls (Lauf) aus Garmin - jeder Teil darf einzeln fehlen."""
    out = {}
    try:
        r = api.get_cycling_ftp()
        if isinstance(r, list):
            r = r[-1] if r else {}
        if r.get("functionalThresholdPower"):
            out["ftpW"] = int(r["functionalThresholdPower"])
            out["ftpDate"] = (r.get("calendarDate") or "")[:10]
            out["ftpStale"] = bool(r.get("isStale"))
    except Exception as e:
        print(f"  [warn] FTP nicht verfuegbar: {type(e).__name__}")
    try:
        r = api.get_lactate_threshold()
        hr = ((r or {}).get("speed_and_heart_rate") or {}).get("heartRate")
        if hr:
            out["ltHr"] = int(hr)
    except Exception as e:
        print(f"  [warn] Laktatschwelle nicht verfuegbar: {type(e).__name__}")
    return out


def fetch_steps_history(api: Garmin, start: datetime, end: datetime) -> dict:
    """Schritte + Tagesziel pro Tag fuer einen Zeitraum, keyed auf Datums-String."""
    out = {}
    try:
        rows = api.get_daily_steps(start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
        for row in rows or []:
            date_str = row.get("calendarDate")
            if date_str:
                out[date_str] = {
                    "steps": row.get("totalSteps"),
                    "stepGoal": row.get("stepGoal"),
                }
    except Exception as e:
        print(f"  [warn] Schrittdaten fuer Woche nicht verfuegbar: {type(e).__name__}")
    return out


def fetch_hrv_history(api: Garmin, end: datetime, days: int = 28) -> dict:
    """{Datum: HRV der Nacht in ms} der letzten Wochen, eine Abfrage."""
    start = end - timedelta(days=days)
    try:
        hrv_range = api.get_hrv_data_range(start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
        return {s["calendarDate"]: s["lastNightAvg"] for s in (hrv_range or {}).get("hrvSummaries") or [] if s.get("calendarDate") and s.get("lastNightAvg")}
    except Exception:
        return {}


def fetch_vo2max_history(api: Garmin, end: datetime, days: int = 120) -> list:
    """Liefert [{date, value}] aufsteigend sortiert - Garmin aktualisiert VO2max
    nur alle paar Laeufe, die Liste hat also Luecken."""
    start = end - timedelta(days=days)
    try:
        metrics = api.get_max_metrics_range(start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
        out = []
        for m in metrics or []:
            generic = m.get("generic") or {}
            v = generic.get("vo2MaxPreciseValue") or generic.get("vo2MaxValue")
            date = generic.get("calendarDate")
            if v and date:
                out.append({"date": date, "value": v})
        out.sort(key=lambda e: e["date"])
        return out
    except Exception as e:
        print(f"  [warn] VO2max nicht verfuegbar: {type(e).__name__}")
        return []


def fetch_weight_history(api: Garmin, start: datetime, end: datetime) -> list:
    """Wiegungen aus Garmin Connect (z. B. von einer Garmin-Waage oder ueber MyFitnessPal
    dorthin geschickt): [{date, weightKg}] aufsteigend, ein Wert pro Tag (der letzte)."""
    try:
        data = api.get_weigh_ins(start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
    except Exception as e:
        print(f"  [warn] Garmin-Gewicht nicht verfuegbar: {type(e).__name__}")
        return []
    out = {}
    for day in (data or {}).get("dailyWeightSummaries") or []:
        latest = day.get("latestWeight") or {}
        raw = latest.get("weight")
        date_str = day.get("summaryDate") or latest.get("calendarDate")
        try:
            kg = float(raw) / 1000.0 if float(raw) > 400 else float(raw)     # Garmin liefert Gramm
        except (TypeError, ValueError):
            continue
        if date_str and 30 <= kg <= 250:
            out[date_str] = round(kg, 1)
    return [{"date": d, "weightKg": out[d]} for d in sorted(out)]
