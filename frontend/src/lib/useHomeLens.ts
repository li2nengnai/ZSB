import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useThemeStore } from "@/stores/theme";
import { useSpatialStore } from "@/stores/spatial";

const KEY = "zsb.home.lens.v1";
const buildDefault = (import.meta as ImportMeta & { env?: { VITE_ZSB_HOME_NEAR?: string } }).env?.VITE_ZSB_HOME_NEAR === "1";

function previousLens() {
  try {
    const value = sessionStorage.getItem(KEY);
    if (value === "near" || value === "full") return value;
  } catch { /* The current URL remains usable without storage. */ }
  return buildDefault ? "near" : "full";
}

/** Separate from starMapStyle, so a preview never overwrites the selected
 * global style, original map, user-built nodes or their stored positions. */
export function useHomeLens() {
  const location = useLocation();
  const navigate = useNavigate();
  const style = useThemeStore(s => s.starMapStyle);
  const allowed = style !== "original";
  const query = new URLSearchParams(location.search);
  const requested = location.pathname === "/" ? query.get("scene") : null;
  const lens = requested === "near" || requested === "full" ? requested : previousLens();
  const near = allowed && lens === "near";
  useEffect(() => {
    if (requested === "near" || requested === "full") {
      try { sessionStorage.setItem(KEY, requested); } catch { /* no storage */ }
    }
  }, [requested]);
  const toggle = () => {
    const spatial = useSpatialStore.getState();
    spatial.setFocusedNodeId(null);
    spatial.setBriefingOpen(false);
    query.set("scene", near ? "full" : "near");
    navigate({ pathname: "/", search: query.toString(), hash: location.hash }, { replace: true });
  };
  return { near, allowed, toggle };
}
