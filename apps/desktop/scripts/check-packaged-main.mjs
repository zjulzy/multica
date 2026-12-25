// Run with ELECTRON_RUN_AS_NODE=1 and the packaged Multica.exe.
// Load the real archive, stopping at the single-instance check before any
// window, protocol registration or daemon startup can affect the user.
import assert from "node:assert/strict";
import path from "node:path";
import Module, { createRequire } from "node:module";

const requireFromArchive = createRequire(import.meta.url);

assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1");
const archive = path.join(path.dirname(process.execPath), "resources", "app.asar");
const manifest = requireFromArchive(path.join(archive, "package.json"));
let lockChecked = false;
const app = {
  isPackaged: true,
  getVersion: () => manifest.version,
  getName: () => manifest.productName,
  whenReady: () => new Promise(() => {}),
  setName() {},
  setAsDefaultProtocolClient() {},
  requestSingleInstanceLock() {
    lockChecked = true;
    return false;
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
  assert.ok(lockChecked, "Main process did not reach the single-instance check");
  console.log("Packaged main process initialized:", manifest.version);
} finally {
  Module._load = load;
}
