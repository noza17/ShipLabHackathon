#!/usr/bin/env node
/**
 * Convert character_names_motif_hp_2026.csv into src/data/characters.json.
 * Usage:
 *   node scripts/build-characters.mjs [path/to/character_names_motif_hp_2026.csv]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const defaultCsvPath =
  "/home/selius_lab/Downloads/New Folder/ai_individual_2026_unpacked/character_names_motif_hp_2026.csv";
const csvPath = process.argv[2] ? path.resolve(process.argv[2]) : defaultCsvPath;
const outPath = path.join(projectRoot, "src", "data", "characters.json");

const VALID_TIERS = new Set(["コモン", "レア", "エピック", "レジェンダリー"]);

function parseCsvLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

if (!fs.existsSync(csvPath)) {
  console.error(`CSV file not found: ${csvPath}`);
  process.exit(1);
}

const raw = fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "");
const lines = raw
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line.length > 0);

if (lines.length < 2) {
  console.error("CSV appears empty.");
  process.exit(1);
}

const header = parseCsvLine(lines[0]);
const expectedHeader = ["id", "name", "motif", "hp", "tier", "image"];
for (const col of expectedHeader) {
  if (!header.includes(col)) {
    console.error(`Missing required CSV column "${col}". Header: ${header.join(", ")}`);
    process.exit(1);
  }
}

const colIdx = Object.fromEntries(header.map((name, idx) => [name, idx]));
const seenIds = new Set();
const characters = [];

for (let i = 1; i < lines.length; i += 1) {
  const cols = parseCsvLine(lines[i]);
  const id = Number.parseInt(cols[colIdx.id], 10);
  const name = (cols[colIdx.name] ?? "").trim();
  const motif = (cols[colIdx.motif] ?? "").trim();
  const hp = Number.parseInt(cols[colIdx.hp], 10);
  const tier = (cols[colIdx.tier] ?? "").trim();
  const image = (cols[colIdx.image] ?? "").trim();

  if (!Number.isInteger(id) || id <= 0 || seenIds.has(id)) {
    throw new Error(`Invalid or duplicate id at line ${i + 1}: ${cols[colIdx.id]}`);
  }
  if (!name || !motif || !image) {
    throw new Error(`Missing required text field at line ${i + 1}`);
  }
  if (!Number.isInteger(hp) || hp <= 0) {
    throw new Error(`Invalid hp at line ${i + 1}: ${cols[colIdx.hp]}`);
  }
  if (!VALID_TIERS.has(tier)) {
    throw new Error(`Invalid tier at line ${i + 1}: ${tier}`);
  }

  seenIds.add(id);
  characters.push({ id, name, motif, hp, tier, image });
}

characters.sort((a, b) => a.id - b.id);

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(characters), "utf8");

const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(`Generated ${outPath}: ${characters.length} characters (${sizeKb} KB)`);
