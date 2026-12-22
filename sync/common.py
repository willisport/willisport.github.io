"""Gemeinsame Helfer: Typ-Mapping, Zeit-/Pace-Utilities."""

from datetime import datetime, timedelta

# Garmin activityType.typeKey -> unser internes Schema. Nicht Genanntes (Gehen, Rudern, Treppe ...) ist "sonstiges";
# GARMIN_KIND_MAP sagt dann genauer, was es war.
GARMIN_TYPE_MAP = {
    "running": "lauf",
    "street_running": "lauf",
    "track_running": "lauf",
    "trail_running": "lauf",
    "treadmill_running": "lauf",
    "indoor_running": "lauf",
    "virtual_run": "lauf",
    "ultra_run": "lauf",
    "cycling": "rad",
    "road_biking": "rad",
    "indoor_cycling": "rad",
    "virtual_ride": "rad",
    "mountain_biking": "rad",
    "gravel_cycling": "rad",
    "strength_training": "kraft",
    "hiit": "kraft",
    "cardio": "core",
    "indoor_cardio": "core",
    "jump_rope": "core",
    "core_training": "core",
    "yoga": "core",
    "pilates": "core",
    "mobility": "core",
    "stretching": "core",
    "flexibility_training": "core",
}

GARMIN_KIND_MAP = {
    "walking": "gehen",
    "casual_walking": "gehen",
    "speed_walking": "gehen",
    "indoor_walking": "gehen",
    "hiking": "gehen",
    "rowing": "ergo",
    "rowing_v2": "ergo",
    "indoor_rowing": "ergo",
    "stair_climbing": "treppe",
    "floor_climbing": "treppe",
}

STRAVA_TYPE_MAP = {
    "Run": "lauf",
    "TrailRun": "lauf",
    "VirtualRun": "lauf",
    "Ride": "rad",
    "VirtualRide": "rad",
    "GravelRide": "rad",
    "MountainBikeRide": "rad",
    "WeightTraining": "kraft",
    "Workout": "kraft",
    "Crossfit": "kraft",
    "Yoga": "core",
    "Elliptical": "core",
}

WEEKDAYS_DE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
MONTHS_DE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]


def month_name_de(d: datetime) -> str:
    return MONTHS_DE[d.month - 1]


def map_garmin_type(type_key: str) -> str:
    return GARMIN_TYPE_MAP.get((type_key or "").lower(), "sonstiges")


def is_walking_pace(distance_km: float, duration_min: float) -> bool:
    """Garmin zeichnet Gehen auf dem Laufband (z. B. rueckwaerts am Berg) als Lauf auf. Langsamer als 9:30 min/km auf
    einer kurzen Strecke bzw. langsamer als 12 min/km ist Gehen; ein langer Backyard-Lauf mit Pausen bleibt ein Lauf."""
    if not distance_km or not duration_min:
        return False
    tempo = duration_min / distance_km
    return tempo > 12 or (tempo > 9.5 and distance_km < 3)


def map_strava_type(sport_type: str) -> str:
    return STRAVA_TYPE_MAP.get(sport_type, "sonstiges")


def iso_date(d: datetime) -> str:
    return d.strftime("%Y-%m-%d")


def weekday_de(d: datetime) -> str:
    return WEEKDAYS_DE[d.weekday()]


def monday_of(d: datetime) -> datetime:
    return d - timedelta(days=d.weekday())


def sec_to_pace(sec_per_km: float) -> str:
    m = int(sec_per_km // 60)
    s = int(round(sec_per_km % 60))
    return f"{m}:{s:02d}"


def fmt_short(iso: str) -> str:
    d = datetime.strptime(iso, "%Y-%m-%d")
    return d.strftime("%d.%m.")
