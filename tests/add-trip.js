var fs = require("fs");
var path = require("path");
var vm = require("vm");

var failures = 0;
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

var floating = page.slice(page.indexOf('class="top-floating-actions"'));
var addAt = floating.indexOf('data-action="add"');
var tripAt = floating.indexOf('data-action="add-trip"');
var settingsAt = floating.indexOf('data-action="settings"');
assert(addAt !== -1 && tripAt !== -1 && settingsAt !== -1 && addAt < tripAt && tripAt < settingsAt, "Add Trip sits between Add Event and Settings");
assert(source.indexOf('searchMethodOption("claude", "Claude")') !== -1, "Settings offers Claude");
assert(source.indexOf("Include a trip name and year") !== -1, "Add Trip suggests the details that import cleanly");

function loadApp() {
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
      getItem: function () { return null; },
      setItem: function () {},
      removeItem: function () {}
    },
    document: {
      addEventListener: function () {},
      querySelector: function () { return null; },
      createElement: function () { return { className: "", innerHTML: "" }; },
      body: { appendChild: function () {}, removeChild: function () {} }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: "travel-log.js" });
  return sandbox.TRAVEL_LOG_TEST_HOOKS;
}

var api = loadApp();

assert(api.aiSearchUrl("claude", "hello") === "https://claude.ai/new?q=hello", "Claude search URL");
assert(api.aiSearchUrl("chatgpt", "hello") === "https://chatgpt.com/?q=hello", "ChatGPT search URL");
assert(api.aiSearchUrl("grok", "hello") === "https://grok.com/?q=hello", "Grok search URL");
assert(api.aiSearchUrl("gemini", "hello") === "https://gemini.google.com/app?q=hello", "Gemini search URL");
assert(api.aiSearchUrl("google", "hello world") === "https://www.google.com/search?q=hello%20world", "Google search URL");
assert(api.aiSearchUrl("other", "hello") === "https://chatgpt.com/?q=hello", "Unknown search method uses ChatGPT");
assert(api.normalizeSettings({ descriptionSearchMethod: "claude" }).descriptionSearchMethod === "claude", "Claude setting is kept");
assert(api.normalizeSettings({ descriptionSearchMethod: "nope" }).descriptionSearchMethod === "chatgpt", "Unknown setting falls back to ChatGPT");
assert(api.normalizeSettings(null).descriptionSearchMethod === "chatgpt", "Missing settings fall back to ChatGPT");

var prompt = api.tripPrompt("Spain 2027, May 3, LAX to Madrid at 1:50 PM");
assert(prompt.indexOf("YYYY-MM-DD | Time: HH:MM | Location: City | Description: What happens") !== -1, "Prompt asks for import lines");
assert(prompt.indexOf("Spain 2027, May 3, LAX to Madrid at 1:50 PM") !== -1, "Prompt includes the trip description");

var reply = [
  "Here is the plan:",
  "",
  "Spain 2027 Trip",
  "2027-05-03 | Time: 13:50 | Location: LAX | Description: Fly to Madrid",
  "2027-05-03 | Time: 22:00 | Location: Madrid | Description: Arrive Madrid | Notes: Hotel: Radisson"
].join("\n");
var prepared = api.prepareAiItinerary(reply);
assert(prepared.indexOf("Here is the plan:") === -1, "Preamble before the itinerary is dropped");
assert(prepared.indexOf("Spain 2027 Trip") === 0, "Trip name starts the prepared itinerary");
var imported = api.parseFreeformEvents(prepared);
assert(imported.length === 2, "Sample reply imports two events");
assert(imported[0].trip === "Spain 2027 Trip" && imported[1].trip === "Spain 2027 Trip", "Events keep the trip name");
assert(imported[0].time === "13:50" && imported[0].location === "LAX", "Departure keeps time and location");
assert(imported[1].time === "22:00" && imported[1].location === "Madrid" && imported[1].notes === "Hotel: Radisson", "Arrival keeps time, location, and notes");
assert(api.parseFreeformEvents(api.prepareAiItinerary("A relaxed week in Spain sometime")).length === 0, "A description with no dates does not invent events");

if (failures) {
  console.error(failures + " failed");
  process.exit(1);
}
console.log("add-trip checks passed");
