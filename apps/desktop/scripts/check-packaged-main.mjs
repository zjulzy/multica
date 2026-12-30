// Run with ELECTRON_RUN_AS_NODE=1 and the packaged Multica.exe.
// Load both the entry and the lazy primary bundle. Stub Electron and never
// resolve app.whenReady(), so no windows, protocol changes or daemons run.
import assert from "node:assert/strict";
import path from "node:path";
import Module, { createRequire } from "node:module";

const requireFromArchive = createRequire(import.meta.url);

assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1");
const archive = path.join(path.dirname(process.execPath), "resources", "app.asar");
const manifest = requireFromArchive(path.join(archive, "package.json"));
let lockChecked = false;
let primaryLoaded = false;
const app = {
  isPackaged: true,
  getVersion: () => manifest.version,
  getName: () => manifest.productName,
  whenReady() {
    primaryLoaded = true;
    return new Promise(() => {});
  },
  setName() {},
  setAsDefaultProtocolClient() {},
  requestSingleInstanceLock() {
    lockChecked = true;
    return true;
  },
  quit() {},
  on() {},
};
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === "electron") return { app };
  return load.call(this, id, ...args);
};
try {
  requireFromArchive(path.join(archive, manifest.main));
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(lockChecked, "Main process did not reach the single-instance check");
  assert.ok(primaryLoaded, "Primary bundle did not reach app.whenReady");
  console.log("Packaged main process initialized:", manifest.version);
} finally {
  Module._load = load;
}
