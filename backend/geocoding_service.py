import re
import os
import ssl
import time
import json
import urllib.parse
import urllib.request
import certifi

_last_request_time = 0.0
_geocode_cache: dict[str, dict] = {}


def geocode_address(address: str) -> dict:
    """
    Converts a text address into latitude/longitude using free OpenStreetMap Nominatim.
    Respects Nominatim's 1 req/sec rate limit and caches results in memory.
    """
    global _last_request_time

    cleaned = address.strip()
    if not cleaned:
        return {"found": False, "error": "Address is empty"}

    cache_key = cleaned.lower()
    if cache_key in _geocode_cache:
        return _geocode_cache[cache_key]

    elapsed = time.time() - _last_request_time
    if elapsed < 1.0:
        time.sleep(1.0 - elapsed)

    base_url = os.getenv("GEOCODER_URL", "https://nominatim.openstreetmap.org").rstrip("/")
    user_agent = os.getenv("NOMINATIM_USER_AGENT", "FoodResQ-2.0/1.0")

    query = urllib.parse.urlencode({"q": cleaned, "format": "jsonv2", "limit": 1})
    url = f"{base_url}/search?{query}"
    req = urllib.request.Request(url, headers={"User-Agent": user_agent})
    ssl_context = ssl.create_default_context(cafile=certifi.where())

    try:
        _last_request_time = time.time()
        with urllib.request.urlopen(req, timeout=10, context=ssl_context) as resp:
            data = json.loads(resp.read().decode("utf-8"))

        if not data:
            return {"found": False, "error": f"No coordinates found for '{cleaned}'"}

        top = data[0]
        result = {
            "found": True,
            "lat": float(top["lat"]),
            "lng": float(top["lon"]),
            "display_name": top.get("display_name", cleaned),
        }
        _geocode_cache[cache_key] = result
        return result
    except Exception as exc:
        return {"found": False, "error": str(exc)}



import json
import urllib.parse
import urllib.request

_GEO_CACHE = {
    "kanipakam": (13.2775, 79.0358),
    "kanipakam temple": (13.2775, 79.0358),
    "chittoor": (13.2172, 79.1003),
    "murukambattu": (13.2412, 79.1185),
    "sitams": (13.2412, 79.1185),
    "putalapattu": (13.2741, 79.0894),
    "palamaner": (13.2000, 78.7500),
    "tirupati": (13.6288, 79.4192),
    "renigunta": (13.6500, 79.5167),
    "renugunta": (13.6500, 79.5167),
    "chandragiri": (13.5833, 79.3167),
    "nellore": (14.4426, 79.9865),
    "vijayawada": (16.5062, 80.6480),
    "chennai": (13.0827, 80.2707),
    "bengaluru": (12.9716, 77.5946),
    "bangalore": (12.9716, 77.5946),
}

def resolve_location_coords(location_text: str, fallback_lat: float = 13.2172, fallback_lng: float = 79.1003):
    raw = (location_text or "").strip()
    if not raw:
        return fallback_lat, fallback_lng

    # Direct "lat, lng" string support
    m = re.match(r"^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$", raw)
    if m:
        return float(m.group(1)), float(m.group(2))

    key = raw.lower()
    if key in _GEO_CACHE:
        return _GEO_CACHE[key]

    # Live OpenStreetMap Nominatim lookup for exact city/town/landmark coordinates
    try:
        q = urllib.parse.quote(raw if "india" in key else f"{raw}, India")
        url = f"https://nominatim.openstreetmap.org/search?format=json&limit=1&q={q}"
        req = urllib.request.Request(url, headers={"User-Agent": "FoodResQ-2.0-Geocoder/1.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if isinstance(data, list) and data:
                coords = (round(float(data[0]["lat"]), 6), round(float(data[0]["lon"]), 6))
                _GEO_CACHE[key] = coords
                return coords
    except Exception:
        pass

    for k, coords in _GEO_CACHE.items():
        if k in key:
            return coords
    return fallback_lat, fallback_lng
