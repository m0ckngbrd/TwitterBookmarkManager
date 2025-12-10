async function ensureContentScriptLoaded(tabId) {
  return new Promise((resolve) => {
    // Try to ping the content script
    chrome.tabs.sendMessage(tabId, { type: "PING" }, (response) => {
      if (chrome.runtime.lastError || !response) {
        // Content script not loaded, inject it
        chrome.scripting.executeScript(
          {
            target: { tabId: tabId },
            files: ["content.js"]
          },
          () => {
            if (chrome.runtime.lastError) {
              console.error("Failed to inject content script:", chrome.runtime.lastError);
              resolve(false);
            } else {
              // Wait a bit for the script to initialize
              setTimeout(() => resolve(true), 100);
            }
          }
        );
      } else {
        // Content script is already loaded
        resolve(true);
      }
    });
  });
}

function withActiveBookmarksTab(fn) {
  chrome.tabs.query({ active: true, currentWindow: true }, async tabs => {
    const tab = tabs[0];
    if (!tab || !tab.id) return;

    const url = tab.url || "";
    const isBookmarks =
      url.startsWith("https://x.com/i/bookmarks") ||
      url.startsWith("https://twitter.com/i/bookmarks");
    if (!isBookmarks) {
      updateStatus("Please open the X Bookmarks page first: https://x.com/i/bookmarks");
      return;
    }

    // Ensure content script is loaded before proceeding
    const loaded = await ensureContentScriptLoaded(tab.id);
    if (!loaded) {
      updateStatus("⚠️ Failed to load content script. Please refresh the page.");
      return;
    }

    fn(tab.id);
  });
}

function updateStatus(text) {
  document.getElementById("status").textContent = text;
}

document.getElementById("oneShot").addEventListener("click", () => {
  const openTab = document.getElementById("openTab").checked;
  updateStatus("Running one-shot…");
  withActiveBookmarksTab((tabId) => {
    chrome.tabs.sendMessage(tabId, { type: "ONESHOOT_UNBOOKMARK_LAST", openTab }, (resp) => {
      if (!resp) return updateStatus("No response from page (is content script loaded?)");
      if (resp.ok) {
        const t = resp.tweet;
        updateStatus(`✅ Unbookmarked last.\n${t?.url || ""}\n${t?.text || ""}`);
      } else {
        updateStatus(`⚠️ ${resp.error || resp.reason || "Failed"}`);
      }
    });
  });
});

document.getElementById("continuous").addEventListener("click", () => {
  const openTab = document.getElementById("openTab").checked;
  const maxCount = parseInt(document.getElementById("maxCount").value, 10) || 50;
  updateStatus(`Running continuous (max ${maxCount})…`);

  withActiveBookmarksTab((tabId) => {
    chrome.tabs.sendMessage(
      tabId,
      { type: "RUN_CONTINUOUS", openTab, maxCount },
      (resp) => {
        if (!resp) return updateStatus("No response from page (is content script loaded?)");
        if (resp.ok) {
          updateStatus(`✅ Done. Unbookmarked: ${resp.count}`);
        } else {
          updateStatus(`⚠️ ${resp.error || "Failed"}`);
        }
      }
    );
  });
});

document.getElementById("batchProcess").addEventListener("click", () => {
  const maxCount = parseInt(document.getElementById("maxCount").value, 10) || 10;
  updateStatus(`Running fast batch (max ${maxCount})…`);

  withActiveBookmarksTab((tabId) => {
    chrome.tabs.sendMessage(
      tabId,
      { type: "RUN_BATCH_PROCESS", maxCount },
      (resp) => {
        if (!resp) return updateStatus("No response from page (is content script loaded?)");
        if (resp.ok) {
          updateStatus(`✅ Fast batch done. Unbookmarked: ${resp.count}`);
        } else {
          updateStatus(`⚠️ ${resp.error || "Failed"}`);
        }
      }
    );
  });
});

document.getElementById("scrollBottom").addEventListener("click", () => {
  updateStatus("Scrolling to bottom…");
  withActiveBookmarksTab((tabId) => {
    chrome.tabs.sendMessage(tabId, { type: "SCROLL_TO_BOTTOM" }, (resp) => {
      if (!resp) return updateStatus("No response from page (is content script loaded?)");
      if (resp.ok) {
        updateStatus("✅ Reached bottom.");
      } else {
        updateStatus(`⚠️ ${resp.error || "Failed"}`);
      }
    });
  });
});

