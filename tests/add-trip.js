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
assert(addAt !== -1 && tripAt !== -1 && settingsAt !== -1 && addAt < settingsAt && settingsAt < tripAt, "Settings sits between Add Event and Add Trip");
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

var overnight = [
  "Spain 2027 Trip",
  "May 3, 2027",
  "1:50 PM Depart LAX",
  "11:20 AM (+1): Arrive Madrid",
  "Arrive Bilbao 8:05 AM (+1 day)",
  "Arrive Santiago 9:40 AM +1 day",
  "Arrive Paris 7:15 AM +1",
  "Check in at the Radisson",
  "May 6, 2027",
  "10:00 AM Train to Bilbao"
].join("\n");
var overnightEvents = api.parseFreeformEvents(api.prepareAiItinerary(overnight));
function overnightAt(description) {
  for (var i = 0; i < overnightEvents.length; i += 1) {
    if (overnightEvents[i].description.indexOf(description) !== -1) return overnightEvents[i];
  }
  return null;
}
var departLax = overnightAt("Depart LAX");
var arriveMadrid = overnightAt("Arrive Madrid");
var arriveBilbao = overnightAt("Arrive Bilbao");
var arriveSantiago = overnightAt("Arrive Santiago");
var arriveParis = overnightAt("Arrive Paris");
var hotelCheckIn = overnightAt("Check in");
var laterTrain = overnightAt("Train to Bilbao");
assert(departLax && departLax.date === "2027-05-03" && departLax.time === "13:50", "The outbound flight stays on the departure day");
assert(arriveMadrid && arriveMadrid.date === "2027-05-04" && arriveMadrid.time === "11:20" && arriveMadrid.description === "Arrive Madrid", "An arrival marked (+1) is stored the next day as Arrive Madrid");
assert(arriveBilbao && arriveBilbao.date === "2027-05-04" && arriveBilbao.time === "08:05", "An arrival marked (+1 day) is stored the next day");
assert(arriveSantiago && arriveSantiago.date === "2027-05-04" && arriveSantiago.time === "09:40", "An arrival marked +1 day is stored the next day");
assert(arriveParis && arriveParis.date === "2027-05-04" && arriveParis.time === "07:15", "An arrival clock followed by +1 is stored the next day, not two days later");
assert(hotelCheckIn && hotelCheckIn.date === "2027-05-04", "A stop after the overnight arrival stays on the arrival day");
assert(laterTrain && laterTrain.date === "2027-05-06" && laterTrain.time === "10:00", "The next dated day is not shifted by the overnight arrival");

var sameDayMarks = api.parseFreeformEvents(api.prepareAiItinerary("Spain 2027 Trip\nMay 3, 2027\nCall the hotel at +1 415 555 0199\nDepart LAX at 1:50 PM UTC+1"));
assert(sameDayMarks.length === 2 && sameDayMarks[0].date === "2027-05-03" && sameDayMarks[1].date === "2027-05-03" && sameDayMarks[1].time === "13:50", "A phone +1 and a UTC+1 clock stay on the written day");

var writtenMay4 = api.parseFreeformEvents(api.prepareAiItinerary("Spain 2027 Trip\nMay 4, 2027 arrive Madrid at 11:20 AM (+1)"));
assert(writtenMay4.length === 1 && writtenMay4[0].date === "2027-05-04", "A date written on the arrival line is kept when it also says (+1)");

var nextMorning = api.parseFreeformEvents(api.prepareAiItinerary("Spain 2027 Trip\nMay 3, 2027\nArrive Madrid the next morning at 11:20 AM"));
assert(nextMorning.length === 1 && nextMorning[0].date === "2027-05-04" && nextMorning[0].time === "11:20" && nextMorning[0].location === "Madrid", "An arrival the next morning is stored the next day");

var yearRoll = api.parseFreeformEvents(api.prepareAiItinerary("Spain 2027 Trip\nDecember 31, 2027\n1:10 AM +1 Arrive home"));
assert(yearRoll.length === 1 && yearRoll[0].date === "2028-01-01" && yearRoll[0].time === "01:10", "A +1 arrival after December 31 is stored on January 1");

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

var gear = "\u2699";
var claudeTip = api.aiTipHtml("claude");
assert(plainTip(claudeTip) === "Tip: Event links ask Claude about that event. For the best answers, sign in to Claude once in another tab first. If Claude asks you to sign in, your question will still be there afterward. To use a different AI, click " + gear + ".", "Claude tip keeps the question after sign-in");
assert(hrefCount(claudeTip, "https://claude.ai/login") === 1, "The Claude sign-in phrase is one link");
assert(claudeTip.indexOf(">sign in to Claude<") !== -1, "The Claude link is the sign-in phrase");
assert(api.aiSignInUrl("claude") === "https://claude.ai/login", "Claude sign-in URL");

var chatgptTip = api.aiTipHtml("chatgpt");
assert(plainTip(chatgptTip) === "Tip: Event links ask ChatGPT about that event. For the best answers, sign in to ChatGPT once in another tab first. To use a different AI, click " + gear + ".", "ChatGPT tip names ChatGPT and the gear");
assert(hrefCount(chatgptTip, "https://chatgpt.com/auth/login") === 1, "The ChatGPT sign-in phrase is one link");
assert(chatgptTip.indexOf('<button class="tip-gear" type="button" data-action="settings"') !== -1, "The tip gear opens Settings");

var grokTip = api.aiTipHtml("grok");
assert(plainTip(grokTip) === "Tip: Event links ask Grok about that event. For the best answers, sign in to Grok once in another tab first. To use a different AI, click " + gear + ".", "Grok tip names Grok");
assert(hrefCount(grokTip, "https://grok.com/") === 1, "The Grok sign-in phrase links to grok.com");

var geminiTip = api.aiTipHtml("gemini");
assert(plainTip(geminiTip) === "Tip: Gemini can't receive questions from a link, so we copy your question for you. When Gemini opens, click its message box and paste (Ctrl+V, Cmd+V on a Mac, or press and hold on a phone). To use a different AI, click " + gear + ".", "Gemini tip explains the paste");
assert(geminiTip.indexOf("gemini.google.com") === -1, "The Gemini tip does not pretend a link can send the question");

assert(plainTip(api.aiTipHtml("google")) === "Tip: Event links open a Google search. To use an AI instead, click " + gear + ".", "Google Search says a search opens and an AI is available");
assert(api.aiSignInUrl("google") === "", "Google Search has no sign-in link");
assert(plainTip(api.aiTipHtml()) === plainTip(chatgptTip), "The saved default tip is ChatGPT");
assert(api.aiTipHtml("nope") === chatgptTip, "An unknown method uses the ChatGPT tip");
assert(plainTip(api.aiTipHtml("chatgpt", "settings")) === "Tip: Event links ask ChatGPT about that event. For the best answers, sign in to ChatGPT once in another tab first. Pick a different AI from the list above.", "Settings points at the AI list");
assert(api.aiTipHtml("claude", "settings").indexOf("tip-gear") === -1 && api.aiTipHtml("claude", "settings").indexOf("If Claude asks you to sign in") !== -1, "Settings keeps the Claude note and drops the gear");
assert(plainTip(api.aiTipHtml("gemini", "settings")).indexOf("Pick a different AI from the list above.") !== -1, "Gemini settings tip points at the list");
assert(plainTip(api.aiTipHtml("google", "settings")) === "Tip: Event links open a Google search. Pick a different AI from the list above.", "Google settings tip points at the list");
assert(plainTip(api.addTripIntroHtml("chatgpt")) === "Ask ChatGPT for an itinerary, then paste the reply below. To use a different AI, click " + gear + ".", "Add Trip names ChatGPT and the gear");
assert(plainTip(api.addTripIntroHtml("claude")) === "Ask Claude for an itinerary, then paste the reply below. To use a different AI, click " + gear + ".", "Add Trip names Claude");
assert(plainTip(api.addTripIntroHtml("gemini")) === "Your request is copied. In Gemini, paste it into the message box, send it, then copy Gemini's reply and paste it below. To use a different AI, click " + gear + ".", "Gemini Add Trip explains the paste");

var draftRequest = { value: "" };
var draftReply = { value: "" };
var draftModal = {
  querySelector: function (selector) {
    if (selector === '[name="tripRequest"]') return draftRequest;
    if (selector === '[name="tripReply"]') return draftReply;
    return null;
  }
};
api.keepAddTripDraft("Spain 2027 Trip, May 3 to May 11.", "May 3 at 1:50 PM fly from LAX");
api.applyAddTripDraft(draftModal);
assert(draftRequest.value === "Spain 2027 Trip, May 3 to May 11." && draftReply.value === "May 3 at 1:50 PM fly from LAX", "Add Trip keeps the typed description and reply");
api.clearAddTripDraft();
draftRequest.value = "";
api.applyAddTripDraft(draftModal);
assert(draftRequest.value === "" && draftReply.value === "May 3 at 1:50 PM fly from LAX", "Closing Add Trip drops the saved description");

api.setEntries([
  { id: "z", trip: "Zurich Trip", date: "2027-01-01", time: "", location: "Z", description: "Early", notes: "", attachments: [], links: [] },
  { id: "a", trip: "Alaska Trip", date: "2027-06-01", time: "", location: "A", description: "Later", notes: "", attachments: [], links: [] }
]);
assert(api.defaultTripName() === "Zurich Trip", "Add Event starts on the first trip");
assert(api.tripsInPageOrder().join("|") === "Zurich Trip|Alaska Trip", "Existing trips follow the page order");
api.rememberTripChoice("Alaska Trip");
assert(api.defaultTripName() === "Alaska Trip" && api.savedTripDefault() === "Alaska Trip", "Saving a trip stores that choice");
api.rememberTripChoice("Gone Trip");
assert(api.defaultTripName() === "Zurich Trip", "A missing trip falls back to the first trip");
assert(api.normalizeSettings({ descriptionSearchMethod: "claude", defaultTrip: "Alaska Trip" }).defaultTrip === "Alaska Trip", "The saved trip stays with the AI setting");
assert(api.normalizeSettings({ descriptionSearchMethod: "grok" }).defaultTrip === "", "A missing trip default stays blank");
assert(source.indexOf("rememberTripChoice(event.target.value)") === -1, "Changing the trip list does not save the default");

if (failures) {
  console.error(failures + " failed");
  process.exit(1);
}
console.log("add-trip checks passed");
