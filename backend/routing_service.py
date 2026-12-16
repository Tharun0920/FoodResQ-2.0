import os
import ssl
import json
import urllib.request
import certifi

MAX_ROAD_DISTANCE_KM = 25.0


def get_road_route(donor_lat: float, donor_lng: float, recipient_lat: float, recipient_lng: float) -> dict:
    """
    Calculates actual driving road-route distance and ETA using free OSRM.
    Enforces the mandatory 25 km road-distance rule.
    If route calculation fails, marks the pair as ineligible (never silently eligible).
    """
    osrm_base = os.getenv("OSRM_BASE_URL", "https://router.project-osrm.org").rstrip("/")
    # OSRM expects coordinates in longitude,latitude order
    url = (
        f"{osrm_base}/route/v1/driving/"
        f"{donor_lng},{donor_lat};{recipient_lng},{recipient_lat}"
        f"?overview=false"
    )

    req = urllib.request.Request(url, headers={"User-Agent": "FoodResQ-2.0/1.0"})
    ssl_context = ssl.create_default_context(cafile=certifi.where())

    try:
        with urllib.request.urlopen(req, timeout=10, context=ssl_context) as resp:
            data = json.loads(resp.read().decode("utf-8"))

        if data.get("code") != "Ok" or not data.get("routes"):
            return {
                "eligible": False,
                "error": "No valid road route found between donor and recipient.",
            }

        route = data["routes"][0]
        distance_km = round(route["distance"] / 1000.0, 2)
        duration_min = round(route["duration"] / 60.0, 1)
        eligible = distance_km <= MAX_ROAD_DISTANCE_KM

        return {
            "eligible": eligible,
            "distance_km": distance_km,
            "eta_minutes": duration_min,
            "provider": "osrm",
            "rejection_reason": None if eligible else f"Road distance ({distance_km} km) exceeds 25 km limit.",
        }
    except Exception as exc:
        return {
            "eligible": False,
            "error": f"Route calculation failed: {exc}",
        }
