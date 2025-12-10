// Utility: wait
const sleep = (ms) => new Promise(res => setTimeout(res, ms));

// More robust scroll to bottom: waits for real content growth and loading to finish
// Optimized for speed while maintaining reliability
async function scrollToBottom({ settleChecks = 2, stepDelay = 300, maxWaitMs = 30000 } = {}) {
  let lastHeight = 0;
  let lastCount = 0;
  let stable = 0;
  const start = Date.now();

  const getTweetCount = () => document.querySelectorAll('article[data-testid="tweet"]').length;
  const isLoading = () => !!(document.querySelector('div[role="progressbar"]') || document.querySelector('[aria-label="Loading…"]'));

  while (Date.now() - start < maxWaitMs) {
    window.scrollTo(0, document.body.scrollHeight);
    await sleep(stepDelay);

    const newHeight = document.body.scrollHeight;
    const newCount = getTweetCount();

    if (isLoading()) {
      // Reduced loading wait for faster scrolling
      await sleep(Math.min(stepDelay + 100, 400));
    }

    if (newHeight === lastHeight && newCount === lastCount) {
      stable += 1;
    } else {
      stable = 0;
      lastHeight = newHeight;
      lastCount = newCount;
    }

    if (stable >= settleChecks) {
      // Final nudge to trigger any lazy loading that requires slight movement
      window.scrollBy({ top: -300, behavior: "instant" });
      await sleep(100);
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(200);

      const heightAfterNudge = document.body.scrollHeight;
      const countAfterNudge = getTweetCount();
      if (heightAfterNudge === lastHeight && countAfterNudge === lastCount && !isLoading()) {
        break;
      } else {
        // Content changed after nudge, continue until it stabilizes again
        stable = 0;
        lastHeight = heightAfterNudge;
        lastCount = countAfterNudge;
      }
    }
  }
}

// Cache for bookmarked articles to avoid repeated DOM queries
let bookmarkedArticlesCache = null;
let cacheTimestamp = 0;
const CACHE_TTL = 500; // 500ms cache validity

// Get all bookmarked tweet <article> nodes currently in DOM (with caching)
function getBookmarkedArticles(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && bookmarkedArticlesCache && (now - cacheTimestamp) < CACHE_TTL) {
    return bookmarkedArticlesCache;
  }

  const all = document.querySelectorAll('article[data-testid="tweet"]');
  bookmarkedArticlesCache = [...all].filter(a => a.querySelector('button[data-testid="removeBookmark"]'));
  cacheTimestamp = now;
  return bookmarkedArticlesCache;
}

// Clear cache when needed
function clearBookmarkedArticlesCache() {
  bookmarkedArticlesCache = null;
  cacheTimestamp = 0;
}

// Return info for a tweet article (URL, text, handle, time)
function extractTweetInfo(articleEl) {
  const urlEl = articleEl.querySelector('a[href*="/status/"]');
  const url = urlEl ? (urlEl.href.startsWith("http") ? urlEl.href : `https://x.com${urlEl.getAttribute("href")}`) : null;

  const textEl = articleEl.querySelector('[data-testid="tweetText"]');
  const text = textEl ? textEl.innerText.trim() : "";

  const handleEl = articleEl.querySelector('a[role="link"][href^="/"] div[dir="ltr"] span, a[role="link"][href^="/"] div[dir="ltr"]');
  const handle = handleEl ? handleEl.innerText.trim() : "";

  const timeEl = articleEl.querySelector("time");
  const datetime = timeEl ? timeEl.getAttribute("datetime") : null;

  return { url, text, handle, datetime };
}

// Optimized unbookmark with shorter delay
async function unbookmark(articleEl) {
  const btn = articleEl.querySelector('button[data-testid="removeBookmark"]');
  if (!btn) throw new Error("removeBookmark button not found.");
  
  // Capture the article height and current scroll position before removal
  const articleHeight = articleEl.offsetHeight;
  const currentScrollY = window.scrollY;
  
  btn.click();
  // Reduced delay for faster processing
  await sleep(150);
  
  // Scroll up to compensate for the removed bookmark
  // Scroll by the article height plus a small buffer for spacing
  const scrollUpAmount = articleHeight + 20; // 20px buffer for spacing between tweets
  const newScrollY = Math.max(0, currentScrollY - scrollUpAmount);
  window.scrollTo({ top: newScrollY, behavior: 'instant' });
  
  // Clear cache since DOM changed
  clearBookmarkedArticlesCache();
}

// Open tweet in a background tab (optional)
async function openTweetInNewTab(url) {
  if (!url) return null;
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: "OPEN_TWEET_TAB", url }, (resp) => {
      resolve(resp?.tabId ?? null);
    });
  });
}

// Optimized one-shot with faster processing (no scrolling)
async function oneShot({ alsoOpenTab = false } = {}) {

  const articles = getBookmarkedArticles();
  if (!articles.length) {
    return { ok: false, reason: "No bookmarked tweets found on this view." };
  }

  const last = articles[articles.length - 1];
  const info = extractTweetInfo(last);

  if (alsoOpenTab && info.url) {
    // Wait for tab to actually open before proceeding
    const tabId = await openTweetInNewTab(info.url);
    // Give the tab a moment to start loading
    await sleep(300);
  }

  await unbookmark(last);

  return {
    ok: true,
    action: "UNBOOKMARKED_LAST",
    tweet: {
      url: info.url,
      handle: info.handle,
      text: info.text?.slice(0, 160),
      datetime: info.datetime
    }
  };
}

// Optimized continuous processing without scrolling (assumes already at bottom)
async function continuous({ alsoOpenTab = false, maxCount = 50, minDelay = 300 } = {}) {
  let done = 0;
  let lastResult = null;

  while (done < maxCount) {
    const articles = getBookmarkedArticles();
    if (!articles.length) {
      break; // No more bookmarked tweets found
    }

    // Get the last bookmarked tweet
    const last = articles[articles.length - 1];
    const info = extractTweetInfo(last);

    // Open in new tab if requested
    if (alsoOpenTab && info.url) {
      const tabId = await openTweetInNewTab(info.url);
      await sleep(300);
    }

    // Unbookmark the tweet
    await unbookmark(last);

    done += 1;
    lastResult = {
      ok: true,
      action: "UNBOOKMARKED_LAST",
      tweet: {
        url: info.url,
        handle: info.handle,
        text: info.text?.slice(0, 160),
        datetime: info.datetime
      }
    };

    await sleep(minDelay);
  }

  return { ok: true, action: "CONTINUOUS_DONE", count: done, last: lastResult };
}

// Fast batch processing - process multiple tweets at once
async function batchProcess({ maxCount = 10, minDelay = 200 } = {}) {
  let processed = 0;
  const results = [];

  while (processed < maxCount) {
    const articles = getBookmarkedArticles();
    if (!articles.length) break;

    // Process up to 3 tweets at once for better throughput
    const batchSize = Math.min(3, articles.length, maxCount - processed);
    const batch = articles.slice(0, batchSize);
    
    const batchPromises = batch.map(async (article) => {
      const info = extractTweetInfo(article);
      await unbookmark(article);
      return {
        url: info.url,
        handle: info.handle,
        text: info.text?.slice(0, 160),
        datetime: info.datetime
      };
    });

    const batchResults = await Promise.all(batchPromises);
    results.push(...batchResults);
    processed += batchSize;

    // Short delay between batches
    await sleep(minDelay);
  }

  return { 
    ok: true, 
    action: "BATCH_PROCESSED", 
    count: processed, 
    results 
  };
}

// Simple in-page toast for user feedback
function showToast(message) {
  try {
    let toast = document.getElementById("__tbm_toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "__tbm_toast";
      Object.assign(toast.style, {
        position: "fixed",
        bottom: "16px",
        right: "16px",
        background: "rgba(29,155,240,0.95)",
        color: "#fff",
        padding: "10px 12px",
        borderRadius: "8px",
        zIndex: "2147483647",
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
        fontSize: "13px",
        boxShadow: "0 4px 12px rgba(0,0,0,0.25)",
        maxWidth: "320px",
        lineHeight: "1.35",
      });
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = "1";
    toast.style.display = "block";
    clearTimeout(toast.__hideTimer);
    toast.__hideTimer = setTimeout(() => {
      toast.style.transition = "opacity 250ms ease";
      toast.style.opacity = "0";
      setTimeout(() => {
        toast.style.display = "none";
        toast.style.transition = "";
      }, 280);
    }, 1800);
  } catch (_) {
    // ignore toast errors
  }
}

// Expose simple command handler for the popup
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === "PING") {
      sendResponse({ ok: true, loaded: true });
    } else if (msg?.type === "SCROLL_TO_BOTTOM") {
      try {
        await scrollToBottom();
        showToast("Reached bottom");
        sendResponse({ ok: true, action: "SCROLLED_TO_BOTTOM" });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    } else if (msg?.type === "ONESHOOT_UNBOOKMARK_LAST") {
      try {
        const res = await oneShot({ alsoOpenTab: !!msg.openTab });
        sendResponse(res);
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    } else if (msg?.type === "RUN_CONTINUOUS") {
      try {
        const res = await continuous({
          alsoOpenTab: !!msg.openTab,
          maxCount: Number(msg.maxCount) || 50,
          minDelay: 300
        });
        sendResponse(res);
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    } else if (msg?.type === "RUN_BATCH_PROCESS") {
      try {
        const res = await batchProcess({
          maxCount: Number(msg.maxCount) || 10,
          minDelay: 200
        });
        sendResponse(res);
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    }
  })();
  return true; // async
});
