(function () {
  var storageKey = "travel-log-entries-v1";
  var storageMetaKey = storageKey + "-meta";
  var databaseName = "travel-log-storage";
  var databaseStore = "state";
  var localState = loadLocalState();
  var entries = localState.entries || sampleEntries();
  var tripResources = localState.tripResources || {};
  var appSettings = localState.appSettings || defaultSettings();
  var storageReady = false;
  var storageSettled = false;
  var storageWritable = false;
  var pendingSave = false;
  var loadedFromStorage = false;
  var queuedClicks = [];
  var modalActionId = 0;
  var addTripDraft = null;
  var applyLocked = false;
  var saveQueue = Promise.resolve(true);
  var knownUpdatedAt = 0;
  var lastSaveFailure = "";

  function sampleEntries() {
    return [
    item("Alaska Trip", "2027-04-08", "", "Seattle", "Fly to Seattle", ""),
    item("Alaska Trip", "2027-04-10", "", "Ship", "Board Ship", ""),
    item("Alaska Trip", "2027-04-17", "", "LAX", "Fly to LAX", ""),
    item("Spain 2027 Trip", "2027-05-03", "", "LAX", "LAX to Madrid", ""),
    item("Spain 2027 Trip", "2027-05-03", "", "Madrid", "LAX to Madrid", ""),
    item("Spain 2027 Trip", "2027-05-04", "13:50", "Madrid", "Arrive Madrid", "Connecting flight to Bilbao at 4:45 PM."),
    item("Spain 2027 Trip", "2027-05-04", "17:50", "Bilbao", "Arrive Bilbao", "Hotel: Radisson Collection."),
    item("Spain 2027 Trip", "2027-05-04", "", "Radisson Collection", "Hotel: Radisson Collection", ""),
    item("Spain 2027 Trip", "2027-05-05", "", "Bilbao", "Bilbao all day", "Maybe meeting cousin."),
    item("Spain 2027 Trip", "2027-05-06", "10:00", "Train", "Board Train", "Tour of Bilbao provided by train."),
    item("Spain 2027 Trip", "2027-05-06", "", "Bilbao", "Tour of Bilbao provided by train", ""),
    item("Spain 2027 Trip", "2027-05-07", "", "Train", "Train", ""),
    item("Spain 2027 Trip", "2027-05-08", "", "Train", "Train", ""),
    item("Spain 2027 Trip", "2027-05-09", "", "Train", "Train", ""),
    item("Spain 2027 Trip", "2027-05-10", "", "Train", "Train", ""),
    item("Spain 2027 Trip", "2027-05-11", "", "Santiago", "Arrive Santiago lunch with train", "Hotel: Parador (1 night)."),
    item("Spain 2027 Trip", "2027-05-11", "", "Parador", "Hotel: Parador (1 night)", "")
    ];
  }

  document.addEventListener("DOMContentLoaded", function () {
    initializeStorage().then(function () {
      var clicks = queuedClicks.splice(0);
      clicks.forEach(function (event) {
        if (!event || !event.target || !event.target.closest) return;
        onClick(event);
      });
      render();
    });
    document.addEventListener("click", function (event) {
      if (!storageReady) {
        queuedClicks.push(event);
        return;
      }
      onClick(event);
    });
    document.addEventListener("change", onChange);
    var searchInput = document.querySelector('[type="search"]');
    if (searchInput) {
      searchInput.addEventListener("input", function () {
        if (!storageReady || applyLocked) return;
        render();
      });
    }
  });

  function onClick(event) {
    var locationLink = event.target.closest ? event.target.closest("a.location-link") : null;
    if (locationLink && locationLink.href && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      var href = locationLink.href;
      var leftPage = false;
      function openLocation() {
        if (leftPage) return;
        leftPage = true;
        window.location.href = href;
      }
      setTimeout(openLocation, 4000);
      flushSaves().then(openLocation, openLocation);
      return;
    }

    var descriptionLink = event.target.closest ? event.target.closest("a.description-search") : null;
    if (descriptionLink && descriptionLink.href && normalizeSettings(appSettings).descriptionSearchMethod === "gemini" && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      var linkedEntry = findEntry(descriptionLink.getAttribute("data-id"));
      copyForAi(descriptionSearchText(linkedEntry || { description: descriptionLink.textContent }));
      window.open(descriptionLink.href, "_blank", "noopener,noreferrer");
      return;
    }

    var control = event.target.closest("[data-action]");
    var action = control ? control.getAttribute("data-action") : "";
    if (action === "close-modal" || event.target.className === "modal-backdrop") {
      var addTripOpen = !!document.querySelector(".add-trip-modal");
      var reopenAddTrip = !addTripOpen && !!addTripDraft;
      if (addTripOpen) addTripDraft = null;
      dismissModal();
      if (reopenAddTrip) showAddTrip();
      return;
    }
    if (applyLocked) return;
    if (action && isBlockedAction(action)) {
      event.preventDefault();
      var exportReason = exportBlockReason();
      if (exportReason && isExportAction(action)) {
        showMessage(storageSettled ? "Storage Unavailable" : "Still Loading", exportReason);
      } else {
        showMessage(storageSettled ? "Storage Unavailable" : "Still Loading", storageSettled
          ? "Saved trips could not be read. Reload this page before editing so existing trips are not overwritten."
          : "Trips are still loading. Try again in a moment.");
      }
      return;
    }
    if (action === "add") showForm();
    if (action === "settings") showSettings();
    if (action === "add-trip") showAddTrip();
    if (action === "ask-ai-trip") askAiTrip(event);
    if (action === "create-ai-trip") createAiTrip(event);
    if (action === "readme") showReadme();
    if (action === "clear-all") showClearAll();
    if (action === "confirm-clear-all") confirmClearAll(event);
    if (action === "edit-entry") showForm(control.getAttribute("data-id"));
    if (action === "edit-trip") showTripForm(control.getAttribute("data-trip"));
    if (action === "save-entry") saveEntry(event);
    if (action === "delete-entry") confirmDeleteEntry(event);
    if (action === "confirm-delete-entry") deleteEntry(event);
    if (action === "delete-checked-attachments") deleteCheckedAttachments(event);
    if (action === "save-trip") saveTrip(event);
    if (action === "save-settings") saveSettings(event);
    if (action === "start-delete-trip") showTripDeleteConfirm(event);
    if (action === "confirm-delete-trip") deleteTrip(event);
    if (action === "export") askPdfNotes();
    if (action === "export-pdf-with-notes") openPdfTab(true);
    if (action === "export-pdf-without-notes") openPdfTab(false);
    if (action === "export-text") exportTextFile();
    if (action === "backup") showBackupChoice();
    if (action === "create-backup") createBackupFile();
    if (action === "save-ready-download") saveReadyDownload();
    if (action === "choose-restore-file") chooseRestoreFile();
    if (action === "confirm-restore-backup") restoreBackupFile();
    if (action === "open-attachment") openAttachment(control, event);
    if (action === "import") showImport();
    if (action === "choose-import-file") chooseImportFile();
    if (action === "import-file-add") importFileAdd();
    if (action === "import-file-replace") confirmImportFileReplace();
    if (action === "confirm-import-file-replace") importFileReplace();
    if (action === "parse-import") parseImportText();
    if (action === "approve-import") approveImport();
    if (action === "reload-sample-data") confirmReloadSampleData();
    if (action === "confirm-reload-sample-data") reloadSampleData();
  }

  function onChange(event) {
    if (event.target && event.target.name === "descriptionSearchMethod") {
      var settingsModal = event.target.closest(".modal");
      var settingsTip = settingsModal ? settingsModal.querySelector(".ai-tip-settings") : null;
      if (settingsTip) settingsTip.innerHTML = aiTipHtml(event.target.value, "settings");
      return;
    }
    if (!event.target || event.target.name !== "tripPicker") return;
    var modal = event.target.closest(".modal");
    var tripInput = modal ? modal.querySelector('[name="trip"]') : null;
    if (tripInput && event.target.value) tripInput.value = event.target.value;
  }

  function render() {
    var container = document.querySelector(".trips");
    if (!container || !storageSettled) return;
    var searchInput = document.querySelector('[type="search"]');
    var query = searchInput ? searchInput.value.trim().toLowerCase() : "";
    var visibleEntries = query ? entries.filter(function (entry) {
      return searchableText(entry).indexOf(query) !== -1;
    }) : entries;
    var html = "";
    tripGroupsForRender(visibleEntries, !!query).forEach(function (group) {
      var trip = group[0];
      var tripEntries = sortByDate(group[1]);
      html += '<section class="trip"><div class="trip-heading"><div><h2>' + esc(trip) + "</h2><span>" + tripEntries.length + (tripEntries.length === 1 ? " event" : " events") + '</span></div><button class="edit-button" type="button" data-action="edit-trip" data-trip="' + esc(trip) + '">Edit</button></div>' + renderTripResources(trip) + '<div class="events">';
      tripEntries.forEach(function (entry) {
        var clock = formatTime(entry.time);
        html += '<article class="event' + (hasNotBooked(entry) ? " event-alert" : "") + '">' + (hasNotBooked(entry) ? '<span class="alert-badge" aria-label="Attention">!</span>' : "") + '<div class="event-main"><div><div class="meta">' + (hasResources(entry) ? '<span class="attachment-marker" title="Has attachment or link">A</span>' : "") + '<span>' + esc(formatDate(entry.date)) + "</span>" + (clock ? "<span>" + esc(clock) + "</span>" : "") + '<strong><a class="location-link" href="' + locationPageUrl(entry) + '">' + highlightNotBooked(entry.location) + '</a></strong></div><p class="description"><a class="description-search" data-id="' + esc(entry.id) + '" href="' + descriptionSearchUrl(entry) + '" target="_blank" rel="noopener noreferrer">' + highlightNotBooked(entry.description) + "</a></p>" + (entry.notes ? '<p class="notes">' + highlightNotBooked(entry.notes) + "</p>" : "") + renderEntryResources(entry) + '</div><button class="edit-button" type="button" data-action="edit-entry" data-id="' + esc(entry.id) + '">Edit</button></div></article>';
      });
      html += "</div></section>";
    });
    container.innerHTML = html || '<p class="description">No matching events found.</p>';
    renderAiTip();
  }

  function renderAiTip() {
    if (!document.getElementById) return;
    var tip = document.getElementById("ai-tip");
    if (tip) tip.innerHTML = aiTipHtml();
  }

  function showForm(id) {
    var editing = findEntry(id);
    var tripName = editing ? editing.trip : defaultTripName();
    var formId = "entry-form-" + createId();
    // Date and time inputs clear values they do not consider valid, and Save would then store today or a blank time.
    var dateField = dateFieldFor(editing && editing.date);
    var timeField = timeFieldFor(editing && editing.time);
    showModal(
      '<section class="modal entry-modal"><h2>' +
        (editing ? "Edit Entry" : "Add Entry") +
        '</h2><input name="entryId" type="hidden" value="' +
        esc(editing ? editing.id : "") +
        '"><div class="trip-picker-grid"><div class="field"><label for="' + formId + '-trip">Trip</label><input id="' + formId + '-trip" name="trip" value="' +
        esc(tripName) +
        '"></div>' + renderTripPicker(formId, tripName) + '</div><div class="field"><label for="' + formId + '-location">Location</label><input id="' + formId + '-location" name="location" placeholder="Madrid" value="' +
        esc(editing ? editing.location : "") +
        '"></div><div class="compact-grid"><div class="field"><label for="' + formId + '-date">Date</label><input id="' + formId + '-date" name="date" type="' +
        dateField.type + '" value="' +
        esc(dateField.value) +
        '"></div><div class="field"><label for="' + formId + '-time">Time</label><input id="' + formId + '-time" name="time" type="' +
        timeField.type + '" value="' +
        esc(timeField.value) +
        '"></div></div><div class="field"><label for="' + formId + '-description">Description</label><textarea id="' + formId + '-description" name="description" rows="1" placeholder="What happened?" autocomplete="off" spellcheck="true">' +
        esc(editing ? editing.description : "") +
        '</textarea></div><div class="field"><label for="' + formId + '-notes">Notes</label><textarea id="' + formId + '-notes" name="notes" rows="1" autocomplete="off" spellcheck="true">' +
        esc(editing ? editing.notes : "") +
        '</textarea></div><div class="field"><label for="' + formId + '-attachments">Add attachments</label><input id="' + formId + '-attachments" name="attachments" type="file" multiple></div>' +
        renderLinkInputs(formId) +
        renderResourceManager(editing) +
        '<div class="modal-actions"><button type="button" data-action="save-entry">Save</button>' +
        (editing ? '<button class="delete-button" type="button" data-action="delete-entry">Delete</button>' : "") +
        '<button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function showImport() {
    showModal(
      '<section class="modal import-modal"><h2>Import Events</h2><input name="importFile" type="file" accept=".txt,.md,.csv,text/plain" hidden><button type="button" data-action="choose-import-file">Import from file</button><label>Freeform events<textarea name="importText" rows="10" placeholder="Spain 2027 Trip&#10;Mon 5/3 LAX - Madrid"></textarea></label><button type="button" data-action="parse-import">Convert to entries</button><button class="delete-button" type="button" data-action="reload-sample-data">Reload sample data</button><div class="import-results" hidden></div><div class="modal-actions"><button type="button" data-action="approve-import">Add approved</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function showReadme() {
    showModal('<section class="modal"><h2>README</h2><div class="readme-content">' + esc(readmeText()) + '</div><div class="modal-actions"><button type="button" data-action="close-modal">Close</button></div></section>');
  }

  function randomClearCode() {
    var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var code = "";
    for (var i = 0; i < 4; i += 1) {
      code += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
    }
    return code;
  }

  function showClearAll() {
    var code = randomClearCode();
    showModal(
      '<section class="modal"><h2>Clear All Data?</h2><p class="description">This will permanently erase the current trips, events, links, and attachments in this browser. Settings stay.</p><p class="description">Type <strong class="clear-code">' +
        esc(code) +
        '</strong> and check the box.</p><input name="clearCode" type="hidden" value="' +
        esc(code) +
        '"><label>Confirmation code<input name="clearCodeTyped" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><label class="clear-check"><input name="clearConfirm" type="checkbox"> I understand this erases every trip</label><p class="description clear-error" hidden>Type the 4-character code and check the box.</p><div class="modal-actions"><button class="delete-button" type="button" data-action="confirm-clear-all">Clear All</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function confirmClearAll(event) {
    var modal = event.target.closest(".modal");
    if (!modal) return;
    var expected = modal.querySelector('[name="clearCode"]').value;
    var typedField = modal.querySelector('[name="clearCodeTyped"]');
    var typed = typedField.value.trim().toUpperCase();
    var checked = modal.querySelector('[name="clearConfirm"]').checked;
    if (typed !== expected || !checked) {
      modal.querySelector(".clear-error").hidden = false;
      if (typed !== expected) typedField.focus();
      return;
    }
    entries = [];
    tripResources = {};
    persistAndRender();
  }

  function showSettings() {
    rememberAddTripDraft();
    showModal(
      '<section class="modal"><h2>Settings</h2><div class="field"><label for="description-search-method">AI search</label><select id="description-search-method" name="descriptionSearchMethod">' +
        searchMethodOption("chatgpt", "ChatGPT") +
        searchMethodOption("grok", "Grok") +
        searchMethodOption("gemini", "Gemini") +
        searchMethodOption("claude", "Claude") +
        searchMethodOption("google", "Google Search") +
        '</select><p class="description">Used for description links and Add Trip.</p><p class="ai-tip ai-tip-settings">' + aiTipHtml(appSettings.descriptionSearchMethod, "settings") + '</p></div><div class="modal-actions"><button type="button" data-action="save-settings">Save</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function searchMethodOption(value, label) {
    return '<option value="' + esc(value) + '"' + (appSettings.descriptionSearchMethod === value ? " selected" : "") + ">" + esc(label) + "</option>";
  }

  function showAddTrip() {
    var method = normalizeSettings(appSettings).descriptionSearchMethod;
    var name = searchMethodLabel(method);
    showModal(
      '<section class="modal add-trip-modal"><h2>Add Trip</h2><p class="description">' +
        addTripIntroHtml(method) +
        '</p><div class="field"><label for="add-trip-request">Trip description</label><textarea id="add-trip-request" name="tripRequest" rows="5" placeholder="Spain 2027 Trip, May 3 to May 11. Fly LAX to Madrid on May 3 at 1:50 PM. Stay at the Radisson, then the train to Bilbao on May 6 at 10:00 AM. Fly home May 11."></textarea></div><p class="description">Include a trip name and year, the start date and how many days, cities in visit order, flight or train times with AM or PM, hotel names and nights, and anything not booked yet.</p><div class="modal-actions"><button type="button" data-action="ask-ai-trip">Ask ' +
        esc(name) +
        '</button></div><div class="field"><label for="add-trip-reply">Itinerary from ' +
        esc(name) +
        '</label><textarea id="add-trip-reply" name="tripReply" rows="6" placeholder="Paste the itinerary lines here"></textarea></div><p class="description add-trip-error" hidden>No dated events were found. Paste the reply with a date on each day or event, such as May 3, 2027 at 1:50 PM.</p><div class="modal-actions"><button type="button" data-action="create-ai-trip">Add trip</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
    applyAddTripDraft(document.querySelector(".add-trip-modal"));
  }

  function rememberAddTripDraft() {
    var modal = document.querySelector(".add-trip-modal");
    if (!modal) return;
    var request = modal.querySelector('[name="tripRequest"]');
    var reply = modal.querySelector('[name="tripReply"]');
    addTripDraft = {
      request: request ? request.value : "",
      reply: reply ? reply.value : ""
    };
  }

  function applyAddTripDraft(modal) {
    if (!modal || !addTripDraft) return;
    var request = modal.querySelector('[name="tripRequest"]');
    var reply = modal.querySelector('[name="tripReply"]');
    if (request) request.value = addTripDraft.request;
    if (reply) reply.value = addTripDraft.reply;
    if (request && request.focus && addTripDraft.request) request.focus();
  }

  function askAiTrip(event) {
    var modal = event.target.closest(".modal");
    if (!modal) return;
    var requestField = modal.querySelector('[name="tripRequest"]');
    var request = requestField.value.trim();
    if (!request) {
      requestField.focus();
      return;
    }
    var method = normalizeSettings(appSettings).descriptionSearchMethod;
    var prompt = tripPrompt(request);
    if (method === "gemini") copyForAi(prompt);
    window.open(aiSearchUrl(method, prompt), "_blank", "noopener,noreferrer");
  }

  function createAiTrip(event) {
    var modal = event.target.closest(".modal");
    if (!modal) return;
    var reply = modal.querySelector('[name="tripReply"]').value.trim();
    var request = modal.querySelector('[name="tripRequest"]').value.trim();
    var imported = parseFreeformEvents(prepareAiItinerary(reply || request));
    if (!imported.length) {
      modal.querySelector(".add-trip-error").hidden = false;
      modal.querySelector(reply ? '[name="tripReply"]' : '[name="tripRequest"]').focus();
      return;
    }
    addTripDraft = null;
    entries = entries.concat(imported);
    persistAndRender();
  }

  function searchMethodLabel(method) {
    if (method === "grok") return "Grok";
    if (method === "gemini") return "Gemini";
    if (method === "google") return "Google";
    if (method === "claude") return "Claude";
    return "ChatGPT";
  }

  function aiSignInUrl(method) {
    if (method === "grok") return "https://grok.com/";
    if (method === "gemini") return "https://gemini.google.com/";
    if (method === "claude") return "https://claude.ai/login";
    if (method === "chatgpt") return "https://chatgpt.com/auth/login";
    return "";
  }

  function tipGearHtml() {
    return '<button class="tip-gear" type="button" data-action="settings" aria-label="Settings" title="Settings">\u2699</button>';
  }

  function tipCloserHtml(where, google) {
    if (where === "settings") return "Pick a different AI from the list above.";
    if (google) return "To use an AI instead, click " + tipGearHtml() + ".";
    return "To use a different AI, click " + tipGearHtml() + ".";
  }

  function aiTipHtml(method, where) {
    var chosen = normalizeSettings({
      descriptionSearchMethod: method || normalizeSettings(appSettings).descriptionSearchMethod
    }).descriptionSearchMethod;
    var name = searchMethodLabel(chosen);
    if (chosen === "google") return "<strong>Tip:</strong> Event links open a Google search. " + tipCloserHtml(where, true);
    if (chosen === "gemini") {
      return "<strong>Tip:</strong> Gemini can't receive questions from a link, so we copy your question for you. When Gemini opens, click its message box and paste (Ctrl+V, Cmd+V on a Mac, or press and hold on a phone). " + tipCloserHtml(where);
    }
    var signIn = '<a href="' + esc(aiSignInUrl(chosen)) + '" target="_blank" rel="noopener noreferrer">sign in to ' + esc(name) + "</a>";
    var text = "<strong>Tip:</strong> Event links ask " + esc(name) + " about that event. For the best answers, " + signIn + " once in another tab first. ";
    if (chosen === "claude") text += "If Claude asks you to sign in, your question will still be there afterward. ";
    return text + tipCloserHtml(where);
  }

  function addTripIntroHtml(method) {
    var chosen = normalizeSettings({
      descriptionSearchMethod: method || normalizeSettings(appSettings).descriptionSearchMethod
    }).descriptionSearchMethod;
    if (chosen === "gemini") {
      return "Your request is copied. In Gemini, paste it into the message box, send it, then copy Gemini's reply and paste it below. " + tipCloserHtml();
    }
    return "Ask " + esc(searchMethodLabel(chosen)) + " for an itinerary, then paste the reply below. " + tipCloserHtml();
  }

  function copyForAi(text) {
    var value = String(text || "");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).catch(function () {});
      return;
    }
    var field = document.createElement("textarea");
    field.value = value;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.left = "-9999px";
    document.body.appendChild(field);
    field.select();
    try { document.execCommand("copy"); } catch (error) {}
    if (field.parentNode) field.parentNode.removeChild(field);
  }

  function tripPrompt(description) {
    return [
      "Create a travel itinerary I can import. Reply with only the itinerary lines, no bullets and no commentary.",
      "First line: the trip name, including a 4-digit year, such as Spain 2027 Trip.",
      "Then one event per line, exactly:",
      "YYYY-MM-DD | Time: HH:MM | Location: City | Description: What happens | Notes: optional detail",
      "Use 24-hour HH:MM. Omit Time when there is no clock time.",
      "A day-by-day list also works: put the date on its own line, then one event per line with the clock time first.",
      "Split a route into two lines, one for departure and one for arrival.",
      "Keep hotels, flights, and anything not booked.",
      "",
      "Trip request:",
      String(description || "").trim()
    ].join("\n");
  }

  function saveSettings(event) {
    var modal = event.target.closest(".modal");
    var method = modal.querySelector('[name="descriptionSearchMethod"]').value;
    appSettings = normalizeSettings({
      descriptionSearchMethod: method,
      defaultTrip: appSettings.defaultTrip
    });
    var returnToAddTrip = !!addTripDraft;
    persistAndRender().then(function (saved) {
      if (returnToAddTrip && saved !== false) showAddTrip();
    });
  }

  function chooseImportFile() {
    var input = document.querySelector('[name="importFile"]');
    if (!input) return;
    input.click();
    input.onchange = function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var textArea = document.querySelector('[name="importText"]');
        if (textArea) textArea.value = String(reader.result || "");
        window.pendingImportFileText = String(reader.result || "");
        showImportFileChoice(file.name);
      };
      reader.readAsText(file);
    };
  }

  function showImportFileChoice(fileName) {
    showModal(
      '<section class="modal"><h2>Import File</h2><p class="description">' +
        esc(fileName || "Selected file") +
        '</p><div class="modal-actions"><button type="button" data-action="import-file-add">Add</button><button class="delete-button" type="button" data-action="import-file-replace">Replace All</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function importFileAdd() {
    importEntriesFromText(window.pendingImportFileText || "", false);
  }

  function confirmImportFileReplace() {
    showModal(
      '<section class="modal"><h2>Replace All Data?</h2><p class="description">This will permanently erase the current trips, events, links, and attachments in this browser, then load the file.</p><div class="modal-actions"><button class="delete-button" type="button" data-action="confirm-import-file-replace">Replace</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function importFileReplace() {
    importEntriesFromText(window.pendingImportFileText || "", true);
  }

  function importEntriesFromText(text, replaceAll) {
    var imported = parseFreeformEvents(text);
    if (!imported.length) {
      showModal('<section class="modal"><h2>No Events Found</h2><p class="description">No dated events were found in the file.</p><div class="modal-actions"><button type="button" data-action="close-modal">Close</button></div></section>');
      return Promise.resolve(false);
    }
    if (replaceAll) {
      entries = imported;
      tripResources = {};
    } else {
      entries = entries.concat(imported);
    }
    window.pendingImportFileText = "";
    return persistAndRender();
  }

  function parseImportText() {
    var modal = document.querySelector(".import-modal");
    if (!modal) return;
    var text = modal.querySelector('[name="importText"]').value;
    var candidates = parseFreeformEvents(text);
    var results = modal.querySelector(".import-results");
    if (!candidates.length) {
      results.hidden = false;
      results.innerHTML = '<p class="description">No dated events found. Try lines like "Mon 5/3 LAX - Madrid" or "5/8 Fly to Seattle".</p>';
      return;
    }

    results.hidden = false;
    results.innerHTML = candidates.map(function (entry, index) {
      return '<label class="approval-item"><input type="checkbox" data-import-index="' + index + '" checked><span><strong>' + esc(entry.trip) + '</strong><br>' + esc(formatDate(entry.date)) + (formatTime(entry.time) ? " " + esc(formatTime(entry.time)) : "") + " | " + esc(entry.location) + '<br>' + esc(entry.description) + '</span></label>';
    }).join("");
    window.pendingImportEntries = candidates;
  }

  function approveImport() {
    var pending = window.pendingImportEntries || [];
    var modal = document.querySelector(".import-modal");
    if (!modal || !pending.length) return;
    var checked = modal.querySelectorAll("[data-import-index]:checked");
    for (var i = 0; i < checked.length; i += 1) {
      entries.push(pending[Number(checked[i].getAttribute("data-import-index"))]);
    }
    window.pendingImportEntries = [];
    persistAndRender();
  }

  function confirmReloadSampleData() {
    showModal(
      '<section class="modal"><h2>Reload Sample Data?</h2><p class="description">This will remove all current trips and events from this browser and replace them with the built-in sample itinerary.</p><div class="modal-actions"><button class="delete-button" type="button" data-action="confirm-reload-sample-data">Reload</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function reloadSampleData() {
    entries = sampleEntries();
    tripResources = {};
    try {
      localStorage.removeItem(storageKey);
      localStorage.removeItem(storageKey + "-trips");
      localStorage.removeItem(storageMetaKey);
    } catch (error) {
    }
    persistAndRender();
  }

  function showTripForm(tripName) {
    var count = entries.filter(function (entry) {
      return entry.trip === tripName;
    }).length;
    var formId = "trip-form-" + createId();
    showModal(
      '<section class="modal trip-modal"><h2>Edit Trip</h2><input name="originalTrip" type="hidden" value="' +
        esc(tripName) +
        '"><div class="field"><label for="' + formId + '-name">Trip Name</label><input id="' + formId + '-name" name="tripName" value="' +
        esc(tripName) +
        '"></div><div class="field"><label for="' + formId + '-attachments">Add trip attachments</label><input id="' + formId + '-attachments" name="attachments" type="file" multiple></div>' +
        renderLinkInputs(formId) +
        renderResourceManager(tripResourceRecord(tripName)) +
        '<p class="description">' +
        count +
        (count === 1 ? " event" : " events") +
        ' linked to this trip.</p><div class="modal-actions"><button type="button" data-action="save-trip">Save</button><button class="delete-button" type="button" data-action="start-delete-trip">Delete</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function saveEntry(event) {
    var modal = event.target.closest(".modal");
    var saveButton = event.target;
    var id = modal.querySelector('[name="entryId"]').value;
    var trip = modal.querySelector('[name="trip"]').value.trim() || "Untitled Trip";
    var location = modal.querySelector('[name="location"]').value.trim() || "Unspecified";
    var editing = findEntry(id);
    var date = dateForStorage(modal.querySelector('[name="date"]').value, editing && editing.date);
    var time = timeForStorage(modal.querySelector('[name="time"]').value);
    var description = modal.querySelector('[name="description"]').value.trim() || "New travel event";
    var notes = modal.querySelector('[name="notes"]').value.trim();
    var keptAttachments = existingAttachmentsFromModal(modal, editing);
    var keptLinks = existingLinksFromModal(modal, editing);
    var newLink = linkFromModal(modal);
    var links = newLink ? keptLinks.concat([newLink]) : keptLinks;
    var actionId = modalActionId;
    saveButton.disabled = true;
    saveButton.textContent = "Saving";
    return readAttachmentFiles(modal.querySelector('[name="attachments"]')).then(function (newAttachments) {
      if (actionId !== modalActionId) return;
      var next = item(trip, date, time, location, description, notes, id, keptAttachments.concat(newAttachments), links);
      if (id) {
        entries = entries.map(function (entry) {
          return entry.id === id ? next : entry;
        });
      } else {
        entries.push(next);
        rememberTripChoice(trip);
      }
      return persistAndRender();
    }, function () {
      if (actionId !== modalActionId) return;
      saveButton.disabled = false;
      saveButton.textContent = "Save";
      showMessage("Attachment Error", "One or more attachments could not be read.");
    });
  }

  function deleteEntry(event) {
    var modal = event.target.closest(".modal");
    var id = modal.querySelector('[name="deleteEntryId"]').value;
    if (!id) return;
    entries = entries.filter(function (entry) {
      return entry.id !== id;
    });
    persistAndRender();
  }

  function confirmDeleteEntry(event) {
    var modal = event.target.closest(".modal");
    var id = modal.querySelector('[name="entryId"]').value;
    var entry = findEntry(id);
    if (!entry) return;
    showModal(
      '<section class="modal"><h2>Delete Event?</h2><input name="deleteEntryId" type="hidden" value="' +
        esc(id) +
        '"><p class="description">This will delete this event and all of its links and attachments.</p><p class="description">' +
        esc(entry.description || entry.location || "Travel event") +
        '</p><div class="modal-actions"><button class="delete-button" type="button" data-action="confirm-delete-entry">Confirm</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function deleteCheckedAttachments(event) {
    var modal = event.target.closest(".modal");
    var entryIdField = modal.querySelector('[name="entryId"]');
    var tripField = modal.querySelector('[name="originalTrip"]');
    var id = entryIdField ? entryIdField.value : "";
    var trip = tripField ? tripField.value : "";
    var entry = id ? findEntry(id) : tripResourceRecord(trip);
    var checked = modal.querySelectorAll('[name="deleteAttachment"]:checked');
    var checkedLinks = modal.querySelectorAll('[name="deleteLink"]:checked');
    if (!entry || (!checked.length && !checkedLinks.length)) {
      showMessage("Nothing Selected", "Check one or more links or attachments before using this option.");
      return;
    }
    var deleted = {};
    for (var i = 0; i < checked.length; i += 1) {
      deleted[checked[i].value] = true;
    }
    var deletedLinks = {};
    for (var j = 0; j < checkedLinks.length; j += 1) {
      deletedLinks[checkedLinks[j].value] = true;
    }
    if (id) {
      entries = entries.map(function (candidate) {
        if (candidate.id !== id) return candidate;
        return item(candidate.trip, candidate.date, candidate.time, candidate.location, candidate.description, candidate.notes, candidate.id, entryAttachments(candidate).filter(function (attachment) {
          return !deleted[attachment.id];
        }), entryLinks(candidate).filter(function (link) {
          return !deletedLinks[link.id];
        }));
      });
    } else if (trip) {
      tripResources[trip] = {
        attachments: entryAttachments(entry).filter(function (attachment) {
          return !deleted[attachment.id];
        }),
        links: entryLinks(entry).filter(function (link) {
          return !deletedLinks[link.id];
        })
      };
    }
    persistAndRender();
  }

  function saveTrip(event) {
    var modal = event.target.closest(".modal");
    var saveButton = event.target;
    var originalTrip = modal.querySelector('[name="originalTrip"]').value;
    var nextTrip = modal.querySelector('[name="tripName"]').value.trim() || originalTrip;
    var current = tripResourceRecord(originalTrip);
    var keptAttachments = existingAttachmentsFromModal(modal, current);
    var keptLinks = existingLinksFromModal(modal, current);
    var newLink = linkFromModal(modal);
    var links = newLink ? keptLinks.concat([newLink]) : keptLinks;
    var actionId = modalActionId;
    saveButton.disabled = true;
    saveButton.textContent = "Saving";
    return readAttachmentFiles(modal.querySelector('[name="attachments"]')).then(function (newAttachments) {
      if (actionId !== modalActionId) return;
      entries = entries.map(function (entry) {
        if (entry.trip !== originalTrip) return entry;
        return item(nextTrip, entry.date, entry.time, entry.location, entry.description, entry.notes, entry.id, entry.attachments, entry.links);
      });
      applyRenamedTripResources(originalTrip, nextTrip, keptAttachments.concat(newAttachments), links);
      if ((appSettings.defaultTrip || "") === originalTrip) rememberTripChoice(nextTrip);
      return persistAndRender();
    }, function () {
      if (actionId !== modalActionId) return;
      saveButton.disabled = false;
      saveButton.textContent = "Save";
      showMessage("Attachment Error", "One or more attachments could not be read.");
    });
  }

  function showTripDeleteConfirm(event) {
    var modal = event.target.closest(".modal");
    var tripName = modal.querySelector('[name="originalTrip"]').value;
    var displayedName = modal.querySelector('[name="tripName"]').value.trim() || tripName;
    var count = entries.filter(function (entry) {
      return entry.trip === tripName;
    }).length;
    showModal(
      '<section class="modal"><h2>Delete Trip</h2><input name="deleteTripOriginal" type="hidden" value="' +
        esc(tripName) +
        '"><input name="deleteTripDisplayed" type="hidden" value="' +
        esc(displayedName) +
        '"><p class="description">This will remove "' +
        esc(displayedName) +
        '" and all ' +
        count +
        ' linked events.</p><label>Type the trip name to confirm<input name="deleteTripName" placeholder="' +
        esc(displayedName) +
        '"></label><div class="modal-actions"><button class="delete-button" type="button" data-action="confirm-delete-trip">Delete</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function deleteTrip(event) {
    var modal = event.target.closest(".modal");
    var originalTrip = modal.querySelector('[name="deleteTripOriginal"]').value;
    var displayedName = modal.querySelector('[name="deleteTripDisplayed"]').value;
    var typedName = modal.querySelector('[name="deleteTripName"]').value.trim();
    if (typedName.toLowerCase() !== displayedName.toLowerCase()) {
      modal.querySelector('[name="deleteTripName"]').focus();
      return;
    }
    entries = entries.filter(function (entry) {
      return entry.trip !== originalTrip;
    });
    delete tripResources[originalTrip];
    if ((appSettings.defaultTrip || "") === originalTrip) rememberTripChoice("");
    persistAndRender();
  }

  function showBackupChoice() {
    if (exportBlocked()) return;
    showModal(
      '<section class="modal"><h2>Backup</h2><p class="description">Back up or restore trips, events, links, and attachments on this device. Choose a trip for backup, or leave ALL TRIPS selected.</p>' +
        renderTripScopePicker("backupTripScope", "Trips to back up") +
        '<input name="backupFile" type="file" accept=".json,.gz,.tlbackup,application/json,application/gzip" hidden><div class="modal-actions"><button type="button" data-action="create-backup">Backup</button><button type="button" data-action="choose-restore-file">Restore</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function createBackupFile() {
    if (exportBlocked()) return;
    var tripName = selectedTripScope("backupTripScope");
    var scoped = scopeDataForTrip(tripName);
    var payload = {
      app: "travel-log",
      version: 2,
      exportedAt: new Date().toISOString(),
      tripScope: tripName || "ALL TRIPS",
      entries: normalizeEntries(scoped.entries),
      tripResources: normalizeTripResources(scoped.tripResources),
      appSettings: normalizeSettings(appSettings)
    };
    var json = JSON.stringify(payload);
    var filename = "travel-log-backup-" +
      (tripName ? slugForFilename(tripName) + "-" : "") +
      today() + ".json";
    var plain = new Blob([json], { type: "application/json;charset=utf-8" });
    var actionId = modalActionId;
    function finish(blob, name) {
      if (actionId !== modalActionId) return;
      deliverDownload(blob, name);
    }
    if (window.CompressionStream) {
      compressText(json).then(function (blob) {
        finish(blob, filename + ".gz");
      }).catch(function () {
        finish(plain, filename);
      });
    } else {
      finish(plain, filename);
    }
  }

  // Gzip finishes after the tap. Safari and Firefox drop a programmatic
  // download once that user gesture expires, and they do it without an error.
  function gestureAllowsDownload() {
    try {
      if (typeof navigator === "undefined" || !navigator.userActivation) return true;
      return navigator.userActivation.isActive !== false;
    } catch (error) {
      return true;
    }
  }

  function deliverDownload(blob, filename) {
    if (!gestureAllowsDownload()) {
      showModal(
        '<section class="modal"><h2>Backup Ready</h2><p class="description">The backup file is ready. Save it now so this copy is stored on the device.</p><div class="modal-actions"><button type="button" data-action="save-ready-download">Save Backup</button><button type="button" data-action="close-modal">Close</button></div></section>'
      );
      window.pendingDownloadBlob = blob;
      window.pendingDownloadFilename = filename;
      return;
    }
    downloadBlob(blob, filename);
    closeModal();
  }

  function saveReadyDownload() {
    var blob = window.pendingDownloadBlob;
    var filename = window.pendingDownloadFilename || "travel-log-backup.json";
    if (!blob) return;
    downloadBlob(blob, filename);
    window.pendingDownloadBlob = null;
    window.pendingDownloadFilename = "";
    closeModal();
  }

  function chooseRestoreFile() {
    var input = document.querySelector('[name="backupFile"]');
    if (!input) return;
    input.click();
    input.onchange = function () {
      var file = input.files && input.files[0];
      if (!file) return;
      window.pendingBackupRestoreFile = file;
      showModal(
        '<section class="modal"><h2>Restore Backup?</h2><p class="description">This will replace all current trips, events, links, and attachments in this browser with the selected backup.</p><p class="description">' +
          esc(file.name) +
          '</p><div class="modal-actions"><button class="delete-button" type="button" data-action="confirm-restore-backup">Restore</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
      );
    };
  }

  function restoreBackupFile() {
    var file = window.pendingBackupRestoreFile;
    if (!file) return Promise.resolve();
    var actionId = modalActionId;
    var previousEntries = entries;
    var previousResources = tripResources;
    var previousSettings = appSettings;
    return readBackupFile(file).then(function (backup) {
      if (actionId !== modalActionId) return;
      if (!backup || !Array.isArray(backup.entries)) throw new Error("Invalid backup");
      applyLocked = true;
      entries = normalizeEntries(backup.entries);
      tripResources = normalizeTripResources(backup.tripResources || {});
      appSettings = normalizeSettings(backup.appSettings || {});
      window.pendingBackupRestoreFile = null;
      return saveEntries().then(function (saved) {
        if (actionId !== modalActionId) {
          entries = previousEntries;
          tripResources = previousResources;
          appSettings = previousSettings;
          return saveEntries();
        }
        return saved;
      }).then(function (saved) {
        applyLocked = false;
        if (actionId === modalActionId) closeModal();
        render();
        if (saved === false) {
          showSaveFailure();
        }
      });
    }).catch(function () {
      applyLocked = false;
      if (actionId !== modalActionId) return;
      showMessage("Restore Failed", "That backup file could not be restored.");
    });
  }

  function askPdfNotes() {
    if (exportBlocked()) return;
    showModal(
      '<section class="modal"><h2>PDF Export</h2><p class="description">Choose which trip to include, then whether entry notes appear in the PDF.</p>' +
        renderTripScopePicker("pdfTripScope", "Trips to include") +
        '<div class="modal-actions"><button type="button" data-action="export-pdf-with-notes">Show Notes</button><button type="button" data-action="export-pdf-without-notes">Hide Notes</button><button type="button" data-action="close-modal">Cancel</button></div></section>'
    );
  }

  function openPdfTab(includeNotes) {
    if (exportBlocked()) return;
    var tripName = selectedTripScope("pdfTripScope");
    var list = entriesForTripScope(tripName);
    closeModal();
    var win = window.open("", "_blank");
    if (!win) {
      window.print();
      return;
    }

    var titleScope = tripName || "All Trips";
    var html = '<!doctype html><html><head><title>Travel Log PDF — ' + esc(titleScope) + '</title><style>' +
      'body{font-family:Arial,Helvetica,sans-serif;color:#1d2420;margin:24px}' +
      'h1{font-size:12px;margin:0 0 18px;text-align:right;font-weight:400}h2{font-size:18px;margin:0 0 10px}' +
      '.trip{break-after:page;page-break-after:always;margin-bottom:18px}.trip:last-child{break-after:auto;page-break-after:auto}' +
      '.event{break-inside:avoid;page-break-inside:avoid;padding:3px 0;font-size:14px;line-height:1.3}' +
      '.line{display:grid;grid-template-columns:18px 1in 1.25in .65in 1fr;column-gap:4px;align-items:start}.line span{min-height:1em}.notes{margin:4px 0 0 1.2in;color:#444;padding-left:10px;border-left:3px solid #ddd}.not-booked{color:#b42318;font-weight:800}.alert-badge{display:inline-grid;place-items:center;width:14px;height:14px;border-radius:50%;background:#b42318;color:#fff;font-size:12px;font-weight:800}.attachment-suffix{color:#777;font-weight:700}' +
      '@media print{.print-note{display:none}}' +
      '</style></head><body><p class="print-note">Opening PDF dialog...</p><h1>Travel Log Printed: ' + esc(formatPrintedAt(new Date())) +
      (tripName ? " — " + esc(tripName) : "") + "</h1>";

    groupsForScope(list, tripName).forEach(function (group) {
      var trip = group[0];
      html += '<section class="trip"><h2>' + esc(trip) + '</h2>';
      var previous = null;
      sortByDate(group[1]).forEach(function (entry) {
        var fields = pdfDisplayFields(entry, previous);
        html += '<article class="event"><div class="line"><span>' + (hasNotBooked(entry) ? '<strong class="alert-badge">!</strong>' : '') + '</span><span>' +
          fields.location + '</span><span>' +
          fields.date + '</span><span>' +
          fields.time + '</span><span>' +
          highlightNotBooked(entry.description) + (hasAttachments(entry) ? '<span class="attachment-suffix">-A</span>' : '') + '</span></div>' +
          (includeNotes && entry.notes ? '<p class="notes">' + highlightNotBooked(entry.notes) + '</p>' : '') +
          '</article>';
        previous = entry;
      });
      html += '</section>';
    });

    html += '</body></html>';
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    win.setTimeout(function () {
      win.print();
    }, 250);
  }

  function knownTripNames() {
    var names = entries.map(function (entry) {
      return entry.trip || "";
    });
    resourceOnlyTripNames(Object.create(null)).forEach(function (trip) {
      names.push(trip);
    });
    return unique(names.filter(Boolean)).sort(function (a, b) {
      return a.localeCompare(b);
    });
  }

  function tripGroupsForRender(visibleEntries, searching) {
    var groups = groupByTrip(visibleEntries);
    if (searching) return groups;
    return appendResourceOnlyGroups(groups, "");
  }

  function groupsForScope(list, tripName) {
    return appendResourceOnlyGroups(groupByTrip(list), tripName || "");
  }

  function appendResourceOnlyGroups(groups, tripName) {
    var seen = Object.create(null);
    groups.forEach(function (group) {
      seen[group[0]] = true;
    });
    resourceOnlyTripNames(seen).forEach(function (trip) {
      if (tripName && !tripNamesMatch(trip, tripName)) return;
      groups.push([trip, []]);
    });
    return groups;
  }

  function resourceOnlyTripNames(seen) {
    return Object.keys(tripResources).filter(function (trip) {
      if (seen[trip]) return false;
      var record = tripResourceRecord(trip);
      return entryAttachments(record).length || entryLinks(record).length;
    }).sort(function (a, b) {
      return a.localeCompare(b);
    });
  }

  function renderTripScopePicker(selectName, labelText) {
    var trips = knownTripNames();
    var options = '<option value="" selected>ALL TRIPS</option>' + trips.map(function (trip) {
      return '<option value="' + esc(trip) + '">' + esc(trip) + "</option>";
    }).join("");
    return '<div class="field"><label for="' + esc(selectName) + '">' + esc(labelText || "Trips") +
      '</label><select id="' + esc(selectName) + '" name="' + esc(selectName) + '">' + options + "</select></div>";
  }

  function selectedTripScope(selectName) {
    var select = document.querySelector('[name="' + selectName + '"]');
    return select ? String(select.value || "").trim() : "";
  }

  function entriesForTripScope(tripName) {
    return entriesMatchingTrip(entries, tripName);
  }

  function entriesMatchingTrip(list, tripName) {
    var source = list || [];
    if (!tripName) return source.slice();
    return source.filter(function (entry) {
      return tripNamesMatch(entry.trip, tripName);
    });
  }

  function scopeDataForTrip(tripName) {
    if (!tripName) {
      return {
        entries: entries.slice(),
        tripResources: tripResources
      };
    }
    var scopedResources = {};
    Object.keys(tripResources || {}).forEach(function (name) {
      if (tripNamesMatch(name, tripName)) scopedResources[name] = tripResources[name];
    });
    return {
      entries: entriesForTripScope(tripName),
      tripResources: scopedResources
    };
  }

  function tripNamesMatch(left, right) {
    return String(left || "").toLowerCase() === String(right || "").toLowerCase();
  }

  function slugForFilename(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "trip";
  }

  function exportTextFile() {
    if (exportBlocked()) return;
    var text = buildExportText();
    var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "travel-log-itinerary.txt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 500);
  }

  function pdfDisplayFields(entry, previous) {
    return {
      location: !previous || entry.location !== previous.location ? highlightNotBooked(entry.location) : "",
      date: !previous || entry.date !== previous.date ? esc(formatDate(entry.date)) : "",
      time: pdfTimeField(entry, previous)
    };
  }

  function pdfTimeField(entry, previous) {
    if (!entry.time) return "";
    if (!previous || entry.location !== previous.location || entry.date !== previous.date || entry.time !== previous.time) {
      return esc(formatTime(entry.time));
    }
    return "";
  }

  function buildExportText() {
    var lines = [
      "# Travel Log Export",
      "# This file can be imported back into the Travel Log app.",
      ""
    ];

    groupByTrip(entries).forEach(function (group) {
      lines.push(group[0]);
      sortByDate(group[1]).forEach(function (entry) {
        var parts = [
          entry.date,
          "Location: " + exportValue(entry.location),
          "Description: " + exportValue(entry.description)
        ];
        if (entry.time) parts.splice(1, 0, "Time: " + exportValue(entry.time));
        if (entry.notes) parts.push("Notes: " + exportValue(entry.notes));
        lines.push(parts.join(" | "));
      });
      lines.push("");
    });

    return lines.join("\n");
  }

  function parseFreeformEvents(text) {
    var lines = String(text || "").split(/\r?\n/).map(function (line) {
      return normalizeImportLine(line);
    }).filter(Boolean);
    var parsed = [];
    var trip = "Imported Trip";
    var year = new Date().getFullYear();

    for (var index = 0; index < lines.length; index += 1) {
      var line = lines[index];
      if (line.charAt(0) === "#") continue;
      var exported = parseExportLine(line, trip);
      if (exported) {
        parsed.push(exported);
        continue;
      }

      var match = line.match(/^(?:(?:mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday)\.?,?\s+)?(\d{1,2})[\/\-.](\d{1,2})(?:\/((?:19|20)\d{2}|\d{2}))?\b\s*(.*)$/i);
      var nextLine = nextImportLine(lines, index);
      if (match && parseExportLine(nextLine, trip) && dateLineIsTripTitle(line, match)) {
        var titled = tripHeadingFromLine(line, trip, year);
        trip = titled.trip;
        year = titled.year;
        continue;
      }
      if (!match) {
        var heading = tripHeadingFromLine(line, trip, year);
        trip = heading.trip;
        year = heading.year;
        continue;
      }

      var body = String(match[4] || "").trim();
      if (!body) continue;
      if (match[3]) {
        var explicitYear = Number(match[3]);
        if (explicitYear < 100) explicitYear += 2000;
        year = explicitYear;
      }
      var date = year + "-" + pad(match[1]) + "-" + pad(match[2]);
      var route = body.match(/^([A-Za-z ]+)\s+(?:-|–|—)\s+([A-Za-z ]+)$/);
      if (route) {
        parsed.push(item(trip, date, "", route[1].trim(), body, ""));
        parsed.push(item(trip, date, "", route[2].trim(), body, ""));
        continue;
      }

      body.split(/\s+(?:-|–|—)\s+/).map(function (piece) {
        return piece.trim();
      }).filter(Boolean).forEach(function (piece) {
        var found = importLocations(piece);
        found.forEach(function (location) {
          parsed.push(item(trip, date, importTime(piece), location, descriptionFromImportPiece(piece), ""));
        });
      });
    }

    return parsed;
  }

  function aiMonthPattern() {
    return "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  }

  function aiWeekdayPattern() {
    return "mon(?:day)?|tue(?:s(?:day)?)?|tues|wed(?:nesday)?|thu(?:rsday)?|thur|thurs|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
  }

  function aiMonthNumber(name) {
    var key = String(name || "").toLowerCase().replace(/\./g, "");
    var months = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
    return months[key] || 0;
  }

  function aiExpandYear(year) {
    var number = Number(year);
    if (!number) return 0;
    return number < 100 ? number + 2000 : number;
  }

  function aiIso(year, month, day) {
    return aiExpandYear(year) + "-" + pad(Number(month)) + "-" + pad(Number(day));
  }

  function aiValidDate(year, month, day) {
    var y = aiExpandYear(year);
    var m = Number(month);
    var d = Number(day);
    if (!y || m < 1 || m > 12 || d < 1 || d > 31) return false;
    var stamp = new Date(Date.UTC(y, m - 1, d));
    return stamp.getUTCFullYear() === y && stamp.getUTCMonth() === m - 1 && stamp.getUTCDate() === d;
  }

  function aiFindDate(text, yearHint) {
    var source = String(text || "");
    var month = aiMonthPattern();
    var iso = source.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
    if (iso && aiValidDate(iso[1], iso[2], iso[3])) return aiIso(iso[1], iso[2], iso[3]);
    var ymd = source.match(/\b(20\d{2})[/.](\d{1,2})[/.](\d{1,2})\b/);
    if (ymd && aiValidDate(ymd[1], ymd[2], ymd[3])) return aiIso(ymd[1], ymd[2], ymd[3]);
    var named = source.match(new RegExp("\\b(" + month + ")\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,)?(?:\\s+((?:19|20)\\d{2}|\\d{2}))?", "i"));
    if (named) {
      var namedYear = named[3] ? aiExpandYear(named[3]) : yearHint;
      var namedMonth = aiMonthNumber(named[1]);
      if (namedYear && aiValidDate(namedYear, namedMonth, named[2])) return aiIso(namedYear, namedMonth, named[2]);
    }
    var dmy = source.match(new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(" + month + ")\\.?(?:,)?(?:\\s+((?:19|20)\\d{2}|\\d{2}))?", "i"));
    if (dmy) {
      var dmyYear = dmy[3] ? aiExpandYear(dmy[3]) : yearHint;
      var dmyMonth = aiMonthNumber(dmy[2]);
      if (dmyYear && aiValidDate(dmyYear, dmyMonth, dmy[1])) return aiIso(dmyYear, dmyMonth, dmy[1]);
    }
    var slash = source.match(/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2}|\d{4}))?\b/);
    if (slash) {
      var slashYear = slash[3] ? aiExpandYear(slash[3]) : yearHint;
      if (slashYear && aiValidDate(slashYear, slash[1], slash[2])) return aiIso(slashYear, slash[1], slash[2]);
    }
    var dashed = source.match(/\b(\d{1,2})-(\d{1,2})-(\d{2}|\d{4})\b/);
    if (dashed && aiValidDate(dashed[3], dashed[1], dashed[2])) return aiIso(dashed[3], dashed[1], dashed[2]);
    return "";
  }

  function aiClock(text) {
    var clock = importTime(text);
    if (!clock) return "";
    return clock.length > 5 ? clock.slice(0, 5) : clock;
  }

  function aiStripLeadingWhen(line) {
    var text = String(line || "").trim();
    var leadingDate = new RegExp("^(?:20\\d{2}-\\d{1,2}-\\d{1,2}|20\\d{2}[/.]\\d{1,2}[/.]\\d{1,2}|(?:" + aiMonthPattern() + ")\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,\\s*|\\s+)(?:(?:19|20)\\d{2}|\\d{2})?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:" + aiMonthPattern() + ")\\.?(?:,\\s*|\\s+)?(?:(?:19|20)\\d{2}|\\d{2})?|\\d{1,2}[/\\-.]\\d{1,2}(?:[/\\-.](?:\\d{2}|\\d{4}))?)\\b\\s*", "i");
    var guard = 0;
    while (text && guard < 6) {
      guard += 1;
      var next = text
        .replace(new RegExp("^(?:" + aiWeekdayPattern() + ")\\b\\.?,?\\s*", "i"), "")
        .replace(/^day\s+\d{1,2}\b\s*/i, "")
        .replace(/^date\s*:\s*/i, "")
        .replace(/^on\s+/i, "");
      next = next.replace(leadingDate, "");
      next = next.replace(/^(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b\s*/i, "");
      next = next.replace(/^\d{1,2}:\d{2}\b\s*/, "");
      next = next.replace(/^[,:)\]\-–—]+\s*/, "").replace(/^\(\s*/, "");
      if (next === text) break;
      text = next.trim();
    }
    return text.trim();
  }

  function aiIsBlankOrRange(rest) {
    var text = String(rest || "").trim();
    if (!text) return true;
    if (/^(?:to|through|until|and|thru)\s+\d{1,2}$/i.test(text)) return true;
    return /^(?:to|through|until|and|thru)\s+/i.test(text) && !!aiFindDate(text, 2027);
  }

  function aiHasActivity(text) {
    return !aiIsBlankOrRange(text) && /[A-Za-z]{3,}/.test(String(text || ""));
  }

  function aiLocation(line) {
    var found = importLocations(line);
    if (found.length && found[0] !== "Unspecified") return found[0];
    var labeled = String(line || "").match(/\b(?:in|at|from|to)\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})/);
    return labeled ? labeled[1] : "Unspecified";
  }

  function aiField(value) {
    return String(value || "").replace(/\s*\|\s*/g, " / ").replace(/\s+/g, " ").trim();
  }

  function aiExportLine(event) {
    var parts = [event.date];
    if (event.time) parts.push("Time: " + aiField(event.time));
    parts.push("Location: " + aiField(event.location || "Unspecified"));
    parts.push("Description: " + aiField(event.description || "Imported event"));
    if (event.notes) parts.push("Notes: " + aiField(event.notes));
    return parts.join(" | ");
  }

  function cleanAiLine(line) {
    var text = String(line || "")
      .replace(/\u00a0/g, " ")
      .replace(/[\u200b\u200c\u200d\ufeff]/g, "")
      .trim();
    if (!text || /^```/.test(text) || /^-{3,}$/.test(text) || /^_{3,}$/.test(text)) return "";
    text = text.replace(/^#{1,6}\s*/, "");
    text = text.replace(/^\s*(?:[-*•]+|\d{1,2}[.)])\s+/, "");
    text = text.replace(/\*\*|__|~~/g, "");
    text = text.replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g, "$1$2");
    text = text.replace(/(^|\s)_([^_\n]+)_(?=\s|$)/g, "$1$2");
    return text.replace(/\s+/g, " ").trim();
  }

  function aiSplitSentences(line) {
    var parts = [];
    var start = 0;
    var index;
    for (index = 0; index < line.length; index += 1) {
      var mark = line.charAt(index);
      if (mark !== "." && mark !== "!") continue;
      if (mark === "." && /\d/.test(line.charAt(index - 1) || "") && /\d/.test(line.charAt(index + 1) || "")) continue;
      var next = index + 1;
      while (line.charAt(next) === " ") next += 1;
      if (next < line.length && /[A-Z0-9]/.test(line.charAt(next)) && index - start > 8) {
        parts.push(line.slice(start, index + 1).trim());
        start = next;
        index = next - 1;
      }
    }
    var tail = line.slice(start).trim();
    if (tail) parts.push(tail);
    return parts.length ? parts : [line];
  }

  function explodeAiLines(text) {
    var rows = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    var lines = [];
    rows.forEach(function (raw) {
      if (/^\s*```/.test(raw)) return;
      var cleaned = cleanAiLine(raw);
      if (!cleaned || /YYYY-MM-DD/.test(cleaned)) return;
      cleaned.split(/\s+•\s+|\s*;\s+/).forEach(function (clause) {
        aiSplitSentences(clause).forEach(function (sentence) {
          if (sentence) lines.push(sentence);
        });
      });
    });
    return lines;
  }

  function aiIsChatter(line) {
    if (/^(here(?:'s| is)|sure|certainly|absolutely|of course|below is|i(?:'ve| have| can)|glad to|happy to|let me|this itinerary|copy and paste|you can paste)\b/i.test(line)) return true;
    return /:\s*$/.test(line) && !aiFindDate(line, 0) && line.length < 80 && !/\b20\d{2}\b/.test(line);
  }

  function aiYearHint(lines) {
    var index;
    var title;
    var match;
    for (index = 0; index < lines.length; index += 1) {
      title = aiTripTitle(lines[index]);
      match = title && title.match(/\b(20\d{2})\b/);
      if (match) return Number(match[1]);
    }
    for (index = 0; index < lines.length; index += 1) {
      match = lines[index].match(/\b(20\d{2})\b/);
      if (match) return Number(match[1]);
    }
    return new Date().getFullYear();
  }

  function aiTripTitle(line) {
    var text = String(line || "").split(",")[0].replace(/[.!]+$/g, "").trim();
    if (text.length < 3 || text.length > 60) return "";
    if (aiFindDate(text, 2027) || aiClock(text)) return "";
    if (/[.!?]/.test(text)) return "";
    if (/\b20\d{2}\b/.test(text) && text.split(/\s+/).length <= 8) return text;
    return "";
  }

  function aiTableCells(line) {
    if (line.indexOf("|") === -1 || parseExportLine(line, "Imported Trip")) return null;
    var cells = line.split("|").map(function (cell) { return cell.trim(); });
    if (cells.length && !cells[0]) cells.shift();
    if (cells.length && !cells[cells.length - 1]) cells.pop();
    return cells.length > 1 ? cells : null;
  }

  function aiIsTableRule(line) {
    var cells = String(line || "").split("|");
    var marks = 0;
    var other = 0;
    cells.forEach(function (cell) {
      var text = cell.trim();
      if (!text) return;
      if (/^:?-{2,}:?$/.test(text)) marks += 1;
      else other += 1;
    });
    return marks > 0 && other === 0;
  }

  function aiIsHeaderRow(cells) {
    var known = false;
    for (var i = 0; i < cells.length; i += 1) {
      if (!/^[A-Za-z][A-Za-z \/]{0,24}$/.test(cells[i])) return false;
      if (/date|day|time|location|city|place|description|activity|notes|event|plan|detail/i.test(cells[i])) known = true;
    }
    return known;
  }

  function aiColumnMap(cells) {
    var map = { date: -1, time: -1, location: -1, description: -1, notes: -1 };
    cells.forEach(function (cell, index) {
      var name = cell.toLowerCase();
      if (/date|day/.test(name) && map.date < 0) map.date = index;
      else if (/time|hour/.test(name) && map.time < 0) map.time = index;
      else if (/location|city|place|where/.test(name) && map.location < 0) map.location = index;
      else if (/note/.test(name) && map.notes < 0) map.notes = index;
      else if (/description|activity|plan|detail|event|what|itinerary/.test(name) && map.description < 0) map.description = index;
    });
    return map;
  }

  function aiEventFromCells(cells, columns, yearHint) {
    var map = columns && columns.date >= 0 ? columns : null;
    if (!map) {
      var timeAt = cells.length > 1 && aiClock(cells[1]) ? 1 : -1;
      var start = timeAt === 1 ? 2 : 1;
      map = { date: 0, time: timeAt, location: -1, description: -1, notes: -1 };
      if (cells.length - start >= 2) {
        map.location = start;
        map.description = start + 1;
        if (cells.length > start + 2) map.notes = start + 2;
      } else if (cells.length > start) map.description = start;
    }
    var date = aiFindDate(map.date >= 0 ? cells[map.date] : "", yearHint) || aiFindDate(cells.join(" "), yearHint);
    if (!date) return null;
    var description = map.description >= 0 ? cells[map.description] : "";
    var location = map.location >= 0 ? cells[map.location] : "";
    var notes = map.notes >= 0 ? cells[map.notes] : "";
    var time = map.time >= 0 ? aiClock(cells[map.time]) : "";
    if (!time) time = aiClock(cells.join(" "));
    if (!description) {
      description = cells.filter(function (cell, index) {
        return index !== map.date && index !== map.time && index !== map.location && index !== map.notes;
      }).join(", ");
    }
    description = aiField(description);
    if (!aiHasActivity(description)) return null;
    if (!location) location = aiLocation(description);
    return { date: date, time: time, location: location || "Unspecified", description: description, notes: aiField(notes) };
  }

  function aiInlineEvent(line, currentDate, yearHint) {
    var date = aiFindDate(line, yearHint) || currentDate;
    if (!date) return null;
    var description = aiStripLeadingWhen(line);
    var title = aiTripTitle(line);
    if (title && description.indexOf(title) === 0) description = aiStripLeadingWhen(description.slice(title.length).replace(/^[,:\-–—\s]+/, ""));
    if (!aiHasActivity(description)) return null;
    return {
      date: date,
      time: aiClock(line),
      location: aiLocation(description),
      description: description,
      notes: ""
    };
  }

  function prepareAiItinerary(text) {
    var source = String(text || "");
    var lines = explodeAiLines(source);
    var yearHint = aiYearHint(lines);
    var trip = "";
    var date = "";
    var columns = null;
    var output = [];
    lines.forEach(function (line) {
      if (aiIsChatter(line) || aiIsTableRule(line)) return;
      var title = aiTripTitle(line);
      if (title && !trip) trip = title;
      if (parseExportLine(line, trip || "Imported Trip")) {
        output.push(line);
        var exportedDate = line.match(/^(20\d{2}-\d{2}-\d{2})/);
        if (exportedDate) date = exportedDate[1];
        return;
      }
      var cells = aiTableCells(line);
      if (cells && aiIsHeaderRow(cells)) {
        columns = aiColumnMap(cells);
        return;
      }
      if (cells) {
        var fromTable = aiEventFromCells(cells, columns, yearHint);
        if (fromTable) {
          output.push(aiExportLine(fromTable));
          date = fromTable.date;
          yearHint = aiExpandYear(fromTable.date.slice(0, 4));
          return;
        }
      }
      var onlyDate = aiFindDate(line, yearHint);
      if (onlyDate && !aiHasActivity(aiStripLeadingWhen(line))) {
        date = onlyDate;
        yearHint = aiExpandYear(onlyDate.slice(0, 4));
        return;
      }
      var inline = aiInlineEvent(line, date, yearHint);
      if (inline) {
        output.push(aiExportLine(inline));
        date = inline.date;
        yearHint = aiExpandYear(inline.date.slice(0, 4));
        return;
      }
      var title = aiTripTitle(line);
      if (title && !trip) trip = title;
    });
    if (!output.length) return source;
    return [trip || "Imported Trip"].concat(output).join("\n");
  }

  function nextImportLine(lines, index) {
    for (var i = index + 1; i < lines.length; i += 1) {
      if (lines[i].charAt(0) === "#") continue;
      return lines[i];
    }
    return "";
  }

  function dateLineIsTripTitle(line, match) {
    var body = String(match[4] || "");
    if (/\s(?:-|–|—)\s/.test(body)) return false;
    if (/(?:@|\b(?:AM|PM)\b|\d{1,2}:\d{2})/i.test(line)) return false;
    if (/\bfly to\b/i.test(body)) return false;
    return true;
  }

  function tripHeadingFromLine(line, currentTrip, currentYear) {
    var name = String(line || "").trim() || currentTrip;
    var yearMatch = name.match(/\b(20\d{2})\b/);
    return {
      trip: name,
      year: yearMatch ? Number(yearMatch[1]) : currentYear
    };
  }

  function parseExportLine(line, trip) {
    var match = line.match(/^(\d{4})-(\d{2})-(\d{2})\s*\|\s*(.+)$/);
    if (!match) return null;

    var fields = parseExportFields(match[4]);
    if (!fields.Location && !fields.Description) return null;
    return item(
      trip,
      match[1] + "-" + match[2] + "-" + match[3],
      timeForStorage(fields.Time),
      fields.Location || "Unspecified",
      fields.Description || "Imported event",
      fields.Notes || ""
    );
  }

  function parseExportFields(value) {
    var fields = {};
    value.split(/\s+\|\s+/).forEach(function (part) {
      var fieldMatch = part.match(/^([A-Za-z]+):\s*(.*)$/);
      if (!fieldMatch) return;
      fields[fieldMatch[1]] = importValue(fieldMatch[2]);
    });
    return fields;
  }

  function normalizeImportLine(line) {
    return String(line || "")
      .replace(/\u00a0/g, " ")
      .replace(/^(?:\s*[•*]+\s*)+/, "")
      .replace(/•+/g, " ")
      .replace(/^\s*[-–—]\s+/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function importLocations(text) {
    var known = ["LAX", "Madrid", "Bilbao", "Santiago", "Seattle", "Ship", "Train", "Radisson Collection", "Parador"];
    var found = [];
    known.forEach(function (place) {
      if (containsWholePlace(text, place)) found.push(place);
    });
    var hotel = String(text || "").match(/[Hh]otel:\s*([^@\n-]+)/);
    if (hotel) {
      var hotelName = hotel[1].replace(/\([^)]*\)/g, " ").replace(/[.,;:]+$/g, "").replace(/\s+/g, " ").trim();
      if (hotelName) found.push(hotelName);
    }
    var arrive = String(text || "").match(/[Aa]rrive\s+([A-Z][A-Za-z]*(?:\s+[A-Z][A-Za-z]*)*)/);
    if (arrive) found.push(arrive[1].trim());
    var flyTo = String(text || "").match(/[Ff]ly [Tt]o\s+([A-Z][A-Za-z]*(?:\s+[A-Z][A-Za-z]*)*)/);
    if (flyTo) found.push(flyTo[1].trim());
    var places = unique(found);
    found = places.filter(function (place) {
      return !places.some(function (other) {
        return other !== place && other.length > place.length && containsWholePlace(other, place);
      });
    });
    if (!found.length) found.push("Unspecified");
    return found;
  }

  function containsWholePlace(text, place) {
    var haystack = String(text || "").toLowerCase();
    var needle = String(place || "").toLowerCase();
    if (!needle) return false;
    var from = 0;
    while (from <= haystack.length) {
      var at = haystack.indexOf(needle, from);
      if (at === -1) return false;
      var before = at === 0 ? "" : haystack.charAt(at - 1);
      var after = haystack.charAt(at + needle.length);
      if (!isWordChar(before) && !isWordChar(after)) return true;
      from = at + 1;
    }
    return false;
  }

  function isWordChar(ch) {
    return /[A-Za-z0-9_]/.test(ch || "");
  }

  function descriptionFromImportPiece(piece) {
    return String(piece || "").replace(/(^|\s)@\s*(?=\d)/g, "$1at ");
  }

  function importTime(text) {
    var source = String(text || "");
    // A clock may start the line ("4:45 PM Arrive") or use 24-hour form ("13:50 Arrive").
    var match = source.match(/(?:^|@|\s)(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i);
    if (match) return canonicalTime(match[1] + ":" + (match[2] || "00") + " " + match[3]);
    var h24 = source.match(/(?:^|@|\s)(\d{1,2}):(\d{2})\b(?!\s*(?:AM|PM)\b)/i);
    if (!h24) return "";
    return canonicalTime(h24[1] + ":" + h24[2]);
  }

  function renderAttachmentLinks(entry) {
    var attachments = entryAttachments(entry);
    if (!attachments.length) return "";
    return '<div class="attachments">' + attachments.map(function (attachment) {
      return '<a class="attachment-link" href="#" data-action="open-attachment" data-owner-type="entry" data-entry-id="' + esc(entry.id) + '" data-attachment-id="' + esc(attachment.id) + '">A ' + esc(attachment.name) + '</a>';
    }).join("") + "</div>";
  }

  function renderEntryResources(entry) {
    var resources = renderAttachmentLinksForRecord(entry, "entry", entry.id) + renderSavedLinks(entryLinks(entry));
    return resources ? '<div class="attachments">' + resources + '</div>' : "";
  }

  function renderTripResources(trip) {
    var record = tripResourceRecord(trip);
    var html = renderAttachmentLinksForRecord(record, "trip", trip) + renderSavedLinks(tripLinks(trip));
    return html ? '<div class="trip-resources">' + html + '</div>' : "";
  }

  function renderAttachmentLinksForRecord(record, ownerType, ownerId) {
    var attachments = entryAttachments(record);
    return attachments.map(function (attachment) {
      var ownerAttr = ownerType === "trip" ? ' data-trip="' + esc(ownerId || "") + '"' : ' data-entry-id="' + esc(ownerId || "") + '"';
      return '<a class="attachment-link" href="#" data-action="open-attachment" data-owner-type="' + esc(ownerType) + '"' + ownerAttr + ' data-attachment-id="' + esc(attachment.id) + '">A ' + esc(attachment.name) + '</a>';
    }).join("");
  }

  function renderSavedLinks(links) {
    links = normalizeLinks(links);
    return links.map(function (link) {
      return '<a class="saved-link" href="' + esc(link.url) + '" target="_blank" rel="noopener noreferrer">L ' + esc(link.label || link.url) + '</a>';
    }).join("");
  }

  function renderResourceManager(record) {
    var attachments = entryAttachments(record);
    var links = entryLinks(record);
    if (!attachments.length && !links.length) return "";
    var html = '<div class="field"><label>Current links and attachments</label><div class="attachment-list">';
    html += attachments.map(function (attachment) {
      return '<div class="attachment-item"><span class="attachment-name">' + esc(attachment.name) + '</span><label><input type="checkbox" name="deleteAttachment" value="' + esc(attachment.id) + '"> Delete</label></div>';
    }).join("");
    html += links.map(function (link) {
      return '<div class="attachment-item"><span class="attachment-name">' + esc(link.label || link.url) + '</span><label><input type="checkbox" name="deleteLink" value="' + esc(link.id) + '"> Delete</label></div>';
    }).join("");
    return html + '</div><button class="delete-button" type="button" data-action="delete-checked-attachments">Delete checked</button></div>';
  }

  function renderLinkInputs(formId) {
    return '<div class="link-grid"><div class="field"><label for="' + formId + '-link-label">Link label</label><input id="' + formId + '-link-label" name="linkLabel" placeholder="Tickets"></div><div class="field"><label for="' + formId + '-link-url">Link URL</label><input id="' + formId + '-link-url" name="linkUrl" type="url" placeholder="https://"></div></div>';
  }

  function tripsInPageOrder() {
    return tripGroupsForRender(entries, false).map(function (group) {
      return group[0];
    });
  }

  function defaultTripName() {
    var saved = appSettings.defaultTrip || "";
    var trips = tripsInPageOrder();
    if (saved && trips.indexOf(saved) !== -1) return saved;
    return trips.length ? trips[0] : "";
  }

  function rememberTripChoice(name) {
    var trip = String(name || "").trim();
    if (trip === (appSettings.defaultTrip || "")) return;
    appSettings = normalizeSettings({
      descriptionSearchMethod: appSettings.descriptionSearchMethod,
      defaultTrip: trip
    });
  }

  function renderTripPicker(formId, selectedTrip) {
    var trips = tripsInPageOrder();
    return '<div class="field"><label for="' + esc(formId) + '-trip-picker">Existing trips</label><select id="' + esc(formId) + '-trip-picker" name="tripPicker"><option value="">Choose</option>' + trips.map(function (trip) {
      return '<option value="' + esc(trip) + '"' + (trip === selectedTrip ? " selected" : "") + ">" + esc(trip) + "</option>";
    }).join("") + "</select></div>";
  }

  function existingAttachmentsFromModal(modal, entry) {
    var deleted = {};
    var checked = modal.querySelectorAll('[name="deleteAttachment"]:checked');
    for (var i = 0; i < checked.length; i += 1) {
      deleted[checked[i].value] = true;
    }
    return entryAttachments(entry).filter(function (attachment) {
      return !deleted[attachment.id];
    });
  }

  function existingLinksFromModal(modal, entry) {
    var deleted = {};
    var checked = modal.querySelectorAll('[name="deleteLink"]:checked');
    for (var i = 0; i < checked.length; i += 1) {
      deleted[checked[i].value] = true;
    }
    return entryLinks(entry).filter(function (link) {
      return !deleted[link.id];
    });
  }

  function linkFromModal(modal) {
    var urlField = modal.querySelector('[name="linkUrl"]');
    var labelField = modal.querySelector('[name="linkLabel"]');
    var url = urlField ? urlField.value.trim() : "";
    if (!url) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = "https://" + url;
    return {
      id: createId(),
      label: (labelField ? labelField.value.trim() : "") || url.replace(/^https?:\/\//i, ""),
      url: url
    };
  }

  function readAttachmentFiles(input) {
    var files = input && input.files ? Array.prototype.slice.call(input.files) : [];
    return Promise.all(files.map(function (file) {
      return readFileAsDataUrl(file).then(function (dataUrl) {
        return {
          id: createId(),
          name: file.name || "attachment",
          type: file.type || "application/octet-stream",
          size: file.size || 0,
          addedAt: new Date().toISOString(),
          dataUrl: dataUrl
        };
      });
    }));
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function readmeText() {
    return [
      "# Travel Log App",
      "",
      "A mobile-first static Travel Log app for managing trip events. It runs with plain HTML and JavaScript, with no build step, backend, or package install required.",
      "",
      "## Run Locally",
      "",
      "Open `index.html` in a browser.",
      "",
      "## Current Files",
      "",
      "- `index.html` - primary load page with inline app styles and fallback markup",
      "- `travel-log.js` - app logic, rendering, persistence, import, search, and PDF export",
      "- `place.html` - local location dashboard opened from itinerary location links",
      "- `place.js` - location dashboard data loading, maps, weather, and itinerary cards",
      "- `grok-place-proxy.example.js` - optional server-side xAI Grok API proxy; keeps `XAI_API_KEY` out of the browser",
      "- `PROJECT_NOTES.md` - background/context for future development",
      "",
      "## Features",
      "",
      "- Trips grouped by trip name",
      "- Main trip page and destination dashboards share a dark navy, teal, and yellow travel-planner color scheme",
      "- The centered `Add Event` button creates new entries",
      "- Header buttons include `BACKUP`, `READ ME`, `CLEAR ALL`, `TXT`, and `PDF`; `CLEAR ALL` erases trips, events, links, and attachments after a code and a checkbox; `READ ME` displays this embedded README text in the app",
      "- Floating buttons are `Add Event`, `Settings`, and `Add Trip`",
      "- Settings can choose the AI search site: ChatGPT, Grok, Gemini, Claude, or Google Search. Description links and Add Trip use that choice. Add Trip accepts a pasted day-by-day list, a table, or import lines. The description and reply stay if you open Settings from that dialog",
      "- Trips sorted by the first event in each trip, earliest first",
      "- Events sorted by date inside each trip",
      "- Compact one-line event display",
      "- Add and edit events",
      "- Add events with a Trip field that supports both typed text and a visible existing-trip dropdown. Add Event starts on the first trip, then keeps the last trip you save in this browser. Existing trips are listed in the same order as the page",
      "- Add one or more file attachments or links to events",
      "- Add trip-level attachments or links from the trip edit screen",
      "- Delete links and attachments from the event or trip edit screen",
      "- Delete only checked links or attachments without deleting the event or trip",
      "- Save, delete, and cancel controls on the edit screen",
      "- Event deletion requires a confirmation because it also deletes that event's links and attachments",
      "- Edit trip names",
      "- Delete entire trips with typed-name confirmation",
      "- Local search across trip, date, time, location, description, and notes",
      "- Event descriptions open the AI search site chosen in Settings in a new tab. The search starts with \"My travel itinerary includes:\" and adds the trip, date, time, location, description, and notes",
      "- A tip above the trips follows the AI in Settings. It explains the event link, links to the sign-in page, and ends with a small gear like the Settings button. Google Search says the link opens a Google search. Gemini explains that the question is copied for pasting. Settings shows the same tip and points at the AI list instead of the gear. Add Trip asks that AI for an itinerary, and the Gemini version says to paste the copied request",
      "- Event locations link to a local destination dashboard",
      "- Main-page location and description links are visibly highlighted and underlined",
      "- Destination dashboards try the optional xAI Grok API proxy first, then Wikipedia, then a Google Search source link if no encyclopedia data is found",
      "- Destination dashboards pull map tiles from OpenStreetMap and weather from Open-Meteo",
      "- Destination dashboards reject unrelated Wikipedia matches and fall back to mapped place data when needed",
      "- Destination dashboards open Google Maps, using specific place names from event descriptions plus the city/location for better matching",
      "- Import freeform trip notes from pasted text or a file",
      "- File import can add to current data or replace all current browser data",
      "- Export a shareable text itinerary that can be imported back into the app",
      "- Review imported entries before adding them",
      "- Reload the built-in sample itinerary from the import screen",
      "- Persistent browser storage with IndexedDB, plus `localStorage` compatibility for existing browser data",
      "- PDF export in a new print-friendly tab",
      "- PDF export lets you choose ALL TRIPS or one trip, then whether to include notes",
      "- PDF export marks events with attachments by appending `-A` to the description, but does not include the attachment files",
      "- PDF rows display location, date, time, and description, with the date shown only on the first event of each day",
      "- BACKUP can export or restore entries, trip resources, app settings, links, and attachments; backup lets you choose ALL TRIPS or one trip",
      "- PDF page break between trips",
      "- PDF keeps each event together on one page",
      "- Highlights `not booked` with a red alert marker and bold red text",
      "",
      "## Storage",
      "",
      "Data is stored in the browser using IndexedDB, with `localStorage` compatibility under:",
      "",
      "```text",
      "travel-log-entries-v1",
      "```",
      "",
      "This means edits survive refreshes on the same browser/device, but data is not shared across devices or stored on the web server.",
      "",
      "Links and attachments are stored inside the same browser data. Attachments use data URLs. The app uses IndexedDB as the more durable store for larger mobile restores, and keeps localStorage compatibility where available. If another tab has already saved a newer itinerary, this tab keeps that newer copy instead of writing an older one. Use `BACKUP` to move entries, links, and attachments between PC, iOS, and Android browsers.",
      "",
      "The app does not automatically change saved trip names or dates. It uses saved browser data as-is, or loads the built-in 2027 sample itinerary when no saved data exists.",
      "",
      "## Deploy To Nginx",
      "",
      "Copy these files to your Nginx web directory:",
      "",
      "```text",
      "index.html",
      "travel-log.js",
      "place.html",
      "place.js",
      "grok-place-proxy.example.js",
      "robots.txt",
      "sitemap.xml",
      "```",
      "",
      "Example Fedora/Nginx path:",
      "",
      "```bash",
      "sudo mkdir -p /usr/share/nginx/html/travel-log",
      "sudo cp index.html travel-log.js place.html place.js robots.txt sitemap.xml /usr/share/nginx/html/travel-log/",
      "sudo systemctl reload nginx",
      "```",
      "",
      "The Grok lookup requires a server-side endpoint because xAI API keys should not be exposed in browser JavaScript. Use `grok-place-proxy.example.js` as a starting point, set `XAI_API_KEY`, and proxy `/api/grok-place` to that process.",
      "",
      "Then open:",
      "",
      "```text",
      "http://your-server/travel-log/",
      "```",
      "",
      "## Development Note",
      "",
      "When changing `travel-log.js`, bump the script version in `index.html`, for example:",
      "",
      "```html",
      "<script src=\"./travel-log.js?v=72\" defer></script>",
      "```",
      "",
      "This helps browsers load the newest script instead of using a cached copy.",
      "",
      "The `READ ME` button uses an embedded copy of this file in `travel-log.js`. Update `readmeText()` whenever `README.md` changes.",
      "",
      "## GitHub",
      "",
      "Source: https://github.com/jdb-net-git/travel-log-app"
    ].join("\n");
  }

  function hasAttachments(entry) {
    return entryAttachments(entry).length > 0;
  }

  function hasResources(entry) {
    return entryAttachments(entry).length > 0 || entryLinks(entry).length > 0;
  }

  function entryAttachments(entry) {
    return entry && Array.isArray(entry.attachments) ? entry.attachments.filter(function (attachment) {
      return attachment && attachment.dataUrl && attachment.name;
    }) : [];
  }

  function entryLinks(entry) {
    return entry && Array.isArray(entry.links) ? normalizeLinks(entry.links) : [];
  }

  function tripResourceRecord(trip) {
    var record = Object.prototype.hasOwnProperty.call(tripResources, trip) ? tripResources[trip] : {};
    return {
      attachments: entryAttachments(record),
      links: entryLinks(record)
    };
  }

  function tripLinks(trip) {
    return entryLinks(tripResourceRecord(trip));
  }

  function openAttachment(control, event) {
    event.preventDefault();
    var ownerType = control.getAttribute("data-owner-type") || "entry";
    var entry = ownerType === "trip" ? tripResourceRecord(control.getAttribute("data-trip")) : findEntry(control.getAttribute("data-entry-id"));
    var attachmentId = control.getAttribute("data-attachment-id");
    var attachment = entryAttachments(entry).filter(function (item) {
      return item.id === attachmentId;
    })[0];
    if (!attachment) return;
    try {
      var blob = dataUrlToBlob(attachment.dataUrl, attachment.type);
      var url = URL.createObjectURL(blob);
      var opened = window.open(url, "_blank");
      if (opened) {
        opened.opener = null;
      } else {
        showMessage("Attachment Blocked", "The browser blocked the new attachment tab.");
      }
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 60000);
    } catch (error) {
      showMessage("Attachment Error", "This attachment could not be opened.");
    }
  }

  function dataUrlToBlob(dataUrl, fallbackType) {
    var parts = String(dataUrl || "").split(",");
    if (parts.length < 2) throw new Error("Invalid attachment data");
    var header = parts[0];
    var base64 = parts.slice(1).join(",");
    var typeMatch = header.match(/^data:([^;]+);base64$/i);
    var type = typeMatch ? typeMatch[1] : (fallbackType || "application/octet-stream");
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: type });
  }

  function showModal(html) {
    modalActionId += 1;
    closeModal();
    var wrapper = document.createElement("div");
    wrapper.className = "modal-backdrop";
    wrapper.innerHTML = html;
    document.body.appendChild(wrapper);
  }

  function closeModal() {
    window.pendingDownloadBlob = null;
    window.pendingDownloadFilename = "";
    var modal = document.querySelector(".modal-backdrop");
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
  }

  function dismissModal() {
    modalActionId += 1;
    closeModal();
  }

  function showMessage(title, message) {
    showModal('<section class="modal"><h2>' + esc(title) + '</h2><p class="description">' + esc(message) + '</p><div class="modal-actions"><button type="button" data-action="close-modal">Close</button></div></section>');
  }

  function item(trip, date, time, location, description, notes, id, attachments, links) {
    return { id: id || createId(), trip: trip, date: date, time: time, location: location, description: description, notes: notes, attachments: attachments || [], links: links || [] };
  }

  function isMutatingAction(action) {
    return {
      "add": true,
      "add-trip": true,
      "create-ai-trip": true,
      "settings": true,
      "edit-entry": true,
      "edit-trip": true,
      "save-entry": true,
      "delete-entry": true,
      "confirm-delete-entry": true,
      "delete-checked-attachments": true,
      "save-trip": true,
      "save-settings": true,
      "start-delete-trip": true,
      "confirm-delete-trip": true,
      "choose-restore-file": true,
      "confirm-restore-backup": true,
      "import": true,
      "choose-import-file": true,
      "import-file-add": true,
      "import-file-replace": true,
      "confirm-import-file-replace": true,
      "parse-import": true,
      "approve-import": true,
      "reload-sample-data": true,
      "confirm-reload-sample-data": true,
      "clear-all": true,
      "confirm-clear-all": true
    }[action] === true;
  }

  function isExportAction(action) {
    return {
      "export": true,
      "export-pdf-with-notes": true,
      "export-pdf-without-notes": true,
      "export-text": true,
      "backup": true,
      "create-backup": true
    }[action] === true;
  }

  function exportBlockReason() {
    if (!storageSettled) return "Trips are still loading. Try again in a moment.";
    if (!storageWritable && !(localState && localState.entries)) {
      return "Saved trips could not be read. Reload this page before exporting so an empty file does not replace them later.";
    }
    return "";
  }

  function exportBlocked() {
    var reason = exportBlockReason();
    if (!reason) return false;
    showMessage(storageSettled ? "Storage Unavailable" : "Still Loading", reason);
    return true;
  }

  function isBlockedAction(action) {
    if (!action) return false;
    if (isMutatingAction(action) && !storageWritable) return true;
    if (isExportAction(action) && exportBlockReason()) return true;
    return false;
  }

  function chooseStoredState(localSnapshot, indexedSnapshot) {
    var localEntries = localSnapshot && localSnapshot.entries;
    if (indexedSnapshot && Array.isArray(indexedSnapshot.entries) && (!localEntries || Number(indexedSnapshot.updatedAt || 0) >= Number(localSnapshot && localSnapshot.updatedAt || 0))) {
      return "indexed";
    }
    if (localEntries) return "local";
    return "empty";
  }

  function applyRenamedTripResources(originalTrip, nextTrip, attachments, links) {
    var mergedAttachments = (attachments || []).slice();
    var mergedLinks = (links || []).slice();
    if (nextTrip !== originalTrip && Object.prototype.hasOwnProperty.call(tripResources, nextTrip)) {
      var existing = tripResourceRecord(nextTrip);
      mergedAttachments = existing.attachments.concat(mergedAttachments);
      mergedLinks = existing.links.concat(mergedLinks);
    }
    if (nextTrip !== originalTrip) delete tripResources[originalTrip];
    tripResources[nextTrip] = {
      attachments: mergedAttachments,
      links: mergedLinks
    };
  }

  function initializeStorage() {
    return loadIndexedState().then(function (indexedState) {
      var choice = chooseStoredState(localState, indexedState);
      if (choice === "indexed") {
        entries = indexedState.entries;
        tripResources = indexedState.tripResources || {};
        appSettings = indexedState.appSettings || defaultSettings();
        knownUpdatedAt = Number(indexedState.updatedAt || 0);
        loadedFromStorage = true;
      } else if (choice === "local") {
        knownUpdatedAt = Number(localState.updatedAt || 0);
        loadedFromStorage = true;
      }
      storageWritable = true;
      if (choice === "local") return enqueueIndexedWrite(localState);
    }).catch(function () {
      storageWritable = false;
      if (localState.entries) {
        entries = localState.entries;
        knownUpdatedAt = Number(localState.updatedAt || 0);
        loadedFromStorage = true;
      } else {
        entries = [];
        tripResources = {};
        appSettings = defaultSettings();
      }
    }).then(function () {
      storageReady = true;
      storageSettled = true;
      if (!storageWritable) {
        showMessage(
          "Storage Unavailable",
          localState.entries
            ? "The full saved copy could not be read. Showing the last copy this browser could open. Reload before editing so newer trips are not overwritten."
            : "Saved trips could not be read. Reload this page before editing so existing trips are not overwritten."
        );
        return;
      }
      if (pendingSave || !loadedFromStorage) return saveEntries();
    });
  }

  function persistAndRender() {
    return saveEntries().then(function (saved) {
      if (!applyLocked) closeModal();
      render();
      if (saved === false) {
        showSaveFailure();
      }
      return saved;
    });
  }

  function showSaveFailure() {
    if (lastSaveFailure === "stale") {
      showMessage("Newer Trips Kept", "Another tab saved a newer itinerary. This page now shows that copy. Make the change again if you still need it.");
      return;
    }
    showMessage("Storage Full", "The browser rejected storing this change. Free some site storage, then save again before leaving this page.");
  }

  function readStoredUpdatedAt() {
    var localAt = 0;
    try {
      var meta = JSON.parse(localStorage.getItem(storageMetaKey) || "{}");
      localAt = Number(meta.updatedAt || 0);
    } catch (error) {
      localAt = 0;
    }
    return loadIndexedState().then(function (indexedState) {
      return Math.max(localAt, Number(indexedState && indexedState.updatedAt || 0));
    }, function () {
      return localAt;
    });
  }

  function adoptStoredSnapshot() {
    var localSnapshot = loadLocalState();
    return loadIndexedState().then(function (indexedState) {
      var choice = chooseStoredState(localSnapshot, indexedState);
      if (choice === "indexed") {
        entries = indexedState.entries;
        tripResources = indexedState.tripResources || {};
        appSettings = indexedState.appSettings || defaultSettings();
        knownUpdatedAt = Number(indexedState.updatedAt || 0);
      } else if (choice === "local" && localSnapshot.entries) {
        entries = localSnapshot.entries;
        tripResources = localSnapshot.tripResources || {};
        appSettings = localSnapshot.appSettings || defaultSettings();
        knownUpdatedAt = Number(localSnapshot.updatedAt || 0);
      }
    }, function () {
      if (!localSnapshot.entries) return;
      entries = localSnapshot.entries;
      tripResources = localSnapshot.tripResources || {};
      appSettings = localSnapshot.appSettings || defaultSettings();
      knownUpdatedAt = Number(localSnapshot.updatedAt || 0);
    });
  }

  function saveEntries() {
    if (!storageReady) {
      pendingSave = true;
      return Promise.resolve(true);
    }
    if (!storageWritable) return Promise.resolve(false);
    pendingSave = false;
    var state = {
      entries: normalizeEntries(entries),
      tripResources: normalizeTripResources(tripResources),
      appSettings: normalizeSettings(appSettings),
      updatedAt: Date.now()
    };
    var write = saveQueue.then(function () {
      return readStoredUpdatedAt().then(function (storedAt) {
        if (storedAt > Number(knownUpdatedAt || 0)) {
          return adoptStoredSnapshot().then(function () {
            lastSaveFailure = "stale";
            render();
            return false;
          });
        }
        lastSaveFailure = "";
        var localOk = writeLocalState(state);
        return saveIndexedState(state).then(function () {
          knownUpdatedAt = state.updatedAt;
          return true;
        }, function () {
          if (localOk) {
            knownUpdatedAt = state.updatedAt;
            return true;
          }
          lastSaveFailure = "full";
          return false;
        });
      });
    });
    saveQueue = write.then(function (saved) {
      return saved;
    }, function () {
      return false;
    });
    return write;
  }

  function writeLocalState(state) {
    var keys = [storageKey, storageKey + "-trips", storageKey + "-settings", storageMetaKey];
    var previous = [];
    var index;
    try {
      for (index = 0; index < keys.length; index += 1) previous.push(localStorage.getItem(keys[index]));
      localStorage.setItem(storageKey, JSON.stringify(state.entries));
      localStorage.setItem(storageKey + "-trips", JSON.stringify(state.tripResources));
      localStorage.setItem(storageKey + "-settings", JSON.stringify(state.appSettings));
      localStorage.setItem(storageMetaKey, JSON.stringify({ updatedAt: state.updatedAt }));
      return true;
    } catch (error) {
      for (index = 0; index < previous.length; index += 1) {
        try {
          if (previous[index] === null || typeof previous[index] === "undefined") localStorage.removeItem(keys[index]);
          else localStorage.setItem(keys[index], previous[index]);
        } catch (restoreError) {}
      }
      return false;
    }
  }

  function enqueueIndexedWrite(state) {
    var write = saveQueue.then(function () {
      return saveIndexedState(state).then(function () {
        return true;
      }, function () {
        return false;
      });
    });
    saveQueue = write;
    return write;
  }

  function flushSaves() {
    if (storageReady && storageWritable) saveEntries();
    return saveQueue;
  }

  function loadEntries() {
    var state = loadLocalState();
    return state.entries;
  }

  function loadLocalState() {
    try {
      var raw = localStorage.getItem(storageKey);
      if (!raw) return { entries: null, tripResources: {}, appSettings: defaultSettings(), updatedAt: 0 };
      var meta = {};
      try {
        meta = JSON.parse(localStorage.getItem(storageMetaKey) || "{}");
      } catch (error) {
        meta = {};
      }
      return {
        entries: normalizeEntries(JSON.parse(raw)),
        tripResources: normalizeTripResources(JSON.parse(localStorage.getItem(storageKey + "-trips") || "{}")),
        appSettings: normalizeSettings(JSON.parse(localStorage.getItem(storageKey + "-settings") || "{}")),
        updatedAt: Number(meta.updatedAt || 0)
      };
    } catch (error) {
      return { entries: null, tripResources: {}, appSettings: defaultSettings(), updatedAt: 0 };
    }
  }

  function loadIndexedState() {
    if (!window.indexedDB) return Promise.resolve(null);
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction(databaseStore, "readonly");
        var request = transaction.objectStore(databaseStore).get(storageKey);
        var settled = false;
        var snapshot = null;
        function finish(ok, value) {
          if (settled) return;
          settled = true;
          closeDatabase(db);
          if (ok) resolve(value);
          else reject(value);
        }
        request.onsuccess = function () {
          var value = request.result;
          snapshot = value && Array.isArray(value.entries) ? {
            entries: normalizeEntries(value.entries),
            tripResources: normalizeTripResources(value.tripResources || {}),
            appSettings: normalizeSettings(value.appSettings || {}),
            updatedAt: Number(value.updatedAt || 0)
          } : null;
        };
        request.onerror = function () { finish(false, request.error); };
        transaction.oncomplete = function () { finish(true, snapshot); };
        transaction.onerror = function () { finish(false, transaction.error || request.error); };
        transaction.onabort = function () { finish(false, transaction.error || new Error("IndexedDB read aborted")); };
      });
    });
  }

  function saveIndexedState(state) {
    if (!window.indexedDB) return Promise.reject(new Error("IndexedDB unavailable"));
    return openDatabase().then(function (db) {
      return new Promise(function (resolve, reject) {
        var transaction = db.transaction(databaseStore, "readwrite");
        var settled = false;
        function finish(ok, value) {
          if (settled) return;
          settled = true;
          closeDatabase(db);
          if (ok) resolve(value);
          else reject(value);
        }
        transaction.oncomplete = function () { finish(true); };
        transaction.onerror = function () { finish(false, transaction.error); };
        transaction.onabort = function () { finish(false, transaction.error || new Error("IndexedDB write aborted")); };
        var request = transaction.objectStore(databaseStore).put({
          id: storageKey,
          entries: normalizeEntries(state.entries),
          tripResources: normalizeTripResources(state.tripResources || {}),
          appSettings: normalizeSettings(state.appSettings || {}),
          updatedAt: Number(state.updatedAt || Date.now())
        });
        request.onerror = function () { finish(false, request.error); };
      });
    });
  }

  function closeDatabase(db) {
    try {
      db.close();
    } catch (error) {
    }
  }

  function openDatabase() {
    return new Promise(function (resolve, reject) {
      var request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(databaseStore)) {
          db.createObjectStore(databaseStore, { keyPath: "id" });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function findEntry(id) {
    for (var i = 0; i < entries.length; i += 1) {
      if (entries[i].id === id) return entries[i];
    }
    return null;
  }

  function searchableText(entry) {
    return [
      entry.trip,
      entry.date,
      entry.time,
      entry.location,
      entry.description,
      entry.notes,
      entryAttachments(entry).map(function (attachment) { return attachment.name; }).join(" "),
      entryLinks(entry).map(function (link) { return link.label + " " + link.url; }).join(" "),
      formatDate(entry.date),
      entry.time ? formatTime(entry.time) : ""
    ].join(" ").toLowerCase();
  }

  function hasNotBooked(entry) {
    return searchableText(entry).indexOf("not booked") !== -1;
  }

  function highlightNotBooked(value) {
    return esc(value).replace(/not booked/gi, '<strong class="not-booked">$&</strong>');
  }

  function descriptionSearchText(entry) {
    var record = entry || {};
    var details = [];
    var trip = String(record.trip || "").trim();
    var date = formatDate(record.date);
    var clock = record.time ? formatTime(record.time) : "";
    var location = String(record.location || "").trim();
    var description = String(record.description || "").trim();
    var notes = String(record.notes || "").replace(/\s+/g, " ").trim();
    if (trip) details.push(trip);
    if (date && date !== "Invalid date") details.push(date);
    else if (record.date) details.push(String(record.date).trim());
    if (clock) details.push(clock);
    else if (String(record.time || "").trim()) details.push(String(record.time).trim());
    if (location) details.push(location);
    if (description) details.push(description);
    var text = details.join(", ");
    if (notes) text += (text ? ". " : "") + notes;
    return "My travel itinerary includes: " + text;
  }

  function descriptionSearchUrl(entry) {
    var text = entry && typeof entry === "object" ? descriptionSearchText(entry) : descriptionSearchText({ description: entry });
    return aiSearchUrl(normalizeSettings(appSettings).descriptionSearchMethod, text);
  }

  function aiSearchUrl(method, text) {
    var query = encodeURIComponent(String(text || ""));
    if (method === "grok") return "https://grok.com/?q=" + query;
    if (method === "gemini") return "https://gemini.google.com/app?q=" + query;
    if (method === "google") return "https://www.google.com/search?q=" + query;
    if (method === "claude") return "https://claude.ai/new?q=" + query;
    return "https://chatgpt.com/?q=" + query;
  }

  function locationPageUrl(entry) {
    return "./place.html?location=" + encodeURIComponent(entry.location || "") + "&trip=" + encodeURIComponent(entry.trip || "") + "&mapQuery=" + encodeURIComponent(mapQueryForEntry(entry));
  }

  function mapQueryForEntry(entry) {
    var location = String(entry.location || "").trim();
    var description = String(entry.description || "").trim();
    var specific = specificPlaceFromDescription(description);
    if (specific && !isRouteDescription(description)) return specific;
    return location;
  }

  function specificPlaceFromDescription(value) {
    var match = String(value || "").match(/\b(?:hotel|check\s*-?\s*in|stay|lodging|reservation|arrive(?:\s+at)?)\b[^:-]*(?:-|:)\s*(.+)$/i);
    if (!match) return "";
    return match[1].replace(/\([^)]*\)/g, "").trim();
  }

  function isRouteDescription(value) {
    return /\b(?:to|from)\b/i.test(value) && /\b(?:fly|flight|train|drive|bus|ferry|ship|depart|arrive)\b/i.test(value);
  }

  function groupByTrip(list) {
    var groups = Object.create(null);
    list.forEach(function (entry) {
      if (!groups[entry.trip]) groups[entry.trip] = [];
      groups[entry.trip].push(entry);
    });
    return Object.keys(groups).map(function (trip) {
      return [trip, groups[trip]];
    }).sort(function (a, b) {
      return tripStart(a[1]) - tripStart(b[1]);
    });
  }

  function tripStart(list) {
    var sorted = sortByDate(list);
    return sorted.length ? stamp(sorted[0]) : 0;
  }

  function sortByDate(list) {
    return list.slice().sort(function (a, b) {
      return stamp(a) - stamp(b);
    });
  }

  function stamp(entry) {
    var date = calendarDateOrEmpty(entry && entry.date);
    if (!date) return 0;
    var time = canonicalTime(entry && entry.time) || "00:00";
    var parts = date.split("-");
    var clock = time.split(":");
    var parsed = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), Number(clock[0]), Number(clock[1]), Number(clock[2] || 0));
    var ms = parsed.getTime();
    return isNaN(ms) ? 0 : ms;
  }

  function formatDate(value) {
    var iso = calendarDateOrEmpty(value);
    if (!iso) return "Invalid date";
    var parsed = new Date(iso + "T12:00:00");
    if (isNaN(parsed.getTime())) return "Invalid date";
    try {
      return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(parsed);
    } catch (error) {
      return "Invalid date";
    }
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

  function formatPrintedAt(value) {
    var datePart = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(value);
    var timePart = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(value);
    return datePart + ", " + timePart;
  }

  function normalizeEntries(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (entry) {
      return item(
        entry.trip || "Untitled Trip",
        entry.date || today(),
        timeForStorage(entry.time),
        entry.location || "Unspecified",
        entry.description || "Travel event",
        entry.notes || "",
        entry.id || createId(),
        normalizeAttachments(entry.attachments),
        normalizeLinks(entry.links)
      );
    });
  }

  function normalizeTripResources(resources) {
    var normalized = {};
    Object.keys(resources || {}).forEach(function (trip) {
      normalized[trip] = {
        attachments: normalizeAttachments(resources[trip] && resources[trip].attachments),
        links: normalizeLinks(resources[trip] && resources[trip].links)
      };
    });
    return normalized;
  }

  function normalizeAttachments(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (attachment) {
      return attachment && attachment.dataUrl && attachment.name;
    }).map(function (attachment) {
      return {
        id: attachment.id || createId(),
        name: String(attachment.name || "attachment"),
        type: String(attachment.type || "application/octet-stream"),
        size: Number(attachment.size || 0),
        addedAt: attachment.addedAt || "",
        dataUrl: String(attachment.dataUrl || "")
      };
    });
  }

  function normalizeLinks(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (link) {
      return link && link.url;
    }).map(function (link) {
      return {
        id: link.id || createId(),
        label: String(link.label || link.url || "Link"),
        url: String(link.url || "")
      };
    });
  }

  function defaultSettings() {
    return { descriptionSearchMethod: "chatgpt", defaultTrip: "" };
  }

  function normalizeSettings(settings) {
    var method = settings && settings.descriptionSearchMethod;
    if (["chatgpt", "grok", "gemini", "claude", "google"].indexOf(method) === -1) method = "chatgpt";
    var trip = settings && typeof settings.defaultTrip === "string" ? settings.defaultTrip : "";
    return { descriptionSearchMethod: method, defaultTrip: trip };
  }

  function compressText(text) {
    var stream = new Blob([text], { type: "application/json;charset=utf-8" }).stream().pipeThrough(new CompressionStream("gzip"));
    return new Response(stream).blob();
  }

  function readBackupFile(file) {
    return file.arrayBuffer().then(function (buffer) {
      var isGzip = /\.gz$/i.test(file.name || "") || startsWithGzip(buffer);
      if (isGzip) return decompressBuffer(buffer);
      return new TextDecoder().decode(buffer);
    }).then(function (text) {
      return JSON.parse(text);
    });
  }

  function decompressBuffer(buffer) {
    if (!window.DecompressionStream) return Promise.reject(new Error("Gzip restore is not supported in this browser."));
    var stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).text();
  }

  function startsWithGzip(buffer) {
    var bytes = new Uint8Array(buffer);
    return bytes.length > 2 && bytes[0] === 31 && bytes[1] === 139;
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    setTimeout(function () {
      if (link.parentNode) link.parentNode.removeChild(link);
      URL.revokeObjectURL(url);
    }, 60000);
  }

  function localDateText(date) {
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  function today() {
    return localDateText(new Date());
  }

  function calendarDateOrEmpty(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
    if (!match) return "";
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var parsed = new Date(year, month - 1, day);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return "";
    return match[0];
  }

  function validHtmlTime(value) {
    return /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(String(value || ""));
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

  function timeForStorage(value) {
    var text = String(value || "").trim();
    if (!text) return "";
    if (validHtmlTime(text)) return text;
    return canonicalTime(text) || text;
  }

  function timeFieldFor(value) {
    var stored = timeForStorage(value);
    if (!stored || validHtmlTime(stored)) return { type: "time", value: stored };
    return { type: "text", value: stored };
  }

  function dateFieldFor(value) {
    var stored = String(value || "");
    if (!stored || calendarDateOrEmpty(stored)) return { type: "date", value: stored || today() };
    return { type: "text", value: stored };
  }

  function dateForStorage(value, previous) {
    var text = String(value || "").trim();
    if (text) return text;
    if (previous && !calendarDateOrEmpty(previous)) return String(previous);
    return today();
  }

  function pad(value) {
    return String(value).length === 1 ? "0" + value : String(value);
  }

  function exportValue(value) {
    return String(value || "")
      .replace(/\\/g, "\\\\")
      .replace(/\r?\n/g, "\\n")
      .replace(/\|/g, "\\|");
  }

  function importValue(value) {
    return String(value || "").replace(/\\(\\|n|\|)/g, function (_, token) {
      if (token === "n") return "\n";
      return token;
    });
  }

  function unique(values) {
    var seen = {};
    return values.filter(function (value) {
      var key = value.toLowerCase();
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  function esc(value) {
    return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function createId() {
    return "entry-" + Date.now() + "-" + Math.random().toString(16).slice(2);
  }

  var testHost = typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : null);
  if (testHost && testHost.TRAVEL_LOG_TEST_HOOKS) {
    testHost.TRAVEL_LOG_TEST_HOOKS.setState = function (nextEntries, nextResources) {
      entries = nextEntries || [];
      tripResources = nextResources || {};
    };
    testHost.TRAVEL_LOG_TEST_HOOKS.tripNamesForRender = function (visibleEntries, searching) {
      return tripGroupsForRender(visibleEntries || [], !!searching).map(function (group) {
        return group[0];
      });
    };
    testHost.TRAVEL_LOG_TEST_HOOKS.knownTripNames = knownTripNames;
    testHost.TRAVEL_LOG_TEST_HOOKS.entriesMatchingTrip = entriesMatchingTrip;
    testHost.TRAVEL_LOG_TEST_HOOKS.scopeDataForTrip = scopeDataForTrip;
    testHost.TRAVEL_LOG_TEST_HOOKS.formatDate = formatDate;
    testHost.TRAVEL_LOG_TEST_HOOKS.formatTime = formatTime;
    testHost.TRAVEL_LOG_TEST_HOOKS.localDateText = localDateText;
    testHost.TRAVEL_LOG_TEST_HOOKS.today = today;
    testHost.TRAVEL_LOG_TEST_HOOKS.calendarDateOrEmpty = calendarDateOrEmpty;
    testHost.TRAVEL_LOG_TEST_HOOKS.canonicalTime = canonicalTime;
    testHost.TRAVEL_LOG_TEST_HOOKS.timeForStorage = timeForStorage;
    testHost.TRAVEL_LOG_TEST_HOOKS.timeFieldFor = timeFieldFor;
    testHost.TRAVEL_LOG_TEST_HOOKS.dateFieldFor = dateFieldFor;
    testHost.TRAVEL_LOG_TEST_HOOKS.dateForStorage = dateForStorage;
    testHost.TRAVEL_LOG_TEST_HOOKS.stamp = stamp;
    testHost.TRAVEL_LOG_TEST_HOOKS.normalizeEntries = normalizeEntries;
    testHost.TRAVEL_LOG_TEST_HOOKS.parseExportLine = parseExportLine;
    testHost.TRAVEL_LOG_TEST_HOOKS.importTime = importTime;
    testHost.TRAVEL_LOG_TEST_HOOKS.parseFreeformEvents = parseFreeformEvents;
    testHost.TRAVEL_LOG_TEST_HOOKS.importLocations = importLocations;
    testHost.TRAVEL_LOG_TEST_HOOKS.buildExportText = buildExportText;
    testHost.TRAVEL_LOG_TEST_HOOKS.exportValue = exportValue;
    testHost.TRAVEL_LOG_TEST_HOOKS.importValue = importValue;
    testHost.TRAVEL_LOG_TEST_HOOKS.normalizeImportLine = normalizeImportLine;
    testHost.TRAVEL_LOG_TEST_HOOKS.importEntriesFromText = importEntriesFromText;
    testHost.TRAVEL_LOG_TEST_HOOKS.aiSearchUrl = aiSearchUrl;
    testHost.TRAVEL_LOG_TEST_HOOKS.aiSignInUrl = aiSignInUrl;
    testHost.TRAVEL_LOG_TEST_HOOKS.aiTipHtml = aiTipHtml;
    testHost.TRAVEL_LOG_TEST_HOOKS.addTripIntroHtml = addTripIntroHtml;
    testHost.TRAVEL_LOG_TEST_HOOKS.keepAddTripDraft = function (request, reply) {
      addTripDraft = { request: String(request || ""), reply: String(reply || "") };
    };
    testHost.TRAVEL_LOG_TEST_HOOKS.applyAddTripDraft = applyAddTripDraft;
    testHost.TRAVEL_LOG_TEST_HOOKS.clearAddTripDraft = function () { addTripDraft = null; };
    testHost.TRAVEL_LOG_TEST_HOOKS.defaultTripName = defaultTripName;
    testHost.TRAVEL_LOG_TEST_HOOKS.rememberTripChoice = rememberTripChoice;
    testHost.TRAVEL_LOG_TEST_HOOKS.tripsInPageOrder = tripsInPageOrder;
    testHost.TRAVEL_LOG_TEST_HOOKS.savedTripDefault = function () { return appSettings.defaultTrip || ""; };
    testHost.TRAVEL_LOG_TEST_HOOKS.descriptionSearchText = descriptionSearchText;
    testHost.TRAVEL_LOG_TEST_HOOKS.tripPrompt = tripPrompt;
    testHost.TRAVEL_LOG_TEST_HOOKS.prepareAiItinerary = prepareAiItinerary;
    testHost.TRAVEL_LOG_TEST_HOOKS.normalizeSettings = normalizeSettings;
    testHost.TRAVEL_LOG_TEST_HOOKS.groupByTrip = groupByTrip;
    testHost.TRAVEL_LOG_TEST_HOOKS.applyRenamedTripResources = applyRenamedTripResources;
    testHost.TRAVEL_LOG_TEST_HOOKS.tripResources = function () {
      return JSON.parse(JSON.stringify(tripResources));
    };
    testHost.TRAVEL_LOG_TEST_HOOKS.saveEntries = saveEntries;
    testHost.TRAVEL_LOG_TEST_HOOKS.render = render;
    testHost.TRAVEL_LOG_TEST_HOOKS.entries = function () { return entries; };
    testHost.TRAVEL_LOG_TEST_HOOKS.setEntries = function (next) { entries = next; };
    testHost.TRAVEL_LOG_TEST_HOOKS.isReady = function () { return storageReady; };
    testHost.TRAVEL_LOG_TEST_HOOKS.storageWritable = function () { return storageWritable; };
    testHost.TRAVEL_LOG_TEST_HOOKS.deliverDownload = deliverDownload;
    testHost.TRAVEL_LOG_TEST_HOOKS.pendingDownloadFilename = function () { return window.pendingDownloadFilename || ""; };
    testHost.TRAVEL_LOG_TEST_HOOKS.restoreBackupFile = restoreBackupFile;
    testHost.TRAVEL_LOG_TEST_HOOKS.dismissModal = dismissModal;
    testHost.TRAVEL_LOG_TEST_HOOKS.setPendingBackupFile = function (file) {
      window.pendingBackupRestoreFile = file;
    };
    testHost.TRAVEL_LOG_TEST_HOOKS.chooseStoredState = chooseStoredState;
  }
})();
