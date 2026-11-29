import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { GearCluster } from "@/components/graphics/Gear";
import { Button } from "@/components/ui/Button";
import { api, errorMessage, refreshSession, SESSION_EXPIRED_EVENT } from "@/lib/api";
import { TRACKER_APP_BASE, TRACKER_HOME, TRACKER_RELOAD_EVENT, trackerPage } from "@/lib/projectTracker";
import type { TrackerSession } from "@/types";

// The tracker's requests come from the iframe, not through the api client that normally renews the
// 15-minute access token, so keep the EPM session fresh while the tracker is open.
const KEEPALIVE_MS = 10 * 60_000;

export function ProjectTrackerPage() {
  const [params, setParams] = useSearchParams();
  const [src, setSrc] = useState(() => TRACKER_APP_BASE + (trackerPage(params.get("page")) ?? TRACKER_HOME));
  const [loaded, setLoaded] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const session = useQuery({
    queryKey: ["project-tracker", "session"],
    queryFn: () => api.get<TrackerSession>("/project-tracker/session"),
    staleTime: 5 * 60_000,
  });

  const currentPage = () => {
    try {
      const loc = frame.current?.contentWindow?.location;
      return loc?.pathname.startsWith(TRACKER_APP_BASE) ? trackerPage(loc.pathname.slice(TRACKER_APP_BASE.length) + loc.search) : null;
    } catch {
      return null;
    }
  };
  const reload = () => {
    setLoaded(false);
    // A new query string forces the iframe to reload even when the page is unchanged.
    const page = currentPage() ?? trackerPage(params.get("page")) ?? TRACKER_HOME;
    setSrc(`${TRACKER_APP_BASE}${page}${page.includes("?") ? "&" : "?"}_r=${Date.now()}`);
  };

  useEffect(() => {
    const keepAlive = setInterval(() => void refreshSession(), KEEPALIVE_MS);
    const onMessage = async (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== "epm-tracker:auth-required") return;
      if (!(await refreshSession())) return void window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      if (e.data.reload) reload();
      else toast.info("Your session was renewed. Please try that again.");
    };
    const onReload = () => reload();
    window.addEventListener("message", onMessage);
    window.addEventListener(TRACKER_RELOAD_EVENT, onReload);
    return () => {
      clearInterval(keepAlive);
      window.removeEventListener("message", onMessage);
      window.removeEventListener(TRACKER_RELOAD_EVENT, onReload);
    };
  }); // re-bound each render so reload() sees the current search params

  // Mirror the tracker page in the address bar, so reloads and shared links reopen it.
  const onLoad = () => {
    setLoaded(true);
    const page = currentPage()?.replace(/[?&]_r=\d+/, "").replace(/\?$/, "");
    if (page && page !== (params.get("page") ?? TRACKER_HOME)) setParams(page === TRACKER_HOME ? {} : { page }, { replace: true });
  };

  return (
    <div className="relative h-[calc(100dvh-4rem)] w-full overflow-hidden bg-[#0b1220]">
      {session.isError ? (
        <div className="flex h-full flex-col items-center justify-center px-6 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-danger-soft text-danger"><AlertTriangle className="h-7 w-7" /></div>
          <h2 className="mt-4 font-display text-lg font-semibold text-white">Couldn't open the Project Tracker</h2>
          <p className="mt-1 max-w-md text-sm text-slate-400">{errorMessage(session.error)}</p>
          <Button className="mt-5" variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => session.refetch()}>Try again</Button>
        </div>
      ) : (
        <>
          {session.isSuccess && (
            <iframe ref={frame} src={src} title="Project Tracker" onLoad={onLoad}
              className="h-full w-full border-0" allow="clipboard-write; fullscreen" />
          )}
          <AnimatePresence>
            {!loaded && (
              <motion.div initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}
                className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#0b1220] text-slate-300">
                <GearCluster size={56} />
                <div className="text-sm font-medium">Opening Project Tracker…</div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
}
