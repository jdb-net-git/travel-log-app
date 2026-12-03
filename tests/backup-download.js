var fs = require("fs");
var path = require("path");
var vm = require("vm");

var clicks = [];
var timeouts = [];
var revoked = [];
var nodes = [];

function createNode(tag) {
  return {
    tag: tag,
    className: "",
    innerHTML: "",
    href: "",
    download: "",
    parentNode: null,
    children: [],
    appendChild: function (child) {
      child.parentNode = this;
      this.children.push(child);
    },
    removeChild: function (child) {
      child.parentNode = null;
    },
    click: function () {
      clicks.push(this);
    }
  };
}

var body = createNode("body");
var documentStub = {
  addEventListener: function () {},
  querySelector: function (selector) {
    if (selector !== ".modal-backdrop") return null;
    for (var i = 0; i < body.children.length; i += 1) {
      if (body.children[i].className === "modal-backdrop") return body.children[i];
    }
    return null;
  },
  createElement: function (tag) {
    var node = createNode(tag);
    nodes.push(node);
    return node;
  },
  body: body
};

var hooks = {};
var sandbox = {
  console: console,
  Date: Date,
  Math: Math,
  Number: Number,
  String: String,
  JSON: JSON,
  Object: Object,
  Array: Array,
  Promise: Promise,
  RegExp: RegExp,
  setTimeout: function (fn, ms) {
    timeouts.push(ms);
    return 0;
  },
  navigator: { userActivation: { isActive: false } },
  document: documentStub,
  URL: {
    createObjectURL: function () { return "blob:backup"; },
    revokeObjectURL: function () { revoked.push(true); }
  },
  TRAVEL_LOG_TEST_HOOKS: hooks,
  localStorage: {
    getItem: function () { return null; },
    setItem: function () {},
    removeItem: function () {}
  }
};
sandbox.window = sandbox;

var source = fs.readFileSync(path.join(__dirname, "..", "travel-log.js"), "utf8");
source = source.replace(
  "})();",
  "if (typeof TRAVEL_LOG_TEST_HOOKS !== \"undefined\" && TRAVEL_LOG_TEST_HOOKS) {\n" +
    "  TRAVEL_LOG_TEST_HOOKS.deliverDownload = deliverDownload;\n" +
    "  TRAVEL_LOG_TEST_HOOKS.saveReadyDownload = saveReadyDownload;\n" +
    "}\n})();"
);

vm.createContext(sandbox);
vm.runInContext(source, sandbox);

var failures = 0;
function assert(condition, message) {
  if (!condition) {
    failures += 1;
    console.error("FAIL: " + message);
  } else {
    console.log("ok: " + message);
  }
}

var blob = { size: 12 };
sandbox.navigator.userActivation.isActive = false;
clicks.length = 0;
hooks.deliverDownload(blob, "travel-log-backup.json.gz");
var modal = documentStub.querySelector(".modal-backdrop");
assert(clicks.length === 0, "an expired gesture does not auto-download, clicks=" + clicks.length);
assert(sandbox.pendingDownloadBlob === blob, "the ready file is kept for an explicit save");
assert(modal && modal.innerHTML.indexOf("save-ready-download") !== -1, "a Save Backup button is shown");
assert(revoked.length === 0, "the blob URL is not revoked before a save");

clicks.length = 0;
timeouts.length = 0;
hooks.saveReadyDownload();
assert(clicks.length === 1 && clicks[0].download === "travel-log-backup.json.gz", "Save Backup downloads on the new tap");
assert(timeouts.indexOf(60000) !== -1, "the blob URL stays alive long enough for a large file, timeouts=" + timeouts.join(","));
assert(revoked.length === 0, "revoke waits for the delayed cleanup");

clicks.length = 0;
timeouts.length = 0;
sandbox.navigator.userActivation.isActive = true;
hooks.deliverDownload({ size: 4 }, "travel-log-backup.json");
assert(clicks.length === 1 && clicks[0].download === "travel-log-backup.json", "a live gesture still downloads immediately");
assert(!sandbox.pendingDownloadBlob, "an immediate download is not left pending");

sandbox.navigator.userActivation = undefined;
clicks.length = 0;
hooks.deliverDownload({ size: 1 }, "plain.json");
assert(clicks.length === 1, "browsers without userActivation still download");

if (failures) {
  console.error(failures + " failed");
  process.exit(1);
}
console.log("all passed");
