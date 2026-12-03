// Photos the wearer sends from their phone for Claude to look at. The glasses'
// camera is closed to web apps, so a photo taken with the glasses (or the phone)
// is uploaded from the phone page at /photo and picked up on the glasses with 📷.
// Each photo is one JSON file; latest.json points at the newest few.
import { randomBytes } from "node:crypto";
import { createFiles, NotFound } from "./apps.js";

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // Claude API limit per image
export const PHOTO_ID_RE = /^p[a-z0-9]{6,30}$/;
const KEEP = 5;

export function createPhotoStore({ dir }) {
  return new PhotoStore(createFiles({ prefix: "photos/", dir }));
}

export class PhotoStore {
  constructor(files) {
    this.files = files;
  }

  async #readJson(name) {
    try {
      return JSON.parse(await this.files.read(name));
    } catch (err) {
      if (err instanceof NotFound) return null;
      throw err;
    }
  }

  // Newest photo: { id, at, question } or null.
  async latest() {
    const meta = await this.#readJson("latest.json");
    return meta ? { id: meta.id, at: meta.at, question: meta.question || "" } : null;
  }

  // { mediaType, data } (base64) or null when the photo is gone.
  async load(id) {
    if (!PHOTO_ID_RE.test(id)) return null;
    const photo = await this.#readJson(`${id}.json`);
    return photo && photo.data ? { mediaType: photo.mediaType, data: photo.data } : null;
  }

  async save({ mediaType, data, question }) {
    const id = `p${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
    const at = new Date().toISOString();
    await this.files.write(`${id}.json`, JSON.stringify({ id, at, mediaType, data }));

    const old = await this.#readJson("latest.json");
    const recent = [id, ...(Array.isArray(old?.recent) ? old.recent : [])];
    await this.files.write("latest.json", JSON.stringify({ id, at, question, recent: recent.slice(0, KEEP) }));
    // Only the newest few are kept; older photos are deleted.
    for (const gone of recent.slice(KEEP)) {
      if (PHOTO_ID_RE.test(gone)) await this.files.remove(`${gone}.json`).catch(() => {});
    }
    return { id, at, question };
  }
}
