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

var searchText = api.descriptionSearchText({
  trip: "Spain 2027 Trip",
  date: "2027-05-04",
  time: "13:50",
  location: "Madrid",
  description: "Arrive Madrid",
  notes: "Connecting flight to Bilbao at 4:45 PM."
});
assert(searchText.indexOf("My travel itinerary includes:") === 0, "Search starts with the itinerary phrase");
assert(searchText.indexOf("Spain 2027 Trip") !== -1 && searchText.indexOf("May 4, 2027") !== -1, "Search includes the trip and date");
assert(searchText.indexOf("1:50 PM") !== -1 && searchText.indexOf("Madrid") !== -1 && searchText.indexOf("Arrive Madrid") !== -1, "Search includes the time, location, and description");
assert(searchText.indexOf("Connecting flight to Bilbao") !== -1, "Search includes the notes");
assert(api.descriptionSearchText({ trip: "Alaska Trip", date: "2027-04-08", time: "", location: "Seattle", description: "Fly to Seattle", notes: "" }) === "My travel itinerary includes: Alaska Trip, Thu, Apr 8, 2027, Seattle, Fly to Seattle", "A search without a time or notes leaves those out");
["grok", "claude", "chatgpt", "gemini", "google"].forEach(function (method) {
  assert(api.aiSearchUrl(method, searchText).indexOf(encodeURIComponent("My travel itinerary includes:")) !== -1, method + " receives the full itinerary query");
});
assert(api.parseFreeformEvents(api.prepareAiItinerary("Spain 2027 Trip\nMay 3 to May 11, 2027")).length === 0, "A date range by itself does not invent events");

var pretty = [
  "Here is a polished itinerary:",
  "",
  "### Spain 2027 Trip",
  "",
  "**May 3, 2027**",
  "- **1:50 PM** — Depart LAX for Madrid (flight not booked)",
  "- **10:30 PM** — Arrive Madrid, stay at the Radisson",
  "",
  "**May 6, 2027**",
  "- **10:00 AM** — Train from Madrid to Bilbao"
].join("\n");
var prettyEvents = api.parseFreeformEvents(api.prepareAiItinerary(pretty));
assert(prettyEvents.length === 3, "A day-by-day ChatGPT list imports each event");
assert(prettyEvents.every(function (event) { return event.trip === "Spain 2027 Trip"; }), "Day-by-day list keeps the trip name");
assert(prettyEvents[0].date === "2027-05-03" && prettyEvents[0].time === "13:50" && prettyEvents[0].location === "LAX", "First day keeps the departure time and city");
assert(prettyEvents[1].date === "2027-05-03" && prettyEvents[1].time === "22:30" && prettyEvents[1].location === "Madrid", "Arrival on the same day stays with that date");
assert(prettyEvents[2].date === "2027-05-06" && prettyEvents[2].time === "10:00", "The next dated day is a separate event");
assert(prettyEvents[0].description.indexOf("not booked") !== -1, "Not-booked wording stays in the description");

var table = [
  "Lisbon 2028 Trip",
  "",
  "| Date | Time | Location | Description | Notes |",
  "| --- | --- | --- | --- | --- |",
  "| 2028-06-01 | 09:15 | Lisbon | Fly to Lisbon | Hotel not booked |",
  "| 2028-06-04 | 18:40 | Lisbon | Fly home | |"
].join("\n");
var tableEvents = api.parseFreeformEvents(api.prepareAiItinerary(table));
assert(tableEvents.length === 2, "A markdown table imports two events");
assert(tableEvents[0].trip === "Lisbon 2028 Trip" && tableEvents[0].time === "09:15" && tableEvents[0].location === "Lisbon", "Table row keeps the trip, time, and city");
assert(tableEvents[0].notes === "Hotel not booked" && tableEvents[1].date === "2028-06-04" && tableEvents[1].time === "18:40", "Table notes and the return flight are kept");

var fenced = [
  "```",
  "Spain 2027 Trip",
  "1. **2027-05-03** | Time: **13:50** | Location: **LAX** | Description: Fly to Madrid",
  "```"
].join("\n");
var fencedEvents = api.parseFreeformEvents(api.prepareAiItinerary(fenced));
assert(fencedEvents.length === 1 && fencedEvents[0].trip === "Spain 2027 Trip" && fencedEvents[0].time === "13:50" && fencedEvents[0].location === "LAX", "Bold numbered lines inside a code fence still import");

var prose = "Spain 2027 Trip. On May 3, 2027 at 1:50 PM fly from LAX to Madrid. On May 6, 2027 at 10:00 AM take the train to Bilbao.";
var proseEvents = api.parseFreeformEvents(api.prepareAiItinerary(prose));
assert(proseEvents.length === 2 && proseEvents[0].date === "2027-05-03" && proseEvents[0].time === "13:50" && proseEvents[1].date === "2027-05-06" && proseEvents[1].time === "10:00", "A paragraph with a date in each sentence imports");

var tipAt = page.indexOf('id="ai-tip"');
var tripsAt = page.indexOf('class="trips"');
var searchAt = page.indexOf('class="search"');
assert(searchAt !== -1 && tipAt > searchAt && tipAt < tripsAt, "The AI tip sits above the trip list");
assert(source.indexOf("ai-tip-settings") !== -1, "Settings shows the same AI tip");
assert(source.indexOf("copyForAi(descriptionSearchText") !== -1, "A Gemini description link copies the search text");
assert(source.indexOf('if (method === "gemini") copyForAi(prompt);') !== -1, "Gemini Add Trip copies the prompt");

function plainTip(html) {
  return String(html || "").replace(/<[^>]+>/g, "");
}
function hrefCount(html, href) {
  var needle = 'href="' + href + '"';
  var count = 0;
  var from = 0;
  while (html.indexOf(needle, from) !== -1) {
    count += 1;
    from = html.indexOf(needle, from) + needle.length;
  }
  return count;
}

var claudeTip = api.aiTipHtml("claude");
assert(plainTip(claudeTip) === "Tip: Event links open in Claude. For the best answers, sign in to Claude first. It opens in a new tab, and you only need to do it once.", "Claude tip names Claude in both places");
assert(hrefCount(claudeTip, "https://claude.ai/login") === 2, "Both Claude mentions link to the sign-in page");
assert(api.aiSignInUrl("claude") === "https://claude.ai/login", "Claude sign-in URL");

var chatgptTip = api.aiTipHtml("chatgpt");
assert(plainTip(chatgptTip).indexOf("Event links open in ChatGPT") !== -1 && plainTip(chatgptTip).indexOf("sign in to ChatGPT first") !== -1, "ChatGPT tip names ChatGPT");
assert(hrefCount(chatgptTip, "https://chatgpt.com/auth/login") === 2, "Both ChatGPT mentions link to the login page");

var grokTip = api.aiTipHtml("grok");
assert(plainTip(grokTip).indexOf("sign in to Grok first") !== -1, "Grok tip asks for a sign-in");
assert(hrefCount(grokTip, "https://grok.com/") === 2, "Both Grok mentions link to grok.com");

var geminiTip = api.aiTipHtml("gemini");
assert(plainTip(geminiTip) === "Tip: Gemini opens empty; paste with Ctrl+V.", "Gemini tip says to paste");
assert(hrefCount(geminiTip, "https://gemini.google.com/") === 1, "Gemini tip links to gemini.google.com");

assert(api.aiTipHtml("google") === "", "Google Search hides the tip");
assert(api.aiSignInUrl("google") === "", "Google Search has no sign-in link");
assert(plainTip(api.aiTipHtml()) === plainTip(chatgptTip), "The saved default tip is ChatGPT");
assert(api.aiTipHtml("nope") === chatgptTip, "An unknown method uses the ChatGPT tip");

if (failures) {
  console.error(failures + " failed");
  process.exit(1);
}
console.log("add-trip checks passed");
