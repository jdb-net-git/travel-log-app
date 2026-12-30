var fs = require("fs");
var path = require("path");
var vm = require("vm");

var failures = 0;
var storageKey = "travel-log-entries-v1";
var source = fs.readFileSync(path.join(__dirname, "..", "travel-log.js"), "utf8");
var page = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

function assert(condition, message) {
  if (!condition) {
    failures += 1;
    console.error("FAIL: " + message);
  } else {
    console.log("ok: " + message);
  }
}

function attachment(id, name) {
  return {
    id: id,
    name: name,
    type: "text/plain",
    size: 4,
    addedAt: "2026-10-01T00:00:00.000Z",
    dataUrl: "data:text/plain;base64,QQ=="
  };
}

function storedEntry(id, trip, description) {
  return {
    id: id,
    trip: trip,
    date: "2027-05-04",
    time: "",
    location: "Madrid",
    description: description,
    notes: "",
    attachments: [attachment(id + "-file", id + ".txt")],
    links: []
  };
}

var readmeAt = page.indexOf('data-action="readme"');
var clearAt = page.indexOf('data-action="clear-all"');
var txtAt = page.indexOf('data-action="export-text"');
assert(readmeAt !== -1 && clearAt !== -1 && txtAt !== -1 && readmeAt < clearAt && clearAt < txtAt, "CLEAR ALL sits between READ ME and TXT");

function loadApp(storage) {
  var listeners = {};
  var shown = [];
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
    RegExp: RegExp,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    TRAVEL_LOG_TEST_HOOKS: {},
    localStorage: {
      getItem: function (key) {
        return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null;
      },
      setItem: function (key, value) {
        storage[key] = String(value);
      },
      removeItem: function (key) {
        delete storage[key];
      }
    },
    document: {
      addEventListener: function (name, fn) {
        listeners[name] = listeners[name] || [];
        listeners[name].push(fn);
      },
      querySelector: function (selector) {
        if (selector === ".trips") return { innerHTML: "" };
        if (selector === '[type="search"]') return { value: "", addEventListener: function () {} };
        if (selector === ".modal-backdrop") return shown[0] || null;
        return null;
      },
      createElement: function () {
        return { className: "", innerHTML: "", parentNode: null };
      },
      body: {
        appendChild: function (node) {
          node.parentNode = this;
          shown.unshift(node);
        },
        removeChild: function (node) {
          var index = shown.indexOf(node);
          if (index !== -1) shown.splice(index, 1);
        }
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "travel-log.js" });

  function fire(event) {
    (listeners.click || []).forEach(function (fn) { fn(event); });
  }

  function click(action) {
    fire({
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

  function confirm(typed, checked) {
    var html = shown[0] ? shown[0].innerHTML : "";
    var match = html.match(/name="clearCode"[^>]*value="([^"]+)"/);
    var error = { hidden: true };
    var typedField = { value: typed, focus: function () { typedField.focused = true; } };
    var modal = {
      querySelector: function (selector) {
        if (selector === '[name="clearCode"]') return { value: match ? match[1] : "" };
        if (selector === '[name="clearCodeTyped"]') return typedField;
        if (selector === '[name="clearConfirm"]') return { checked: checked };
        if (selector === ".clear-error") return error;
        return null;
      }
    };
    fire({
      preventDefault: function () {},
      target: {
        className: "",
        closest: function (selector) {
          if (selector === ".modal") return modal;
          if (selector === "[data-action]") {
            return {
              getAttribute: function (name) {
                return name === "data-action" ? "confirm-clear-all" : "";
              }
            };
          }
          return null;
        }
      }
    });
    return error;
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

  return { storage: storage, shown: shown, fireReady: function () {
    (listeners.DOMContentLoaded || []).forEach(function (fn) { fn(); });
  }, click: click, confirm: confirm, waitReady: waitReady };
}

var stored = {};
stored[storageKey] = JSON.stringify([
  storedEntry("spain-1", "Spain 2027 Trip", "Arrive Madrid"),
  storedEntry("alaska-1", "Alaska Trip", "Fly to Seattle")
]);
stored[storageKey + "-trips"] = JSON.stringify({
  "Spain 2027 Trip": {
    attachments: [attachment("pass", "passport.txt")],
    links: [{ id: "hotel", label: "Hotel", url: "https://hotel.example/spain" }]
  }
});
stored[storageKey + "-settings"] = JSON.stringify({ descriptionSearchMethod: "gemini" });
stored[storageKey + "-meta"] = JSON.stringify({ updatedAt: 1000 });

var app = loadApp(stored);
app.fireReady();
app.waitReady().then(function () {
  function entries() {
    return JSON.parse(stored[storageKey]);
  }
  function trips() {
    return JSON.parse(stored[storageKey + "-trips"]);
  }

  app.click("clear-all");
  var html = app.shown[0] ? app.shown[0].innerHTML : "";
  var code = (html.match(/name="clearCode"[^>]*value="([^"]+)"/) || [])[1] || "";
  assert(/^[A-HJ-NP-Z2-9]{4}$/.test(code), "the confirmation code is 4 unambiguous characters, got " + code);
  assert(html.indexOf('type="checkbox"') !== -1, "the confirmation includes a checkbox");
  assert(entries().length === 2 && trips()["Spain 2027 Trip"].attachments[0].name === "passport.txt", "opening Clear All does not erase data");

  var wrong = app.confirm("NOPE", true);
  assert(wrong.hidden === false, "a wrong code shows the warning");
  assert(entries().length === 2, "a wrong code does not erase data");

  var unchecked = app.confirm(code.toLowerCase(), false);
  assert(unchecked.hidden === false, "a missing checkbox shows the warning");
  assert(entries().length === 2 && Object.keys(trips()).length === 1, "the right code without the checkbox does not erase data");

  app.confirm(code.toLowerCase(), true);
  return waitFor(function () {
    return entries().length === 0;
  }).then(function () {
    assert(entries().length === 0, "the code and checkbox together clear events, got " + entries().length);
    assert(Object.keys(trips()).length === 0, "the code and checkbox together clear trip files");
    assert(JSON.parse(stored[storageKey + "-settings"]).descriptionSearchMethod === "gemini", "Clear All keeps app settings");

    if (failures) {
      console.error(failures + " failed");
      process.exit(1);
    }
    console.log("all passed");
  });
}).catch(function (error) {
  console.error(error);
  process.exit(1);
});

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
        reject(new Error("clear all did not finish saving"));
        return;
      }
      setTimeout(tick, 5);
    }
    tick();
  });
}
