import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../../shared/components/button";

type Status = { connected: boolean; email?: string; name?: string; pending?: boolean };

type Link = {
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresAt: number;
};

/**
 * Connects the deployment to its own YouTube account, the way a TV app does.
 *
 * The admin approves a short code once and the session stays on the server, so
 * every room resolves as that account and listeners never sign in.
 */
export function YouTubeAccountCard({ token }: { token: string | null }) {
  const [status, setStatus] = useState<Status>({ connected: false });
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const polling = useRef(false);

  const call = useCallback(
    async (path: string, method: string) => {
      if (!token) throw new Error("Sign in again");
      const response = await fetch(`/api/youtube/${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(String(data.error ?? "Request failed"));
      return data;
    },
    [token],
  );

  useEffect(() => {
    if (!token) return;
    let live = true;
    void call("status", "GET")
      .then((data) => {
        if (live) setStatus(data as Status);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [token, call]);

  useEffect(() => {
    if (!link || status.connected) return;
    const tick = async () => {
      if (polling.current) return;
      polling.current = true;
      try {
        const data = await call("link/poll", "POST");
        if (data.state === "linked") {
          setStatus(data as Status);
          setLink(null);
        } else if (data.state === "expired") {
          setLink(null);
          setError("The code expired. Start again.");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not finish the sign-in");
      } finally {
        polling.current = false;
      }
    };

    const timer = window.setInterval(() => void tick(), Math.max(link.interval, 5) * 1000);
    return () => window.clearInterval(timer);
  }, [link, status.connected, call]);

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      const data = await call("link", "POST");
      setLink(data as unknown as Link);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the sign-in");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError("");
    try {
      await call("link", "DELETE");
      setStatus({ connected: false });
      setLink(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-4 rounded-m3-xl bg-surface-container p-6">
      <div>
        <h2 className="text-title-large">YouTube account</h2>
        <p className="mt-1 text-body-medium text-on-surface-variant">
          Room audio plays as this account. Listeners join with a passkey and never sign in.
        </p>
      </div>

      {status.connected ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-body-large">{status.email || status.name || "Connected"}</p>
            <p className="text-body-small text-on-surface-variant">
              Tracks that refuse anonymous playback resolve as this account.
            </p>
          </div>
          <Button variant="text" onClick={() => void disconnect()} disabled={busy}>
            Disconnect
          </Button>
        </div>
      ) : link ? (
        <div className="flex flex-col gap-3">
          <p className="text-body-medium text-on-surface-variant">
            Open{" "}
            <a
              className="text-primary underline"
              href={link.verificationUrl}
              target="_blank"
              rel="noreferrer"
            >
              {link.verificationUrl.replace("https://", "")}
            </a>{" "}
            and enter this code:
          </p>
          <p className="select-all font-mono text-headline-medium tracking-widest">
            {link.userCode}
          </p>
          <p className="text-body-small text-on-surface-variant">Waiting for approval…</p>
          <Button variant="text" onClick={() => setLink(null)}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <Button onClick={() => void start()} disabled={busy}>
            {busy ? "Starting…" : "Connect YouTube"}
          </Button>
          <p className="text-body-small text-on-surface-variant">
            Takes one approval on your phone.
          </p>
        </div>
      )}

      {error ? <p className="text-body-small text-error">{error}</p> : null}
    </section>
  );
}
