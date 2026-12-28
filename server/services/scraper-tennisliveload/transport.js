// Sign in and use the resulting cookie through the same configured egress.
// Leave Axios defaults alone when there is no scraper proxy.
function providerTransport() {
  const proxy = process.env.SCRAPER_PROXY?.trim();
  if (!/^https?:\/\//i.test(proxy)) return {};
  try {
    const { HttpsProxyAgent } = require('https-proxy-agent');
    const agent = new HttpsProxyAgent(proxy);
    return { proxy: false, httpAgent: agent, httpsAgent: agent };
  } catch {
    console.warn('[TennisLiveLoad] Could not initialize the scraper proxy. Using a direct connection.');
    return {};
  }
}

module.exports = providerTransport();
