(function () {
  var storageKey = "travel-log-entries-v1";
  var databaseName = "travel-log-storage";
  var databaseStore = "state";
  var params = new URLSearchParams(window.location.search);
  var place = (params.get("location") || "Madrid").trim();
  var trip = (params.get("trip") || "").trim();
  var mapQuery = (params.get("mapQuery") || place).trim();
  var storedEntries = [];
  var state = {
    title: place,
    summary: "",
    image: "",
    source: "",
    sourceName: "",
    lat: null,
    lon: null,
    nearby: []
  };

  document.addEventListener("DOMContentLoaded", function () {
    setText("place-title", place);
    setText("saved-place", place);
    setText("trip-label", trip || "Travel Log");
    loadEntries().then(function (entries) {
      storedEntries = entries;
      renderCalendar(matchingEntries());
      renderCards(matchingEntries());
      loadPlace();
    });
  });

  function loadPlace() {
    setStatus("Loading live data");
    lookupGrokPlace(place)
      .then(function (result) {
        if (result) return result;
        setStatus("Searching Wikipedia");
        return lookupWikipedia(place);
      })
      .then(function (result) {
        if (result) {
          applyPlaceResult(result);
        } else {
          setStatus("Using Google search");
          state.source = googleSearchUrl(place);
          state.sourceName = "Google Search";
        }
        updateHero();
        return state.lat && state.lon ? state : geocodePlace(place);
      })
      .then(function () {
        updateMap();
        updateCoordinates();
        return Promise.all([loadWeather(), loadNearby()]);
      })
      .then(function () {
        renderCards(matchingEntries());
        setStatus(state.sourceName === "Google Search" ? "Google search ready" : "Loaded from " + (state.sourceName || "web data"));
      })
      .catch(function () {
        setStatus("Using local itinerary");
        updateHero();
        geocodePlace(place).then(function () {
          updateMap();
          updateCoordinates();
          loadWeather();
          loadNearby().then(function () {
            renderCards(matchingEntries());
          });
        });
      });
  }

  function lookupGrokPlace(query) {
    setStatus("Searching Grok");
    return tryGrokPlaceEndpoints(query, grokPlaceEndpoints(), 0)
      .catch(function () {
        return null;
      });
  }

  function tryGrokPlaceEndpoints(query, endpoints, index) {
    if (index >= endpoints.length) return Promise.resolve(null);
    return fetchJson(endpoints[index] + "?location=" + encodeURIComponent(query))
      .then(function (result) {
        if (!result || !result.summary || !isRelevantWikipediaTitle(query, result.title || query)) return null;
        return {
          sourceName: "Grok",
          title: result.title || query,
          summary: result.summary || "",
          source: result.source || "https://grok.com/?q=" + encodeURIComponent(query),
          lat: result.lat || null,
          lon: result.lon || null
        };
      })
      .catch(function () {
        return tryGrokPlaceEndpoints(query, endpoints, index + 1);
      });
  }

  function grokPlaceEndpoints() {
    var configured = window.TRAVEL_LOG_GROK_ENDPOINT;
    var endpoints = configured ? [configured] : [];
    endpoints.push("./api/grok-place");
    if (window.location.protocol === "http:" && /^(127\.0\.0\.1|localhost)$/.test(window.location.hostname)) {
      endpoints.push("http://127.0.0.1:8790/api/grok-place");
    }
    return unique(endpoints);
  }

  function lookupWikipedia(query) {
    return searchWikipedia(query)
      .then(function (title) {
        if (!title) return null;
        return fetchJson("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title));
      })
      .then(function (summary) {
        if (!summary) return null;
        return {
          sourceName: "Wikipedia",
          title: summary.title || place,
          summary: summary.extract || "",
          image: summary.thumbnail && summary.thumbnail.source ? summary.thumbnail.source : "",
          source: summary.content_urls && summary.content_urls.desktop ? summary.content_urls.desktop.page : "",
          lat: summary.coordinates ? summary.coordinates.lat : null,
          lon: summary.coordinates ? summary.coordinates.lon : null
        };
      })
      .catch(function () {
        return null;
      });
  }

  function applyPlaceResult(result) {
    state.title = result.title || place;
    state.summary = result.summary || "";
    state.image = result.image || "";
    state.source = result.source || "";
    state.sourceName = result.sourceName || "";
    if (result.lat && result.lon) {
      state.lat = result.lat;
      state.lon = result.lon;
    }
    if (result.sourceName) setStatus("Loaded from " + result.sourceName);
  }

  function searchWikipedia(query) {
    var url = "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(query) + "&format=json&origin=*";
    return fetchJson(url).then(function (data) {
      var hits = data.query && data.query.search ? data.query.search : [];
      for (var i = 0; i < hits.length; i += 1) {
        if (isRelevantWikipediaTitle(query, hits[i].title)) return hits[i].title;
      }
      return "";
    });
  }

  function isRelevantWikipediaTitle(query, title) {
    var queryWords = meaningfulWords(query);
    var titleText = normalizeText(title);
    if (!queryWords.length) return false;
    if (queryWords.length === 1 && queryWords[0].length <= 3) return true;
    return queryWords.every(function (word) {
      return titleText.indexOf(word) !== -1;
    });
  }

  function meaningfulWords(value) {
    return normalizeText(value).split(" ").filter(function (word) {
      return word.length > 1 && ["the", "and", "de", "del", "la", "le", "of"].indexOf(word) === -1;
    });
  }

  function normalizeText(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function unique(values) {
    var seen = {};
    return values.filter(function (value) {
      if (seen[value]) return false;
      seen[value] = true;
      return true;
    });
  }

  function geocodePlace(query) {
    var url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" + encodeURIComponent(query);
    return fetchJson(url).then(function (data) {
      if (!data || !data.length) return;
      state.lat = Number(data[0].lat);
      state.lon = Number(data[0].lon);
      if (!state.summary && data[0].display_name) state.summary = data[0].display_name;
    });
  }

  function loadWeather() {
    if (!state.lat || !state.lon) return Promise.resolve();
    var url = "https://api.open-meteo.com/v1/forecast?latitude=" + encodeURIComponent(state.lat) + "&longitude=" + encodeURIComponent(state.lon) + "&current=temperature_2m,wind_speed_10m&temperature_unit=fahrenheit&wind_speed_unit=mph";
    return fetchJson(url).then(function (data) {
      if (!data.current) return;
      setText("weather-temp", Math.round(data.current.temperature_2m) + " F");
      setText("weather-note", "Wind " + Math.round(data.current.wind_speed_10m) + " mph");
    }).catch(function () {
      setText("weather-note", "Weather unavailable");
    });
  }

  function loadNearby() {
    if (!state.lat || !state.lon) return Promise.resolve();
    var url = "https://en.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=" + encodeURIComponent(state.lat + "|" + state.lon) + "&gsradius=10000&gslimit=4&format=json&origin=*";
    return fetchJson(url).then(function (data) {
      state.nearby = data.query && data.query.geosearch ? data.query.geosearch : [];
      if (state.nearby.length) {
        setText("nearby-value", state.nearby[0].title);
        setText("nearby-note", Math.round(state.nearby[0].dist / 100) / 10 + " km away");
      }
    }).catch(function () {
      setText("nearby-note", "Nearby places unavailable");
    });
  }

  function updateHero() {
    setText("place-title", state.title || place);
    setText("summary", state.summary || "No web summary found yet. Your local itinerary cards are still available below.");
    setText("saved-place", state.title || place);
    var source = document.getElementById("source-link");
    if (source && state.source) source.href = state.source;
  }

  function updateMap() {
    var mapCard = document.getElementById("map-card");
    var mapLink = document.getElementById("map-link");
    if (!mapCard) return;
    if (state.lat && state.lon) {
      mapCard.innerHTML = tileMapHtml(state.lat, state.lon) + '<div class="pin pin-one"><span>1</span></div><div class="pin pin-two"><span>2</span></div><div class="pin pin-three"><span>3</span></div>';
      if (mapLink) mapLink.href = googleMapsUrl();
    } else if (state.image) {
      mapCard.innerHTML = '<img alt="' + esc(state.title || place) + '" src="' + esc(state.image) + '">';
    } else {
      mapCard.innerHTML = '<div class="map-fallback">Map unavailable</div>';
    }
  }

  function tileMapHtml(lat, lon) {
    var zoom = 12;
    var centerX = lonToTile(lon, zoom);
    var centerY = latToTile(lat, zoom);
    var html = '<div class="tile-map" role="img" aria-label="Map of ' + esc(state.title || place) + '">';
    for (var y = centerY - 1; y <= centerY + 1; y += 1) {
      for (var x = centerX - 1; x <= centerX + 1; x += 1) {
        html += '<img alt="" src="https://tile.openstreetmap.org/' + zoom + "/" + x + "/" + y + '.png">';
      }
    }
    return html + "</div>";
  }

  function lonToTile(lon, zoom) {
    return Math.floor((Number(lon) + 180) / 360 * Math.pow(2, zoom));
  }

  function latToTile(lat, zoom) {
    var radians = Number(lat) * Math.PI / 180;
    return Math.floor((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2 * Math.pow(2, zoom));
  }

  function updateCoordinates() {
    if (!state.lat || !state.lon) return;
    setText("coord-value", state.lat.toFixed(3) + ", " + state.lon.toFixed(3));
    setText("coord-note", "Resolved from web data");
  }

  function googleMapsUrl() {
    var query = mapQuery || state.title || place;
    if (query !== place && !queryHasExplicitPlaceContext(query, place)) {
      query += ", " + place;
    }
    if (state.lat && state.lon && query === place) {
      query += " " + state.lat + "," + state.lon;
    }
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
  }

  function googleSearchUrl(query) {
    return "https://www.google.com/search?q=" + encodeURIComponent(query);
  }

  function queryHasExplicitPlaceContext(query, location) {
    var normalizedQuery = String(query || "").toLowerCase();
    var normalizedLocation = String(location || "").toLowerCase();
    return normalizedLocation && normalizedQuery.indexOf(", " + normalizedLocation) !== -1;
  }

  function renderCards(entries) {
    var cards = document.getElementById("cards");
    if (!cards) return;
    var items = entries.slice(0, 4).map(function (entry) {
      var clock = formatTime(entry.time);
      return {
        title: entry.description || entry.location,
        label: formatDate(entry.date) + (clock ? " at " + clock : ""),
        body: entry.notes || entry.trip || "Travel Log"
      };
    });
    if (!items.length && state.nearby.length) {
      items = state.nearby.map(function (nearby) {
        return {
          title: nearby.title,
          label: Math.round(nearby.dist / 100) / 10 + " km away",
          body: "Nearby place from Wikipedia"
        };
      });
    }
    if (!items.length) {
      items = [{ title: state.title || place, label: "Destination", body: state.summary || "Add this place to an itinerary to see trip cards here." }];
    }
    cards.innerHTML = items.map(function (item) {
      return '<article class="card">' + (state.image ? '<img alt="" src="' + esc(state.image) + '">' : "") + '<div class="card-content"><span class="muted">' + esc(item.label) + '</span><h3>' + esc(item.title) + '</h3><p>' + esc(item.body) + '</p></div></article>';
    }).join("");
    setText("card-count", items.length + (items.length === 1 ? " card" : " cards"));
  }

  function renderCalendar(entries) {
    var grid = document.getElementById("calendar-grid");
    if (!grid) return;
    var marks = calendarMarks(entries);
    var base = new Date(marks.year, marks.month, 1);
    var first = new Date(marks.year, marks.month, 1);
    var last = new Date(marks.year, marks.month + 1, 0);
    var names = ["S", "M", "T", "W", "T", "F", "S"];
    var html = names.map(function (name) { return "<strong>" + name + "</strong>"; }).join("");
    for (var i = 0; i < first.getDay(); i += 1) html += "<span></span>";
    for (var day = 1; day <= last.getDate(); day += 1) {
      html += '<span class="day' + (marks.days.indexOf(day) !== -1 ? " active" : "") + '">' + day + "</span>";
    }
    grid.innerHTML = html;
    setText("calendar-title", new Intl.DateTimeFormat("en-US", { month: "long" }).format(base));
    setText("calendar-year", String(marks.year));
  }

  function calendarMarks(entries) {
    var list = entries || [];
    var base = null;
    var index;
    for (index = 0; index < list.length; index += 1) {
      base = entryDateOrNull(list[index].date);
      if (base) break;
    }
    if (!base) base = new Date();
    var month = base.getMonth();
    var year = base.getFullYear();
    var days = [];
    list.forEach(function (entry) {
      var date = entryDateOrNull(entry.date);
      if (!date || date.getMonth() !== month || date.getFullYear() !== year) return;
      if (days.indexOf(date.getDate()) === -1) days.push(date.getDate());
    });
    return { year: year, month: month, days: days };
  }

  function matchingEntries() {
    return storedEntries.filter(function (entry) {
      var samePlace = String(entry.location || "").toLowerCase() === place.toLowerCase();
      var sameTrip = !trip || String(entry.trip || "").toLowerCase() === trip.toLowerCase();
      return samePlace && sameTrip;
    }).sort(function (a, b) {
      return eventStamp(a) - eventStamp(b);
    });
  }

  function eventStamp(entry) {
    var date = entryDateOrNull(entry && entry.date);
    if (!date) return 0;
    var time = canonicalTime(entry && entry.time) || "00:00";
    var clock = time.split(":");
    var parsed = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Number(clock[0]), Number(clock[1]), Number(clock[2] || 0));
    var ms = parsed.getTime();
    return isNaN(ms) ? 0 : ms;
  }

  function loadEntries() {
    var localSnapshot = loadLocalSnapshot();
    return loadIndexedSnapshot().then(function (indexedSnapshot) {
      return chooseDashboardEntries(localSnapshot, indexedSnapshot);
    }).catch(function () {
      return localSnapshot.entries || [];
    });
  }

  function chooseDashboardEntries(localSnapshot, indexedSnapshot) {
    var localEntries = localSnapshot && Array.isArray(localSnapshot.entries) ? localSnapshot.entries : null;
    var indexedEntries = indexedSnapshot && Array.isArray(indexedSnapshot.entries) ? indexedSnapshot.entries : null;
    if (indexedEntries && (localEntries === null || Number(indexedSnapshot.updatedAt || 0) >= Number(localSnapshot && localSnapshot.updatedAt || 0))) {
      return indexedEntries;
    }
    return localEntries || [];
  }

  function loadLocalSnapshot() {
    try {
      var raw = localStorage.getItem(storageKey);
      if (!raw) return { entries: null, updatedAt: 0 };
      var meta = {};
      try {
        meta = JSON.parse(localStorage.getItem(storageKey + "-meta") || "{}");
      } catch (error) {
        meta = {};
      }
      var parsed = JSON.parse(raw);
      return {
        entries: Array.isArray(parsed) ? parsed : null,
        updatedAt: Number(meta.updatedAt || 0)
      };
    } catch (error) {
      return { entries: null, updatedAt: 0 };
    }
  }

  function loadIndexedSnapshot() {
    if (!window.indexedDB) return Promise.resolve(null);
    return new Promise(function (resolve, reject) {
      var request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(databaseStore)) {
          db.createObjectStore(databaseStore, { keyPath: "id" });
        }
      };
      request.onerror = function () { reject(request.error); };
      request.onsuccess = function () {
        var db = request.result;
        var transaction = db.transaction(databaseStore, "readonly");
        var read = transaction.objectStore(databaseStore).get(storageKey);
        var settled = false;
        var snapshot = null;
        function finish(ok, value) {
          if (settled) return;
          settled = true;
          try { db.close(); } catch (error) {}
          if (ok) resolve(value);
          else reject(value);
        }
        read.onsuccess = function () {
          var value = read.result;
          snapshot = value && Array.isArray(value.entries) ? {
            entries: value.entries,
            updatedAt: Number(value.updatedAt || 0)
          } : null;
        };
        read.onerror = function () { finish(false, read.error); };
        transaction.oncomplete = function () { finish(true, snapshot); };
        transaction.onerror = function () { finish(false, transaction.error || read.error); };
        transaction.onabort = function () { finish(false, transaction.error || new Error("IndexedDB read aborted")); };
      };
    });
  }

  function fetchJson(url) {
    return fetch(url).then(function (response) {
      if (!response.ok) throw new Error("Request failed");
      return response.json();
    });
  }


  function setStatus(value) {
    setText("status", value);
  }

  function setText(id, value) {
    var element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  function entryDateOrNull(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var parsed = new Date(year, month - 1, day);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
    return parsed;
  }

  function formatDate(value) {
    var parsed = entryDateOrNull(value);
    if (!parsed) return "Invalid date";
    var iso = String(value || "").trim();
    var noon = new Date(iso + "T12:00:00");
    if (isNaN(noon.getTime())) return "Invalid date";
    try {
      return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(noon);
    } catch (error) {
      return "Invalid date";
    }
  }

  function pad(value) {
    return String(value).length === 1 ? "0" + value : String(value);
  }

  function canonicalTime(value) {
    var text = String(value || "").trim();
    var match = text.match(/^(\d{1,2})(?::(\d{1,2}))?(?::(\d{1,2}))?\s*(AM|PM)?$/i);
    if (!match) return "";
    var hour = Number(match[1]);
    var minute = Number(match[2] || "0");
    var second = Number(match[3] || "0");
    var meridiem = match[4] ? match[4].toUpperCase() : "";
    if (minute > 59 || second > 59 || hour > (meridiem ? 12 : 23) || (meridiem && hour < 1)) return "";
    if (meridiem === "PM" && hour !== 12) hour += 12;
    if (meridiem === "AM" && hour === 12) hour = 0;
    if (hour > 23) return "";
    var clock = pad(hour) + ":" + pad(minute);
    return second ? clock + ":" + pad(second) : clock;
  }

  function formatTime(value) {
    var text = String(value || "").trim();
    if (!text) return "";
    var canonical = canonicalTime(text);
    if (canonical) {
      var clock = canonical.split(":");
      var hours = Number(clock[0]);
      var minutes = Number(clock[1]);
      var parsed = new Date(2026, 0, 1, hours, minutes);
      if (parsed.getHours() === hours && parsed.getMinutes() === minutes) {
        try {
          return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(parsed);
        } catch (error) {
          return text;
        }
      }
    }
    if (/^\d{1,2}:\d{1,2}/.test(text)) return text;
    return "";
  }

  function esc(value) {
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  var testHost = typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : null);
  if (testHost && testHost.__TRAVEL_LOG_PLACE_TEST__) {
    testHost.__TRAVEL_LOG_PLACE_TEST__.chooseDashboardEntries = chooseDashboardEntries;
    testHost.__TRAVEL_LOG_PLACE_TEST__.formatDate = formatDate;
    testHost.__TRAVEL_LOG_PLACE_TEST__.formatTime = formatTime;
    testHost.__TRAVEL_LOG_PLACE_TEST__.entryDateOrNull = entryDateOrNull;
    testHost.__TRAVEL_LOG_PLACE_TEST__.calendarMarks = calendarMarks;
    testHost.__TRAVEL_LOG_PLACE_TEST__.eventStamp = eventStamp;
  }
})();
