/**
 * Signing in as the room's own YouTube account, the way a TV app does it.
 *
 * The admin gets a short code, approves it at google.com/device once, and the
 * refresh token stays here. Listener traffic then resolves with that account, so
 * nobody else signs in and the player stops answering "Sign in to confirm you're
 * not a bot" for the tracks it refuses anonymously.
 *
 * Device flow rather than a redirect: it needs no client secret, no callback in
 * the deployment, and no consent screen, because the client below is Google's
 * public TV client.
 */
const DEVICE_ENDPOINT = "https://oauth2.googleapis.com/device/code";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const CLIENT_ID = "861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com";
// Shipped inside every build of the TV client it belongs to, and Google requires
// it on the token calls even though it is public.
const CLIENT_SECRET = "SboVhoG9s0rNafixCSGGKXAT";
const SCOPE = "https://www.googleapis.com/auth/youtube";

export type DeviceLink = {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresAt: number;
};

export type LinkPoll =
  | { state: "pending" }
  | { state: "slow_down" }
  | { state: "expired" }
  | { state: "linked"; refreshToken: string; accessToken: string; expiresIn: number };

const form = (body: Record<string, string>) => new URLSearchParams(body).toString();

export async function startDeviceLink(): Promise<DeviceLink> {
  const response = await fetch(DEVICE_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_id: CLIENT_ID, scope: SCOPE }),
  });
  if (!response.ok) throw new Error(`device code request failed (${response.status})`);
  const data = (await response.json()) as {
    device_code: string;
    user_code: string;
    verification_url: string;
    interval?: number;
    expires_in: number;
  };
  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUrl: data.verification_url,
    interval: data.interval ?? 5,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}

/** One poll. Google answers 428/403 until the code is approved, then a token. */
export async function pollDeviceLink(deviceCode: string): Promise<LinkPoll> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      device_code: deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });

  const data = (await response.json()) as {
    error?: string;
    refresh_token?: string;
    access_token?: string;
    expires_in?: number;
  };

  if (response.ok && data.refresh_token && data.access_token) {
    return {
      state: "linked",
      refreshToken: data.refresh_token,
      accessToken: data.access_token,
      expiresIn: data.expires_in ?? 3600,
    };
  }

  if (data.error === "slow_down") return { state: "slow_down" };
  if (data.error === "expired_token") return { state: "expired" };
  if (data.error === "authorization_pending" || data.error === "access_denied") {
    return { state: "pending" };
  }
  throw new Error(`link poll failed (${response.status} ${data.error ?? ""})`.trim());
}

export async function mintAccessToken(
  refreshToken: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!response.ok) throw new Error(`token refresh failed (${response.status})`);
  const data = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("token refresh returned no access token");
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
}

/** The account behind a session, for the admin to see who is connected. */
export async function fetchAccount(accessToken: string): Promise<{ email: string; name: string }> {
  const response = await fetch("https://www.youtube.com/youtubei/v1/account/account_menu?prettyPrint=false", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      Origin: "https://www.youtube.com",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion: "2.20260623.01.00", hl: "en", gl: "US" } },
    }),
  });
  if (!response.ok) return { email: "", name: "" };
  const text = await response.text();
  const email = /"email":\s*{\s*"simpleText":\s*"([^"]+)"/.exec(text)?.[1] ?? "";
  const name = /"accountName":\s*{\s*"simpleText":\s*"([^"]+)"/.exec(text)?.[1] ?? "";
  return { email, name };
}
