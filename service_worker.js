// Opens a tab for a tweet URL (if requested from the content script)
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "OPEN_TWEET_TAB" && msg.url) {
    chrome.tabs.create({ url: msg.url, active: false }, tab => {
      sendResponse({ ok: true, tabId: tab.id });
    });
    return true; // keep the message channel open for async sendResponse
  }
});
