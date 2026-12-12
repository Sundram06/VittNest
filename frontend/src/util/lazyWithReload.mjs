import { lazy } from "react";

const RELOADED_AT_KEY = "vittnest-stale-chunk-reload-at";
const RETRY_WINDOW_MS = 10_000;

// After a deploy the old hashed chunks are gone; one reload fetches the new index.html.
// The timestamp prevents a reload loop when the chunk is missing for another reason.
export function shouldReload({ storage, now, online }) {
	if (!online) return false;
	try {
		const last = Number(storage.getItem(RELOADED_AT_KEY));
		if (last && now - last < RETRY_WINDOW_MS) return false;
		storage.setItem(RELOADED_AT_KEY, String(now));
		return true;
	} catch {
		return false;
	}
}

// Left pending rather than rejected so the router's error page does not flash during the reload.
export function loadOrReload(load, win = window) {
	return load().catch((err) => {
		const reload = shouldReload({
			storage: win.sessionStorage,
			now: Date.now(),
			online: win.navigator.onLine !== false,
		});
		if (!reload) throw err;
		win.location.reload();
		return new Promise(() => {});
	});
}

export function lazyWithReload(load) {
	return lazy(() => loadOrReload(load));
}
