import fs from "fs";
import path from "path";
import type { SnapshotData } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const LATEST_PATH = path.join(DATA_DIR, "latest.json");
const HISTORY_DIR = path.join(DATA_DIR, "history");

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function readJsonFile(filePath: string): SnapshotData | null {
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as SnapshotData;
  } catch {
    return null;
  }
}

export function getLatestData(): SnapshotData | null {
  return readJsonFile(LATEST_PATH);
}

export function getArchiveDates(): string[] {
  try {
    if (!fs.existsSync(HISTORY_DIR)) {
      return [];
    }
    return fs
      .readdirSync(HISTORY_DIR)
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .map((name) => name.replace(/\.json$/, ""))
      .sort((a, b) => b.localeCompare(a));
  } catch {
    return [];
  }
}

export function getArchiveData(date: string): SnapshotData | null {
  if (!DATE_PATTERN.test(date)) {
    return null;
  }
  const filePath = path.join(HISTORY_DIR, `${date}.json`);
  return readJsonFile(filePath);
}
