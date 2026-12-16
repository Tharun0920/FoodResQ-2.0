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
