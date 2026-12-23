/** What DeployPilot knows about one application on one server. Passwords are never part of it. */
export interface Profile {
  id: string;
  name: string;
  environment: "production" | "staging" | "test";
  host: string;
  port: number;
  user: string;
  /** Path of a private key on this computer; empty uses the ssh agent and the ssh configuration. */
  keyPath: string;
  /** Folder on the server, absolute or starting with ~/ */
  dir: string;
  composeFile: string;
  /** Address that must answer after a deployment; empty for none. */
  healthUrl: string;
  /** Port that must accept a connection; 0 for none. */
  healthPort: number;
  /** Who asks: this computer, or the server itself for services that are not reachable from outside. */
  healthFrom: "here" | "server";
  healthTries: number;
}

/** A problem that the page can translate: key plus values. */
export class AppError extends Error {
  key: string;
  args: Record<string, string>;
  status: number;
  constructor(key: string, args: Record<string, string> = {}, status = 400) {
    super(key);
    this.key = key;
    this.args = args;
    this.status = status;
  }
}

const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.:_-]{0,251}[A-Za-z0-9])?$/;
const USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
// The same characters Docker allows in a tag.
const TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

function text(value: unknown, field: string, max = 300): string {
  if (typeof value !== "string" || value.length > max || CONTROL.test(value)) throw new AppError("error.field", { field });
  return value.trim();
}
function whole(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new AppError("error.number", { field, min: String(min), max: String(max) });
  return value;
}
function match(value: string, pattern: RegExp, field: string): string {
  if (!pattern.test(value)) throw new AppError("error.field", { field });
  return value;
}

export const isTag = (value: string): boolean => TAG.test(value);
export function checkTag(value: unknown): string {
  const tag = typeof value === "string" ? value.trim() : "";
  if (!isTag(tag)) throw new AppError("error.tag");
  return tag;
}

export function checkUrl(value: string, field: string): string {
  if (value === "") return "";
  let url: URL;
  try { url = new URL(value); } catch { throw new AppError("error.url"); }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) throw new AppError("error.url", { field });
  return url.href;
}

/** Builds a clean profile from untrusted input; unknown fields are dropped. */
export function checkProfile(input: unknown): Profile {
  if (!input || typeof input !== "object") throw new AppError("error.request");
  const p = input as Record<string, unknown>;
  const name = text(p.name, "name", 80);
  if (!name) throw new AppError("error.name");
  if (p.environment !== "production" && p.environment !== "staging" && p.environment !== "test") throw new AppError("error.field", { field: "environment" });
  if (p.healthFrom !== "here" && p.healthFrom !== "server") throw new AppError("error.field", { field: "healthFrom" });
  const keyPath = text(p.keyPath, "keyPath");
  const dir = text(p.dir, "dir");
  if (!/^(\/|~\/)[^/]/.test(dir) || dir.split("/").includes("..")) throw new AppError("error.dir");
  return {
    id: match(text(p.id, "id"), /^[A-Za-z0-9-]{1,40}$/, "id"),
    name,
    environment: p.environment,
    host: match(text(p.host, "host"), HOST, "host"),
    port: whole(p.port, "port", 1, 65535),
    user: match(text(p.user, "user"), USER, "user"),
    keyPath,
    dir: dir.replace(/\/+$/, ""),
    composeFile: match(text(p.composeFile, "composeFile"), FILE, "composeFile"),
    healthUrl: checkUrl(text(p.healthUrl, "healthUrl", 500), "healthUrl"),
    healthPort: whole(p.healthPort, "healthPort", 0, 65535),
    healthFrom: p.healthFrom,
    healthTries: whole(p.healthTries, "healthTries", 1, 100),
  };
}
