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

function pad(value) {
  return String(value).length === 1 ? "0" + value : String(value);
}

function localText(date) {
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

function loadApp() {
  var storage = {};
  var listeners = {};
  var container = { innerHTML: "" };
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
        if (selector === ".trips") return container;
        if (selector === '[type="search"]') return { value: "", addEventListener: function () {} };
        return null;
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "travel-log.js"), "utf8"), sandbox, { filename: "travel-log.js" });
  (listeners.DOMContentLoaded || []).forEach(function (fn) { fn(); });
  return { api: sandbox.TRAVEL_LOG_TEST_HOOKS, container: container };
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
      if (tries > 40) {
        reject(new Error("storage did not become ready"));
        return;
      }
      setTimeout(tick, 5);
    }
    tick();
  });
}

var app = loadApp();
var api = app.api;

var offsetMin = new Date(Date.UTC(2026, 11, 6, 12, 0, 0)).getTimezoneOffset();
var probe = new Date(Date.UTC(2026, 11, 6, offsetMin < 0 ? 23 : 0, 30, 0));
assert(api.localDateText(probe) === localText(probe), "local date text uses the local calendar day");
assert(api.today() === localText(new Date()), "today matches the local calendar day");
if (offsetMin !== 0) {
  assert(localText(probe) !== probe.toISOString().slice(0, 10), "the probe instant is on a different UTC day");
  assert(api.localDateText(probe) !== probe.toISOString().slice(0, 10), "a new event does not use the UTC date");
}
if (offsetMin >= 480) {
  var pacificEvening = new Date("2026-12-06T07:30:00Z");
  assert(api.localDateText(pacificEvening) === "2026-12-05", "an evening on Pacific time stays on that local day");
}

assert(api.calendarDateOrEmpty("2027-05-03") === "2027-05-03", "a real calendar day is kept");
assert(api.calendarDateOrEmpty("2026-02-31") === "", "February 31 is not a calendar day");
assert(api.calendarDateOrEmpty("2026-13-05") === "", "month 13 is not a calendar day");
assert(api.formatDate("2026-13-05") === "Invalid date", "an impossible date still renders as Invalid date");
assert(api.formatDate("2026-02-31") === "Invalid date", "February 31 renders as Invalid date");
assert(api.formatDate("2027-05-03").indexOf("2027") !== -1, "a real date still renders the year");

assert(api.timeForStorage("9:00") === "09:00", "an unpadded time is stored as HH:MM");
assert(api.timeForStorage("1:50 PM") === "13:50", "an afternoon time is stored as 24-hour HH:MM");
assert(api.timeForStorage("nope") === "nope", "a non-numeric time is left unchanged");
assert(api.timeForStorage("") === "", "an empty time stays empty");
assert(api.timeForStorage("09:30") === "09:30", "a zero-padded time stays as entered");
assert(api.timeForStorage("25:00") === "25:00", "an overflow time is not rewritten");

assert(api.timeFieldFor("9:00").type === "time" && api.timeFieldFor("9:00").value === "09:00", "an unpadded time opens in a time field after it is padded");
assert(api.timeFieldFor("nope").type === "text" && api.timeFieldFor("nope").value === "nope", "a non-numeric time opens in a text field");
assert(api.timeFieldFor("25:99").type === "text" && api.timeFieldFor("25:99").value === "25:99", "an overflow time opens in a text field");
assert(api.timeFieldFor("").type === "time" && api.timeFieldFor("").value === "", "a blank time opens in a time field");
assert(api.dateFieldFor("2027-05-03").type === "date" && api.dateFieldFor("2027-05-03").value === "2027-05-03", "a real date opens in a date field");
assert(api.dateFieldFor("2026-02-31").type === "text" && api.dateFieldFor("2026-02-31").value === "2026-02-31", "February 31 opens in a text field");
assert(api.dateFieldFor("2026-13-05").type === "text", "month 13 opens in a text field");
assert(api.dateForStorage("", "2026-02-31") === "2026-02-31", "a cleared invalid date is not replaced with today");
assert(api.dateForStorage("2026-13-05", "2027-05-03") === "2026-13-05", "saving keeps the odd date shown in the field");
assert(api.dateForStorage("", "2027-05-03") === api.today(), "clearing a real date still falls back to today");

assert(api.formatTime("nope") === "", "a non-numeric time still renders blank");
assert(api.formatTime("9:00").indexOf("9:00") !== -1, "9:00 renders as a clock");
assert(api.formatTime("1:50 PM").indexOf("1:50") !== -1, "1:50 PM renders as a clock");
assert(api.formatTime("25:99") === "25:99", "25:99 is not wrapped onto another hour");
assert(api.formatTime("25:00") === "25:00", "25:00 is not wrapped onto another hour");
assert(api.formatTime("25:99") !== "2:39 AM", "25:99 does not display as the wrapped clock");

var morning = api.stamp({ date: "2027-05-03", time: "09:00" });
var afternoon = api.stamp({ date: "2027-05-03", time: "13:50" });
assert(morning === new Date(2027, 4, 3, 9, 0, 0).getTime(), "a normal morning stamp is unchanged");
assert(afternoon === new Date(2027, 4, 3, 13, 50, 0).getTime(), "a normal afternoon stamp is unchanged");
assert(morning < afternoon, "normal times stay in clock order");
assert(api.stamp({ date: "2027-05-03", time: "9:00" }) === morning, "an unpadded time sorts with its 24-hour clock");
assert(api.stamp({ date: "2026-13-05", time: "25:99" }) === 0, "an impossible date does not sort as NaN");

var normalized = api.normalizeEntries([{
  trip: "Spain 2027 Trip",
  date: "2026-02-31",
  time: "1:50 PM",
  location: "Madrid",
  description: "Keep",
  notes: ""
}])[0];
assert(normalized.date === "2026-02-31", "loading does not rewrite an invalid date");
assert(normalized.trip === "Spain 2027 Trip", "loading does not rewrite a trip name");
assert(normalized.time === "13:50", "loading stores a recognizable time as HH:MM");
var untouched = api.normalizeEntries([{
  trip: "Alaska Trip",
  date: "2026-13-05",
  time: "nope",
  location: "Seattle",
  description: "Odd"
}])[0];
assert(untouched.date === "2026-13-05" && untouched.time === "nope", "an unusable time stays as entered");

var imported = api.parseExportLine("2027-05-04 | Time: 1:50 PM | Location: Madrid | Description: Arrive", "Spain 2027 Trip");
assert(imported && imported.time === "13:50" && imported.date === "2027-05-04", "an exported afternoon time is stored as 13:50");
var oddImport = api.parseExportLine("2026-02-31 | Time: nope | Location: Madrid | Description: Keep", "Spain 2027 Trip");
assert(oddImport && oddImport.date === "2026-02-31" && oddImport.time === "nope", "an exported odd date and time stay as written");
assert(api.importTime("Fly to Madrid @ 1:50 PM") === "13:50", "a freeform afternoon time is stored as 13:50");
assert(api.importTime("Board train 10:00") === "", "a 24-hour time without AM or PM is left for the import fixes");

var placeSandbox = {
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
  URLSearchParams: URLSearchParams,
  location: { search: "?location=Seattle" },
  document: { addEventListener: function () {}, getElementById: function () { return null; } },
  __TRAVEL_LOG_PLACE_TEST__: {}
};
placeSandbox.window = placeSandbox;
placeSandbox.globalThis = placeSandbox;
vm.createContext(placeSandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "place.js"), "utf8"), placeSandbox, { filename: "place.js" });
var place = placeSandbox.__TRAVEL_LOG_PLACE_TEST__;
assert(place.formatDate("2026-13-05") === "Invalid date", "destination page still renders an impossible date as Invalid date");
assert(place.formatTime("nope") === "", "destination page still hides a non-numeric time");
assert(place.formatTime("1:50 PM").indexOf("1:50") !== -1, "destination page renders 1:50 PM");
assert(place.formatTime("25:99") === "25:99", "destination page does not wrap 25:99");
var marks = place.calendarMarks([{ date: "2026-13-05" }, { date: "2027-05-03" }]);
assert(marks.year === 2027 && marks.month === 4 && marks.days.indexOf(3) !== -1, "the calendar highlights May 3");
assert(marks.days.indexOf(5) === -1, "the calendar does not highlight a day sliced from month 13");
assert(place.calendarMarks([{ date: "2026-13-05" }]).days.length === 0, "an impossible date highlights no day");
assert(place.eventStamp({ date: "2027-05-03", time: "09:00" }) === new Date(2027, 4, 3, 9, 0, 0).getTime(), "destination sort uses the local clock");
assert(place.eventStamp({ date: "2026-13-05", time: "25:00" }) === 0, "destination sort does not use NaN for an impossible date");

waitReady(api).then(function () {
  api.setEntries([
    { id: "ok", trip: "Spain 2027 Trip", date: "2027-05-03", time: "09:00", location: "Madrid", description: "Keep Me", notes: "", attachments: [], links: [] },
    { id: "bad", trip: "Spain 2027 Trip", date: "2026-13-05", time: "25:99", location: "Nowhere", description: "Odd Clock", notes: "", attachments: [], links: [] },
    { id: "ampm", trip: "Alaska Trip", date: "2027-04-08", time: "1:50 PM", location: "Seattle", description: "Evening Ferry", notes: "", attachments: [], links: [] },
    { id: "mark", trip: "Alaska Trip", date: "2027-04-08", time: "1:50 <PM>", location: "Seattle", description: "Marked Time", notes: "", attachments: [], links: [] }
  ]);
  var rendered = true;
  try {
    api.render();
  } catch (error) {
    rendered = false;
    assert(false, "render threw: " + error.message);
  }
  if (rendered) {
    var html = app.container.innerHTML;
    assert(html.indexOf("Keep Me") !== -1, "a normal event stays on the trip list");
    assert(html.indexOf("Odd Clock") !== -1, "an odd date and time do not blank the trip list");
    assert(html.indexOf("Evening Ferry") !== -1, "the other trip stays on the list");
    assert(html.indexOf("Alaska Trip") !== -1 && html.indexOf("Spain 2027 Trip") !== -1, "both trips render");
    assert(html.indexOf("Invalid date") !== -1, "the odd date is labeled Invalid date");
    assert(html.indexOf("25:99") !== -1, "the overflow time is shown as stored");
    assert(html.indexOf("1:50") !== -1, "the afternoon time is shown");
    assert(html.indexOf("<PM>") === -1 && html.indexOf("&lt;PM&gt;") !== -1, "a time shown as text is escaped");
  }
  if (failures) {
    console.error(failures + " failed");
    process.exit(1);
  }
  console.log("all group 3 checks passed");
}).catch(function (error) {
  console.error(error);
  process.exit(1);
});
