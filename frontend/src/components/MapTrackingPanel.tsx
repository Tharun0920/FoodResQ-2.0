import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Compass,
  Crosshair,
  Info,
  MapPin,
  Navigation,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';

interface GeoPoint {
  lat: number;
  lng: number;
  label: string;
}

function createColoredArrowIcon(color: string, angleDeg = 0, badge = '') {
  const svg = `
    <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);">
      <div style="width:32px;height:32px;border-radius:9999px;background:#ffffff;border:2.5px solid ${color};box-shadow:0 2px 6px rgba(15,23,42,0.22);display:flex;align-items:center;justify-content:center;">
        <svg width="18" height="18" viewBox="0 0 24 24" style="transform:rotate(${angleDeg}deg);" fill="${color}" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 2L19 20L12 16L5 20L12 2Z" />
        </svg>
      </div>
      ${badge ? `<span style="margin-top:2px;padding:1px 5px;border-radius:4px;background:${color};color:#fff;font-size:9px;font-weight:700;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,0.2);">${badge}</span>` : ''}
    </div>
  `;
  return L.divIcon({
    html: svg,
    className: 'frq-arrow-marker',
    iconSize: [32, 32],
    iconAnchor: [0, 0],
  });
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLon = toRad(lng2 - lng1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

async function geocodePlace(query: string): Promise<GeoPoint | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lng = parseFloat(coordMatch[2]);
    return { lat, lng, label: `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
  }
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  return {
    lat: parseFloat(data[0].lat),
    lng: parseFloat(data[0].lon),
    label: data[0].display_name || trimmed,
  };
}

export function MapTrackingPanel() {
  const { user } = useAuth();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [transactions, setTransactions] = useState<any[]>([]);
  const [refreshingMap, setRefreshingMap] = useState(false);
  const [donations, setDonations] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const readDraft = (k: string, fallback = '') => {
    try { return window.sessionStorage.getItem(`frq_map_${k}`) ?? fallback; } catch { return fallback; }
  };

  const [selectedTxId, setSelectedTxId] = useState<string>(() => readDraft('selectedTxId'));

  // GPS Detection & Search State
  const [gpsConsent, setGpsConsent] = useState<boolean>(() => readDraft('gpsConsent') === 'true');
  const [gpsStatus, setGpsStatus] = useState('');
  const [sendingGps, setSendingGps] = useState(false);
  const [gpsCardError, setGpsCardError] = useState('');
  const [detectedGps, setDetectedGps] = useState<GeoPoint | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>(() => readDraft('searchQuery'));
  const [searchedPin, setSearchedPin] = useState<GeoPoint | null>(null);
  const [searchingPlace, setSearchingPlace] = useState(false);

  // Source -> Destination Route State
  const [sourceInput, setSourceInput] = useState<string>(() => readDraft('sourceInput'));
  const [destInput, setDestInput] = useState<string>(() => readDraft('destInput'));

  useEffect(() => {
    try {
      window.sessionStorage.setItem('frq_map_selectedTxId', selectedTxId);
      window.sessionStorage.setItem('frq_map_gpsConsent', String(gpsConsent));
      window.sessionStorage.setItem('frq_map_searchQuery', searchQuery);
      window.sessionStorage.setItem('frq_map_sourceInput', sourceInput);
      window.sessionStorage.setItem('frq_map_destInput', destInput);
    } catch {
      // ignore storage errors
    }
  }, [selectedTxId, gpsConsent, searchQuery, sourceInput, destInput]);
  const [customRoute, setCustomRoute] = useState<{
    source: GeoPoint;
    dest: GeoPoint;
    coords: [number, number][];
    distanceKm: number;
    durationMin: number;
  } | null>(null);
  const [routingBusy, setRoutingBusy] = useState(false);

  const [error, setError] = useState('');
  const isAdminOrManager = user?.role === 'admin' || user?.role === 'manager';

  const loadMapData = async () => {
    try {
      const txRes = await apiRequest<{ transactions: any[] }>('/api/transactions');
      const txList = txRes.transactions || [];
      setTransactions(txList);

      if (isAdminOrManager) {
        const [donRes, reqRes] = await Promise.allSettled([
          apiRequest<{ donations: any[] }>('/api/donations'),
          apiRequest<{ requests: any[] }>('/api/requests'),
        ]);
        if (donRes.status === 'fulfilled') setDonations(donRes.value.donations || []);
        if (reqRes.status === 'fulfilled') setRequests(reqRes.value.requests || []);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load map routes and activity.');
    }
  };

  // Prompt browser GPS permission on panel open
  const detectCurrentGps = (autoFillSource = false) => {
    setError('');
    if (!navigator.geolocation) {
      setError('This browser does not support Geolocation API.');
      return;
    }
    setGpsStatus('Requesting browser GPS location permission...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let placeLabel = `My GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
        try {
          const rev = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
          );
          if (rev.ok) {
            const revJson = await rev.json();
            if (revJson?.display_name) {
              placeLabel = revJson.display_name;
            }
          }
        } catch {
          // keep coordinate label if reverse geocode offline
        }
        const pt: GeoPoint = { lat, lng, label: placeLabel };
        setDetectedGps(pt);
        setGpsConsent(true);
        setGpsStatus(`GPS location detected: ${placeLabel}`);
        if (autoFillSource || !sourceInput) {
          setSourceInput(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        }
        if (mapRef.current) {
          mapRef.current.setView([lat, lng], 14);
        }
      },
      (geoErr) => {
        setGpsStatus('');
        setError(`GPS permission prompt declined or unavailable (${geoErr.message}). You can still search any location manually.`);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  useEffect(() => {
    loadMapData();
    detectCurrentGps(true);
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const tileUrl = import.meta.env.VITE_MAP_TILE_URL || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const map = L.map(mapContainerRef.current, { center: [13.2172, 79.1003], zoom: 12 });
    L.tileLayer(tileUrl, {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);
    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Render all map layers: GPS pin, searched pin, custom Source->Dest route, and Admin color-coded arrows
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();

    const bounds: L.LatLngExpression[] = [];

    // 1. Detected GPS Location Marker
    if (detectedGps) {
      const pt: L.LatLngExpression = [detectedGps.lat, detectedGps.lng];
      bounds.push(pt);
      L.circleMarker(pt, {
        radius: 9,
        color: '#0f172a',
        fillColor: '#06b6d4',
        fillOpacity: 1,
        weight: 2,
      })
        .bindPopup(`<strong>Detected Device GPS Location</strong><br/>${detectedGps.label}`)
        .addTo(group);
    }

    // 2. Searched Location Marker
    if (searchedPin) {
      const pt: L.LatLngExpression = [searchedPin.lat, searchedPin.lng];
      bounds.push(pt);
      L.marker(pt)
        .bindPopup(`<strong>Searched Location</strong><br/>${searchedPin.label}`)
        .addTo(group)
        .openPopup();
    }

    // 3. Custom Source -> Destination Route Map
    if (customRoute) {
      const srcPt: L.LatLngExpression = [customRoute.source.lat, customRoute.source.lng];
      const dstPt: L.LatLngExpression = [customRoute.dest.lat, customRoute.dest.lng];
      bounds.push(srcPt, dstPt);

      L.circleMarker(srcPt, { radius: 8, color: '#047857', fillColor: '#10b981', fillOpacity: 0.95 })
        .bindPopup(`<strong>Route Source</strong><br/>${customRoute.source.label}`)
        .addTo(group);

      L.circleMarker(dstPt, { radius: 8, color: '#b91c1c', fillColor: '#ef4444', fillOpacity: 0.95 })
        .bindPopup(`<strong>Route Destination</strong><br/>${customRoute.dest.label}`)
        .addTo(group);

      L.polyline(customRoute.coords, {
        color: '#0f172a',
        weight: 5,
        opacity: 0.85,
      })
        .bindPopup(
          `<strong>Planned Route</strong><br/>Distance: ${customRoute.distanceKm.toFixed(2)} km · Est. Time: ${Math.round(customRoute.durationMin)} min`,
        )
        .addTo(group);
    }

    // 4. Admin View: Purple Arrows for Food Donations & Blue Arrows for Food Requests
    if (isAdminOrManager) {
      donations.forEach((d) => {
        const lat = d.pickup_lat ?? d.latitude;
        const lng = d.pickup_lng ?? d.longitude;
        if (lat != null && lng != null) {
          const pt: L.LatLngExpression = [lat, lng];
          bounds.push(pt);
          L.marker(pt, { icon: createColoredArrowIcon('#9333ea', 0, 'Donation') })
            .bindPopup(
              `<strong>🟣 Food Donation</strong><br/><strong>Item:</strong> ${d.food_name} (${d.quantity} ${d.unit})<br/><strong>Donor:</strong> ${d.donor_org || d.donor_name || 'Donor'}<br/><strong>Time:</strong> ${d.created_at || 'Recorded'}<br/><strong>Status:</strong> ${d.status}`,
            )
            .addTo(group);
        }
      });

      requests.forEach((r) => {
        const lat = r.delivery_lat ?? r.latitude;
        const lng = r.delivery_lng ?? r.longitude;
        if (lat != null && lng != null) {
          const pt: L.LatLngExpression = [lat, lng];
          bounds.push(pt);
          L.marker(pt, { icon: createColoredArrowIcon('#2563eb', 180, 'Request') })
            .bindPopup(
              `<strong>🔵 Food Request</strong><br/><strong>Item:</strong> ${r.food_type || r.food_name || 'Food Request'} (${r.required_quantity} ${r.unit || 'meals'})<br/><strong>Recipient:</strong> ${r.recipient_org || r.recipient_name || 'Recipient'}<br/><strong>Time:</strong> ${r.created_at || 'Recorded'}<br/><strong>Status:</strong> ${r.status}`,
            )
            .addTo(group);
        }
      });
    }

    // 5. Transactions: Green Arrows for Completed & Pink Arrows for Ongoing
    const displayTxs = selectedTxId ? transactions.filter((t) => t.id === selectedTxId) : transactions;

    displayTxs.forEach((tx) => {
      const isCompleted = tx.status === 'Completed';
      const isCancelled = tx.status === 'Cancelled' || tx.status === 'Rejected';
      const arrowColor = isCompleted ? '#16a34a' : isCancelled ? '#64748b' : '#ec4899';
      const statusTag = isCompleted ? 'Completed' : isCancelled ? tx.status : 'Ongoing';

      const hasOrigin = tx.origin_lat != null && tx.origin_lng != null;
      const hasDest = tx.dest_lat != null && tx.dest_lng != null;
      const bearing =
        hasOrigin && hasDest ? computeBearingDeg(tx.origin_lat, tx.origin_lng, tx.dest_lat, tx.dest_lng) : 45;

      if (hasOrigin) {
        const pt: L.LatLngExpression = [tx.origin_lat, tx.origin_lng];
        bounds.push(pt);
        L.marker(pt, {
          icon: createColoredArrowIcon(arrowColor, bearing, isAdminOrManager ? statusTag : ''),
        })
          .bindPopup(
            `<strong>${isCompleted ? '🟢 Completed Transaction' : '🩷 Ongoing Transaction'}</strong><br/><strong>Code:</strong> ${tx.transaction_code}<br/><strong>Food:</strong> ${tx.food_name} (${tx.allocated_quantity} ${tx.unit})<br/><strong>From:</strong> ${tx.donor_org || tx.donor_name}<br/><strong>To:</strong> ${tx.recipient_org || tx.recipient_name}<br/><strong>Status:</strong> ${tx.status}<br/><strong>Updated:</strong> ${tx.updated_at || tx.created_at}`,
          )
          .addTo(group);
      }

      if (hasDest) {
        const pt: L.LatLngExpression = [tx.dest_lat, tx.dest_lng];
        bounds.push(pt);
        L.circleMarker(pt, {
          radius: 7,
          color: arrowColor,
          fillColor: arrowColor,
          fillOpacity: 0.85,
        })
          .bindPopup(
            `<strong>Destination (${statusTag})</strong><br/>${tx.recipient_org || tx.recipient_name}<br/>${tx.transaction_code} · ${tx.road_distance_km} km`,
          )
          .addTo(group);
      }

      if (Array.isArray(tx.route_geometry) && tx.route_geometry.length >= 2) {
        L.polyline(tx.route_geometry, {
          color: arrowColor,
          weight: 4,
          dashArray: isCompleted ? undefined : '6 6',
        })
          .bindPopup(`${tx.transaction_code} · ${statusTag} · ${tx.road_distance_km} km · ETA: ${tx.eta_minutes} min`)
          .addTo(group);
      }

      if (tx.latest_gps) {
        const gpsPt: L.LatLngExpression = [tx.latest_gps.latitude, tx.latest_gps.longitude];
        bounds.push(gpsPt);
        L.circleMarker(gpsPt, { radius: 8, color: '#b45309', fillColor: '#f59e0b', fillOpacity: 1 })
          .bindPopup(`<strong>Live GPS Courier Update</strong><br/>Recorded: ${tx.latest_gps.recorded_at}`)
          .addTo(group);
      }
    });

    if (customRoute && map) {
      map.fitBounds(L.latLngBounds([
        [customRoute.source.lat, customRoute.source.lng],
        [customRoute.dest.lat, customRoute.dest.lng],
      ]), { padding: [45, 45], maxZoom: 14 });
    } else if (searchedPin && map) {
      map.setView([searchedPin.lat, searchedPin.lng], 14);
    } else if (bounds.length >= 2) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 14 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 13);
    }
  }, [transactions, donations, requests, selectedTxId, detectedGps, searchedPin, customRoute, isAdminOrManager]);

  const handleSearchLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!searchQuery.trim()) return;
    setSearchingPlace(true);
    try {
      const pt = await geocodePlace(searchQuery);
      if (!pt) {
        setError(`Location "${searchQuery}" not found. Try a city, landmark, or "lat, lng" coordinates.`);
      } else {
        setSearchedPin(pt);
      }
    } catch {
      setError('Location search failed. Check your network connection.');
    } finally {
      setSearchingPlace(false);
    }
  };

  const handlePlanRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!sourceInput.trim() || !destInput.trim()) {
      setError('Enter both a Source location and a Destination location to generate the route map.');
      return;
    }
    setRoutingBusy(true);
    try {
      const [src, dst] = await Promise.all([geocodePlace(sourceInput), geocodePlace(destInput)]);
      if (!src) {
        setError(`Could not locate Source: "${sourceInput}".`);
        return;
      }
      if (!dst) {
        setError(`Could not locate Destination: "${destInput}".`);
        return;
      }

      let coords: [number, number][] = [
        [src.lat, src.lng],
        [dst.lat, dst.lng],
      ];
      let distanceKm =
        L.latLng(src.lat, src.lng).distanceTo(L.latLng(dst.lat, dst.lng)) / 1000;
      let durationMin = (distanceKm / 30) * 60;

      try {
        const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${src.lng},${src.lat};${dst.lng},${dst.lat}?overview=full&geometries=geojson`;
        const routeRes = await fetch(osrmUrl);
        if (routeRes.ok) {
          const routeJson = await routeRes.json();
          const best = routeJson?.routes?.[0];
          if (best?.geometry?.coordinates) {
            coords = best.geometry.coordinates.map((c: [number, number]) => [c[1], c[0]]);
            distanceKm = (best.distance || 0) / 1000;
            durationMin = (best.duration || 0) / 60;
          }
        }
      } catch {
        // fallback to straight-line coordinates if OSRM is unreachable
      }

      setCustomRoute({ source: src, dest: dst, coords, distanceKm, durationMin });
    } finally {
      setRoutingBusy(false);
    }
  };

  const handleSendRealGps = () => {
    setError('');
    setGpsCardError('');
    setGpsStatus('');

    const activeTx =
      transactions.find((t) => t.id === selectedTxId) ||
      transactions.find((t) => !['Completed', 'Cancelled', 'Rejected'].includes(t.status));

    if (!activeTx) {
      setGpsCardError('No ongoing delivery transaction found. Create/allocate a donation-request match first so there is an active delivery to track.');
      return;
    }
    if (!selectedTxId) {
      setSelectedTxId(activeTx.id);
    }
    if (!gpsConsent) {
      setGpsCardError('Please check the explicit location consent box above before transmitting.');
      return;
    }
    if (!navigator.geolocation) {
      setGpsCardError('This browser does not support Geolocation API.');
      return;
    }

    setSendingGps(true);
    setGpsStatus(`Acquiring device GPS fix for ${activeTx.transaction_code}...`);

    const submitCoords = async (pos: GeolocationPosition) => {
      try {
        const res = await apiRequest<{ latitude: number; longitude: number; recorded_at: string }>(
          `/api/gps/${activeTx.id}/update`,
          {
            method: 'POST',
            body: {
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy_meters: pos.coords.accuracy || 15,
              speed_kmh: pos.coords.speed ? pos.coords.speed * 3.6 : 0,
              gps_consent_granted: true,
            },
          },
        );
        setDetectedGps({
          lat: res.latitude,
          lng: res.longitude,
          label: `Transmitted GPS (${res.latitude.toFixed(5)}, ${res.longitude.toFixed(5)})`,
        });
        setGpsStatus(`Live GPS fix stored for ${activeTx.transaction_code} (${res.latitude.toFixed(5)}, ${res.longitude.toFixed(5)}) at ${res.recorded_at}.`);
        await loadMapData();
      } catch (err) {
        setGpsCardError(err instanceof ApiError ? err.message : 'Failed to store GPS update on server.');
        setGpsStatus('');
      } finally {
        setSendingGps(false);
      }
    };

    navigator.geolocation.getCurrentPosition(
      submitCoords,
      () => {
        // Fallback to standard Wi-Fi/IP network geolocation if high-accuracy GPS times out indoors
        navigator.geolocation.getCurrentPosition(
          submitCoords,
          (geoErr) => {
            setSendingGps(false);
            setGpsStatus('');
            setGpsCardError(`Browser location blocked or unavailable (${geoErr.message}). Allow Location access for localhost in Chrome settings.`);
          },
          { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 },
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
    );
  };

  const handleRefreshMap = async () => {
    setRefreshingMap(true);
    try {
      setSearchQuery('');
      setSearchedPin(null);
      setSourceInput('');
      setDestInput('');
      setCustomRoute(null);
      setDetectedGps(null);
      setError('');
      setGpsCardError('');
      setGpsStatus('');
      setSelectedTxId('');
      setTransactions([]);
      setDonations([]);
      setRequests([]);
      try {
        for (const store of [window.sessionStorage, window.localStorage]) {
          Object.keys(store)
            .filter((k) => k.toLowerCase().includes('map') || k.toLowerCase().includes('route') || k.toLowerCase().includes('gps') || k.startsWith('frq_map_'))
            .forEach((k) => store.removeItem(k));
        }
      } catch {}
      if (layerGroupRef.current) {
        layerGroupRef.current.clearLayers();
      }
      if (mapRef.current) {
        mapRef.current.invalidateSize();
        mapRef.current.setView([13.2172, 79.1003], 12);
      }
      setGpsStatus('Map cleared and reset to default view.');
    } finally {
      setRefreshingMap(false);
    }
  };


  // Automatically pan & zoom the map to fit the selected or active allocated transaction route
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const targetList = selectedTxId
      ? transactions.filter((t) => t.id === selectedTxId)
      : transactions.filter((t) => ['allocated', 'scheduled', 'in_transit'].includes(String(t.status || '').toLowerCase()));

    const points: [number, number][] = [];
    for (const tx of targetList) {
      const pLat = Number(tx.pickup_latitude ?? tx.donor_latitude);
      const pLng = Number(tx.pickup_longitude ?? tx.donor_longitude);
      const dLat = Number(tx.dropoff_latitude ?? tx.recipient_latitude);
      const dLng = Number(tx.dropoff_longitude ?? tx.recipient_longitude);
      if (Number.isFinite(pLat) && Number.isFinite(pLng) && pLat !== 0) points.push([pLat, pLng]);
      if (Number.isFinite(dLat) && Number.isFinite(dLng) && dLat !== 0) points.push([dLat, dLng]);
    }

    if (points.length === 1) {
      map.setView(points[0], 13);
    } else if (points.length >= 2) {
      map.fitBounds(points, { padding: [56, 56], maxZoom: 14 });
    }
  }, [selectedTxId, transactions]);

  const selectedTx = transactions.find((t) => t.id === selectedTxId);
  const canSendGps = user?.role === 'admin' || user?.role === 'manager' || user?.role === 'donor';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Maps, GPS Location Detection &amp; Route Navigation</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Search locations, detect live device GPS coordinates, plan Source-to-Destination road routes, and monitor color-coded rescue activity.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => detectCurrentGps(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
          >
            <Crosshair className="w-3.5 h-3.5" /> Detect My GPS Location
          </button>
          <button
            type="button"
            onClick={handleRefreshMap}
            disabled={refreshingMap}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingMap ? 'animate-spin text-emerald-700' : ''}`} /> Refresh Map
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {gpsStatus && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center gap-2">
          <Compass className="w-4 h-4 shrink-0" />
          <span>{gpsStatus}</span>
        </div>
      )}

      {/* Search Location & Source-to-Destination Route Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-white border border-slate-200 rounded-xl p-4">
        <form onSubmit={handleSearchLocation} className="lg:col-span-5 flex flex-col justify-between gap-2">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-emerald-700" />
            Search Any Location
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="City, street, landmark, or lat, lng..."
              className="flex-1 text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              type="submit"
              disabled={searchingPlace}
              className="px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50"
            >
              {searchingPlace ? 'Searching...' : 'Search'}
            </button>
          </div>
        </form>

        <form onSubmit={handlePlanRoute} className="lg:col-span-7 flex flex-col justify-between gap-2 lg:border-l lg:border-slate-200 lg:pl-4">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Route className="w-3.5 h-3.5 text-blue-700" />
              Source &amp; Destination Route Map
            </label>
            {detectedGps && (
              <button
                type="button"
                onClick={() => setSourceInput(`${detectedGps.lat.toFixed(5)}, ${detectedGps.lng.toFixed(5)}`)}
                className="text-[11px] font-semibold text-emerald-700 hover:underline"
              >
                Use Detected GPS as Source
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={sourceInput}
              onChange={(e) => setSourceInput(e.target.value)}
              placeholder="Source location..."
              className="sm:col-span-5 text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <input
              type="text"
              value={destInput}
              onChange={(e) => setDestInput(e.target.value)}
              placeholder="Destination location..."
              className="sm:col-span-5 text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              type="submit"
              disabled={routingBusy}
              className="sm:col-span-2 px-3 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50"
            >
              {routingBusy ? 'Routing...' : 'Show Route'}
            </button>
          </div>
          {customRoute && (
            <div className="text-[11px] text-slate-700 bg-blue-50 border border-blue-200 rounded-md px-2.5 py-1.5 flex items-center justify-between">
              <span>
                <strong>Route Distance:</strong> {customRoute.distanceKm.toFixed(2)} km · <strong>Est. Travel Time:</strong> {Math.round(customRoute.durationMin)} min
              </span>
              <button
                type="button"
                onClick={() => setCustomRoute(null)}
                className="text-blue-800 underline font-medium"
              >
                Clear Route
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Color-Coded Arrow Legend & Usage Guide */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
          <Info className="w-4 h-4 text-emerald-700" />
          Map Directional Arrow Color Key &amp; Operational Usage
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-lg border border-purple-200 bg-purple-50/70 space-y-1">
            <div className="flex items-center gap-2 font-bold text-purple-900">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white border-2 border-purple-600 text-purple-600 font-bold">
                ▲
              </span>
              Purple Arrow — Food Donation
            </div>
            <p className="text-[11px] text-purple-950/80 leading-relaxed">
              <strong>Use:</strong> Marks where and when a Donor posted surplus food. Helps Admins verify active supply hotspots.
            </p>
          </div>

          <div className="p-3 rounded-lg border border-blue-200 bg-blue-50/70 space-y-1">
            <div className="flex items-center gap-2 font-bold text-blue-900">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white border-2 border-blue-600 text-blue-600 font-bold">
                ▼
              </span>
              Blue Arrow — Food Request
            </div>
            <p className="text-[11px] text-blue-950/80 leading-relaxed">
              <strong>Use:</strong> Marks where and when a Recipient sent a food request. Helps Admins identify urgent shelter demand.
            </p>
          </div>

          <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50/70 space-y-1">
            <div className="flex items-center gap-2 font-bold text-emerald-900">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white border-2 border-emerald-600 text-emerald-600 font-bold">
                ➤
              </span>
              Green Arrow — Completed Transaction
            </div>
            <p className="text-[11px] text-emerald-950/80 leading-relaxed">
              <strong>Use:</strong> Shows verified food handovers successfully delivered from Donor to Recipient.
            </p>
          </div>

          <div className="p-3 rounded-lg border border-pink-200 bg-pink-50/70 space-y-1">
            <div className="flex items-center gap-2 font-bold text-pink-900">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-white border-2 border-pink-600 text-pink-600 font-bold">
                ➤
              </span>
              Pink Arrow — Ongoing Transaction
            </div>
            <p className="text-[11px] text-pink-950/80 leading-relaxed">
              <strong>Use:</strong> Tracks active food rescues currently allocated, scheduled for pickup, or in transit.
            </p>
          </div>
        </div>
      </div>

      {/* Main Map + Telemetry Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div ref={mapContainerRef} className="w-full h-[460px]" />
        </div>

        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="text-sm font-bold text-slate-900">Authorized Delivery Routes ({transactions.length})</div>
            <select
              value={selectedTxId}
              onChange={(e) => setSelectedTxId(e.target.value)}
              className="w-full text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white"
            >
              <option value="">Show All Authorized Activity &amp; Arrows</option>
              {transactions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.transaction_code} · {t.food_name} ({t.status})
                </option>
              ))}
            </select>

            {selectedTx ? (
              <div className="pt-2 border-t border-slate-100 space-y-2 text-xs text-slate-700">
                <div><strong>Status:</strong> {selectedTx.status}</div>
                <div>
                  <strong>Tracking Mode:</strong>{' '}
                  <span className={selectedTx.tracking_mode === 'live_gps' ? 'text-blue-700 font-semibold' : 'text-slate-600'}>
                    {selectedTx.tracking_mode === 'live_gps' && selectedTx.live_tracking_active
                      ? 'Live Device GPS Active'
                      : 'Static Road Route (No Active GPS Stream)'}
                  </span>
                </div>
                <div className="font-mono-tabular">
                  <strong>Road Distance:</strong> {selectedTx.road_distance_km} km · <strong>ETA:</strong> {selectedTx.eta_minutes} min
                </div>
                <div><strong>Pickup:</strong> {selectedTx.donor_org} ({selectedTx.donor_location})</div>
                <div><strong>Delivery:</strong> {selectedTx.recipient_org} ({selectedTx.recipient_location})</div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Showing all color-coded arrows across donations, requests, ongoing deliveries, and completed handovers.
              </p>
            )}
          </div>

          {canSendGps && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Navigation className="w-4 h-4 text-emerald-700" />
                Live Device GPS Update
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Uses actual browser geolocation from your device. Never simulates vehicle movement. Automatically halts when a transaction is Completed or Cancelled.
              </p>
              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gpsConsent}
                  onChange={(e) => setGpsConsent(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span>I grant explicit location consent to transmit my device&apos;s current GPS coordinates for this active delivery.</span>
              </label>
              <button
                type="button"
                disabled={sendingGps}
                onClick={handleSendRealGps}
                className="w-full py-2 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-1.5"
              >
                <MapPin className="w-3.5 h-3.5" />
                {sendingGps ? 'Acquiring & Transmitting GPS...' : 'Transmit Actual Device GPS Fix'}
              </button>
              {gpsCardError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-700">
                  {gpsCardError}
                </div>
              )}
              {gpsStatus && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-800">
                  {gpsStatus}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
