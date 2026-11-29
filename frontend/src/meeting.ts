/** Helpers for meeting links and locations on cards. */

export const REMIND_CHOICES = [0, 5, 10, 15, 30, 60, 120];

export function serviceName(link: string): string | null {
  let host = "";
  try {
    host = new URL(link).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.includes("zoom.us")) return "Zoom";
  if (host.includes("teams.microsoft") || host.includes("teams.live")) return "Teams";
  if (host.includes("meet.google")) return "Meet";
  if (host.includes("webex")) return "Webex";
  return null;
}

export const joinText = (link: string) => {
  const s = serviceName(link);
  return s ? `Join ${s}` : "Open link";
};

const isApple = () => /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent);

/** Apple Maps on iPhone/Mac, Google Maps elsewhere. */
export const mapsUrl = (location: string) =>
  isApple()
    ? `https://maps.apple.com/?q=${encodeURIComponent(location)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;

export const isHttpLink = (s: string) => /^https?:\/\/[^\s/]+/i.test(s.trim());
