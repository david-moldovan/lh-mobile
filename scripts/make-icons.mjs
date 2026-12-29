// Regenerate the desktop and PWA icon sets from the flat design source
// (build/icon-flat.svg — rounded squircle with baked transparency).
//
//   build/icon.ico  — Windows (.ico with 16/24/32/48/64/128/256 PNG entries)
//   build/icon.png  — Linux (512×512; AppImage/deb/desktop entry)
//   build/icon.icns — macOS fallback & x64 (16→1024 PNG entries)
//   public/icons/   — PWA + Apple Home Screen (180/192/512 PNGs)
//
// macOS 26+ Liquid Glass comes from build/icon.icon (Icon Composer document),
// compiled by actool at package time into Assets.car; scripts/after-pack.cjs
// swaps in build/icon.icns as the full-res pre-Tahoe fallback.
//
// Renders each size DIRECTLY from the SVG (resvg) — sharper squircle
// edges than downsampling a raster. Small sizes (<= 32px) omit the faded
// side branches for legibility. Committed outputs; rerun only when the
// design changes: `node scripts/make-icons.mjs`.
import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const svgFull = readFileSync(path.join(root, "build", "icon-flat.svg"), "utf8");
const svgSmall = svgFull.replace(/<g id="side-branches">[\s\S]*?<\/g>/, "");

const render = (size) => {
	const src = size <= 32 ? svgSmall : svgFull;
	return new Resvg(src, { fitTo: { mode: "width", value: size } }).render(size, size).asPng();
};

// ---- build/icon.ico: ICONDIR + PNG entries ------------------------------
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const pngs = ICO_SIZES.map(render);
// Header (6) + one 16-byte directory entry per image, then the PNGs.
const header = Buffer.alloc(6 + ICO_SIZES.length * 16);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(ICO_SIZES.length, 4);
let offset = header.length;
ICO_SIZES.forEach((size, i) => {
	const e = 6 + i * 16;
	header.writeUInt8(size === 256 ? 0 : size, e); // 0 encodes 256
	header.writeUInt8(size === 256 ? 0 : size, e + 1);
	header.writeUInt8(0, e + 2); // colors
	header.writeUInt8(0, e + 3); // reserved
	header.writeUInt16LE(1, e + 4); // planes
	header.writeUInt16LE(32, e + 6); // bpp
	header.writeUInt32LE(pngs[i].length, e + 8);
	header.writeUInt32LE(offset, e + 12);
	offset += pngs[i].length;
});
const ico = Buffer.concat([header, ...pngs]);
writeFileSync(path.join(root, "build", "icon.ico"), ico);
console.log(`build/icon.ico  ${ICO_SIZES.join("/")} — ${(ico.length / 1024).toFixed(1)} KB`);

// ---- build/icon.icns: Apple Icon Image with PNG entries -----------------
const ICNS_ENTRIES = [
	["icp4", 16],
	["icp5", 32],
	["ic11", 32],
	["icp6", 64],
	["ic12", 64],
	["ic07", 128],
	["ic08", 256],
	["ic13", 256],
	["ic09", 512],
	["ic14", 512],
	["ic10", 1024],
];
const icnsCache = new Map();
const icnsChunks = ICNS_ENTRIES.map(([type, size]) => {
	let data = icnsCache.get(size);
	if (!data) {
		data = render(size);
		icnsCache.set(size, data);
	}
	const chunk = Buffer.alloc(8 + data.length);
	chunk.write(type, 0, 4, "ascii");
	chunk.writeUInt32BE(chunk.length, 4);
	data.copy(chunk, 8);
	return chunk;
});
const icnsTotal = 8 + icnsChunks.reduce((sum, c) => sum + c.length, 0);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write("icns", 0, 4, "ascii");
icnsHeader.writeUInt32BE(icnsTotal, 4);
const icns = Buffer.concat([icnsHeader, ...icnsChunks]);
writeFileSync(path.join(root, "build", "icon.icns"), icns);
console.log(`build/icon.icns 16→1024 — ${(icns.length / 1024).toFixed(1)} KB`);

// ---- build/icon.png: the Linux icon -------------------------------------
const png512 = icnsCache.get(512) ?? render(512);
writeFileSync(path.join(root, "build", "icon.png"), png512);
console.log(`build/icon.png  512×512 — ${(png512.length / 1024).toFixed(1)} KB`);

// ---- public/icons/: PWA + Apple Home Screen icons -----------------------
const pwaDir = path.join(root, "public", "icons");
mkdirSync(pwaDir, { recursive: true });
const png192 = render(192);
writeFileSync(path.join(pwaDir, "icon-192.png"), png192);
console.log(`public/icons/icon-192.png  192×192 — ${(png192.length / 1024).toFixed(1)} KB`);
writeFileSync(path.join(pwaDir, "icon-512.png"), png512);
console.log(`public/icons/icon-512.png  512×512 — ${(png512.length / 1024).toFixed(1)} KB`);
const apple180 = render(180);
writeFileSync(path.join(pwaDir, "apple-touch-icon.png"), apple180);
console.log(`public/icons/apple-touch-icon.png  180×180 — ${(apple180.length / 1024).toFixed(1)} KB`);
