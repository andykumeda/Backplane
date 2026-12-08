// Web Push endpoints are capability URLs provided by the browser.
export function validEndpoint(endpoint, allowedHosts) {
  if (typeof endpoint !== "string" || endpoint.length > 4096 || !allowedHosts) return false;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
        url.hash || url.href !== endpoint || url.pathname === "/") return false;
    return allowedHosts.split(",").some((entry) => {
      const host = entry.trim().toLowerCase();
      return host.startsWith("*.")
        ? url.hostname.endsWith(host.slice(1))
        : url.hostname === host;
    });
  } catch {
    return false;
  }
}
