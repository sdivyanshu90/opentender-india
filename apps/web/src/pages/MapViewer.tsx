import { useEffect, useRef, useState } from "react";

const MAX_BYTES = 8_000_000;
type Point = [number, number];
interface Geometry { name: string; points: Point[]; polygon: boolean }

async function readMap(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw Error("Choose a map smaller than 8 MB.");
  if (!file.name.toLowerCase().endsWith(".kmz")) return file.text();
  const { Unzip, UnzipInflate } = await import("fflate");
  const input = new Uint8Array(await file.arrayBuffer());
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let found = false, size = 0;
  const archive = new Unzip(entry => {
    if (found || !entry.name.toLowerCase().endsWith(".kml")) return;
    found = true;
    entry.ondata = (err, data) => {
      if (err) throw err;
      size += data.length;
      if (size > MAX_BYTES) throw Error("Expanded KML exceeds 8 MB.");
      chunks.push(new Uint8Array(data));
    };
    entry.start();
  });
  archive.register(UnzipInflate);
  for (let offset = 0; offset < input.length; offset += 1024)
    archive.push(input.subarray(offset, offset + 1024), offset + 1024 >= input.length);
  if (!found) throw Error("The KMZ contains no KML document.");
  return new Blob(chunks).text();
}

function geometries(xml: string): Geometry[] {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) throw Error("The KML could not be parsed.");
  const shapes: Geometry[] = [];
  for (const placemark of Array.from(document.getElementsByTagNameNS("*", "Placemark"))) {
    const name = placemark.getElementsByTagNameNS("*", "name")[0]?.textContent || "Placemark";
    for (const coordinates of Array.from(placemark.getElementsByTagNameNS("*", "coordinates"))) {
      const points: Point[] = [];
      for (const tuple of (coordinates.textContent ?? "").trim().split(/\s+/)) {
        const [lng, lat] = tuple.split(",");
        if (!lng || !lat) continue;
        const x = Number(lng), y = Number(lat);
        if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90) points.push([x, y]);
      }
      if (points.length) shapes.push({ name, points, polygon: coordinates.parentElement?.localName === "LinearRing" });
    }
  }
  if (!shapes.length) throw Error("No placemark coordinates were found.");
  return shapes;
}

export default function MapViewer() {
  const [shapes, setShapes] = useState<Geometry[]>([]);
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState(-1);
  const loadId = useRef(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !shapes.length) return;
    let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
    for (const shape of shapes) for (const [x, y] of shape.points) {
      xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
      ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
    }
    const scale = Math.min(740 / Math.max(xmax - xmin, 0.000001), 340 / Math.max(ymax - ymin, 0.000001));
    const px = (x: number) => 400 + (x - (xmin + xmax) / 2) * scale;
    const py = (y: number) => 200 - (y - (ymin + ymax) / 2) * scale;
    ctx.clearRect(0, 0, 800, 400);
    shapes.forEach((shape, i) => {
      ctx.beginPath();
      const [a, b] = shape.points[0];
      ctx.moveTo(px(a), py(b));
      if (shape.points.length === 1) ctx.arc(px(a), py(b), 4, 0, Math.PI * 2);
      else shape.points.forEach(([x, y]) => ctx.lineTo(px(x), py(y)));
      if (shape.polygon) ctx.closePath();
      ctx.strokeStyle = i === selected ? "#d97706" : "#136d76";
      ctx.lineWidth = i === selected ? 4 : 2;
      ctx.stroke();
    });
  }, [shapes, selected]);

  async function load(file?: File) {
    const id = ++loadId.current;
    setShapes([]); setSelected(-1); setMessage("");
    if (!file) return;
    try {
      const parsed = geometries(await readMap(file));
      if (loadId.current === id) setShapes(parsed);
    } catch (e) { if (loadId.current === id) setMessage(e instanceof Error ? e.message : "Map unavailable."); }
  }
  return <section className="mx-auto max-w-4xl space-y-4 px-4 py-5">
    <h1 className="text-lg font-bold">Tender site map</h1>
    <label className="block text-sm">Open a local KML or KMZ to inspect its placemarks and boundaries.
      <input className="input mt-2 block w-full" type="file" accept=".kml,.kmz" onChange={e => void load(e.target.files?.[0])} />
    </label>
    {message && <p role="alert">{message}</p>}
    {!!shapes.length && <>
      <label className="block text-sm">Highlight geometry<select className="input ml-2" value={selected} onChange={e => setSelected(Number(e.target.value))}>
        <option value={-1}>All ({shapes.length})</option>{shapes.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
      </select></label>
      <canvas className="card w-full bg-white" ref={canvas} width={800} height={400} aria-label="Longitude and latitude plot of the uploaded geometries" />
      {shapes[selected] && <p className="text-sm">{shapes[selected].points.length} coordinates · first longitude, latitude {shapes[selected].points[0].join(", ")}</p>}
    </>}
  </section>;
}
