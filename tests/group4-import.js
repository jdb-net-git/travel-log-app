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
    links: [{ id: id + "-link", label: "Booking", url: "https://example.com/" + id }]
  };
}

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
        var node = { className: "", innerHTML: "", parentNode: null };
        return node;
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

  function fire(name, event) {
    (listeners[name] || []).forEach(function (fn) { fn(event); });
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

  return {
    api: sandbox.TRAVEL_LOG_TEST_HOOKS,
    sandbox: sandbox,
    storage: storage,
    shown: shown,
    fire: fire,
    click: click,
    waitReady: waitReady
  };
}

function locations(entries) {
  return entries.map(function (entry) { return entry.location; }).join(", ");
}

function dates(entries) {
  return entries.map(function (entry) {
    return entry.date + " " + entry.location;
  }).join(" | ");
}

function signature(entry) {
  return [entry.trip, entry.date, entry.time, entry.location, entry.description].join(" | ");
}

function brief(entry) {
  return entry.date + " " + (entry.time || "-") + " " + entry.location;
}

function exportLine(api, entry) {
  var parts = [
    entry.date,
    "Location: " + api.exportValue(entry.location),
    "Description: " + api.exportValue(entry.description)
  ];
  if (entry.time) parts.splice(1, 0, "Time: " + api.exportValue(entry.time));
  if (entry.notes) parts.push("Notes: " + api.exportValue(entry.notes));
  return parts.join(" | ");
}

var parser = loadApp({});
var api = parser.api;

assert(source.indexOf("trips, events, links, and attachments") !== -1, "replace warning mentions links and attachments");

function places(line) {
  return locations(api.parseFreeformEvents("Spain 2027 Trip\n" + line));
}

assert(places("5/5 Relax at the Parador") === "Parador", "relax does not become LAX, got " + places("5/5 Relax at the Parador"));
assert(places("5/6 Friendship dinner in Madrid") === "Madrid", "friendship does not become Ship, got " + places("5/6 Friendship dinner in Madrid"));
assert(places("5/6 Shipping paperwork in Bilbao") === "Bilbao", "shipping does not become Ship, got " + places("5/6 Shipping paperwork in Bilbao"));
assert(places("5/4 Arrive Madrid at 4:45 PM") === "Madrid", "arrive stops before at, got " + places("5/4 Arrive Madrid at 4:45 PM"));
assert(places("5/11 Hotel: Parador (1 night)") === "Parador", "hotel parenthetical is not a second place, got " + places("5/11 Hotel: Parador (1 night)"));
assert(places("5/11 Hotel: Radisson Collection.") === "Radisson Collection", "hotel period is not part of the name, got " + places("5/11 Hotel: Radisson Collection."));
assert(places("5/11 Hotel: Parador de Alcala") === "Parador de Alcala", "specific hotel name is kept, got " + places("5/11 Hotel: Parador de Alcala"));
assert(places("5/11 Arrive Santiago lunch with train") === "Santiago, Train", "arrive keeps the city and a whole-word train, got " + places("5/11 Arrive Santiago lunch with train"));
assert(places("5/8 Fly to Seattle") === "Seattle", "fly to Seattle stays one place, got " + places("5/8 Fly to Seattle"));
assert(places("5/8 Fly to Seattle for dinner") === "Seattle", "fly to stops before lowercase words, got " + places("5/8 Fly to Seattle for dinner"));
assert(places("5/6 Board Train") === "Train", "board train still finds Train, got " + places("5/6 Board Train"));
assert(places("5/3 LAX - Madrid") === "LAX, Madrid", "route lines still split, got " + places("5/3 LAX - Madrid"));
assert(places("5/4 Walk around town") === "Unspecified", "a line with no place stays unspecified, got " + places("5/4 Walk around town"));

var timedPlace = api.parseFreeformEvents("Spain 2027 Trip\n5/4 Arrive Madrid at 4:45 PM");
assert(timedPlace.length === 1 && timedPlace[0].time === "16:45", "4:45 PM is still stored once, got " + timedPlace.map(function (entry) { return entry.time; }).join(","));

var email = api.parseFreeformEvents("Spain 2027 Trip\n5/4 Email hotels@radisson.com about Madrid")[0];
assert(email && email.description === "Email hotels@radisson.com about Madrid", "email in a freeform line is kept, got " + JSON.stringify(email && email.description));
assert(email && email.location === "Madrid", "Madrid still resolves, got " + JSON.stringify(email && email.location));
assert(email && email.date === "2027-05-04", "date stays on the heading year, got " + (email && email.date));

var mixedEmail = api.parseFreeformEvents("Spain 2027 Trip\n5/4 Contact ada@example.com @ 3 PM in Bilbao")[0];
assert(mixedEmail && mixedEmail.description === "Contact ada@example.com at 3 PM in Bilbao", "email stays and the clock @ is rewritten, got " + JSON.stringify(mixedEmail && mixedEmail.description));
assert(mixedEmail && mixedEmail.time === "15:00", "clock after the email is still stored, got " + JSON.stringify(mixedEmail && mixedEmail.time));
assert(mixedEmail && mixedEmail.location === "Bilbao", "Bilbao still resolves, got " + JSON.stringify(mixedEmail && mixedEmail.location));

var numericDomain = api.parseFreeformEvents("Trip 2027\n6/1 Write user@123.com in Madrid")[0];
assert(numericDomain && numericDomain.description === "Write user@123.com in Madrid", "an @ before a digit inside an email is kept, got " + JSON.stringify(numericDomain && numericDomain.description));

var clockAt = api.parseFreeformEvents("Trip 2027\n6/2 @ 10 AM Train")[0];
assert(clockAt && clockAt.time === "10:00", "@ 10 AM still imports as 10:00, got " + JSON.stringify(clockAt && clockAt.time));
assert(clockAt && clockAt.description === "at 10 AM Train", "a leading clock @ still reads as at, got " + JSON.stringify(clockAt && clockAt.description));
assert(clockAt && clockAt.location === "Train", "Train still resolves, got " + JSON.stringify(clockAt && clockAt.location));

var exportedEmail = api.parseFreeformEvents("Trip 2027\n2027-06-03 | Location: Madrid | Description: Email hotels@radisson.com | Notes: a@b.com")[0];
assert(exportedEmail && exportedEmail.description === "Email hotels@radisson.com", "export lines keep @ in the description, got " + JSON.stringify(exportedEmail && exportedEmail.description));
assert(exportedEmail && exportedEmail.notes === "a@b.com", "export lines keep @ in notes, got " + JSON.stringify(exportedEmail && exportedEmail.notes));

var starred = api.parseFreeformEvents([
  "Hotel Trip",
  "2027-06-01 | Location: Paris | Description: Stay at 5* hotel | Notes: Rating **** and code AB*99"
].join("\n"));
assert(starred.length === 1, "starred export line imports as one event, got " + starred.length);
assert(starred[0] && starred[0].description === "Stay at 5* hotel", "description keeps the hotel star, got " + JSON.stringify(starred[0] && starred[0].description));
assert(starred[0] && starred[0].notes === "Rating **** and code AB*99", "notes keep star ratings and starred codes, got " + JSON.stringify(starred[0] && starred[0].notes));

api.setEntries([{
  id: "star-1",
  trip: "Hotel Trip",
  date: "2027-06-01",
  time: "",
  location: "Paris",
  description: "Stay at 5* hotel",
  notes: "Rating **** and code AB*99",
  attachments: [],
  links: []
}]);
var starRoundTrip = api.parseFreeformEvents(api.buildExportText());
assert(starRoundTrip.length === 1 && starRoundTrip[0].description === "Stay at 5* hotel" && starRoundTrip[0].notes === "Rating **** and code AB*99", "TXT export round-trip keeps asterisks, got " + JSON.stringify(starRoundTrip.map(function (entry) {
  return { description: entry.description, notes: entry.notes };
})));

var bullets = api.parseFreeformEvents([
  "Spain 2027 Trip",
  "* 5/8 Stay at 5* hotel",
  "• 5/9 Board Ship",
  "• * 5/10 Train to Madrid"
].join("\n"));
assert(bullets.length === 4, "leading bullets still import, got " + bullets.length);
assert(bullets[0] && bullets[0].date === "2027-05-08" && bullets[0].description === "Stay at 5* hotel", "leading star bullet is removed and the rating star stays, got " + JSON.stringify(bullets[0] && bullets[0].description));
assert(bullets[1] && bullets[1].date === "2027-05-09" && bullets[1].location === "Ship", "leading dot bullet still imports, got " + JSON.stringify(bullets[1] && bullets[1].location));
assert(bullets[2] && bullets[2].date === "2027-05-10" && bullets[3] && bullets[3].date === "2027-05-10", "stacked leading bullets still import, got " + JSON.stringify(bullets.slice(2).map(signature)));

var inlineBullet = api.parseFreeformEvents("Spain 2027 Trip\n5/11 • Madrid • lunch");
assert(inlineBullet.length === 1 && inlineBullet[0].location === "Madrid" && inlineBullet[0].description.indexOf("*") === -1 && inlineBullet[0].description.indexOf("Madrid") !== -1, "inline bullets still separate words, got " + JSON.stringify(inlineBullet.map(function (entry) { return entry.description; })));

assert(api.importTime("4:45 PM Arrive Bilbao") === "16:45", "time at the start is 16:45");
assert(api.importTime("1:50 PM LAX") === "13:50", "afternoon time at the start is 13:50");
assert(api.importTime("8:10 AM Fly to Seattle") === "08:10", "morning time at the start is 08:10");
assert(api.importTime("12:00 AM Board") === "00:00", "midnight at the start is 00:00");
assert(api.importTime("12 PM lunch") === "12:00", "noon at the start stays 12:00");
assert(api.importTime("Fly to Seattle @ 10 AM") === "10:00", "at-sign time stays 10:00");
assert(api.importTime("Arrive at 4:45 PM") === "16:45", "time after a word stays 16:45");
assert(api.importTime("Board at 12 AM") === "00:00", "12 AM after a word stays 00:00");
assert(api.importTime("Bilbao all day") === "", "a line without a clock has no time");
assert(api.importTime("13:50 Arrive Madrid") === "13:50", "24-hour time at the start is 13:50");
assert(api.importTime("17:50 Arrive Bilbao") === "17:50", "evening 24-hour time is 17:50");
assert(api.importTime("09:15 Board Train") === "09:15", "padded morning time is 09:15");
assert(api.importTime("9:00 Depart") === "09:00", "unpadded morning clock is 09:00");
assert(api.importTime("0:05 Depart") === "00:05", "midnight hour is 00:05");
assert(api.importTime("Arrive Madrid 13:50") === "13:50", "24-hour time after words is 13:50");
assert(api.importTime("Board Train @ 10:00") === "10:00", "24-hour time after @ is 10:00");
assert(api.importTime("Hotel: Parador (1 night)") === "", "a parenthetical count is not a time");
assert(api.importTime("Delay 25:30") === "", "hour 25 is not stored");
assert(api.importTime("Delay 13:60") === "", "minute 60 is not stored");

var leading = api.parseFreeformEvents([
  "Spain 2027 Trip",
  "Mon 5/3 1:50 PM LAX - Madrid",
  "Tue 5/4 4:45 PM Arrive Bilbao",
  "Wed 5/5 Bilbao all day"
].join("\n"));
assert(leading.length === 4, "route plus two later lines import as 4 events, got " + leading.length + " " + leading.map(brief).join(" | "));
assert(leading[0] && leading[0].date === "2027-05-03" && leading[0].time === "13:50" && leading[0].location === "LAX", "LAX keeps 1:50 PM, got " + brief(leading[0] || {}));
assert(leading[1] && leading[1].date === "2027-05-03" && leading[1].location === "Madrid" && leading[1].time === "", "Madrid stays on the same flight date, got " + brief(leading[1] || {}));
assert(leading[2] && leading[2].date === "2027-05-04" && leading[2].time === "16:45" && leading[2].location === "Bilbao", "Arrive Bilbao keeps 4:45 PM, got " + brief(leading[2] || {}));
assert(leading[3] && leading[3].date === "2027-05-05" && leading[3].time === "" && leading[3].location === "Bilbao", "a dateline without a clock stays untimed, got " + brief(leading[3] || {}));

var atSign = api.parseFreeformEvents("Alaska Trip\nThu 6/4 Board Train @ 10 AM");
assert(atSign.length === 1 && atSign[0].time === "10:00" && atSign[0].location === "Train" && atSign[0].date === new Date().getFullYear() + "-06-04", "an @ time still imports, got " + atSign.map(brief).join(" | "));

var clocks = api.parseFreeformEvents([
  "Spain 2027 Trip",
  "Mon 5/4 13:50 Arrive Madrid",
  "Mon 5/4 17:50 Arrive Bilbao",
  "Thu 6/4 09:15 Board Train",
  "Thu 6/4 Board Train @ 10 AM",
  "5/8 Fly to Seattle"
].join("\n"));
assert(clocks.length === 5, "five dated events imported, got " + clocks.length + " " + clocks.map(brief).join(" | "));
assert(clocks[0] && clocks[0].time === "13:50" && clocks[0].location === "Madrid" && clocks[0].date === "2027-05-04", "13:50 Madrid kept, got " + brief(clocks[0] || {}));
assert(clocks[1] && clocks[1].time === "17:50" && clocks[1].location === "Bilbao", "17:50 Bilbao kept, got " + brief(clocks[1] || {}));
assert(clocks[2] && clocks[2].time === "09:15" && clocks[2].location === "Train", "09:15 Train kept, got " + brief(clocks[2] || {}));
assert(clocks[3] && clocks[3].time === "10:00" && clocks[3].location === "Train", "@ 10 AM still imports, got " + brief(clocks[3] || {}));
assert(clocks[4] && clocks[4].time === "" && clocks[4].location === "Seattle", "a dateline without a clock stays untimed, got " + brief(clocks[4] || {}));
assert(api.formatTime(clocks[0].time).indexOf("1:50") !== -1 && api.formatTime(clocks[0].time).indexOf("PM") !== -1, "stored 13:50 still displays as 1:50 PM, got " + api.formatTime(clocks[0].time));

var fileImport = api.parseFreeformEvents([
  "Spain Trip",
  "Mon 5/3/2027 LAX - Madrid",
  "Tue 5/4 Arrive Madrid"
].join("\n"));
assert(dates(fileImport) === "2027-05-03 LAX | 2027-05-03 Madrid | 2027-05-04 Madrid", "slash dates keep an explicit year and the following line uses it, got " + dates(fileImport));

var shortYear = api.parseFreeformEvents("Alaska Trip\n4/8/27 Fly to Seattle");
assert(dates(shortYear) === "2027-04-08 Seattle", "two-digit slash year 27 is 2027, got " + dates(shortYear));

var headingYear = api.parseFreeformEvents("Spain 2027 Trip\nMon 5/3 LAX - Madrid");
assert(dates(headingYear) === "2027-05-03 LAX | 2027-05-03 Madrid", "a heading year still applies when the date has no year, got " + dates(headingYear));

var ranged = api.parseFreeformEvents("Madrid Trip\n5/3-11 Madrid");
assert(ranged.length === 1 && ranged[0].date.indexOf("-05-03") !== -1 && ranged[0].date.indexOf("2011") === -1, "a day range written with a hyphen is not read as a year, got " + dates(ranged));

var dashedYear = api.parseFreeformEvents([
  "Madrid Trip",
  "5-3-2027 LAX - Madrid",
  "Tue 5-4-2027 4:45 PM Arrive Madrid",
  "5/6 Train to Bilbao"
].join("\n"));
assert(dates(dashedYear) === "2027-05-03 LAX | 2027-05-03 Madrid | 2027-05-04 Madrid | 2027-05-06 Bilbao | 2027-05-06 Train", "a dashed year is kept and applies to the next lines, got " + dates(dashedYear));
assert(dashedYear[0] && dashedYear[0].description === "LAX - Madrid" && dashedYear[2] && dashedYear[2].time === "16:45", "the dashed year is not left in the description and the clock is kept, got " + dashedYear.map(signature).join(" | "));

var dottedYear = api.parseFreeformEvents("Madrid Trip\n5.3.2027 13:50 Fly to Seattle\n6.1 Arrive Madrid");
assert(dates(dottedYear) === "2027-05-03 Seattle | 2027-06-01 Madrid", "a dotted year is kept and applies to the next line, got " + dates(dottedYear));
assert(dottedYear[0] && dottedYear[0].time === "13:50" && dottedYear[0].description.indexOf("2027") === -1, "the dotted year is not left in the description, got " + signature(dottedYear[0] || {}));

var laterDashedYear = api.parseFreeformEvents("Holiday 2026 Trip\n12/31 Dinner in Madrid\n5-3-2027 Fly to Seattle");
assert(dates(laterDashedYear) === "2026-12-31 Madrid | 2027-05-03 Seattle", "a later dashed year replaces the heading year, got " + dates(laterDashedYear));

api.setEntries([
  { id: "a", trip: "Alaska Trip", date: "2027-04-08", time: "", location: "Seattle", description: "Fly to Seattle", notes: "", attachments: [], links: [] },
  { id: "b", trip: "5/3 Spain", date: "2027-05-03", time: "", location: "Madrid", description: "Arrive Madrid", notes: "", attachments: [], links: [] },
  { id: "c", trip: "6/15-6/20 Europe", date: "2027-06-15", time: "13:50", location: "Bilbao", description: "Board train", notes: "", attachments: [], links: [] }
]);
var datedTrips = api.parseFreeformEvents(api.buildExportText()).map(signature);
assert(datedTrips.join("\n") === [
  "Alaska Trip | 2027-04-08 |  | Seattle | Fly to Seattle",
  "5/3 Spain | 2027-05-03 |  | Madrid | Arrive Madrid",
  "6/15-6/20 Europe | 2027-06-15 | 13:50 | Bilbao | Board train"
].join("\n"), "TXT round trip keeps date-shaped trip titles, got\n" + datedTrips.join("\n"));

var freeform = api.parseFreeformEvents([
  "Spain 2027 Trip",
  "Mon 5/3 LAX - Madrid",
  "5/8 Fly to Seattle"
].join("\n")).map(signature);
assert(freeform.join("\n") === [
  "Spain 2027 Trip | 2027-05-03 |  | LAX | LAX - Madrid",
  "Spain 2027 Trip | 2027-05-03 |  | Madrid | LAX - Madrid",
  "Spain 2027 Trip | 2027-05-08 |  | Seattle | Fly to Seattle"
].join("\n"), "freeform date lines stay events, got\n" + freeform.join("\n"));

var mixedTitle = api.parseFreeformEvents([
  "5/8 Fly to Seattle",
  "2027-05-09 | Location: Seattle | Description: Tour"
].join("\n")).map(signature);
assert(mixedTitle.join("\n") === [
  "Imported Trip | " + new Date().getFullYear() + "-05-08 |  | Seattle | Fly to Seattle",
  "Imported Trip | 2027-05-09 |  | Seattle | Tour"
].join("\n"), "a freeform flight before an exported row is still an event, got\n" + mixedTitle.join("\n"));

var afterBlankDate = api.parseFreeformEvents([
  "Spain Trip",
  "5/3",
  "5/4 Fly to Seattle"
].join("\n")).map(signature);
assert(afterBlankDate.join("\n") === "Spain Trip | " + new Date().getFullYear() + "-05-04 |  | Seattle | Fly to Seattle", "a date line with no description does not drop the following event, got\n" + afterBlankDate.join("\n"));

var pathNote = "Tickets saved at C:\\Users\\John\\Documents\\notes\\boarding.pdf";
var pathSource = {
  date: "2027-05-04",
  time: "13:50",
  location: "Madrid",
  description: "Arrive Madrid",
  notes: pathNote
};
var pathImported = api.parseExportLine(api.normalizeImportLine(exportLine(api, pathSource)), "Path Trip");
assert(pathImported && pathImported.notes === pathNote, "Windows path in notes round-trips, got " + JSON.stringify(pathImported && pathImported.notes));
assert(pathImported && pathImported.location === "Madrid" && pathImported.description === "Arrive Madrid", "path row keeps location and description");
assert(pathImported && pathImported.time === "13:50" && pathImported.date === "2027-05-04", "path row keeps date and time");

var mixed = {
  date: "2027-06-15",
  time: "09:00",
  location: "Paris | France",
  description: "Hotel check-in | lobby",
  notes: "Gate | 12A\nSee C:\\notes\nSeat | 14C"
};
var mixedImported = api.parseExportLine(api.normalizeImportLine(exportLine(api, mixed)), "Mixed Trip");
assert(mixedImported && mixedImported.location === mixed.location, "piped location round-trips, got " + JSON.stringify(mixedImported && mixedImported.location));
assert(mixedImported && mixedImported.description === mixed.description, "piped description round-trips, got " + JSON.stringify(mixedImported && mixedImported.description));
assert(mixedImported && mixedImported.notes === mixed.notes, "pipes, newline, and \\n in notes round-trip, got " + JSON.stringify(mixedImported && mixedImported.notes));

var trailing = "folder\\\nnext line";
assert(api.importValue(api.exportValue(trailing)) === trailing, "backslash at end of a line round-trips, got " + JSON.stringify(api.importValue(api.exportValue(trailing))));
assert(api.importValue("line1\\nline2") === "line1\nline2", "older exports still restore escaped newlines");

var pathEvents = api.parseFreeformEvents(["Path Trip", exportLine(api, pathSource)].join("\n"));
assert(pathEvents.length === 1 && pathEvents[0].notes === pathNote, "file import keeps the Windows path, got " + JSON.stringify(pathEvents[0] && pathEvents[0].notes));

function savedEntries(storage) {
  return JSON.parse(storage[storageKey]);
}

function savedTrips(storage) {
  return JSON.parse(storage[storageKey + "-trips"]);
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
  },
  "Alaska Trip": {
    attachments: [attachment("ship", "boarding-pass.txt")],
    links: [{ id: "ship-link", label: "Ship", url: "https://ship.example/alaska" }]
  }
});
stored[storageKey + "-settings"] = JSON.stringify({ descriptionSearchMethod: "gemini" });
stored[storageKey + "-meta"] = JSON.stringify({ updatedAt: 1000 });

var app = loadApp(stored);
app.fire("DOMContentLoaded");
app.waitReady().then(function () {
  app.sandbox.pendingImportFileText = "This file has no dated events";
  app.click("confirm-import-file-replace");
  assert(savedEntries(stored).length === 2, "a file with no events does not erase the itinerary, got " + savedEntries(stored).length);
  assert(savedTrips(stored)["Spain 2027 Trip"] && savedTrips(stored)["Spain 2027 Trip"].attachments[0].name === "passport.txt", "a file with no events keeps trip files");

  app.sandbox.pendingImportFileText = [
    "Spain 2027 Trip",
    "2027-06-01 | Location: Madrid | Description: Added stop"
  ].join("\n");
  app.click("import-file-add");
  assert(savedEntries(stored).length === 3, "add import keeps existing events, got " + savedEntries(stored).length);
  assert(savedTrips(stored)["Alaska Trip"].attachments[0].name === "boarding-pass.txt", "add import keeps other trip files");
  assert(savedTrips(stored)["Spain 2027 Trip"].attachments[0].name === "passport.txt", "add import keeps that trip's files");

  app.sandbox.pendingImportFileText = [
    "Spain 2027 Trip",
    "2027-06-01 | Location: Madrid | Description: Revised arrival"
  ].join("\n");
  app.click("import-file-replace");
  var warning = app.shown[0] ? app.shown[0].innerHTML : "";
  assert(warning.indexOf("links, and attachments") !== -1, "replace confirmation names links and attachments, got " + warning);
  assert(savedEntries(stored).length === 3, "the confirmation step does not import yet, got " + savedEntries(stored).length);

  app.click("confirm-import-file-replace");
  var entries = savedEntries(stored);
  var trips = savedTrips(stored);
  assert(entries.length === 1 && entries[0].description === "Revised arrival", "replace import keeps only the file's events, got " + entries.map(function (item) { return item.description; }).join(","));
  assert(!entries[0].attachments.length, "replace import drops old event attachments");
  assert(Object.keys(trips).length === 0, "replace import drops trip files for every trip, got " + Object.keys(trips).join(","));
  assert(JSON.parse(stored[storageKey + "-settings"]).descriptionSearchMethod === "gemini", "replace import keeps app settings");

  if (failures) {
    console.error(failures + " failed");
    process.exit(1);
  }
  console.log("all passed");
}).catch(function (error) {
  console.error(error);
  process.exit(1);
});
