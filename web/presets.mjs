// The three one-click scenarios. Only inputs live here: every plan on screen is computed in the visitor's browser.
import { readFileSync } from 'node:fs';
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));

const EN = {
  'KLP-18': 'Press Die', 'DSK-11': 'Brake Disc Pallet', 'STR-90': 'Styrofoam Pallet', 'JNR-29': 'Generator Body', 'AMB-KT': 'Cardboard Packaging Bale',
  'BUR-IPL': 'Yarn Bobbin Pallet (Bursa)', 'IST-MBL': 'Office Furniture (Istanbul)', 'IZM-MKN': 'CNC Machine (Izmir)', 'IZM-KOL': 'Spare Parts Box (Izmir)',
  'IST-EVG': 'Housewares Box (Istanbul)', 'BUR-OTO': 'Automotive Parts Pallet (Bursa)', 'IZM-TKS': 'Textile Bale (Izmir)', 'IST-KLM': 'A/C Indoor Unit Pallet (Istanbul)',
  'CER-TIL': 'Ceramic Tile Pallet', 'SAN-WSH': 'Washbasin Box', 'FOD-OIL': 'Olive Oil Pallet', 'FOD-FIG': 'Dried Fig Box', 'CHM-PNT': 'Paint Drum Pallet',
  'CHM-IBC': 'IBC Tank, Cleaning Agent', 'APP-WM9': 'Washing Machine 9 kg', 'TXT-BAL': 'Textile Bale', 'FRN-WRD': 'Flat-pack Wardrobe Box',
};
const SETS = [['heavy', '../scenarios/dev/dev_02_gebze_agir_metal_hafif_ambalaj.json'], ['lifo', '../scenarios/dev/dev_03_istanbul_bursa_izmir_parsiyel.json'], ['mixed', './scenarios/mixed_eu_export.json']];

export const presets = () => SETS.map(([id, path]) => {
  const manifest = read(path), names = {};
  for (const it of manifest.items) { if (!EN[it.sku]) throw new Error(`no English name for ${it.sku}`); names[it.sku] = { en: EN[it.sku], tr: it.name }; }
  return { id, manifest, names };
});
