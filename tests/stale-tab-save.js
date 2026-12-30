var fs = require("fs");
var path = require("path");
var vm = require("vm");

var failures = 0;
var storageKey = "travel-log-entries-v1";
var source = fs.readFileSync(path.join(__dirname, "..", "travel-log.js"), "utf8");

function assert(condition, message) {
  if (!condition) {
    failures += 1;
    console.error("FAIL: " + message);
  } else {
    console.log("ok: " + message);
  }
}

function entry(id, description) {
  return {
    id: id,
    trip: "Alaska Trip",
    date: "2027-04-08",
    time: "",
    location: "Seattle",
    description: description,
    notes: "",
    attachments: [],
    links: []
  };
}

function later(fn) {
  Promise.resolve().then(fn);
}

function makeShared() {
  var storage = {};
  storage[storageKey] = JSON.stringify([entry("a", "Original event")]);
  storage[storageKey + "-trips"] = "{}";
  storage[storageKey + "-settings"] = JSON.stringify({ descriptionSearchMethod: "chatgpt" });
  storage[storageKey + "-meta"] = JSON.stringify({ updatedAt: 1000 });
  return {
    storage: storage,
    idb: {
      id: storageKey,
      entries: [entry("a", "Original event")],
      tripResources: {},
      appSettings: { descriptionSearchMethod: "chatgpt" },
      updatedAt: 1000
    }
  };
}

function loadTab(shared) {
  var listeners = {};
  var container = { innerHTML: "" };
  var requestDb = {
    objectStoreNames: { contains: function () { return true; } },
    close: function () {},
    transaction: function () {
      var tx = { oncomplete: null, onerror: null, onabort: null };
      var wrapper = {
        objectStore: function () {
          return {
            get: function () {
              var getReq = { result: null, onsuccess: null, onerror: null };
              later(function () {
                getReq.result = shared.idb;
                if (getReq.onsuccess) getReq.onsuccess();
                if (tx.oncomplete) tx.oncomplete();
              });
              return getReq;
            },
            put: function (value) {
              later(function () {
                shared.idb = value;
                if (tx.oncomplete) tx.oncomplete();
              });
              return { onerror: null };
            }
          };
        }
      };
      ["oncomplete", "onerror", "onabort"].forEach(function (name) {
        Object.defineProperty(wrapper, name, {
          get: function () { return tx[name]; },
          set: function (fn) { tx[name] = fn; }
        });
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
    localStorage: {
      getItem: function (key) {
        return Object.prototype.hasOwnProperty.call(shared.storage, key) ? shared.storage[key] : null;
      },
      setItem: function (key, value) {
        shared.storage[key] = String(value);
      },
      removeItem: function (key) {
        delete shared.storage[key];
      }
    },
    indexedDB: {
      open: function () {
        var request = { result: requestDb, onsuccess: null, onerror: null, onupgradeneeded: null };
        later(function () {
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
        if (selector === ".modal-backdrop") return null;
        return null;
      },
      createElement: function () {
        return { className: "", innerHTML: "", click: function () {} };
      },
      body: { appendChild: function () {}, removeChild: function () {} }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "travel-log.js" });
  (listeners.DOMContentLoaded || []).forEach(function (fn) { fn(); });
  return sandbox.TRAVEL_LOG_TEST_HOOKS;
}

function waitReady(api) {
  return new Promise(function (resolve, reject) {
    var tries = 0;
    function tick() {
      if (api.isReady()) {
        resolve();
        return;
      }
      tries += 1;
      if (tries > 50) {
        reject(new Error("storage did not become ready"));
        return;
      }
      setTimeout(tick, 5);
    }
    tick();
  });
}

function descriptions(shared) {
  return JSON.parse(shared.storage[storageKey]).map(function (item) {
    return item.description;
  });
}

var shared = makeShared();
var tabA = loadTab(shared);
var tabB = loadTab(shared);

Promise.all([waitReady(tabA), waitReady(tabB)]).then(function () {
  tabA.setEntries([entry("a", "Original event"), entry("b", "Newer event")]);
  return tabA.saveEntries();
}).then(function (saved) {
  assert(saved === true, "the first tab can save a new event");
  assert(descriptions(shared).join("|") === "Original event|Newer event", "the newer event is stored, got " + descriptions(shared).join("|"));
  tabB.setEntries(tabB.entries().concat([entry("c", "Stale tab edit")]));
  return tabB.saveEntries();
}).then(function (saved) {
  assert(saved === false, "a stale tab save is refused");
  assert(descriptions(shared).join("|") === "Original event|Newer event", "the stale tab does not erase the newer event from localStorage, got " + descriptions(shared).join("|"));
  var databaseCopy = (shared.idb.entries || []).map(function (item) { return item.description; });
  assert(databaseCopy.join("|") === "Original event|Newer event", "the stale tab does not erase the newer event from IndexedDB, got " + databaseCopy.join("|"));
  assert(tabB.entries().map(function (item) { return item.description; }).join("|") === "Original event|Newer event", "the stale tab reloads the newer itinerary, got " + tabB.entries().map(function (item) { return item.description; }).join("|"));
  tabB.setEntries(tabB.entries().concat([entry("d", "Retry after refresh")]));
  return tabB.saveEntries();
}).then(function (saved) {
  assert(saved === true, "the refreshed tab can save again");
  assert(descriptions(shared).indexOf("Retry after refresh") !== -1, "a later save from the refreshed tab keeps the newer event");
  assert(descriptions(shared).indexOf("Newer event") !== -1, "the newer event is still stored after the retry");
  if (failures) {
    console.error(failures + " failed");
    process.exit(1);
  }
  console.log("all passed");
}).catch(function (error) {
  console.error(error);
  process.exit(1);
});
