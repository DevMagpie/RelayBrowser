/**
 * RelayBrowser Local Companion Client SDK (zero dependencies)
 * Drop this file into any web app (e.g., a web-novel / fanfic archiver) to detect,
 * pair with, scrape through, and wait for human fixes in RelayBrowser Desktop.
 */

export class RelayBrowserClient {
  constructor({ baseUrl = 'http://127.0.0.1:47290', appId = null, apiKey = null } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.appId = appId;
    this.apiKey = apiKey;
  }

  /**
   * Checks whether the user's local RelayBrowser Desktop app is running.
   */
  async ping() {
    try {
      const res = await fetch(`${this.baseUrl}/api/health`);
      if (!res.ok) return { online: false };
      const data = await res.json();
      return { online: Boolean(data.ok), ...data };
    } catch {
      return { online: false };
    }
  }

  /**
   * Requests user approval in RelayBrowser Desktop to create an isolated browser
   * partition bound to this web app's origin. Resolves with { appId, apiKey }.
   */
  async pair({ name, description = '', initialUrl = 'https://example.com' }) {
    const res = await fetch(`${this.baseUrl}/api/v1/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description, initialUrl }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Pairing failed (${res.status})`);
    }
    this.appId = data.appId;
    this.apiKey = data.apiKey;
    return data;
  }

  _headers() {
    if (!this.appId || !this.apiKey) {
      throw new Error('RelayBrowserClient is not paired yet. Call pair() or provide appId and apiKey.');
    }
    return {
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
    };
  }

  async getState() {
    const res = await fetch(`${this.baseUrl}/api/v1/apps/${this.appId}/state`, {
      headers: this._headers(),
    });
    return res.json();
  }

  /**
   * Scrapes a target URL inside the user's isolated desktop browser partition.
   * If blocked by a CAPTCHA/login wall and waitForHuman is true, pauses until
   * the user solves it and clicks "Mark Fixed & Signal Retry", then retries once.
   */
  async scrapeWithHumanLoop({
    url,
    waitForSelector,
    extractSelector,
    expectedText,
    timeoutMs = 5000,
    waitTimeoutMs = 120000,
    flagReason,
    onFlagged,
  }) {
    const body = {
      url,
      waitForSelector,
      extractSelector,
      expectedText,
      timeoutMs,
      autoFlagOnMissing: true,
      flagReason,
    };

    const firstRes = await fetch(`${this.baseUrl}/api/v1/apps/${this.appId}/scrape`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify(body),
    });
    const firstData = await firstRes.json();

    if (firstData.ok || !firstData.flagId) {
      return firstData;
    }

    if (typeof onFlagged === 'function') {
      onFlagged(firstData);
    }

    const waitRes = await fetch(
      `${this.baseUrl}/api/v1/apps/${this.appId}/flags/${firstData.flagId}/wait?timeoutMs=${waitTimeoutMs}`,
      { headers: this._headers() }
    );
    const waitData = await waitRes.json();

    if (waitData.status !== 'resolved') {
      return {
        ...firstData,
        resolutionStatus: waitData.status,
      };
    }

    const retryRes = await fetch(`${this.baseUrl}/api/v1/apps/${this.appId}/scrape`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({ ...body, autoFlagOnMissing: false }),
    });
    return retryRes.json();
  }
}
