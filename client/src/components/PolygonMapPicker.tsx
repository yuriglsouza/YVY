import { useEffect, useRef, useState, useCallback } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet-draw";
import "leaflet-draw/dist/leaflet.draw.css";
import { Button } from "@/components/ui/button";
import { Pencil, Pentagon, Trash2, Check, X, Undo2, Plus } from "lucide-react";

// leaflet-draw extends L namespace but has no @types package
declare module "leaflet" {
  namespace Draw {
    const Event: {
      CREATED: string;
      EDITED: string;
      DELETED: string;
    };
  }
  namespace GeometryUtil {
    function geodesicArea(latlngs: L.LatLng[]): number;
  }
}

interface PolygonMapPickerProps {
  onInteractionChange?: (active: boolean) => void;
  onChange: (
    data: {
      polygon: [number, number][]; // [[lon,lat], ...] GeoJSON order
      centroid: { lat: number; lon: number };
      areaHa: number;
    } | null,
  ) => void;
  initialCenter?: [number, number]; // [lat, lon]
  initialPolygon?: [number, number][]; // [[lon,lat], ...] for edit mode
}

// Geodesic area fallback (Shoelace formula with Earth radius)
function calculateGeodesicArea(latlngs: L.LatLng[]): number {
  const R = 6378137;
  const rad = Math.PI / 180;
  let area = 0;
  const n = latlngs.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area +=
      (latlngs[j].lng - latlngs[i].lng) *
      rad *
      (2 + Math.sin(latlngs[i].lat * rad) + Math.sin(latlngs[j].lat * rad));
  }
  return Math.abs((area * R * R) / 2);
}

export function PolygonMapPicker({
  onChange,
  initialCenter,
  initialPolygon,
  onInteractionChange,
}: PolygonMapPickerProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const [hasPolygon, setHasPolygon] = useState(Boolean(initialPolygon?.length));
  const [mode, setMode] = useState<"idle" | "drawing" | "editing">("idle");
  const drawnItemsRef = useRef<L.FeatureGroup | null>(null);
  const draftRef = useRef<L.LatLng[]>([]);
  const draftLayerRef = useRef<L.LayerGroup | null>(null);
  const drawingRef = useRef(false);
  const [pointCount, setPointCount] = useState(0);
  const [drawError, setDrawError] = useState("");
  const editHandlerRef = useRef<any>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [mapReady, setMapReady] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;

  useEffect(() => {
    onInteractionChange?.(mode !== "idle");
  }, [mode, onInteractionChange]);
  useEffect(
    () => () => {
      onInteractionChange?.(false);
    },
    [onInteractionChange],
  );

  async function doSearch() {
    const query = searchQueryRef.current.trim();
    const map = mapInstanceRef.current;
    if (!query || !map || drawingRef.current || mode !== "idle") return;
    setSearching(true);
    setSearchError("");
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1&countrycodes=br`;
      const res = await fetch(url);
      const data = await res.json();
      if (data.length > 0) {
        const { lat, lon, boundingbox } = data[0];
        if (boundingbox) {
          map.fitBounds([
            [parseFloat(boundingbox[0]), parseFloat(boundingbox[2])],
            [parseFloat(boundingbox[1]), parseFloat(boundingbox[3])],
          ]);
        } else {
          map.flyTo([parseFloat(lat), parseFloat(lon)], 15, { duration: 1.5 });
        }
        setSearchError("");
      } else {
        setSearchError(
          "Local não encontrado. Tente uma cidade ou bairro (ex: Uberlândia, MG).",
        );
      }
    } catch (err) {
      setSearchError("Erro na busca. Verifique sua conexão.");
    } finally {
      setSearching(false);
    }
  }

  const processLayer = useCallback((layer: L.Polygon) => {
    const latlngs = layer.getLatLngs()[0] as L.LatLng[];

    // Calculate area
    let areaM2: number;
    try {
      areaM2 = L.GeometryUtil.geodesicArea(latlngs);
    } catch {
      areaM2 = calculateGeodesicArea(latlngs);
    }

    const ha = areaM2 / 10000;
    setHasPolygon(true);

    // Centroid
    let latSum = 0,
      lonSum = 0;
    latlngs.forEach((ll) => {
      latSum += ll.lat;
      lonSum += ll.lng;
    });
    const centroid = {
      lat: latSum / latlngs.length,
      lon: lonSum / latlngs.length,
    };

    // GeoJSON order [lon, lat], close the ring
    const polygon: [number, number][] = latlngs.map((ll) => [ll.lng, ll.lat]);
    if (polygon.length > 0) {
      const first = polygon[0];
      const last = polygon[polygon.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        polygon.push([first[0], first[1]]);
      }
    }

    onChangeRef.current({ polygon, centroid, areaHa: ha });
  }, []);

  function renderDraft() {
    const layer = draftLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const points = draftRef.current;
    if (points.length >= 2) {
      L.polyline(points, { color: "#10b981", weight: 3, interactive: false }).addTo(layer);
    }
    points.forEach((point) => {
      L.circleMarker(point, {
        radius: 6, color: "#fff", weight: 2, fillColor: "#10b981",
        fillOpacity: 1, interactive: false,
      }).addTo(layer);
    });
    setPointCount(points.length);
  }

  // Use Leaflet's native tap/click events instead of leaflet-draw's legacy
  // touch gesture handlers. A pan or pinch does not add a vertex.
  function addPoint(point: L.LatLng) {
    if (!drawingRef.current) return;
    const points = draftRef.current;
    if (points.some((existing) => existing.equals(point, 1e-9))) {
      setDrawError("Este ponto já existe. Escolha outro.");
      return;
    }
    draftRef.current = [...points, point];
    setDrawError("");
    renderDraft();
  }

  function leaveDrawing() {
    drawingRef.current = false;
    draftRef.current = [];
    draftLayerRef.current?.clearLayers();
    setPointCount(0);
    setDrawError("");
    mapInstanceRef.current?.doubleClickZoom.enable();
    setMode("idle");
  }

  function finishDrawing() {
    const group = drawnItemsRef.current;
    const points = draftRef.current;
    if (!group || points.length < 3) return;
    // Validate all segments, including the closing edge, before persisting.
    const orientation = (a: L.LatLng, b: L.LatLng, c: L.LatLng) =>
      (b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng);
    const onSegment = (a: L.LatLng, b: L.LatLng, c: L.LatLng) =>
      c.lng >= Math.min(a.lng, b.lng) && c.lng <= Math.max(a.lng, b.lng) &&
      c.lat >= Math.min(a.lat, b.lat) && c.lat <= Math.max(a.lat, b.lat);
    const intersects = (a: L.LatLng, b: L.LatLng, c: L.LatLng, d: L.LatLng) => {
      const o1 = orientation(a, b, c), o2 = orientation(a, b, d);
      const o3 = orientation(c, d, a), o4 = orientation(c, d, b);
      return (o1 * o2 < 0 && o3 * o4 < 0) ||
        (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) ||
        (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b));
    };
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 2; j < points.length; j++) {
        if (i === 0 && j === points.length - 1) continue;
        if (intersects(points[i], points[(i + 1) % points.length],
            points[j], points[(j + 1) % points.length])) {
          setDrawError("Os limites não podem se cruzar. Desfaça um ponto e ajuste a área.");
          return;
        }
      }
    }
    const origin = points[0];
    const planarArea = points.reduce((area, point, i) => {
      const next = points[(i + 1) % points.length];
      return area + (point.lng - origin.lng) * (next.lat - origin.lat) -
        (next.lng - origin.lng) * (point.lat - origin.lat);
    }, 0);
    if (Math.abs(planarArea) < 1e-16 || calculateGeodesicArea(points) <= 0.01) {
      setDrawError("Escolha pelo menos três pontos que formem uma área.");
      return;
    }
    const polygon = L.polygon(points, {
      color: "#10b981", weight: 3, fillColor: "#10b981", fillOpacity: 0.15,
    });
    group.clearLayers();
    group.addLayer(polygon);
    processLayer(polygon);
    leaveDrawing();
  }

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    // Destroy previous map if it exists
    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const center: [number, number] = initialCenter || [-15.79, -47.88];

    // Create map
    const map = L.map(container, {
      center: center,
      zoom: 14,
      zoomControl: true,
    });
    mapInstanceRef.current = map;

    // Google Maps Hybrid (Satélite + Ruas/Rótulos)
    L.tileLayer("https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}", {
      attribution: "© Google",
      maxZoom: 20,
    }).addTo(map);

    // Feature group for drawings
    const drawnItems = new L.FeatureGroup();
    map.addLayer(drawnItems);
    drawnItemsRef.current = drawnItems;

    const labels = (L as any).drawLocal;
    labels.edit.handlers.edit.tooltip = {
      text: "Arraste os pontos para ajustar o limite.",
      subtext: "Clique em Aplicar limite para confirmar.",
    };
    editHandlerRef.current = new (L as any).EditToolbar.Edit(map, {
      featureGroup: drawnItems,
    });
    draftLayerRef.current = L.layerGroup().addTo(map);
    map.on("click", (event: L.LeafletMouseEvent) => addPoint(event.latlng));

    map.on(L.Draw.Event.EDITED, (event: any) => {
      event.layers.eachLayer((layer: L.Polygon) => processLayer(layer));
    });

    map.on(L.Draw.Event.DELETED, () => {
      setHasPolygon(false);
      onChangeRef.current(null);
    });

    // Load existing polygon
    if (initialPolygon && initialPolygon.length > 0) {
      const latlngs = initialPolygon.map(([lon, lat]) => L.latLng(lat, lon));
      const poly = L.polygon(latlngs, {
        color: "#10b981",
        weight: 3,
        fillColor: "#10b981",
        fillOpacity: 0.15,
      });
      drawnItems.addLayer(poly);
      map.fitBounds(poly.getBounds(), { padding: [30, 30] });
      // Opening or revisiting a section must not change saved coordinates/area.
      setHasPolygon(true);
    }

    // Observe real layout changes (dialog, orientation, keyboard and resizing).
    let frame = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (container.clientWidth && container.clientHeight) {
          map.invalidateSize({ pan: false });
          setMapReady(true);
        }
      });
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(container);
    window.addEventListener("resize", resize);
    resize();

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      cancelAnimationFrame(frame);
      drawingRef.current = false;
      draftRef.current = [];
      draftLayerRef.current = null;
      editHandlerRef.current?.disable();
      map.remove();
      mapInstanceRef.current = null;
      drawnItemsRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          type="text"
          disabled={mode !== "idle"}
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              doSearch();
            }
          }}
          aria-label="Buscar cidade ou endereço"
          placeholder="Buscar cidade ou endereço"
          className="min-w-0 flex-1 h-11 rounded-lg border border-border bg-background px-3 text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <button
          type="button"
          onClick={() => doSearch()}
          disabled={searching || !searchQuery.trim() || mode !== "idle"}
          className="h-11 px-4 rounded-lg bg-muted text-foreground text-sm font-medium hover:bg-muted/80 disabled:opacity-50 transition-colors"
        >
          {searching ? "Buscando…" : "Buscar"}
        </button>
      </div>
      {searchError && (
        <p role="alert" className="text-sm text-red-400">
          {searchError}
        </p>
      )}
      <div
        role="group"
        className="flex flex-wrap gap-2 [&>button]:min-h-11"
        aria-label="Ferramentas da área"
      >
        {mode === "idle" ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!mapReady}
              onClick={() => {
                draftRef.current = [];
                drawingRef.current = true;
                mapInstanceRef.current?.doubleClickZoom.disable();
                setMode("drawing");
                setDrawError("");
                renderDraft();
              }}
            >
              <Pentagon className="mr-2 h-4 w-4" />
              {hasPolygon ? "Redesenhar área" : "Desenhar área"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!mapReady || !hasPolygon}
              onClick={() => {
                editHandlerRef.current?.enable();
                setMode("editing");
              }}
            >
              <Pencil className="mr-2 h-4 w-4" />
              Editar limite
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!mapReady || !hasPolygon}
              onClick={() => {
                drawnItemsRef.current?.clearLayers();
                setHasPolygon(false);
                onChangeRef.current(null);
              }}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Apagar desenho
            </Button>
          </>
        ) : (
          <>
            {mode === "drawing" && (
              <>
                <Button type="button" size="sm" variant="outline"
                  onClick={() => {
                    const map = mapInstanceRef.current;
                    if (map) addPoint(map.getCenter());
                  }}>
                  <Plus className="mr-1 h-4 w-4" /> Ponto no centro
                </Button>
                <Button type="button" size="sm" variant="outline"
                  disabled={pointCount === 0}
                  onClick={() => {
                    draftRef.current = draftRef.current.slice(0, -1);
                    setDrawError("");
                    renderDraft();
                  }}>
                  <Undo2 className="mr-1 h-4 w-4" /> Desfazer
                </Button>
                <Button type="button" size="sm"
                  className="bg-emerald-700 text-white hover:bg-emerald-800"
                  disabled={pointCount < 3} onClick={finishDrawing}>
                  <Check className="mr-1 h-4 w-4" /> Concluir área
                </Button>
              </>
            )}
            {mode === "editing" && (
              <Button
                type="button"
                size="sm"
                className="bg-emerald-700 text-white hover:bg-emerald-800"
                onClick={() => {
                  editHandlerRef.current?.save();
                  editHandlerRef.current?.disable();
                  setMode("idle");
                }}
              >
                <Check className="mr-2 h-4 w-4" />
                Aplicar limite
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                if (mode === "drawing") {
                  leaveDrawing();
                } else {
                  editHandlerRef.current?.revertLayers();
                  editHandlerRef.current?.disable();
                  setMode("idle");
                }
              }}
            >
              <X className="mr-2 h-4 w-4" />
              Cancelar {mode === "drawing" ? "desenho" : "edição"}
            </Button>
          </>
        )}
      </div>
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {mode === "drawing"
          ? `Toque nos cantos da área ou mova o mapa e use Ponto no centro. ${pointCount} ponto(s). Adicione ao menos 3 e toque em Concluir área.`
          : mode === "editing"
            ? "Arraste os pontos do limite e clique em Aplicar limite."
            : "Busque a localização e desenhe o contorno da propriedade."}
      </p>
      {drawError && <p role="alert" className="text-sm text-red-400">{drawError}</p>}
      <div className="relative isolate">
        <div
          ref={mapContainerRef}
          style={{ width: "100%", height: "clamp(280px, 48dvh, 420px)", minHeight: 280, position: "relative", zIndex: 0, touchAction: "none" }}
          className="h-[320px] sm:h-[420px] rounded-xl border border-border overflow-hidden"
        />
        {mode === "drawing" && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <span className="relative h-5 w-5 drop-shadow-md">
              <span className="absolute left-0 top-2 h-0.5 w-5 bg-white" />
              <span className="absolute left-2 top-0 h-5 w-0.5 bg-white" />
            </span>
          </div>
        )}
      </div>
      {!mapReady && (
        <div className="text-xs text-muted-foreground animate-pulse">
          🗺️ Carregando mapa de satélite...
        </div>
      )}
    </div>
  );
}
