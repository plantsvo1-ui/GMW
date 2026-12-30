import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  LocateFixed,
  Minus,
  Moon,
  Plus,
  Sun,
  Terminal,
  Usb,
} from 'lucide-react';

interface WebAdbPanelProps {
  isDark: boolean;
  onToggleTheme: () => void;
}

interface GeoPoint {
  latitude: number;
  longitude: number;
}

interface MapPanTarget {
  latitude: number;
  longitude: number;
  zoom?: number;
  seq: number;
}

interface AdbBroadcastOptions {
  altitude?: number;
  accuracy?: number;
  provider?: 'gps' | 'gnss';
  bearing?: number | null;
  speed?: number | null;
}

interface CoordinateValidationResult {
  valid: boolean;
  latError: string | null;
  lonError: string | null;
  latitude: number | null;
  longitude: number | null;
}

type OutputTab = 'broadcast' | 'datetime';
type LocationProvider = 'gps' | 'gnss';

const HCMC_CENTER: GeoPoint = { latitude: 10.7769, longitude: 106.7009 };
const TILE_SIZE = 256;
const MIN_ZOOM = 4;
const MAX_ZOOM = 18;
const MAX_MERCATOR_LAT = 85.05112878;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const QUICK_JUMPS: Array<{ label: string; latitude: number; longitude: number; zoom: number }> = [
  { label: 'HCMC', latitude: 10.7769, longitude: 106.7009, zoom: 14 },
  { label: 'Hoàng Sa', latitude: 16.5, longitude: 112.0, zoom: 8 },
  { label: 'Trường Sa', latitude: 9.5, longitude: 114.2, zoom: 8 },
];

const SOVEREIGNTY_LABELS: Array<{ name: string; latitude: number; longitude: number }> = [
  { name: 'Quần đảo Hoàng Sa (Việt Nam)', latitude: 16.5, longitude: 112.0 },
  { name: 'Quần đảo Trường Sa (Việt Nam)', latitude: 9.5, longitude: 114.2 },
];

function latLonToWorldPx(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * scale;
  const sinLat = Math.sin(clampedLat * DEG_TO_RAD);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldPxToLatLon(x: number, y: number, zoom: number): GeoPoint {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))) * RAD_TO_DEG;
  return {
    latitude: Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)),
    longitude: ((lon + 540) % 360) - 180,
  };
}

function parseSpoofTimestampMs(
  dateStr: string,
  timeStr: string,
  fallbackMs: number = Date.now()
): number {
  const dateParts = (dateStr || '').trim().split('-');
  if (dateParts.length !== 3) return fallbackMs;
  const year = Number(dateParts[0]);
  const month = Number(dateParts[1]);
  const day = Number(dateParts[2]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return fallbackMs;
  }

  const timeParts = (timeStr || '').trim().split(':');
  if (timeParts.length < 2 || timeParts.length > 3) return fallbackMs;
  const hours = Number(timeParts[0]);
  const minutes = Number(timeParts[1]);
  const seconds = timeParts.length === 3 ? Number(timeParts[2]) : 0;
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    !Number.isInteger(seconds) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return fallbackMs;
  }

  const dt = new Date(year, month - 1, day, hours, minutes, seconds, 0);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return fallbackMs;
  }
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : fallbackMs;
}

function formatAdbBroadcastMockCommand(
  latitude: number,
  longitude: number,
  timestampMs: number,
  options: AdbBroadcastOptions = {}
): string {
  const safeMs = Number.isFinite(timestampMs) ? Math.round(timestampMs) : Date.now();
  const alt = Number.isFinite(options.altitude) ? Number(options.altitude) : 10;
  const acc =
    Number.isFinite(options.accuracy) && Number(options.accuracy) >= 0
      ? Number(options.accuracy)
      : 3;
  const parts = [
    `adb shell am broadcast -a com.mockgps.simulator.SET_MOCK`,
    `--ef lat ${latitude.toFixed(6)}`,
    `--ef lng ${longitude.toFixed(6)}`,
    `--el time_ms ${safeMs}`,
    `--ef alt ${alt}`,
    `--ef acc ${acc}`,
  ];
  if (options.provider === 'gnss') {
    parts.push(`--es provider gnss`);
  }
  if (
    options.bearing !== undefined &&
    options.bearing !== null &&
    Number.isFinite(options.bearing)
  ) {
    parts.push(`--ef bearing ${options.bearing}`);
  }
  if (options.speed !== undefined && options.speed !== null && Number.isFinite(options.speed)) {
    parts.push(`--ef speed ${options.speed}`);
  }
  return parts.join(' ');
}

function formatAdbSystemDateCommand(timestampMs: number): string {
  const safeMs = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const d = new Date(safeMs);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const yyyy = d.getFullYear();
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `adb shell settings put global auto_time 0 && adb shell date ${mm}${dd}${hh}${min}${yyyy}.${ss}`;
}

function validateCoordinateInputs(
  latText: string,
  lonText: string
): CoordinateValidationResult {
  const trimmedLat = latText.trim();
  const trimmedLon = lonText.trim();

  let latError: string | null = null;
  let lonError: string | null = null;
  let latitude: number | null = null;
  let longitude: number | null = null;

  if (trimmedLat.length === 0) {
    latError = 'Latitude is required.';
  } else {
    const parsedLat = Number(trimmedLat);
    if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      latError = 'Enter a latitude between -90 and 90.';
    } else {
      latitude = parsedLat;
    }
  }

  if (trimmedLon.length === 0) {
    lonError = 'Longitude is required.';
  } else {
    const parsedLon = Number(trimmedLon);
    if (!Number.isFinite(parsedLon) || parsedLon < -180 || parsedLon > 180) {
      lonError = 'Enter a longitude between -180 and 180.';
    } else {
      longitude = parsedLon;
    }
  }

  return {
    valid: latError === null && lonError === null,
    latError,
    lonError,
    latitude,
    longitude,
  };
}

function toLocalDateStr(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function toLocalTimeStr(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

async function copyToClipboardWithFallback(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

interface EsriImageryMapProps {
  point: GeoPoint;
  onSelectPoint: (point: GeoPoint) => void;
  panTarget: MapPanTarget | null;
}

const EsriImageryMap: React.FC<EsriImageryMapProps> = ({ point, onSelectPoint, panTarget }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 800, height: 520 });
  const [center, setCenter] = useState<GeoPoint>(HCMC_CENTER);
  const [zoom, setZoom] = useState<number>(14);
  const [failedTiles, setFailedTiles] = useState<Record<string, boolean>>({});
  const [isDraggingMarker, setIsDraggingMarker] = useState<boolean>(false);

  const markerDragRef = useRef<boolean>(false);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    moved: boolean;
    startCenterWorldX: number;
    startCenterWorldY: number;
  } | null>(null);

  useEffect(() => {
    if (!panTarget) return;
    setCenter({ latitude: panTarget.latitude, longitude: panTarget.longitude });
    if (typeof panTarget.zoom === 'number') {
      setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, panTarget.zoom)));
    }
  }, [panTarget]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewport({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const centerWorld = latLonToWorldPx(center.latitude, center.longitude, zoom);
  const topLeftWorldX = centerWorld.x - viewport.width / 2;
  const topLeftWorldY = centerWorld.y - viewport.height / 2;

  const projectToScreen = useCallback(
    (pt: GeoPoint) => {
      const world = latLonToWorldPx(pt.latitude, pt.longitude, zoom);
      return {
        x: world.x - topLeftWorldX,
        y: world.y - topLeftWorldY,
      };
    },
    [zoom, topLeftWorldX, topLeftWorldY]
  );

  const minTileX = Math.floor(topLeftWorldX / TILE_SIZE);
  const maxTileX = Math.floor((topLeftWorldX + viewport.width) / TILE_SIZE);
  const minTileY = Math.floor(topLeftWorldY / TILE_SIZE);
  const maxTileY = Math.floor((topLeftWorldY + viewport.height) / TILE_SIZE);
  const maxTileIndex = Math.pow(2, zoom);

  const tiles: Array<{ key: string; x: number; y: number; left: number; top: number; url: string }> =
    [];
  for (let ty = minTileY; ty <= maxTileY; ty++) {
    if (ty < 0 || ty >= maxTileIndex) continue;
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      const wrappedX = ((tx % maxTileIndex) + maxTileIndex) % maxTileIndex;
      tiles.push({
        key: `${zoom}-${tx}-${ty}`,
        x: wrappedX,
        y: ty,
        left: tx * TILE_SIZE - topLeftWorldX,
        top: ty * TILE_SIZE - topLeftWorldY,
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${wrappedX}`,
      });
    }
  }

  const updateMarkerFromPointer = (clientX: number, clientY: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const clickX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const clickY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    onSelectPoint(worldPxToLatLon(topLeftWorldX + clickX, topLeftWorldY + clickY, zoom));
  };

  const handleMarkerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    markerDragRef.current = true;
    setIsDraggingMarker(true);
  };

  const handleMarkerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!markerDragRef.current) return;
    e.stopPropagation();
    updateMarkerFromPointer(e.clientX, e.clientY);
  };

  const handleMarkerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!markerDragRef.current) return;
    e.stopPropagation();
    markerDragRef.current = false;
    setIsDraggingMarker(false);
    updateMarkerFromPointer(e.clientX, e.clientY);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (markerDragRef.current) return;
    if ((e.target as HTMLElement).closest('button, [data-testid="draggable-map-marker"]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const cw = latLonToWorldPx(center.latitude, center.longitude, zoom);
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      startCenterWorldX: cw.x,
      startCenterWorldY: cw.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (markerDragRef.current) return;
    const drag = dragStateRef.current;
    if (!drag || !drag.active) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 5) {
      drag.moved = true;
    }
    if (drag.moved) {
      setCenter(
        worldPxToLatLon(drag.startCenterWorldX - dx, drag.startCenterWorldY - dy, zoom)
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (markerDragRef.current) return;
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (!drag) return;

    if (!drag.moved && containerRef.current) {
      updateMarkerFromPointer(e.clientX, e.clientY);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    setZoom((prev) => {
      const delta = e.deltaY < 0 ? 1 : -1;
      return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev + delta));
    });
  };

  const markerScreen = projectToScreen(point);

  return (
    <div
      ref={containerRef}
      data-testid="osm-map-surface"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      className="relative h-full w-full select-none overflow-hidden bg-[var(--code-bg)] cursor-crosshair touch-none"
    >
      {/* Coordinate grid fallback behind tiles */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.14) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      {/* Esri World Imagery Satellite Tiles */}
      {tiles.map((tile) =>
        failedTiles[tile.key] ? (
          <div
            key={tile.key}
            style={{
              position: 'absolute',
              left: tile.left,
              top: tile.top,
              width: TILE_SIZE,
              height: TILE_SIZE,
            }}
            className="border border-slate-700/40 bg-slate-900/40"
          />
        ) : (
          <img
            key={tile.key}
            src={tile.url}
            alt={`Esri World Imagery tile ${tile.x},${tile.y}`}
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => setFailedTiles((prev) => ({ ...prev, [tile.key]: true }))}
            style={{
              position: 'absolute',
              left: tile.left,
              top: tile.top,
              width: TILE_SIZE,
              height: TILE_SIZE,
            }}
            className="pointer-events-none select-none"
          />
        )
      )}

      {/* Non-interactive Sovereignty Labels */}
      {SOVEREIGNTY_LABELS.map((item) => {
        const pos = projectToScreen(item);
        return (
          <div
            key={item.name}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: pos.x,
              top: pos.y,
              transform: 'translate(-50%, -50%)',
            }}
            className="pointer-events-none select-none whitespace-nowrap rounded-md border border-slate-200/30 bg-slate-950/90 px-2.5 py-1 text-xs font-semibold text-slate-50 shadow-md"
          >
            {item.name}
          </div>
        );
      })}

      {/* Draggable Single-Point Pin */}
      <div
        data-testid="draggable-map-marker"
        role="slider"
        aria-label="Draggable GPS marker"
        aria-valuetext={`${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`}
        tabIndex={0}
        onPointerDown={handleMarkerPointerDown}
        onPointerMove={handleMarkerPointerMove}
        onPointerUp={handleMarkerPointerUp}
        onPointerCancel={handleMarkerPointerUp}
        style={{
          position: 'absolute',
          left: markerScreen.x,
          top: markerScreen.y,
          transform: 'translate(-50%, -50%)',
        }}
        className={`flex h-11 w-11 items-center justify-center rounded-full touch-none ${
          isDraggingMarker ? 'cursor-grabbing scale-110' : 'cursor-grab'
        }`}
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600/25">
          <span className="h-3.5 w-3.5 rounded-full border-2 border-white bg-blue-600 shadow-md" />
        </span>
      </div>

      {/* Map Navigation Controls */}
      <div className="absolute right-3 top-3 flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z + 1))}
          aria-label="Zoom in map"
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] shadow-sm hover:opacity-90 active:scale-95"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z - 1))}
          aria-label="Zoom out map"
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] shadow-sm hover:opacity-90 active:scale-95"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setCenter(HCMC_CENTER);
            setZoom(14);
          }}
          aria-label="Recenter map on Ho Chi Minh City"
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] shadow-sm hover:opacity-90 active:scale-95"
        >
          <LocateFixed className="h-4 w-4" />
        </button>
      </div>

      {/* Imagery Attribution & Tap Hint */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 whitespace-nowrap rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--fg-muted)]">
        <span className="truncate">Click map or drag pin</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">z{zoom}</span>
        <span aria-hidden="true">·</span>
        <span>Esri World Imagery</span>
      </div>
    </div>
  );
};

export const WebAdbPanel: React.FC<WebAdbPanelProps> = ({ isDark, onToggleTheme }) => {
  // 1. Location (GPS)
  const [point, setPoint] = useState<GeoPoint>(HCMC_CENTER);
  const [latText, setLatText] = useState<string>(HCMC_CENTER.latitude.toFixed(6));
  const [lonText, setLonText] = useState<string>(HCMC_CENTER.longitude.toFixed(6));
  const [panTarget, setPanTarget] = useState<MapPanTarget | null>(null);

  // 2. Date & Time
  const [dateStr, setDateStr] = useState<string>(() => toLocalDateStr(Date.now()));
  const [timeStr, setTimeStr] = useState<string>(() => toLocalTimeStr(Date.now()));
  const [fallbackNowMs, setFallbackNowMs] = useState<number>(() => Date.now());

  // 3. GNSS / Mock GPS Options
  const [provider, setProvider] = useState<LocationProvider>('gps');
  const [altText, setAltText] = useState<string>('10');
  const [accText, setAccText] = useState<string>('3');
  const [bearingText, setBearingText] = useState<string>('');
  const [speedText, setSpeedText] = useState<string>('');

  // Output & USB state
  const [outputTab, setOutputTab] = useState<OutputTab>('broadcast');
  const [copiedTarget, setCopiedTarget] = useState<'all' | 'active' | null>(null);
  const [usbStatus, setUsbStatus] = useState<string>('USB: Not paired');
  const [usbConnected, setUsbConnected] = useState<boolean>(false);

  const coordValidation = validateCoordinateInputs(latText, lonText);
  const effectiveTimestampMs = parseSpoofTimestampMs(dateStr, timeStr, fallbackNowMs);
  const dateError = dateStr.trim().length === 0 ? 'Date is required.' : null;
  const timeError = timeStr.trim().length === 0 ? 'Time is required.' : null;

  const parsedAlt = Number(altText.trim());
  const altError =
    altText.trim().length === 0 || !Number.isFinite(parsedAlt)
      ? 'Enter numeric altitude (m).'
      : null;

  const parsedAcc = Number(accText.trim());
  const accError =
    accText.trim().length === 0 || !Number.isFinite(parsedAcc) || parsedAcc < 0
      ? 'Enter accuracy >= 0 (m).'
      : null;

  const parsedBearing =
    bearingText.trim().length > 0 && Number.isFinite(Number(bearingText.trim()))
      ? Number(bearingText.trim())
      : null;
  const parsedSpeed =
    speedText.trim().length > 0 && Number.isFinite(Number(speedText.trim()))
      ? Number(speedText.trim())
      : null;

  const isFormValid =
    coordValidation.valid && !dateError && !timeError && !altError && !accError;

  const handleMapSelect = (tapped: GeoPoint) => {
    setPoint(tapped);
    setLatText(tapped.latitude.toFixed(6));
    setLonText(tapped.longitude.toFixed(6));
  };

  const handleCoordInput = (nextLat: string, nextLon: string) => {
    setLatText(nextLat);
    setLonText(nextLon);
    const res = validateCoordinateInputs(nextLat, nextLon);
    if (res.valid && res.latitude !== null && res.longitude !== null) {
      const nextPt = { latitude: res.latitude, longitude: res.longitude };
      setPoint(nextPt);
      setPanTarget((prev) => ({
        latitude: nextPt.latitude,
        longitude: nextPt.longitude,
        seq: (prev?.seq ?? 0) + 1,
      }));
    }
  };

  const handleQuickJump = (target: { latitude: number; longitude: number; zoom: number }) => {
    const nextPt = { latitude: target.latitude, longitude: target.longitude };
    setPoint(nextPt);
    setLatText(nextPt.latitude.toFixed(6));
    setLonText(nextPt.longitude.toFixed(6));
    setPanTarget((prev) => ({
      latitude: target.latitude,
      longitude: target.longitude,
      zoom: target.zoom,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleNow = () => {
    const now = Date.now();
    setFallbackNowMs(now);
    setDateStr(toLocalDateStr(now));
    setTimeStr(toLocalTimeStr(now));
  };

  const handleConnectUsb = async () => {
    const nav = navigator as Navigator & {
      usb?: {
        requestDevice: (opts: {
          filters: Array<{ classCode: number; subclassCode: number; protocolCode: number }>;
        }) => Promise<{
          open: () => Promise<void>;
          configuration: unknown;
          selectConfiguration: (n: number) => Promise<void>;
          productName?: string;
          serialNumber?: string;
        }>;
      };
    };

    if (!nav.usb) {
      setUsbConnected(false);
      setUsbStatus('WebUSB unavailable');
      return;
    }

    try {
      const device = await nav.usb.requestDevice({
        filters: [{ classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 }],
      });
      await device.open();
      if (device.configuration === null) {
        await device.selectConfiguration(1);
      }
      const label = device.productName || 'Android ADB';
      const serial = device.serialNumber ? ` (${device.serialNumber})` : '';
      setUsbConnected(true);
      setUsbStatus(`Connected: ${label}${serial}`);
    } catch (err) {
      setUsbConnected(false);
      const msg = err instanceof Error ? err.message : String(err);
      setUsbStatus(
        msg.toLowerCase().includes('no device selected')
          ? 'USB cancelled'
          : `USB error: ${msg}`
      );
    }
  };

  const handleDownloadHtml = async () => {
    try {
      const res = await fetch('/adb-controller.html');
      const html = await res.text();
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'index.html';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // Fallback handled silently
    }
  };

  const broadcastCmd = formatAdbBroadcastMockCommand(
    point.latitude,
    point.longitude,
    effectiveTimestampMs,
    {
      altitude: Number.isFinite(parsedAlt) ? parsedAlt : 10,
      accuracy: Number.isFinite(parsedAcc) && parsedAcc >= 0 ? parsedAcc : 3,
      provider,
      bearing: parsedBearing,
      speed: parsedSpeed,
    }
  );
  const systemDateCmd = formatAdbSystemDateCommand(effectiveTimestampMs);
  const activeCmd = outputTab === 'broadcast' ? broadcastCmd : systemDateCmd;

  const handleCopyAll = async () => {
    if (!isFormValid) return;
    const now = Date.now();
    setFallbackNowMs(now);
    const ts = parseSpoofTimestampMs(dateStr, timeStr, now);
    const freshBroadcast = formatAdbBroadcastMockCommand(point.latitude, point.longitude, ts, {
      altitude: parsedAlt,
      accuracy: parsedAcc,
      provider,
      bearing: parsedBearing,
      speed: parsedSpeed,
    });
    const freshDateCmd = formatAdbSystemDateCommand(ts);
    const ok = await copyToClipboardWithFallback(`${freshBroadcast}\n${freshDateCmd}`);
    if (ok) {
      setCopiedTarget('all');
      window.setTimeout(() => setCopiedTarget((prev) => (prev === 'all' ? null : prev)), 1800);
    }
  };

  const handleCopyActive = async () => {
    if (!isFormValid) return;
    const ok = await copyToClipboardWithFallback(activeCmd);
    if (ok) {
      setCopiedTarget('active');
      window.setTimeout(() => setCopiedTarget((prev) => (prev === 'active' ? null : prev)), 1800);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--fg)]">
      {/* Minimal Header Bar */}
      <header className="border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-bold tracking-tight text-[var(--fg)] whitespace-nowrap">
              GeoMock WebADB
            </h1>
            <span
              role="status"
              aria-live="polite"
              className={`hidden items-center gap-1.5 text-xs font-medium sm:inline-flex ${
                usbConnected ? 'text-[var(--success)]' : 'text-[var(--fg-muted)]'
              }`}
            >
              {usbConnected ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Usb className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{usbStatus}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleConnectUsb}
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2 text-xs font-semibold text-[var(--fg)] hover:border-[var(--fg-muted)] active:scale-[0.99]"
            >
              <Usb className="h-4 w-4" aria-hidden="true" />
              <span>Connect USB</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 text-xs font-semibold text-[var(--fg)] hover:border-[var(--fg-muted)] active:scale-[0.99]"
            >
              {isDark ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 whitespace-nowrap rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-fg)] hover:bg-[var(--primary-hover)] active:scale-[0.99]"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download HTML</span>
            </button>
          </div>
        </div>
      </header>

      {/* Single-View Split Workspace: Esri Map Left, 3-Section Panel Right */}
      <main className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-4 p-4 sm:p-6 lg:grid-cols-12">
        <section className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] lg:col-span-7">
          <div className="h-[360px] w-full sm:h-[460px] lg:h-full lg:min-h-[620px]">
            <EsriImageryMap
              point={point}
              onSelectPoint={handleMapSelect}
              panTarget={panTarget}
            />
          </div>
        </section>

        <section className="flex flex-col gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 lg:col-span-5">
          {/* Section 1: Location (GPS) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--fg)]">1. Location (GPS)</h2>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick-jump locations">
                {QUICK_JUMPS.map((loc) => (
                  <button
                    key={loc.label}
                    type="button"
                    onClick={() => handleQuickJump(loc)}
                    className="min-h-[44px] min-w-[44px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-xs font-semibold text-[var(--fg)] hover:border-[var(--fg-muted)] active:scale-[0.98]"
                  >
                    {loc.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="webadb-lat" className="block text-xs font-semibold text-[var(--fg)]">
                  Latitude
                </label>
                <input
                  id="webadb-lat"
                  type="text"
                  inputMode="decimal"
                  value={latText}
                  aria-invalid={Boolean(coordValidation.latError)}
                  aria-describedby="webadb-lat-err"
                  onChange={(e) => handleCoordInput(e.target.value, lonText)}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border bg-[var(--bg)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums ${
                    coordValidation.latError ? 'border-[var(--danger)]' : 'border-[var(--border)]'
                  }`}
                />
                {coordValidation.latError && (
                  <p id="webadb-lat-err" role="alert" className="mt-1 text-xs font-medium text-[var(--danger)]">
                    {coordValidation.latError}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="webadb-lon" className="block text-xs font-semibold text-[var(--fg)]">
                  Longitude
                </label>
                <input
                  id="webadb-lon"
                  type="text"
                  inputMode="decimal"
                  value={lonText}
                  aria-invalid={Boolean(coordValidation.lonError)}
                  aria-describedby="webadb-lon-err"
                  onChange={(e) => handleCoordInput(latText, e.target.value)}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border bg-[var(--bg)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums ${
                    coordValidation.lonError ? 'border-[var(--danger)]' : 'border-[var(--border)]'
                  }`}
                />
                {coordValidation.lonError && (
                  <p id="webadb-lon-err" role="alert" className="mt-1 text-xs font-medium text-[var(--danger)]">
                    {coordValidation.lonError}
                  </p>
                )}
              </div>
            </div>
          </div>

          <hr className="border-[var(--border)]" />

          {/* Section 2: Date & Time */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--fg)]">2. Date &amp; Time</h2>
              <button
                type="button"
                onClick={handleNow}
                className="min-h-[44px] min-w-[44px] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2 text-xs font-semibold text-[var(--fg)] hover:border-[var(--fg-muted)] active:scale-[0.98]"
              >
                Now
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="webadb-date" className="block text-xs font-semibold text-[var(--fg)]">
                  Date
                </label>
                <input
                  id="webadb-date"
                  type="date"
                  value={dateStr}
                  aria-invalid={Boolean(dateError)}
                  aria-describedby="webadb-date-err"
                  onChange={(e) => {
                    setDateStr(e.target.value);
                    setFallbackNowMs(Date.now());
                  }}
                  style={{ colorScheme: isDark ? 'dark' : 'light' }}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border bg-[var(--bg)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums ${
                    dateError ? 'border-[var(--danger)]' : 'border-[var(--border)]'
                  }`}
                />
                {dateError && (
                  <p id="webadb-date-err" role="alert" className="mt-1 text-xs font-medium text-[var(--danger)]">
                    {dateError}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="webadb-time" className="block text-xs font-semibold text-[var(--fg)]">
                  Time
                </label>
                <input
                  id="webadb-time"
                  type="time"
                  step={1}
                  value={timeStr}
                  aria-invalid={Boolean(timeError)}
                  aria-describedby="webadb-time-err"
                  onChange={(e) => {
                    setTimeStr(e.target.value);
                    setFallbackNowMs(Date.now());
                  }}
                  style={{ colorScheme: isDark ? 'dark' : 'light' }}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border bg-[var(--bg)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums ${
                    timeError ? 'border-[var(--danger)]' : 'border-[var(--border)]'
                  }`}
                />
                {timeError && (
                  <p id="webadb-time-err" role="alert" className="mt-1 text-xs font-medium text-[var(--danger)]">
                    {timeError}
                  </p>
                )}
              </div>
            </div>
          </div>

          <hr className="border-[var(--border)]" />

          {/* Section 3: GNSS / Mock GPS Options */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--fg)]">3. GNSS / Mock GPS Options</h2>
              <div
                role="group"
                aria-label="Location provider"
                className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1"
              >
                {(['gps', 'gnss'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={provider === p}
                    onClick={() => setProvider(p)}
                    className={`min-h-[44px] min-w-[44px] rounded-md px-3 text-xs font-semibold uppercase ${
                      provider === p
                        ? 'bg-[var(--primary)] text-[var(--primary-fg)]'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="webadb-alt" className="block text-xs font-semibold text-[var(--fg)]">
                  Altitude (m)
                </label>
                <input
                  id="webadb-alt"
                  type="text"
                  inputMode="decimal"
                  value={altText}
                  aria-invalid={Boolean(altError)}
                  aria-describedby="webadb-alt-err"
                  onChange={(e) => setAltText(e.target.value)}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border bg-[var(--bg)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums ${
                    altError ? 'border-[var(--danger)]' : 'border-[var(--border)]'
                  }`}
                />
                {altError && (
                  <p id="webadb-alt-err" role="alert" className="mt-1 text-xs font-medium text-[var(--danger)]">
                    {altError}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="webadb-acc" className="block text-xs font-semibold text-[var(--fg)]">
                  Accuracy (m)
                </label>
                <input
                  id="webadb-acc"
                  type="text"
                  inputMode="decimal"
                  value={accText}
                  aria-invalid={Boolean(accError)}
                  aria-describedby="webadb-acc-err"
                  onChange={(e) => setAccText(e.target.value)}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border bg-[var(--bg)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums ${
                    accError ? 'border-[var(--danger)]' : 'border-[var(--border)]'
                  }`}
                />
                {accError && (
                  <p id="webadb-acc-err" role="alert" className="mt-1 text-xs font-medium text-[var(--danger)]">
                    {accError}
                  </p>
                )}
              </div>
            </div>

            <details className="rounded-lg border border-[var(--border)] bg-[var(--bg)]">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-[var(--fg-muted)] hover:text-[var(--fg)]">
                <span>Bearing / Speed (optional)</span>
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
              </summary>
              <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] p-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="webadb-bearing" className="block text-xs font-semibold text-[var(--fg)]">
                    Bearing (°)
                  </label>
                  <input
                    id="webadb-bearing"
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 90"
                    value={bearingText}
                    onChange={(e) => setBearingText(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="webadb-speed" className="block text-xs font-semibold text-[var(--fg)]">
                    Speed (m/s)
                  </label>
                  <input
                    id="webadb-speed"
                    type="text"
                    inputMode="decimal"
                    placeholder="e.g. 8.5"
                    value={speedText}
                    onChange={(e) => setSpeedText(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs text-[var(--fg)] tabular-nums"
                  />
                </div>
              </div>
            </details>
          </div>

          <hr className="border-[var(--border)]" />

          {/* Unified Action & Compact Tabbed ADB Output */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={!isFormValid}
                onClick={handleCopyAll}
                className="inline-flex min-h-[44px] min-w-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-fg)] hover:bg-[var(--primary-hover)] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {copiedTarget === 'all' ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Terminal className="h-4 w-4" aria-hidden="true" />
                    <span>Generate &amp; Copy All</span>
                  </>
                )}
              </button>
              {copiedTarget === 'all' && (
                <span role="status" aria-live="polite" className="text-xs font-semibold text-[var(--success)]">
                  Copied!
                </span>
              )}
            </div>

            <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--code-bg)] text-[var(--code-fg)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="ADB command output">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={outputTab === 'broadcast'}
                    onClick={() => setOutputTab('broadcast')}
                    className={`min-h-[44px] min-w-[44px] rounded-md px-3 py-1.5 text-xs font-semibold ${
                      outputTab === 'broadcast'
                        ? 'bg-[var(--primary)] text-[var(--primary-fg)]'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    1. Broadcast GPS + GNSS
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={outputTab === 'datetime'}
                    onClick={() => setOutputTab('datetime')}
                    className={`min-h-[44px] min-w-[44px] rounded-md px-3 py-1.5 text-xs font-semibold ${
                      outputTab === 'datetime'
                        ? 'bg-[var(--primary)] text-[var(--primary-fg)]'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    2. System Date/Time
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {copiedTarget === 'active' && (
                    <span role="status" aria-live="polite" className="text-xs font-semibold text-[var(--success)]">
                      Copied!
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!isFormValid}
                    onClick={handleCopyActive}
                    aria-label="Copy selected command"
                    className={`inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-semibold ${
                      copiedTarget === 'active'
                        ? 'border-[var(--success)] bg-[var(--success-bg)] text-[var(--success)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:border-[var(--fg-muted)]'
                    } disabled:cursor-not-allowed disabled:opacity-45`}
                  >
                    {copiedTarget === 'active' ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div role="tabpanel" className="p-3">
                <p className="mb-1.5 text-xs text-slate-300">
                  {outputTab === 'broadcast'
                    ? 'Targets com.mockgps.simulator via USB broadcast'
                    : 'Requires root or emulator for system clock override'}
                </p>
                <pre
                  id="webadb-cmd-preview"
                  className="font-mono text-xs leading-relaxed text-[var(--code-fg)] whitespace-pre-wrap break-all"
                >
                  {activeCmd}
                </pre>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
