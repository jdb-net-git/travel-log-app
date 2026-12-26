var fs = require("fs");
var path = require("path");
var vm = require("vm");

var failures = 0;

function assert(condition, message) {
  if (!condition) {
    failures += 1;
    console.error("FAIL: " + message);
  } else {
    console.log("ok: " + message);
  }
}

function entry(id, description, trip) {
  return {
    id: id,
    trip: trip || "Alaska Trip",
    date: "2027-04-08",
    time: "",
    location: "Seattle",
    description: description,
    notes: "",
    attachments: [],
    links: []
  };
}

function ticket(name) {
  return {
    attachments: [{
      id: "file-" + name,
      name: name,
      type: "application/pdf",
      size: 4,
      addedAt: "",
      dataUrl: "data:application/pdf;base64,YQ=="
    }],
    links: [{ id: "link-" + name, label: name, url: "https://example.com/" + name }]
  };
}

function later(fn) {
  Promise.resolve().then(fn);
}

function seedLocal(items, updatedAt) {
  var storageKey = "travel-log-entries-v1";
  var store = {};
  store[storageKey] = JSON.stringify(items);
  store[storageKey + "-trips"] = "{}";
  store[storageKey + "-settings"] = JSON.stringify({ descriptionSearchMethod: "chatgpt" });
  store[storageKey + "-meta"] = JSON.stringify({ updatedAt: updatedAt });
  return store;
}

function loadApp(options) {
  var storageKey = "travel-log-entries-v1";
  var storage = Object.assign({}, options.storage || {});
  var listeners = {};
  var container = { innerHTML: "" };
  var modals = [];
  var idbRecord = options.idbRecord || null;
  var heldWrites = [];
  var activeWrites = 0;
  var maxActiveWrites = 0;
  var quotaTrips = !!options.quotaTrips;
  var tripsWrites = 0;

  var requestDb = {
    objectStoreNames: { contains: function () { return true; } },
    close: function () {},
    transaction: function () {
      var tx = { oncomplete: null, onerror: null, onabort: null };
      var wrapper = {
        objectStore: function () {
          return {
            get: function () {
              var getReq = { result: idbRecord, onsuccess: null, onerror: null };
              later(function () {
                if (options.failReads) {
                  if (getReq.onerror) getReq.onerror();
                  if (tx.onabort) tx.onabort();
                  return;
                }
                if (getReq.onsuccess) getReq.onsuccess();
                if (tx.oncomplete) tx.oncomplete();
              });
              return getReq;
            },
            put: function (value) {
              activeWrites += 1;
              if (activeWrites > maxActiveWrites) maxActiveWrites = activeWrites;
              function finish() {
                idbRecord = value;
                activeWrites -= 1;
                if (tx.oncomplete) tx.oncomplete();
              }
              if (options.holdWrites) heldWrites.push(finish);
              else later(finish);
              return { onerror: null };
            }
          };
        }
      };
      Object.defineProperty(wrapper, "oncomplete", {
        get: function () { return tx.oncomplete; },
        set: function (fn) { tx.oncomplete = fn; }
      });
      Object.defineProperty(wrapper, "onerror", {
        get: function () { return tx.onerror; },
        set: function (fn) { tx.onerror = fn; }
      });
      Object.defineProperty(wrapper, "onabort", {
        get: function () { return tx.onabort; },
        set: function (fn) { tx.onabort = fn; }
      });
      return wrapper;
    }
  };

  var sandbox = {
    console: console,
    Intl: Intl,
    Date: Date,
    Number: Number,
    String: String,
    Math: Math,
    JSON: JSON,
    Object: Object,
    Array: Array,
    Promise: Promise,
    Uint8Array: Uint8Array,
    TextDecoder: TextDecoder,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    TRAVEL_LOG_TEST_HOOKS: {},
    navigator: options.navigator || {},
    localStorage: {
      getItem: function (key) {
        return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null;
      },
      setItem: function (key, value) {
        if (quotaTrips && key === storageKey + "-trips") {
          tripsWrites += 1;
          throw new Error("quota");
        }
        storage[key] = String(value);
      },
      removeItem: function (key) {
        delete storage[key];
      }
    },
    indexedDB: {
      open: function () {
        var request = { result: requestDb, onsuccess: null, onerror: null, onupgradeneeded: null };
        later(function () {
          if (options.failOpen) {
            if (request.onerror) request.onerror();
            return;
          }
          if (request.onsuccess) request.onsuccess();
        });
        return request;
      }
    },
    document: {
      addEventListener: function (name, fn) {
        listeners[name] = listeners[name] || [];
        listeners[name].push(fn);
      },
      querySelector: function (selector) {
        if (selector === ".trips") return container;
        if (selector === '[type="search"]') return { value: "", addEventListener: function () {} };
        if (selector === ".modal-backdrop") return modals[0] || null;
        return null;
      },
      createElement: function () {
        return { className: "", innerHTML: "", click: function () {} };
      },
      body: {
        appendChild: function (node) { modals.unshift(node); },
        removeChild: function () { modals.shift(); }
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "travel-log.js"), "utf8"), sandbox, { filename: "travel-log.js" });

  function fire(name, event) {
    (listeners[name] || []).forEach(function (fn) { fn(event); });
  }

  function waitReady() {
    return new Promise(function (resolve, reject) {
      var tries = 0;
      function tick() {
        if (sandbox.TRAVEL_LOG_TEST_HOOKS.isReady()) {
          resolve();
          return;
        }
        tries += 1;
        if (tries > 40) {
          reject(new Error("storage did not become ready"));
          return;
        }
        setTimeout(tick, 5);
      }
      tick();
    });
  }

  function click(action) {
    fire("click", {
      preventDefault: function () {},
      target: {
        className: "",
        closest: function (selector) {
          if (selector !== "[data-action]") return null;
          return {
            getAttribute: function (name) {
              return name === "data-action" ? action : "";
            }
          };
        }
      }
    });
  }

  return {
    api: sandbox.TRAVEL_LOG_TEST_HOOKS,
    sandbox: sandbox,
    storage: storage,
    storageKey: storageKey,
    container: container,
    modals: modals,
    fire: fire,
    click: click,
    waitReady: waitReady,
    heldWrites: heldWrites,
    stats: function () {
      return { maxActiveWrites: maxActiveWrites, idbRecord: idbRecord };
    }
  };
}

function descriptions(app) {
  var raw = app.storage[app.storageKey];
  if (!raw) return [];
  return JSON.parse(raw).map(function (item) { return item.description; });
}

function updatedAt(app) {
  var raw = app.storage[app.storageKey + "-meta"];
  if (!raw) return 0;
  return JSON.parse(raw).updatedAt;
}

function memoryDescriptions(app) {
  return app.api.entries().map(function (item) { return item.description; });
}

function waitFor(check) {
  return new Promise(function (resolve, reject) {
    var tries = 0;
    function tick() {
      if (check()) {
        resolve();
        return;
      }
      tries += 1;
      if (tries > 40) {
        reject(new Error("timed out"));
        return;
      }
      setTimeout(tick, 5);
    }
    tick();
  });
}

var pure = loadApp({
  navigator: { userActivation: { isActive: false } }
});
var spain = entry("spain-1", "Arrive", "Spain 2027 Trip");
var alaska = entry("alaska-1", "Board Ship", "Alaska Trip");
pure.api.setState([spain, alaska], {
  "Spain 2027 Trip": ticket("spain-ticket.pdf"),
  "Alaska Trip": ticket("alaska-ticket.pdf"),
  "Italy Trip": ticket("italy-ticket.pdf"),
  "Empty Trip": { attachments: [], links: [] }
});
var visible = pure.api.tripNamesForRender([spain, alaska], false);
assert(visible.indexOf("Italy Trip") !== -1, "trip files stay visible after the last event is gone, got " + visible.join(", "));
assert(visible.indexOf("Empty Trip") === -1, "a trip with no files stays hidden");
assert(visible.filter(function (name) { return name === "Spain 2027 Trip"; }).length === 1, "a trip with events and files is not listed twice");
assert(pure.api.tripNamesForRender([spain], true).indexOf("Italy Trip") === -1, "search hides file-only trips");
assert(pure.api.knownTripNames().indexOf("Italy Trip") !== -1, "backup and event pickers list the file-only trip");

pure.api.setState([
  entry("a", "One", "Spain"),
  entry("b", "Two", "spain")
], {
  Spain: ticket("spain-a.pdf"),
  spain: ticket("spain-b.pdf")
});
var scoped = pure.api.scopeDataForTrip("spain");
assert(scoped.entries.length === 2, "single-trip backup includes events that differ only by case, got " + scoped.entries.length);
assert(Object.keys(scoped.tripResources).length === 2, "single-trip backup includes both case variants of trip files");
pure.api.applyRenamedTripResources("Spain", "spain", ticket("added.pdf").attachments, ticket("added.pdf").links);
var renamed = pure.api.tripResources();
assert(!Object.prototype.hasOwnProperty.call(renamed, "Spain"), "rename removes the old trip file record");
assert(renamed.spain.attachments.length === 2, "rename onto an existing trip keeps both attachment sets, got " + renamed.spain.attachments.length);
assert(renamed.spain.links.length === 2, "rename onto an existing trip keeps both link sets, got " + renamed.spain.links.length);
pure.api.applyRenamedTripResources("spain", "spain", [], []);
assert(pure.api.tripResources().spain.attachments.length === 0, "saving a trip under the same name replaces its own files");
assert(pure.api.formatDate("2026-13-05") === "Invalid date", "an impossible date renders as Invalid date");
assert(pure.api.formatTime("nope") === "", "a non-numeric time renders blank");
var grouped = pure.api.groupByTrip([entry("c", "Odd", "constructor")]);
assert(grouped.length === 1 && grouped[0][0] === "constructor", "a trip named constructor still groups");
pure.api.deliverDownload({ size: 1 }, "travel-log-backup-test.json.gz");
assert(pure.api.pendingDownloadFilename() === "travel-log-backup-test.json.gz", "an expired download gesture keeps the backup file");
assert(pure.modals.length && pure.modals[0].innerHTML.indexOf("Save Backup") !== -1, "Backup Ready offers Save Backup");

var placeSandbox = {
  console: console,
  URLSearchParams: URLSearchParams,
  Intl: Intl,
  Date: Date,
  Number: Number,
  String: String,
  JSON: JSON,
  Object: Object,
  Array: Array,
  Promise: Promise,
  location: { search: "?location=Seattle" },
  document: { addEventListener: function () {}, getElementById: function () { return null; } },
  __TRAVEL_LOG_PLACE_TEST__: {}
};
placeSandbox.window = placeSandbox;
placeSandbox.globalThis = placeSandbox;
vm.createContext(placeSandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "place.js"), "utf8"), placeSandbox, { filename: "place.js" });
var place = placeSandbox.__TRAVEL_LOG_PLACE_TEST__;
var newerLocal = place.chooseDashboardEntries(
  { entries: [entry("local", "Newer local")], updatedAt: 50 },
  { entries: [entry("old", "Older database")], updatedAt: 10 }
);
assert(newerLocal.length === 1 && newerLocal[0].description === "Newer local", "destination page prefers a newer local save over an older database copy");
var newerEmpty = place.chooseDashboardEntries(
  { entries: [entry("local", "Older local")], updatedAt: 10 },
  { entries: [], updatedAt: 50 }
);
assert(newerEmpty.length === 0, "destination page keeps an empty database snapshot when it is newer");
assert(place.formatDate("2026-13-05") === "Invalid date", "destination page renders an impossible date without throwing");

var stored = [entry("a", "Fly to Seattle"), entry("b", "Ship boarding pass")];
var queued = loadApp({
  storage: seedLocal([entry("a", "Fly to Seattle")], 1000),
  idbRecord: {
    id: "travel-log-entries-v1",
    entries: stored,
    tripResources: {},
    appSettings: { descriptionSearchMethod: "chatgpt" },
    updatedAt: 5000
  }
});

var failedWithLocal = loadApp({
  failOpen: true,
  storage: seedLocal([entry("a", "Fly to Seattle")], 1000)
});

var failedEmpty = loadApp({ failOpen: true });

var corruptTripsStore = seedLocal([entry("keep", "Keep this trip")], 1000);
corruptTripsStore["travel-log-entries-v1-trips"] = "{not json";
var corruptTrips = loadApp({
  storage: corruptTripsStore,
  idbRecord: null
});

var corruptSettingsStore = seedLocal([entry("keep-settings", "Keep settings trip")], 1000);
corruptSettingsStore["travel-log-entries-v1-settings"] = "{bad";
var corruptSettings = loadApp({
  storage: corruptSettingsStore,
  idbRecord: null
});

var corruptTripsFailedIdbStore = seedLocal([entry("keep-idb", "Keep after failed read")], 1000);
corruptTripsFailedIdbStore["travel-log-entries-v1-trips"] = "{not json";
var corruptTripsFailedIdb = loadApp({
  failReads: true,
  storage: corruptTripsFailedIdbStore
});

var redraw = loadApp({
  storage: seedLocal([entry("a", "Fly to Seattle")], 1000),
  idbRecord: {
    id: "travel-log-entries-v1",
    entries: [entry("a", "Fly to Seattle")],
    tripResources: {},
    appSettings: { descriptionSearchMethod: "chatgpt" },
    updatedAt: 1000
  }
});

var overlap = loadApp({
  holdWrites: true,
  storage: seedLocal([entry("a", "Fly to Seattle")], 1000),
  idbRecord: {
    id: "travel-log-entries-v1",
    entries: [entry("a", "Fly to Seattle")],
    tripResources: {},
    appSettings: { descriptionSearchMethod: "chatgpt" },
    updatedAt: 5000
  }
});

var quota = loadApp({
  quotaTrips: true,
  storage: seedLocal([entry("a", "Fly to Seattle")], 1000),
  idbRecord: {
    id: "travel-log-entries-v1",
    entries: [entry("a", "Fly to Seattle")],
    tripResources: {},
    appSettings: { descriptionSearchMethod: "chatgpt" },
    updatedAt: 5000
  }
});

var restore = loadApp({
  holdWrites: true,
  storage: seedLocal([entry("a", "Original event")], 1000),
  idbRecord: {
    id: "travel-log-entries-v1",
    entries: [entry("a", "Original event")],
    tripResources: {},
    appSettings: { descriptionSearchMethod: "chatgpt" },
    updatedAt: 5000
  }
});

queued.sandbox.pendingImportFileText = "2027-04-09 | Location: Juneau | Description: Early Import Event\n";
queued.fire("DOMContentLoaded");
queued.click("import-file-add");
assert(queued.container.innerHTML.indexOf("Early Import Event") === -1, "an import started before storage loads must not render yet");

failedWithLocal.sandbox.pendingImportFileText = "2027-04-09 | Location: Juneau | Description: Early Import Event\n";
failedWithLocal.fire("DOMContentLoaded");
failedWithLocal.click("import-file-add");

failedEmpty.fire("DOMContentLoaded");
corruptTrips.fire("DOMContentLoaded");
corruptSettings.fire("DOMContentLoaded");
corruptTripsFailedIdb.fire("DOMContentLoaded");
redraw.fire("DOMContentLoaded");
overlap.fire("DOMContentLoaded");
quota.fire("DOMContentLoaded");
restore.fire("DOMContentLoaded");

Promise.all([
  queued.waitReady(),
  failedWithLocal.waitReady(),
  failedEmpty.waitReady(),
  corruptTrips.waitReady(),
  corruptSettings.waitReady(),
  corruptTripsFailedIdb.waitReady(),
  redraw.waitReady(),
  overlap.waitReady(),
  quota.waitReady(),
  restore.waitReady()
]).then(function () {
  assert(descriptions(queued).indexOf("Early Import Event") !== -1, "pre-load import is saved, got " + descriptions(queued).join(" | "));
  assert(descriptions(queued).indexOf("Ship boarding pass") !== -1, "pre-load import is applied onto the stored snapshot, got " + descriptions(queued).join(" | "));
  assert(descriptions(queued).indexOf("Fly to Seattle") !== -1, "stored events stay when an import was waiting, got " + descriptions(queued).join(" | "));

  assert(descriptions(failedWithLocal).join("|") === "Fly to Seattle", "a failed load does not replace saved trips, got " + descriptions(failedWithLocal).join("|"));
  assert(updatedAt(failedWithLocal) === 1000, "a failed load does not write a new timestamp");
  assert(failedWithLocal.api.storageWritable() === false, "edits stay blocked when the saved copy cannot be read");
  assert(memoryDescriptions(failedWithLocal).indexOf("Early Import Event") === -1, "an edit waiting on a failed load is not applied");

  assert(!failedEmpty.storage[failedEmpty.storageKey], "a failed load with no local copy does not write the sample itinerary");
  assert(failedEmpty.api.entries().length === 0, "a failed load with no local copy shows an empty list, got " + failedEmpty.api.entries().length);

  assert(descriptions(corruptTrips).join("|") === "Keep this trip", "a corrupt trips copy does not replace saved events, got " + descriptions(corruptTrips).join("|"));
  assert(memoryDescriptions(corruptTrips).join("|") === "Keep this trip", "a corrupt trips copy still shows the saved event, got " + memoryDescriptions(corruptTrips).join("|"));
  assert(descriptions(corruptSettings).join("|") === "Keep settings trip", "a corrupt settings copy does not replace saved events, got " + descriptions(corruptSettings).join("|"));
  assert(memoryDescriptions(corruptTripsFailedIdb).join("|") === "Keep after failed read", "a corrupt trips copy still loads when the database read fails, got " + memoryDescriptions(corruptTripsFailedIdb).join("|"));
  assert(descriptions(corruptTripsFailedIdb).join("|") === "Keep after failed read", "a failed database read does not rewrite trips after a corrupt trips copy");

  var beforeRedraw = updatedAt(redraw);
  redraw.api.render();
  assert(updatedAt(redraw) === beforeRedraw, "a redraw does not stamp a new save time");
  redraw.api.setEntries(redraw.api.entries().concat([entry("added", "Added event")]));
  return redraw.api.saveEntries();
}).then(function (saved) {
  assert(saved === true, "an explicit save still persists");
  assert(descriptions(redraw).indexOf("Added event") !== -1, "an explicit save writes the new event");
  assert(updatedAt(redraw) !== 1000, "an explicit save updates the timestamp");

  overlap.api.setEntries([entry("first", "First save")]);
  var firstSave = overlap.api.saveEntries();
  overlap.api.setEntries([entry("second", "Second save")]);
  var secondSave = overlap.api.saveEntries();
  return waitFor(function () { return overlap.heldWrites.length === 1; }).then(function () {
    assert(overlap.stats().maxActiveWrites === 1, "overlapping saves do not write IndexedDB at the same time");
    overlap.heldWrites.shift()();
    return waitFor(function () { return overlap.heldWrites.length === 1; });
  }).then(function () {
    overlap.heldWrites.shift()();
    return Promise.all([firstSave, secondSave]);
  });
}).then(function () {
  var finalDescriptions = (overlap.stats().idbRecord.entries || []).map(function (item) { return item.description; });
  assert(finalDescriptions.join("|") === "Second save", "the newer save is the one that remains, got " + finalDescriptions.join("|"));

  var quotaBefore = updatedAt(quota);
  quota.api.setEntries([entry("quota", "Kept in the database")]);
  return quota.api.saveEntries().then(function (quotaSaved) {
    assert(quotaSaved === true, "a localStorage quota failure still counts as saved when IndexedDB accepts it");
    assert(descriptions(quota).join("|") === "Fly to Seattle", "a quota failure rolls the local itinerary back, got " + descriptions(quota).join("|"));
    assert(updatedAt(quota) === quotaBefore, "a quota failure does not leave a new local timestamp on the old itinerary");
    var databaseCopy = (quota.stats().idbRecord.entries || []).map(function (item) { return item.description; });
    assert(databaseCopy.join("|") === "Kept in the database", "IndexedDB keeps the save localStorage rejected, got " + databaseCopy.join("|"));
    quota.sandbox.indexedDB = null;
    quota.api.setEntries([entry("neither", "Neither store")]);
    return quota.api.saveEntries();
  }).then(function (bothFailed) {
    assert(bothFailed === false, "the app reports a save only when both stores reject it");
    assert(descriptions(quota).join("|") === "Fly to Seattle", "a total save failure leaves the previous local itinerary");
  });
}).then(function () {
  var payload = JSON.stringify({
    app: "travel-log",
    version: 2,
    entries: [entry("restored", "Restored event")],
    tripResources: {},
    appSettings: { descriptionSearchMethod: "chatgpt" }
  });
  restore.api.setPendingBackupFile({
    name: "backup.json",
    arrayBuffer: function () {
      return Promise.resolve(new TextEncoder().encode(payload).buffer);
    }
  });
  var restorePromise = restore.api.restoreBackupFile();
  return waitFor(function () { return restore.heldWrites.length === 1; }).then(function () {
    restore.api.dismissModal();
    restore.heldWrites.shift()();
    return waitFor(function () { return restore.heldWrites.length === 1; });
  }).then(function () {
    restore.heldWrites.shift()();
    return restorePromise;
  });
}).then(function () {
  assert(memoryDescriptions(restore).join("|") === "Original event", "cancelling a restore puts the previous itinerary back, got " + memoryDescriptions(restore).join("|"));
  assert(descriptions(restore).join("|") === "Original event", "cancelling a restore writes the previous itinerary back, got " + descriptions(restore).join("|"));
  if (failures) {
    console.error(failures + " failed");
    process.exit(1);
  }
  console.log("all group 1 checks passed");
}).catch(function (error) {
  console.error(error);
  process.exit(1);
});
